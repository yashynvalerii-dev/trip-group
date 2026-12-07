// Wikimapia overlay (owner decisions 2026-11-30 / 2026-12-01; API checked with the owner by trip-group-assistant).
// Uses the documented `box` function (place.getbyarea returns [] — see the assistant's report): outlines and names only.
// Data is fetched per zoom-15 tile cell, kept on the phone (Cache API, 30 days), never re-fetched while cached.
// Tapping an object costs no request: the popup shows what came with the area and links to wikimapia.org.
// Limit: ~100 requests / 5 min per key — counted here; error 1004 pauses the layer.

const API = 'https://api.wikimapia.org/';
const CELL_Z = 15, FILTER_CELL_Z = 13,   // a filtered request returns few objects, so it covers a 16× larger cell
  CACHE = 'tg-wm', KEEP_MS = 30 * 86400000, MAX_PER_5MIN = 90, PAGE = 100, MAX_PAGES = 5;
const SKEY = 'tg.wm', RKEY = 'tg.wm.req';
export const DEFAULTS = { on: false, key: '', color: '#f5c518', weight: 2, dash: 'solid', fill: 0.1, labels: true, labelZoom: 16,
  fontSize: 12, fontColor: '#212121', look: 'halo', opacity: 1, minZoom: 15 };

// ---------- pure helpers (tested in check-wikimapia.mjs) ----------
export function lon2x(lon, z) { return Math.floor((lon + 180) / 360 * 2 ** z); }
export function lat2y(lat, z) { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); }
const x2lon = (x, z) => x / 2 ** z * 360 - 180;
const y2lat = (y, z) => { const n = Math.PI - 2 * Math.PI * y / 2 ** z; return 180 / Math.PI * Math.atan(Math.sinh(n)); };
/** Cells (zoom CELL_Z tiles) covering a lat/lng box; capped so a wide view never floods the API. */
export function cellsFor(s, w, n, e, z = CELL_Z, cap = 24) {
  const x0 = lon2x(w, z), x1 = lon2x(e, z), y0 = lat2y(n, z), y1 = lat2y(s, z), out = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ x, y, z });
  return out.length > cap ? null : out;
}
/** bbox string of a cell: lon_min,lat_min,lon_max,lat_max */
export function cellBbox({ x, y, z }) {
  const r = v => Math.round(v * 1e6) / 1e6;
  return `${r(x2lon(x, z))},${r(y2lat(y + 1, z))},${r(x2lon(x + 1, z))},${r(y2lat(y, z))}`;
}
/** "Hauptquartier (de)" → { name: 'Hauptquartier', lang: 'de' } (Wikimapia marks names shown in another language). */
export function splitLang(name) {
  const m = /^(.*\S)\s+\(([a-z]{2})\)$/.exec(String(name || ''));
  return m ? { name: m[1], lang: m[2] } : { name: String(name || ''), lang: null };
}
/** box response → [{ id, name, lang, url, ring: [[lat,lng]…], c: [lat,lng] }] (objects without an outline become points). */
export function parseBox(j) {
  if (j?.debug) { const e = new Error(j.debug.message || 'Wikimapia error'); e.wmCode = j.debug.code; throw e; }
  return (j?.folder || []).map(o => {
    const { name, lang } = splitLang(o.name);
    const ring = Array.isArray(o.polygon) ? o.polygon.map(p => [+p.y, +p.x]).filter(p => p.every(Number.isFinite)) : [];
    const c = o.location ? [+o.location.lat, +o.location.lon] : ring[0];
    return { id: String(o.id), name, lang, url: o.url || `https://wikimapia.org/${o.id}`, ring, c };
  }).filter(o => o.id && (o.ring.length >= 3 || (o.c && o.c.every(Number.isFinite))));
}
/** Requests in the last 5 minutes. */
export const recent = (times, now) => times.filter(t => now - t < 300000);

// ---------- state ----------
let c = null, st = { ...DEFAULTS }, cfgKey = '', group = null, timer = null, drawnLabels = null;
let filter = { cats: [], name: '' };   // from wmfilter.js: categories (any of them) and a name part
export const MAX_FILTER_CATS = 6;
// After Wikimapia answers 1004 the key rests; the pause survives a page reload, otherwise a reload asks again and prolongs the block.
const PKEY = 'tg.wm.pause', PAUSE_MS = 10 * 60000;
let pausedUntil = (() => { try { return +localStorage.getItem(PKEY) || 0; } catch { return 0; } })();
function pause() { pausedUntil = Date.now() + PAUSE_MS; try { localStorage.setItem(PKEY, String(pausedUntil)); } catch {} }
const pauseLeftMin = () => Math.max(1, Math.ceil((pausedUntil - Date.now()) / 60000));
const objects = new Map();     // id → layer
const loaded = new Set();      // cell keys present on the map
const pending = new Set();
const $ = s => document.querySelector(s);
function loadSettings() { try { st = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SKEY) || '{}') }; } catch { st = { ...DEFAULTS }; } }
function saveSettings() { try { localStorage.setItem(SKEY, JSON.stringify(st)); } catch {} }
const reqTimes = () => { try { return recent(JSON.parse(localStorage.getItem(RKEY) || '[]'), Date.now()); } catch { return []; } };
function noteReq() { const t = reqTimes(); t.push(Date.now()); try { localStorage.setItem(RKEY, JSON.stringify(t)); } catch {} }
const key = () => st.key || cfgKey;
const lang = () => (c.lang() === 'ru' ? 'ru' : 'en');
const cellKey = cell => `${lang()}/${cell.z}/${cell.x}/${cell.y}`;

export function init(ctx) {
  c = ctx; loadSettings();
  if (!c.map.getPane('wm')) c.map.createPane('wm').style.zIndex = 380;
  group = L.layerGroup();
  c.map.on('moveend', schedule);
  bindDialog();
  apply();
}
/** Nearest Wikimapia object (for "What's here?"); null when the layer is off, there is no key or the quota is near. */
export async function nearest(lat, lng) {
  if (!st.on || !key() || reqTimes().length >= 80) return null;
  noteReq();
  const q = new URLSearchParams({ function: 'place.getnearest', key: key(), lat: lat.toFixed(6), lon: lng.toFixed(6), count: '1', format: 'json', language: lang() });
  const j = await (await fetch(`${API}?${q}`)).json();
  const p = j?.places?.[0]; if (!p) return null;
  return { id: p.id, title: splitLang(p.title || p.name || '').name || p.title || '', dist: Number(p.distance) || null, url: `https://wikimapia.org/${p.id}/${lang()}/` };
}
/** One counted API call (shared by the layer, "What's here?" and the category search). */
export async function api(params) {
  if (!key()) { const e = new Error('no key'); e.wmCode = 1000; throw e; }
  if (Date.now() < pausedUntil || reqTimes().length >= MAX_PER_5MIN) { const e = new Error('limit'); e.wmLimit = true; throw e; }
  noteReq(); paintCounter();
  const r = await fetch(`${API}?${new URLSearchParams({ key: key(), format: 'json', language: lang(), ...params })}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  if (j?.debug) { const e = new Error(j.debug.message || 'Wikimapia error'); e.wmCode = j.debug.code; if (e.wmCode === 1004) pause(); throw e; }
  return j;
}
/** Pure: category search answer → [{ id, name, amount }] (the answer's shape is read defensively). */
export function parseCategories(j) {
  const arr = Array.isArray(j) ? j : j?.categories || j?.category || j?.folder || Object.values(j || {}).find(Array.isArray) || [];
  return arr.map(x => ({ id: x.id != null ? Number(x.id) : null, name: String(x.name || x.title || '').trim(), amount: Number(x.amount) || 0 }))
    .filter(x => x.name && Number.isFinite(x.id));
}
/** Categories whose name matches the text (one counted request; callers cache). */
export async function searchCategories(q) {
  return parseCategories(await api({ function: 'category.getall', name: q, page: '1', count: '20' }));
}
export const requestsLeft = () => Math.max(0, MAX_PER_5MIN - reqTimes().length);
/** Filter from wmfilter.js: { cats: [{ id|null, name }], name } → reload what is on screen (cached cells cost nothing). */
export function setFilter(f) {
  filter = { cats: (f?.cats || []).slice(0, MAX_FILTER_CATS), name: String(f?.name || '').trim().toLowerCase() };
  if (c?.map) restyle();
}
export const filterActive = () => filter.cats.length > 0 || !!filter.name;
export function setConfigKey(k) { cfgKey = k || ''; if (st.on) schedule(); }
export const isOn = () => st.on;
export function setOn(on) { st.on = on; saveSettings(); apply(); c.dlog('wmLayer', { on }); }
function apply() {
  c.onToggle?.(st.on);
  if (st.on) { if (!c.map.hasLayer(group)) group.addTo(c.map); c.map.attributionControl?.addAttribution(ATTR); schedule(); }
  else { group.remove(); c.map.attributionControl?.removeAttribution(ATTR); }
  const pane = c.map.getPane('wm'); if (pane) pane.style.opacity = String(st.opacity);
}
const ATTR = '© <a href="https://wikimapia.org" target="_blank" rel="noopener">Wikimapia</a> (CC BY-SA)';

function schedule() { clearTimeout(timer); timer = setTimeout(update, 600); }
function status(msg) { const el = $('#wm-status'); if (el) el.textContent = msg || ''; if (msg) c.toast(msg); }
async function update() {
  if (!st.on || !c.map) return;
  const z = c.map.getZoom();
  if (z < st.minZoom) { group.clearLayers(); objects.clear(); loaded.clear(); return; }
  if (!key()) { status(c.t('wmNoKey')); return; }
  // labels appear / disappear at the chosen zoom: redraw from the phone's cache (no requests)
  if (objects.size && drawnLabels !== (st.labels && z >= st.labelZoom)) { group.clearLayers(); objects.clear(); loaded.clear(); }
  const b = c.map.getBounds().pad(0.1);
  const cells = cellsFor(b.getSouth(), b.getWest(), b.getNorth(), b.getEast(), filter.cats.length ? FILTER_CELL_Z : CELL_Z);
  if (!cells) return;
  // drop what is far away (keeps the phone light)
  const keys = new Set(cells.map(cellKey));
  for (const k of [...loaded]) if (!keys.has(k)) { loaded.delete(k); for (const [id, l] of objects) if (l._wmCell === k) { l.remove(); objects.delete(id); } }
  for (const cell of cells) {
    const k = cellKey(cell);
    if (loaded.has(k) || pending.has(k)) continue;
    pending.add(k);
    try { draw(k, await cellData(cell)); loaded.add(k); }
    catch (e) {
      if (e.wmCode === 1004) { pause(); status(c.t('wmWaitServer').replace('{m}', pauseLeftMin())); }
      else if (e.wmCode === 1000) status(c.t('wmBadKey'));
      else if (e.wmLimit) status(Date.now() < pausedUntil ? c.t('wmWaitServer').replace('{m}', pauseLeftMin()) : c.t('wmWait'));
      else c.dlog('wmErr', { msg: String(e?.message || e).slice(0, 120), code: e.wmCode ?? null });
      pending.delete(k); break;
    }
    pending.delete(k);
  }
  paintCounter();
}
async function cellData(cell) {
  if (!filter.cats.length) return cellPart(cell, null);
  // any of the chosen categories: one cached request set per category, merged
  const all = new Map();
  for (const cat of filter.cats) for (const o of await cellPart(cell, cat)) all.set(o.id, o);
  return [...all.values()];
}
const catKey = cat => encodeURIComponent(cat.id != null ? `#${cat.id}` : cat.name.toLowerCase());
async function cellPart(cell, cat) {
  const k = cellKey(cell), url = cat ? `/__wm/f/${catKey(cat)}/${k}` : `/__wm/${k}`;
  const cache = await caches.open(CACHE);
  const hit = await cache.match(url);
  if (hit) { const j = await hit.json(); if (Date.now() - j.t < KEEP_MS) return j.items; }
  if (Date.now() < pausedUntil) { const e = new Error('paused'); e.wmLimit = true; throw e; }
  const items = new Map();
  for (let page = 1; page <= MAX_PAGES; page++) {
    if (reqTimes().length >= MAX_PER_5MIN) { const e = new Error('limit'); e.wmLimit = true; throw e; }
    noteReq();
    const q = new URLSearchParams({ function: 'box', key: key(), bbox: cellBbox(cell), format: 'json', language: lang(), page: String(page), count: String(PAGE),
      ...(cat ? { category: String(cat.id ?? cat.name) } : {}) });
    const r = await fetch(`${API}?${q}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    for (const o of parseBox(j)) items.set(o.id, o);
    if (page * PAGE >= (+j.found || 0)) break;
  }
  const list = [...items.values()];
  await cache.put(url, new Response(JSON.stringify({ t: Date.now(), items: list })));
  c.dlog('wmCell', { n: list.length, cat: !!cat });
  return list;
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]));
function styleOf() {
  const w = st.weight, dash = { solid: null, dashed: `${w * 3} ${w * 2}`, dotted: `1 ${w * 2}` }[st.dash] ?? null;
  return { color: st.color, weight: w, dashArray: dash, fillColor: st.color, fillOpacity: st.fill, pane: 'wm', pmIgnore: true };
}
function draw(k, items) {
  const showLabels = st.labels && c.map.getZoom() >= st.labelZoom;
  drawnLabels = showLabels;
  for (const o of items) {
    if (objects.has(o.id)) continue;
    if (filter.name && !o.name.toLowerCase().includes(filter.name)) continue;
    const l = o.ring.length >= 3 ? L.polygon(o.ring, styleOf()) : L.circleMarker(o.c, { ...styleOf(), radius: 5, fillOpacity: Math.max(st.fill, 0.6) });
    l._wmCell = k; l._wm = o;
    l.bindPopup(() => popup(o));
    if (showLabels && o.name) l.bindTooltip(`<span style="font-size:${st.fontSize}px;color:${st.fontColor}">${esc(o.name)}</span>`,
      { permanent: true, direction: 'center', className: `shp-lbl ${st.look}`, interactive: false });
    l.addTo(group); objects.set(o.id, l);
  }
}
function popup(o) {
  const ll = o.c ? `${o.c[0].toFixed(6)}, ${o.c[1].toFixed(6)}` : '';
  return `<div class="pt-pop"><div><strong>${esc(o.name)}</strong>${o.lang ? ` <span class="muted small">(${esc(o.lang)})</span>` : ''}</div>`
    + (ll ? `<div class="row"><button class="btn small" data-copy="${ll}">📋 ${c.t('copyCoords')}</button></div>` : '')
    + `<a class="btn small" target="_blank" rel="noopener" href="${esc(o.url)}">${c.t('wmOpen')} ↗</a>`
    + `<div class="muted small">© Wikimapia, CC BY-SA</div></div>`;
}
/** Redraw everything already on the phone with new look settings (no requests). */
function restyle() { group.clearLayers(); objects.clear(); loaded.clear(); const pane = c.map.getPane('wm'); if (pane) pane.style.opacity = String(st.opacity); schedule(); }
function paintCounter() { const el = $('#wm-count'); if (el) el.textContent = c.t('wmCounter').replace('{n}', reqTimes().length).replace('{max}', 100); }

// ---------- settings dialog ----------
export function openSettings() {
  c.closeOverlays();
  $('#wm-key').value = st.key; $('#wm-color').value = st.color; $('#wm-weight').value = String(st.weight); $('#wm-dash').value = st.dash;
  $('#wm-fill').value = String(st.fill); $('#wm-labels').checked = st.labels; $('#wm-lzoom').value = String(st.labelZoom);
  $('#wm-fsize').value = String(st.fontSize); $('#wm-fcolor').value = st.fontColor; $('#wm-look').value = st.look; $('#wm-op').value = String(st.opacity);
  $('#wm-keyinfo').textContent = st.key ? c.t('wmKeyOwn') : cfgKey ? c.t('wmKeyGroup') : c.t('wmNoKey');
  paintCounter(); $('#wm-status').textContent = ''; c.onSettings?.();
  $('#dlg-wm').classList.remove('hidden');
}
function bindDialog() {
  $('#wm-save').onclick = () => {
    Object.assign(st, { key: $('#wm-key').value.trim(), color: $('#wm-color').value, weight: +$('#wm-weight').value, dash: $('#wm-dash').value,
      fill: +$('#wm-fill').value, labels: $('#wm-labels').checked, labelZoom: +$('#wm-lzoom').value, fontSize: +$('#wm-fsize').value,
      fontColor: $('#wm-fcolor').value, look: $('#wm-look').value, opacity: +$('#wm-op').value });
    saveSettings(); restyle(); $('#dlg-wm').classList.add('hidden');
  };
  $('#wm-reset').onclick = () => { const k = st.key, on = st.on; st = { ...DEFAULTS, key: k, on }; saveSettings(); restyle(); openSettings(); };
  $('#wm-clear').onclick = async () => { try { await caches.delete(CACHE); } catch {} restyle(); $('#wm-status').textContent = '✓'; };
  $('#wm-close').onclick = () => $('#dlg-wm').classList.add('hidden');
}
