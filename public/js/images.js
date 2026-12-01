// Own map pictures with georeference ("JHQ Rheindahlen" scheme etc.). Owner decision 2026-12-01.
// Step 1: on this phone — load a picture, align it (by eye with Leaflet.DistortableImage, by 3+ control points,
// or by typed corner coordinates), show it as a base or overlay layer, offline, export KMZ.
// Step 2: share with the group — parts go to Firestore, the trip-group-maps worker publishes the file on its site,
// every member is asked to download it; re-alignment by the author or organizer reaches everyone (corners only).

import * as kmz from './kmz.js';

const CACHE = 'tg-images';
const KMZ_MIME = 'application/vnd.google-earth.kmz', KML_MIME = 'application/vnd.google-earth.kml+xml';
const isKmz = it => it?.kind === 'kmz';
const REG = 'tg.images';
const MAX_SIDE = 4096;
const $ = s => document.querySelector(s);

// ---------- pure math (tested in check-images.mjs) ----------
function solve(A, b) {   // Gaussian elimination with partial pivoting; A n×n, b n
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
function leastSquares(rows, rhs) {   // minimise |rows·x − rhs|
  const n = rows[0].length, A = Array.from({ length: n }, () => new Array(n).fill(0)), b = new Array(n).fill(0);
  rows.forEach((r, k) => { for (let i = 0; i < n; i++) { b[i] += r[i] * rhs[k]; for (let j = 0; j < n; j++) A[i][j] += r[i] * r[j]; } });
  return solve(A, b);
}
/**
 * pairs: [{ u, v, x, y }] — picture pixel (u, v) → planar map point (x, y).
 * Affine for 3+ pairs; projective ("perspective", photos) for 4+ pairs when persp is set. Returns f(u, v) → [x, y] or null.
 */
export function fitTransform(pairs, persp = false) {
  if (pairs.length < 3 || (persp && pairs.length < 4)) return null;
  // normalise for numerical stability
  const m = k => pairs.reduce((s, p) => s + p[k], 0) / pairs.length;
  const mu = m('u'), mv = m('v'), mx = m('x'), my = m('y');
  const su = Math.max(1, ...pairs.map(p => Math.hypot(p.u - mu, p.v - mv))), sx = Math.max(1e-9, ...pairs.map(p => Math.hypot(p.x - mx, p.y - my)));
  const P = pairs.map(p => ({ u: (p.u - mu) / su, v: (p.v - mv) / su, x: (p.x - mx) / sx, y: (p.y - my) / sx }));
  let g;
  if (!persp) {
    const rows = P.map(p => [p.u, p.v, 1]);
    const a = leastSquares(rows, P.map(p => p.x)), b = leastSquares(rows, P.map(p => p.y));
    if (!a || !b) return null;
    g = (u, v) => [a[0] * u + a[1] * v + a[2], b[0] * u + b[1] * v + b[2]];
  } else {
    const rows = [], rhs = [];
    for (const p of P) {
      rows.push([p.u, p.v, 1, 0, 0, 0, -p.u * p.x, -p.v * p.x]); rhs.push(p.x);
      rows.push([0, 0, 0, p.u, p.v, 1, -p.u * p.y, -p.v * p.y]); rhs.push(p.y);
    }
    const h = leastSquares(rows, rhs); if (!h) return null;
    g = (u, v) => { const w = h[6] * u + h[7] * v + 1; return [(h[0] * u + h[1] * v + h[2]) / w, (h[3] * u + h[4] * v + h[5]) / w]; };
  }
  return (u, v) => { const [x, y] = g((u - mu) / su, (v - mv) / su); return [x * sx + mx, y * sx + my]; };
}
/** Corners NW, NE, SW, SE (image order) of a w×h picture through transform f. */
export const cornersOf = (f, w, h) => [f(0, 0), f(w, 0), f(0, h), f(w, h)];
/** Two typed corners (NW, SE) → four, axis-aligned. Input: [[lat,lng],[lat,lng]]. */
export const boxCorners = (nw, se) => [[nw[0], nw[1]], [nw[0], se[1]], [se[0], nw[1]], [se[0], se[1]]];
const r6 = x => Math.round(x * 1e6) / 1e6;
/** KML GroundOverlay for a picture with 4 corners (NW, NE, SW, SE as [lat, lng]). */
export function groundOverlayKml(name, href, c) {
  const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]));
  const [nw, ne, sw, se] = c.map(p => [r6(p[0]), r6(p[1])]);
  // gx:LatLonQuad: counter-clockwise from the lower-left corner
  const quad = [sw, se, ne, nw].map(p => `${p[1]},${p[0]}`).join(' ');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><name>${esc(name)}</name>`
    + `<GroundOverlay><name>${esc(name)}</name><Icon><href>${esc(href)}</href></Icon><gx:LatLonQuad><coordinates>${quad}</coordinates></gx:LatLonQuad></GroundOverlay>`
    + `</Document></kml>\n`;
}

// ---------- registry & storage on this phone ----------
let c = null;
const shown = {};          // id → layer on the map
const urls = {};           // id → object URL of the picture
let edit = null;           // { id, layer, pairs, ... } while aligning
export function list() { try { return JSON.parse(localStorage.getItem(REG) || '[]'); } catch { return []; } }
/** Pictures shown in this group: own unshared ones, and shared ones of this group only. */
const here = () => list().filter(x => !x.gid || x.gid === c?.group?.id);
function save(l) { try { localStorage.setItem(REG, JSON.stringify(l)); } catch {} }
const get = id => list().find(x => x.id === id);
function put(item) { const l = list().filter(x => x.id !== item.id); l.push(item); save(l); }
async function blobOf(id) {
  if (urls[id]) return urls[id];
  try { const r = await (await caches.open(CACHE)).match(`/tg-img/${id}`); if (!r) return null; urls[id] = URL.createObjectURL(await r.blob()); return urls[id]; }
  catch { return null; }
}
/** Picture file → compressed WebP/JPEG blob (≤ 4096 px side), keeping text readable. */
async function compress(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(bmp, 0, 0, w, h);
  const enc = type => new Promise(res => cv.toBlob(res, type, 0.9));
  let blob = await enc('image/webp');
  if (!blob || blob.type !== 'image/webp') blob = await enc('image/jpeg');
  if (file.size < blob.size && k === 1 && /^image\/(jpeg|png|webp)$/.test(file.type)) blob = file;   // already smaller
  return { blob, w, h };
}

// ---------- layers ----------
export function init(ctx) {
  c = ctx;
  if (!c.map.getPane('imgBase')) { c.map.createPane('imgBase').style.zIndex = 210; c.map.createPane('imgOver').style.zIndex = 370; }
  $('#btn-img-add').onclick = () => $('#img-file').click();
  $('#img-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) addPicture(f); };
  bindDialog(); bindBar(); bindPairs();
  refresh();
}
export const available = () => !!L.distortableImageOverlay;
const ll = p => L.latLng(p[0], p[1]);
/** The library resets the picture to opaque when it initialises its editing part — force our value. */
function forceOpacity(l, op) {
  const set = () => { const el = l.getElement?.(); if (el) el.style.setProperty('opacity', String(op), 'important'); };
  set(); l.once?.('load', set); setTimeout(set, 300); setTimeout(set, 1500);
}
// refresh() is called from several places at once (map open, group maps, settings); run the calls one after another,
// otherwise two calls create two layers for one picture and the untracked one can no longer be switched off.
let refreshChain = Promise.resolve();
export function refresh() { refreshChain = refreshChain.then(doRefresh, doRefresh); return refreshChain; }
async function doRefresh() {
  if (!c?.map || !available()) return;
  const items = here();
  for (const id of Object.keys(shown)) if (!items.some(x => x.id === id && x.on) || edit?.id === id) { shown[id].remove(); delete shown[id]; }
  for (const it of items) {
    if (!it.on || shown[it.id] || edit?.id === it.id) continue;
    if (isKmz(it)) {
      const l = kmz.makeLayer(it, { tileUrl: i => tileUrl(it.id, i), features: await loadFeatures(it.id), opacity: it.opacity ?? 1,
        pane: it.role === 'base' ? 'imgBase' : 'imgOver' });
      l.addTo(c.map); shown[it.id] = l; continue;
    }
    const url = await blobOf(it.id); if (!url) continue;
    const l = L.distortableImageOverlay(url, { corners: it.corners.map(ll), editable: false, suppressToolbar: true, interactive: false,
      opacity: it.opacity ?? 1, pane: it.role === 'base' ? 'imgBase' : 'imgOver' });
    l.addTo(c.map); shown[it.id] = l; forceOpacity(l, it.opacity ?? 1);
  }
}
export function renderList(box) {
  if (!box) return;
  box.innerHTML = '';
  if (!c) return;   // called before the map (and this module) is initialised
  for (const it of here()) {
    const row = document.createElement('div'); row.className = 'row img-row';
    row.innerHTML = `<label class="check grow"><input type="checkbox" ${it.on ? 'checked' : ''}> <span>🖼 ${c.esc(it.name)} <span class="muted small">${c.t(it.role === 'base' ? 'imgBase' : 'imgOver')}</span></span></label>`
      + `<button class="btn small" data-a="set">⚙</button>`;
    row.querySelector('input').onchange = e => { const x = get(it.id); x.on = e.target.checked; put(x); refresh(); };
    row.querySelector('[data-a="set"]').onclick = () => openDialog(it.id);
    box.append(row);
  }
}

// ---------- adding a picture ----------
async function tileUrl(id, i) {
  const k = `${id}/t/${i}`;
  if (urls[k]) return urls[k];
  try { const r = await (await caches.open(CACHE)).match(`/tg-img/${k}`); if (!r) return null; urls[k] = URL.createObjectURL(await r.blob()); return urls[k]; }
  catch { return null; }
}
async function loadFeatures(id) {
  try { const r = await (await caches.open(CACHE)).match(`/tg-img/${id}/geo`); return r ? (await r.json()).features || [] : []; } catch { return []; }
}
async function dropCache(id) {
  try {
    const cache = await caches.open(CACHE);
    for (const req of await cache.keys()) { const p = new URL(req.url).pathname; if (p === `/tg-img/${id}` || p.startsWith(`/tg-img/${id}/`)) await cache.delete(req); }
  } catch {}
  for (const k of Object.keys(urls)) if (k === id || k.startsWith(`${id}/`)) { URL.revokeObjectURL(urls[k]); delete urls[k]; }
}
/** Read a KMZ/KML on the phone and keep it as a layer. extra: fields for a map shared by the group. */
async function importKmz(file, extra = {}) {
  c.toast(c.t('working'));
  try {
    const pkg = await kmz.readPackage(file, async b => (await c.loadZip()).loadAsync(b));
    if (!pkg.rasters.length && !pkg.features.length) throw new Error(c.t('kmzEmpty'));
    const id = extra.id || ('k' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4));
    const cache = await caches.open(CACHE);
    const mime = /\.kml$/i.test(file.name || '') ? KML_MIME : KMZ_MIME;
    await cache.put(`/tg-img/${id}`, new Response(file, { headers: { 'Content-Type': mime } }));
    for (const [i, r] of pkg.rasters.entries()) await cache.put(`/tg-img/${id}/t/${i}`, new Response(r.blob, { headers: { 'Content-Type': r.mime } }));
    if (pkg.features.length) await cache.put(`/tg-img/${id}/geo`, new Response(JSON.stringify({ type: 'FeatureCollection', features: pkg.features })));
    const b = kmz.boundsOf(pkg);
    const corners = b ? [[b[1][0], b[0][1]], [b[1][0], b[1][1]], [b[0][0], b[0][1]], [b[0][0], b[1][1]]] : [[0, 0], [0, 0], [0, 0], [0, 0]];
    put({ id, kind: 'kmz', name: (extra.name || pkg.name || (file.name || 'KMZ').replace(/\.km[lz]$/i, '')).slice(0, 60), size: file.size, mime,
      w: 0, h: 0, corners, rasters: pkg.rasters.map(r => ({ corners: r.corners, lods: r.lods })), nfeat: pkg.features.length, skipped: pkg.skipped,
      role: 'overlay', opacity: pkg.rasters.length ? 0.85 : 1, on: true, t: Date.now(), ...extra, ...(extra.id ? {} : {}) });
    try { await navigator.storage?.persist?.(); } catch {}
    c.dlog('kmzAdd', { kb: Math.round(file.size / 1024), rasters: pkg.rasters.length, feats: pkg.features.length, skipped: pkg.skipped,
      lod: pkg.rasters.some(r => r.lods?.length) });
    c.toast(c.t('kmzDone').replace('{r}', pkg.rasters.length).replace('{f}', pkg.features.length) + (pkg.skipped ? ` · ${c.t('kmzSkipped')} ${pkg.skipped}` : ''));
    c.closeOverlays(); refresh(); c.refreshLayers();
    if (b) c.map.fitBounds(b, { padding: [20, 20] });
    return id;
  } catch (e) { c.toast(`${c.t('kmzFail')}: ${c.errText(e)}`); c.dlog('kmzErr', { msg: String(e?.message || e).slice(0, 200) }); return null; }
}

async function addPicture(file) {
  if (/\.km[lz]$/i.test(file.name || '')) return importKmz(file);
  if (!available()) { c.toast(c.t('imgNoLib')); return; }
  c.toast(c.t('working'));
  try {
    const { blob, w, h } = await compress(file);
    const id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    await (await caches.open(CACHE)).put(`/tg-img/${id}`, new Response(blob, { headers: { 'Content-Type': blob.type } }));
    // initial placement: centred, ~70 % of the view, keeping proportions
    const b = c.map.getBounds(), z = c.map.getZoom();
    const p0 = c.map.project(b.getNorthWest(), z), p1 = c.map.project(b.getSouthEast(), z);
    const vw = p1.x - p0.x, vh = p1.y - p0.y, k = 0.7 * Math.min(vw / w, vh / h);
    const cx = (p0.x + p1.x) / 2, cy = (p0.y + p1.y) / 2, hw = w * k / 2, hh = h * k / 2;
    const un = (x, y) => { const q = c.map.unproject([x, y], z); return [r6(q.lat), r6(q.lng)]; };
    const item = { id, name: file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Map', w, h, size: blob.size, mime: blob.type,
      corners: [un(cx - hw, cy - hh), un(cx + hw, cy - hh), un(cx - hw, cy + hh), un(cx + hw, cy + hh)],
      role: 'overlay', opacity: 0.7, on: true, t: Date.now() };
    put(item);
    try { await navigator.storage?.persist?.(); } catch {}
    c.dlog('imgAdd', { kb: Math.round(blob.size / 1024), origKb: Math.round(file.size / 1024), w, h, type: blob.type });
    c.closeOverlays();
    startAlign(id);
  } catch (e) { c.toast(c.errText(e)); c.dlog('imgErr', { msg: String(e?.message || e).slice(0, 200) }); }
}

// ---------- settings dialog ----------
let dlgId = null;
function openDialog(id) {
  const it = get(id); if (!it) return;
  dlgId = id; c.closeOverlays();
  $('#im-name').value = it.name; $('#im-role').value = it.role; $('#im-op').value = String(it.opacity ?? 1);
  $('#im-opv').textContent = `${Math.round((it.opacity ?? 1) * 100)}%`;
  $('#im-info').textContent = isKmz(it) ? `${it.mime === KML_MIME ? 'KML' : 'KMZ'}: ${c.t('kmzInfo').replace('{r}', it.rasters.length).replace('{f}', it.nfeat || 0)} · ${Math.round(it.size / 1024)} KB`
    : `${it.w}×${it.h} px · ${Math.round(it.size / 1024)} KB`;
  const doc = it.mid ? groupMaps[it.mid] : null, can = canManageMap(it);
  $('#im-share').classList.toggle('hidden', !!it.mid);
  $('#im-gstate').textContent = it.mid ? `👥 ${c.t('imgShared')}: ${c.t('imgSt_' + (doc?.status || 'gone'))}${doc?.authorName ? ` · ${doc.authorName}` : ''}` : '';
  $('#im-align').classList.toggle('hidden', (!!it.mid && !can) || isKmz(it));
  $('#im-name').disabled = !!it.mid && !can;
  $('#dlg-img').classList.remove('hidden');
}
function saveDialog() {
  const it = get(dlgId); if (!it) return;
  const newName = $('#im-name').value.trim().slice(0, 60) || it.name;
  if (it.mid && canManageMap(it) && newName !== it.name) c.cloud.updateMap(it.mid, c.user, { name: newName }).catch(e => c.toast(c.errText(e)));
  it.name = newName; it.role = $('#im-role').value; it.opacity = +$('#im-op').value;
  put(it); shown[it.id]?.remove(); delete shown[it.id]; refresh(); c.refreshLayers();
}
function bindDialog() {
  $('#im-op').oninput = e => { $('#im-opv').textContent = `${Math.round(e.target.value * 100)}%`; if (shown[dlgId]) forceOpacity(shown[dlgId], +e.target.value); };
  $('#im-save').onclick = () => { saveDialog(); $('#dlg-img').classList.add('hidden'); };
  $('#im-align').onclick = () => { saveDialog(); $('#dlg-img').classList.add('hidden'); startAlign(dlgId); };
  $('#im-show').onclick = () => { saveDialog(); $('#dlg-img').classList.add('hidden'); focus(dlgId); };
  $('#im-kmz').onclick = () => exportKmz(dlgId);
  $('#im-share').onclick = () => shareToGroup(dlgId);
  $('#im-del').onclick = async () => {
    const it = get(dlgId);
    if (it?.mid && canManageMap(it) && groupMaps[it.mid]) {
      if (!confirm(c.t('imgDelGroupConfirm'))) return;
      try { await c.cloud.deleteMap(it.mid); } catch (e) { c.toast(c.errText(e)); return; }
    } else if (!confirm(c.t('imgDelConfirm'))) return;
    if (it?.mid) dismiss(it.mid);
    shown[dlgId]?.remove(); delete shown[dlgId];
    save(list().filter(x => x.id !== dlgId));
    await dropCache(dlgId);
    $('#dlg-img').classList.add('hidden'); c.refreshLayers();
  };
}
export function focus(id) {
  const it = get(id); if (!it) return;
  if (!it.on) { it.on = true; put(it); refresh(); }
  c.map.fitBounds(L.latLngBounds(it.corners.map(ll)), { padding: [20, 20] });
}
async function exportKmz(id) {
  const it = get(id); if (!it) return;
  try {
    const r = await (await caches.open(CACHE)).match(`/tg-img/${id}`); if (!r) return;
    if (isKmz(it)) {   // the original file as it was loaded
      const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob());
      a.download = `${it.name.replace(/[^\p{L}\p{N}_-]+/gu, '_')}.${it.mime === KML_MIME ? 'kml' : 'kmz'}`;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); return;
    }
    const ext = it.mime === 'image/webp' ? 'webp' : it.mime === 'image/png' ? 'png' : 'jpg';
    const bytes = new Uint8Array(await r.arrayBuffer());
    const zip = await c.makeZip({ 'doc.kml': groundOverlayKml(it.name, `files/map.${ext}`, it.corners), [`files/map.${ext}`]: bytes });
    const a = document.createElement('a'); a.href = URL.createObjectURL(zip); a.download = `${it.name.replace(/[^\p{L}\p{N}_-]+/gu, '_')}.kmz`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    c.dlog('imgKmz', { kb: Math.round(bytes.length / 1024) });
  } catch (e) { c.toast(c.errText(e)); }
}

// ---------- aligning ----------
async function startAlign(id) {
  const it = get(id); if (!it || !available()) return;
  stopAlign(false);
  const url = await blobOf(id); if (!url) return;
  edit = { id, pairs: [], persp: false };
  shown[id]?.remove(); delete shown[id];
  edit.layer = L.distortableImageOverlay(url, { corners: it.corners.map(ll), editable: true, selected: true, suppressToolbar: true,
    mode: 'drag', opacity: Math.min(0.7, it.opacity ?? 0.7), pane: 'imgOver' }).addTo(c.map);
  forceOpacity(edit.layer, Math.min(0.7, it.opacity ?? 0.7));
  $('#img-bar').classList.remove('hidden');
  $('#ib-op').value = String(Math.min(0.7, it.opacity ?? 0.7));
  paintBar('drag');
  c.dlog('imgAlign', {});
}
function setMode(m) { try { edit?.layer?.editing?.setMode(m); } catch {} paintBar(m); }
function paintBar(m) {
  document.querySelectorAll('#img-bar [data-im]').forEach(b => b.classList.toggle('active', b.dataset.im === m));
  $('#ib-info').textContent = c.t('imgMode_' + m);
}
function stopAlign(saveIt) {
  if (!edit) return;
  if (saveIt) {
    const it = get(edit.id);
    if (it) {
      it.corners = edit.layer.getCorners().map(p => [r6(p.lat), r6(p.lng)]); it.on = true; put(it); c.dlog('imgAligned', { pairs: edit.pairs.length });
      if (it.mid && canManageMap(it)) c.cloud.updateMap(it.mid, c.user, { corners: it.corners }).catch(e => c.toast(c.errText(e)));
    }
  }
  try { edit.layer.editing?.disable(); } catch {}
  edit.layer.remove(); edit = null;
  $('#img-bar').classList.add('hidden'); $('#img-pairs').classList.add('hidden');
  refresh();
}
function bindBar() {
  document.querySelectorAll('#img-bar [data-im]').forEach(b => b.onclick = () => setMode(b.dataset.im));
  $('#ib-op').oninput = e => { if (edit?.layer) forceOpacity(edit.layer, +e.target.value); };
  $('#ib-done').onclick = () => stopAlign(true);
  $('#ib-cancel').onclick = () => stopAlign(false);
  $('#ib-pairs').onclick = () => { renderPairs(); $('#img-pairs').classList.remove('hidden'); };
  $('#ib-corners').onclick = openCorners;
  $('#ic-ok').onclick = applyCorners;
  $('#ic-cancel').onclick = () => $('#dlg-imgc').classList.add('hidden');
}

// typed corners
function openCorners() {
  const cs = edit?.layer?.getCorners(); if (!cs) return;
  const f = p => `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`;
  $('#ic-nw').value = f(cs[0]); $('#ic-ne').value = ''; $('#ic-sw').value = ''; $('#ic-se').value = f(cs[3]); $('#ic-msg').textContent = '';
  $('#dlg-imgc').classList.remove('hidden');
}
function applyCorners() {
  const p = id => { const v = $(id).value.trim(); if (!v) return null; try { const r = c.parseCoords(v); return [r.lat, r.lng]; } catch { return 'bad'; } };
  const nw = p('#ic-nw'), ne = p('#ic-ne'), sw = p('#ic-sw'), se = p('#ic-se');
  if ([nw, ne, sw, se].includes('bad') || !nw || !se) { $('#ic-msg').textContent = c.t('imgCornersBad'); return; }
  const cs = ne && sw ? [nw, ne, sw, se] : boxCorners(nw, se);
  edit.layer.setCorners(cs.map(ll));
  $('#dlg-imgc').classList.add('hidden');
  c.map.fitBounds(L.latLngBounds(cs.map(ll)), { padding: [20, 20] });
}

// control points: tap a place on the picture, then the same place on the map
let viewer = null, viewerImg = null;
function renderPairs() {
  const t = c.t, ul = $('#ip-list'); ul.innerHTML = '';
  edit.pairs.forEach((p, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="grow small">${i + 1}. 🖼 ${Math.round(p.u)}, ${Math.round(p.v)} → 🗺 ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}${p.err != null ? ` · ±${Math.round(p.err)} m` : ''}</span><button class="btn small">✕</button>`;
    li.querySelector('button').onclick = () => { edit.pairs.splice(i, 1); renderPairs(); };
    ul.append(li);
  });
  const n = edit.pairs.length;
  $('#ip-calc').disabled = n < 3 || (edit.persp && n < 4);
  $('#ip-hint').textContent = n < 3 ? t('imgPairsNeed').replace('{n}', 3 - n) : t('imgPairsReady');
  $('#ip-persp').checked = edit.persp;
}
function bindPairs() {
  $('#ip-add').onclick = () => openViewer();
  $('#ip-close').onclick = () => $('#img-pairs').classList.add('hidden');
  $('#ip-persp').onchange = e => { edit.persp = e.target.checked; renderPairs(); };
  $('#ip-calc').onclick = calcPairs;
  $('#iv-ok').onclick = () => {
    const ctr = viewer.getCenter(), it = get(edit.id);
    const u = ctr.lng, v = it.h - ctr.lat;   // CRS.Simple: lat grows up
    $('#img-viewer').classList.add('hidden');
    if (u < 0 || v < 0 || u > it.w || v > it.h) { c.toast(c.t('imgOutside')); $('#img-pairs').classList.remove('hidden'); return; }
    $('#img-pairs').classList.add('hidden');
    c.startPick(p => {
      if (p) edit.pairs.push({ u, v, lat: p.lat, lng: p.lng });
      renderPairs(); $('#img-pairs').classList.remove('hidden');
    });
  };
  $('#iv-cancel').onclick = () => $('#img-viewer').classList.add('hidden');
}
async function openViewer() {
  const it = get(edit.id), url = await blobOf(edit.id);
  $('#img-viewer').classList.remove('hidden');
  if (!viewer) viewer = L.map('iv-map', { crs: L.CRS.Simple, minZoom: -5, maxZoom: 4, zoomSnap: 0.25, attributionControl: false, boxCollector: false, pmIgnore: true });
  viewerImg?.remove();
  const bounds = [[0, 0], [it.h, it.w]];
  viewerImg = L.imageOverlay(url, bounds).addTo(viewer);
  viewer.invalidateSize();
  const last = edit.pairs.at(-1);
  if (last) viewer.setView([it.h - last.v, last.u], viewer.getZoom()); else viewer.fitBounds(bounds);
}
function calcPairs() {
  const it = get(edit.id), z = 18, map = c.map;
  const P = edit.pairs.map(p => { const q = map.project([p.lat, p.lng], z); return { u: p.u, v: p.v, x: q.x, y: q.y, p }; });
  const f = fitTransform(P, edit.persp);
  if (!f) { c.toast(c.t('imgFitFail')); return; }
  for (const q of P) { const [x, y] = f(q.u, q.v); q.p.err = map.distance(map.unproject([x, y], z), [q.p.lat, q.p.lng]); }
  const cs = cornersOf(f, it.w, it.h).map(([x, y]) => map.unproject([x, y], z));
  edit.layer.setCorners(cs);
  renderPairs();
  const rms = Math.sqrt(P.reduce((s, q) => s + q.p.err ** 2, 0) / P.length);
  $('#ip-hint').textContent = `${c.t('imgFitDone')} ±${Math.round(rms)} m`;
  c.dlog('imgFit', { n: P.length, persp: edit.persp, rms: Math.round(rms) });
}
export const isBusy = () => !!edit;

// ---------- sharing with the group (step 2) ----------
let groupMaps = {};            // map id → Firestore doc of the current group
const DISMISS = 'tg.maps.dismissed';
const dismissed = () => { try { return new Set(JSON.parse(localStorage.getItem(DISMISS) || '[]')); } catch { return new Set(); } };
function dismiss(mid) { const d = dismissed(); d.add(mid); try { localStorage.setItem(DISMISS, JSON.stringify([...d])); } catch {} }
function canManageMap(it) {
  const d = it.mid ? groupMaps[it.mid] : null;
  if (!it.mid) return true;
  if (!d) return !!it.mine;
  return d.authorUid === c.user.uid || c.group?.organizerUid === c.user.uid;
}
const unflat = a => [[a[0], a[1]], [a[2], a[3]], [a[4], a[5]], [a[6], a[7]]];
let asking = false;
/** Called with the group's map documents (live). */
export async function setGroupMaps(listDocs) {
  groupMaps = Object.fromEntries(listDocs.map(d => [d.id, d]));
  if (!c) return;
  let dirty = false;
  const items = list();
  for (const it of items.filter(x => x.mid && x.gid === c.group?.id)) {
    const d = groupMaps[it.mid];
    if (!d) {   // removed from the group
      if (it.mine) { delete it.mid; delete it.gid; put(it); }
      else { await removeLocal(it.id); }
      dirty = true; continue;
    }
    const corners = unflat(d.corners || []);
    if (d.status === 'ready' && ((!isKmz(it) && JSON.stringify(corners) !== JSON.stringify(it.corners)) || d.name !== it.name) && edit?.id !== it.id) {
      if (!isKmz(it)) it.corners = corners;
      it.name = d.name; put(it); shown[it.id]?.remove(); delete shown[it.id]; dirty = true;
    }
  }
  if (dirty) { refresh(); c.refreshLayers(); }
  // ready maps this phone does not have yet → ask once each
  const have = new Set(list().map(x => x.mid).filter(Boolean)), skip = dismissed();
  const fresh = listDocs.filter(d => d.status === 'ready' && d.url && !have.has(d.id) && !skip.has(d.id));
  if (asking || !fresh.length) return;
  asking = true;
  try {
    for (const d of fresh) {
      const mb = (d.size / 1048576).toFixed(1);
      if (confirm(c.t('imgAsk').replace('{name}', d.name).replace('{size}', `${mb} MB`).replace('{who}', d.authorName || ''))) await download(d);
      else dismiss(d.id);
    }
  } finally { asking = false; }
}
async function download(d) {
  try {
    c.toast(`${c.t('downloading')}: ${d.name}`);
    const r = await fetch(d.url, { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const blob = await r.blob();
    const id = 'g' + d.id;
    if (d.mime === KMZ_MIME || d.mime === KML_MIME) {
      const f = new File([blob], `${d.name}.${d.mime === KML_MIME ? 'kml' : 'kmz'}`, { type: d.mime });
      if (await importKmz(f, { id, mid: d.id, gid: d.gid, name: d.name, mine: d.authorUid === c.user.uid })) c.dlog('mapGet', { kb: Math.round(blob.size / 1024), kmz: true });
      return;
    }
    await (await caches.open(CACHE)).put(`/tg-img/${id}`, new Response(blob, { headers: { 'Content-Type': d.mime } }));
    put({ id, mid: d.id, gid: d.gid, name: d.name, w: d.w, h: d.h, size: blob.size, mime: d.mime, corners: unflat(d.corners),
      role: 'overlay', opacity: 0.7, on: true, t: Date.now(), mine: d.authorUid === c.user.uid });
    try { await navigator.storage?.persist?.(); } catch {}
    c.dlog('mapGet', { kb: Math.round(blob.size / 1024) });
    refresh(); c.refreshLayers(); c.toast(`✓ ${d.name}`);
  } catch (e) { c.toast(`${c.t('downloadFailed')}: ${c.errText(e)}`); c.dlog('mapGetErr', { msg: String(e?.message || e).slice(0, 200) }); }
}
async function removeLocal(id) {
  shown[id]?.remove(); delete shown[id];
  save(list().filter(x => x.id !== id));
  await dropCache(id);
}
async function shareToGroup(id) {
  const it = get(id); if (!it || it.mid || !c.group) return;
  if (!confirm(c.t('imgShareConfirm').replace('{size}', `${(it.size / 1048576).toFixed(1)} MB`))) return;
  const btn = $('#im-share'); btn.disabled = true;
  try {
    const r = await (await caches.open(CACHE)).match(`/tg-img/${id}`); if (!r) throw new Error('no picture');
    const bytes = new Uint8Array(await r.arrayBuffer());
    const mid = await c.cloud.shareMap(c.group.id, c.user, { name: it.name, corners: it.corners, w: it.w, h: it.h, mime: it.mime, authorName: c.myName() }, bytes,
      (n, total) => { $('#im-gstate').textContent = `👥 ${c.t('imgUploading')} ${n}/${total}`; });
    it.mid = mid; it.gid = c.group.id; it.mine = true; put(it);
    $('#im-share').classList.add('hidden');
    $('#im-gstate').textContent = `👥 ${c.t('imgShared')}: ${c.t('imgSt_requested')}`;
    c.dlog('mapShare', { kb: Math.round(bytes.length / 1024) });
    c.toast(c.t('imgSharedToast'));
  } catch (e) { c.toast(c.errText(e)); $('#im-gstate').textContent = ''; c.dlog('cloudErr', { where: 'mapShare', code: e?.code || null }); }
  finally { btn.disabled = false; }
}
