// Offline area maps on the phone: order (organizer), notify members, download, keep 30 days (auto-extend
// while used inside the area), free space by removing old unused areas, offline vector layer (protomaps-leaflet).
import { distance } from './geo.js';

export const CACHE = 'tg-areas';
const LIB = 'https://unpkg.com/protomaps-leaflet@5.1.0/dist/protomaps-leaflet.js';
const DAY = 86400000, KEEP = 30 * DAY, MIN_FREE = 300 * 1024 * 1024;
const $ = s => document.querySelector(s);
let c = null, areas = [], circleLayer = null, order = null, asked = new Set();

// ---------- pure helpers (tested) ----------
/** Rough size range in MB for a circle of `km` radius (vector OSM, z≤15): rural ≈ 6 KB/km², city ≈ 30 KB/km². */
export function estimateMB(km) {
  const a = Math.PI * km * km;
  return [Math.max(0.5, Math.round(a * 0.006 + 0.3)), Math.max(1, Math.round(a * 0.03 + 0.5))];
}
export const mb = b => `${(b / 1048576).toFixed(b < 10 * 1048576 ? 1 : 0)} МБ`;
/** Which local areas to delete: expired ones, then least recently used until enough space is free. */
export function pickCleanup(local, now, freeBytes, minFree = MIN_FREE) {
  const out = Object.values(local).filter(a => a.expiresAt < now).map(a => a.aid);
  let free = freeBytes + Object.values(local).filter(a => out.includes(a.aid)).reduce((s, a) => s + (a.size || 0), 0);
  for (const a of Object.values(local).filter(a => !out.includes(a.aid)).sort((x, y) => (x.lastUsedAt || 0) - (y.lastUsedAt || 0))) {
    if (free >= minFree) break;
    out.push(a.aid); free += a.size || 0;
  }
  return out;
}

// ---------- local registry ----------
const KEY = 'tg.areas.local';
export function local() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
function saveLocal(l) { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch {} }
const dismissedKey = 'tg.areas.dismissed';
const dismissed = () => { try { return new Set(JSON.parse(localStorage.getItem(dismissedKey) || '[]')); } catch { return new Set(); } };

export function init(ctx) {
  c = ctx;
  $('#btn-areas').onclick = () => open();
  $('#ar-order').onclick = () => startOrder(null);
  $('#ao-gps').onclick = () => { const f = c.myFix; if (!f) { c.toast(c.t('noFix')); return; } setCenter(f.lat, f.lng, 'gps'); };
  $('#ao-pick').onclick = () => { $('#dlg-areas').classList.add('hidden'); c.startPick(ll => { if (ll) setCenter(ll.lat, ll.lng, 'map'); $('#dlg-areas').classList.remove('hidden'); }); };
  $('#ao-point').onchange = e => { const p = c.points[e.target.value]; if (p) { setCenter(p.lat, p.lng, 'point'); if (!$('#ao-name').value) $('#ao-name').value = defaultName(p); } };
  $('#ao-coords').oninput = e => { try { const ll = c.parseCoords(e.target.value); setCenter(ll.lat, ll.lng, 'coords'); e.target.classList.add('ok'); } catch { e.target.classList.remove('ok'); } };
  $('#ao-radius').oninput = () => renderOrder();
  $('#ao-send').onclick = sendOrder;
  $('#ao-cancel').onclick = () => { order = null; drawCircle(); renderList(); };
  cleanup();
}
const defaultName = p => `${p.emoji} ${p.name || (p.text || '').split('\n')[0] || p.authorName}`.slice(0, 60);

export function setAreas(list) {
  areas = list;
  renderList();
  // Offer every member the download of a ready area (once per device, unless already downloaded or declined).
  const l = local(), d = dismissed();
  for (const a of list) {
    if (a.status !== 'ready' || l[a.id] || d.has(a.id) || asked.has(a.id)) continue;
    asked.add(a.id);
    setTimeout(() => {
      if (confirm(c.t('areaReadyAsk').replace('{name}', a.name).replace('{size}', mb(a.size || 0)))) download(a);
      else { const dd = dismissed(); dd.add(a.id); try { localStorage.setItem(dismissedKey, JSON.stringify([...dd])); } catch {} }
    }, 600);
    break; // one question at a time
  }
}

// ---------- dialog ----------
export function open() {
  c.closeOverlays();
  order = null; drawCircle();
  renderList();
  $('#dlg-areas').classList.remove('hidden');
}
async function storageLine() {
  try {
    const e = await navigator.storage.estimate();
    const used = Object.values(local()).reduce((s, a) => s + (a.size || 0), 0);
    $('#ar-storage').textContent = `${c.t('areasUsed')}: ${mb(used)} · ${c.t('freeOnPhone')}: ${mb(Math.max(0, e.quota - e.usage))}`;
  } catch { $('#ar-storage').textContent = ''; }
}
function renderList() {
  if (!c || !$('#ar-list')) return;
  const t = c.t, esc = c.esc, l = local(), now = Date.now(), org = c.isOrganizer();
  $('#ar-order').classList.toggle('hidden', !org || !!order);
  $('#ar-form').classList.toggle('hidden', !order);
  storageLine();
  const ul = $('#ar-list'); ul.innerHTML = '';
  const ids = new Set(areas.map(a => a.id));
  const rows = [...areas, ...Object.values(l).filter(x => !ids.has(x.aid) && x.gid === c.group?.id).map(x => ({ id: x.aid, name: x.name, status: 'localOnly', size: x.size }))];
  if (!rows.length) { ul.innerHTML = `<li class="muted">${t('noAreas')}</li>`; return; }
  for (const a of rows.sort((x, y) => (y.requestedAt || 0) - (x.requestedAt || 0))) {
    const mine = l[a.id];
    const st = mine ? `✓ ${t('onPhone')} · ${t('deletesIn')} ${Math.max(0, Math.ceil((mine.expiresAt - now) / DAY))} ${t('days')}`
      : { requested: `⏳ ${t('areaRequested')}`, building: `⚙️ ${t('areaBuilding')}`, ready: `☁️ ${t('areaReady')}`, expired: t('areaExpired'),
        error: `⚠️ ${t('areaError')}${a.error ? ` (${esc(a.error)})` : ''}`, localOnly: '' }[a.status] || a.status;
    const li = document.createElement('li');
    li.innerHTML = `<span class="grow"><strong>${esc(a.name)}</strong> <span class="muted small">${a.radiusKm ? `r ${a.radiusKm} km` : ''}${a.size ? ` · ${mb(a.size)}` : ''}</span><br><span class="small">${st}</span></span>`
      + (a.status === 'ready' && !mine ? `<button class="btn small primary" data-a="dl">⬇</button>` : '')
      + (a.lat != null ? `<button class="btn small" data-a="map">🗺</button>` : '')
      + (mine ? `<button class="btn small" data-a="rm" title="${t('removeFromPhone')}">📱🗑</button>` : '')
      + (org && a.status !== 'localOnly' ? `<button class="btn small danger" data-a="del" title="${t('deleteArea')}">🗑</button>` : '');
    li.querySelector('[data-a="dl"]')?.addEventListener('click', () => download(a));
    li.querySelector('[data-a="map"]')?.addEventListener('click', () => { $('#dlg-areas').classList.add('hidden'); c.map.setView([a.lat, a.lng], 11); order = { lat: a.lat, lng: a.lng, km: a.radiusKm }; drawCircle(); setTimeout(() => { order = null; drawCircle(); }, 6000); });
    li.querySelector('[data-a="rm"]')?.addEventListener('click', async () => { if (confirm(t('removeFromPhone') + '?')) { await removeLocal(a.id); renderList(); c.refreshLayers(); } });
    li.querySelector('[data-a="del"]')?.addEventListener('click', async () => { if (confirm(t('deleteAreaConfirm'))) { try { await c.cloud.deleteArea(a.id); } catch (e) { c.toast(c.errText(e)); } } });
    ul.append(li);
  }
}

// ---------- order (organizer) ----------
export function startOrder(point) {
  if (!c.isOrganizer()) return;
  order = { lat: null, lng: null, src: null };
  const sel = $('#ao-point');
  sel.innerHTML = `<option value="">${c.t('fromPoint')}</option>` + Object.values(c.points).sort((a, b) => b.t - a.t)
    .map(p => `<option value="${c.esc(p.id)}">${c.esc(defaultName(p))}</option>`).join('');
  $('#ao-name').value = ''; $('#ao-coords').value = ''; $('#ao-radius').value = '10'; $('#ao-msg').textContent = '';
  if (point) { sel.value = point.id; setCenter(point.lat, point.lng, 'point'); $('#ao-name').value = defaultName(point); }
  else if (c.myFix) setCenter(c.myFix.lat, c.myFix.lng, 'gps');
  renderList(); renderOrder();
  $('#dlg-areas').classList.remove('hidden');
}
function setCenter(lat, lng, src) { Object.assign(order, { lat, lng, src }); renderOrder(); }
function renderOrder() {
  if (!order) return;
  const km = +$('#ao-radius').value; order.km = km;
  const [lo, hi] = estimateMB(km);
  $('#ao-km').textContent = `${km} km`;
  $('#ao-center').textContent = order.lat == null ? c.t('pickCenter') : `${c.t('center')}: ${order.lat.toFixed(5)}, ${order.lng.toFixed(5)}`;
  $('#ao-est').textContent = `≈ ${lo}–${hi} МБ · ${c.t('keptDays')}`;
  $('#ao-send').disabled = order.lat == null;
  drawCircle();
}
function drawCircle() {
  circleLayer?.remove(); circleLayer = null;
  if (order?.lat != null && c?.map) circleLayer = L.circle([order.lat, order.lng], { radius: (order.km || 10) * 1000, color: '#1f6f4a', weight: 2, fillOpacity: 0.06, dashArray: '6 6', interactive: false }).addTo(c.map);
}
async function sendOrder() {
  if (!order || order.lat == null) return;
  const name = $('#ao-name').value.trim() || `${c.t('area')} ${new Date().toLocaleDateString(c.lang())}`;
  const active = areas.filter(a => ['requested', 'building', 'ready'].includes(a.status)).length;
  if (active >= 5) { $('#ao-msg').textContent = c.t('areaLimit'); return; }
  try {
    await c.cloud.orderArea(c.group.id, c.user, { name, lat: order.lat, lng: order.lng, radiusKm: order.km });
    c.dlog('areaOrder', { km: order.km, src: order.src });
    c.toast(c.t('areaOrdered'));
    order = null; drawCircle(); renderList();
  } catch (e) { $('#ao-msg').textContent = c.errText(e); }
}

// ---------- download / storage ----------
async function download(a) {
  const t = c.t;
  try { await navigator.storage?.persist?.(); } catch {}
  try {
    const e = await navigator.storage.estimate();
    if (e.quota - e.usage < (a.size || 0) + 50 * 1048576) { await cleanup(a.size || 0); }
  } catch {}
  const prog = $('#ar-progress'); prog.textContent = `${t('downloading')} ${a.name}…`;
  try {
    const r = await fetch(a.url, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const total = +r.headers.get('content-length') || a.size || 0;
    const reader = r.body.getReader(); const chunks = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      chunks.push(value); got += value.length;
      prog.textContent = `${t('downloading')} ${a.name}: ${mb(got)}${total ? ` / ${mb(total)}` : ''}`;
    }
    const blob = new Blob(chunks, { type: 'application/octet-stream' });
    await (await caches.open(CACHE)).put(a.url, new Response(blob, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(blob.size) } }));
    const l = local();
    l[a.id] = { aid: a.id, gid: a.gid, name: a.name, url: a.url, size: blob.size, lat: a.lat, lng: a.lng, radiusKm: a.radiusKm, maxzoom: a.maxzoom || 15,
      downloadedAt: Date.now(), lastUsedAt: Date.now(), expiresAt: Date.now() + KEEP };
    saveLocal(l);
    prog.textContent = `✓ ${a.name}: ${mb(blob.size)}`;
    c.dlog('areaDownload', { mb: Math.round(blob.size / 1048576) });
    c.refreshLayers(); renderList();
  } catch (e) { prog.textContent = `${t('downloadFailed')}: ${e.message || e}`; c.dlog('areaDownloadErr', { msg: String(e.message || e).slice(0, 120) }); }
}
async function removeLocal(aid) {
  const l = local(); const a = l[aid]; if (!a) return;
  try { await (await caches.open(CACHE)).delete(a.url); } catch {}
  delete l[aid]; saveLocal(l);
}
/** Expired areas go; if the phone is short of space, least recently used areas go too. */
export async function cleanup(need = 0) {
  let free = Infinity;
  try { const e = await navigator.storage.estimate(); free = e.quota - e.usage - need; } catch {}
  for (const aid of pickCleanup(local(), Date.now(), free)) await removeLocal(aid);
}

/** Called with every precise GPS fix: being inside an area keeps it alive (phone + server). */
const lastReport = {};
export function onFix(fix) {
  const l = local(); let changed = false;
  for (const a of Object.values(l)) {
    if (distance(fix, a) > a.radiusKm * 1000) continue;
    if (Date.now() - (a.lastUsedAt || 0) > 6 * 3600000) { a.lastUsedAt = Date.now(); a.expiresAt = Date.now() + KEEP; changed = true; }
    if (Date.now() - (lastReport[a.aid] || 0) > DAY) { lastReport[a.aid] = Date.now(); c.cloud.reportAreaUse(a.aid).catch(() => {}); }
  }
  if (changed) saveLocal(l);
}

// ---------- offline vector layer ----------
let libP = null;
function loadLib() {
  if (globalThis.protomapsL) return Promise.resolve();
  libP ??= new Promise((res, rej) => { const s = document.createElement('script'); s.src = LIB; s.onload = res; s.onerror = () => { libP = null; rej(new Error('protomaps-leaflet')); }; document.head.append(s); });
  return libP;
}
export const hasLocal = () => Object.keys(local()).length > 0;
/** Layer group with every downloaded area (each limited to its own bounds). */
export function makeOfflineLayer(lang) {
  const g = L.layerGroup();
  loadLib().then(() => {
    for (const a of Object.values(local())) {
      const b = L.latLng(a.lat, a.lng).toBounds(a.radiusKm * 2000);
      protomapsL.leafletLayer({ url: a.url, flavor: 'light', lang: lang === 'ru' ? 'ru' : 'en', maxDataZoom: a.maxzoom || 15, bounds: b,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, <a href="https://protomaps.com">Protomaps</a>' }).addTo(g);
    }
  }).catch(e => c.toast(c.errText(e)));
  return g;
}
