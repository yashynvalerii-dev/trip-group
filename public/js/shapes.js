// Shapes drawn on the map with Leaflet-Geoman (free, MIT): lines, polygons, rectangles, circles, circle markers,
// text and markers. Stored in Firestore groups/{gid}/shapes, visible to the whole group; author or organizer edits.
// Geoman runs in opt-in mode: only shapes the user may manage get editing handles; everything else is ignored.
// Owner decisions 2026-11-30 (step 1: drawing, editing, styles; step 2: labels, measurements, manager, KML).

export const KINDS = ['line', 'polygon', 'rect', 'circle', 'cmarker', 'text', 'marker'];
const GM = { line: 'Line', polygon: 'Polygon', rect: 'Rectangle', circle: 'Circle', cmarker: 'CircleMarker', text: 'Text', marker: 'Marker' };
const FROM_GM = Object.fromEntries(Object.entries(GM).map(([k, v]) => [v, k]));
export const MAX_VERTICES = 20000;
const DASH = { solid: null, dashed: w => `${w * 3} ${w * 2}`, dotted: w => `1 ${w * 2}` };

// ---------- pure helpers (tested in check-shapes.mjs) ----------
const r6 = x => Math.round(x * 1e6) / 1e6;
/** Round every [lng, lat] pair of a GeoJSON coordinates array (any nesting). */
export function roundCoords(a) { return typeof a[0] === 'number' ? [r6(a[0]), r6(a[1])] : a.map(roundCoords); }
/** GeoJSON [lng, lat] (any nesting) → Leaflet [lat, lng]. */
export function toLatLngs(a) { return typeof a[0] === 'number' ? [a[1], a[0]] : a.map(toLatLngs); }
export function countVertices(a) { return typeof a[0] === 'number' ? 1 : a.reduce((n, x) => n + countVertices(x), 0); }
/** Geometry for storage: JSON string, or null when empty / too large. */
export function packGeometry(g) {
  if (!g || !g.coordinates) return null;
  const n = countVertices(g.coordinates);
  if (n < 2 || n > MAX_VERTICES) return null;
  return JSON.stringify({ type: g.type, coordinates: roundCoords(g.coordinates) });
}
export function normStyle(s = {}) {
  const w = [2, 3, 4, 6, 8].includes(s.weight) ? s.weight : 4;
  return { color: /^#[0-9a-f]{6}$/.test(s.color || '') ? s.color : '#e53935', weight: w,
    dash: ['solid', 'dashed', 'dotted'].includes(s.dash) ? s.dash : 'solid',
    fill: [0, 0.1, 0.2, 0.35, 0.5].includes(s.fill) ? s.fill : 0.2 };
}
export function pathOptions(st) {
  const s = normStyle(st);
  return { color: s.color, weight: s.weight, dashArray: DASH[s.dash] ? DASH[s.dash](s.weight) : null,
    fillColor: s.color, fillOpacity: s.fill, opacity: 1 };
}

// ---------- module state ----------
let c = null;                 // ctx from app.js
let shapes = {};              // id → doc
const layers = {};            // id → Leaflet layer
let group = null;             // L.layerGroup holding the rendered shapes
let style = null;             // current drawing style
let drawing = null;           // kind being drawn
let editing = null;           // { id, mode: 'vertex'|'drag'|'rotate'|'cut' }
const styleKey = () => 'tg.shapeStyle';
const $ = s => document.querySelector(s);

export function init(ctx) {
  c = ctx;
  try { style = normStyle(JSON.parse(localStorage.getItem(styleKey()) || '{}')); } catch { style = normStyle(); }
  if (!c.map.pm) return;  // Geoman missing (CDN unreachable on first start) → shapes are view-only
  c.map.createPane('tgShapes').style.zIndex = 390;
  group = L.layerGroup().addTo(c.map);
  try { c.map.pm.setLang(c.lang() === 'ru' ? 'ru' : 'en'); } catch {}
  c.map.pm.setGlobalOptions({ snappable: true, snapDistance: 20, allowSelfIntersection: true, layerGroup: group,
    markerStyle: { pmIgnore: false }, panes: { layerPane: 'tgShapes', vertexPane: 'markerPane', markerPane: 'markerPane' } });
  c.map.on('pm:create', onCreate);
  c.map.on('pm:cut', onCut);
  c.map.on('popupopen', onPopup);
  bindBar();
}
export const available = () => !!c?.map?.pm;

export function setShapes(list) { shapes = Object.fromEntries(list.map(s => [s.id, s])); render(); }
export function list() { return Object.values(shapes); }
export function clear() { for (const id of Object.keys(layers)) dropLayer(id); group?.clearLayers(); shapes = {}; stopAll(); }
export const get = id => shapes[id];

// ---------- hidden shapes (per device, per group) ----------
const hiddenKey = () => `tg.hiddenShapes.${c.group?.id}`;
function hiddenSet() { try { return new Set(JSON.parse(localStorage.getItem(hiddenKey()) || '[]')); } catch { return new Set(); } }
export function isHidden(id) { return hiddenSet().has(id); }
export function toggleHidden(id) {
  const s = hiddenSet(); s.has(id) ? s.delete(id) : s.add(id);
  try { localStorage.setItem(hiddenKey(), JSON.stringify([...s])); } catch {}
  render();
}
export async function del(id, ask = true) {
  const s = shapes[id]; if (!s || !c.canManage(s)) return;
  if (ask && !confirm(c.t('shpDelConfirm'))) return;
  try { await c.cloud.deleteShape(c.group.id, id); c.dlog('shapeDel', { kind: s.kind }); } catch (e) { c.toast(c.errText(e)); }
}
export const icon = k => ({ line: '╱', polygon: '⬠', rect: '▭', circle: '◯', cmarker: '●', text: 'T', marker: '📍' }[k] || '');

/** Remove the layer of a shape (and its wide invisible tap line) from the map — always the one we really hold. */
function dropLayer(id) {
  const l = layers[id]; if (!l) return;
  l._tgHit?.remove(); l.remove(); delete layers[id];
}

// ---------- rendering ----------
function makeLayer(s, manage) {
  const ign = { pmIgnore: !manage };
  const po = { ...pathOptions(s.style), ...ign, pane: 'tgShapes' };
  try {
    if (s.kind === 'circle') return L.circle(s.c, { ...po, radius: s.r });
    if (s.kind === 'cmarker') return L.circleMarker(s.c, { ...po, radius: s.r || 10 });
    if (s.kind === 'marker') return L.marker(s.c, ign);
    if (s.kind === 'text') {
      const st = normStyle(s.style);
      return L.marker(s.c, { ...ign, icon: L.divIcon({ className: 'shp-text-ic', iconSize: null,
        html: `<div class="shp-text" style="color:${st.color}">${c.esc(s.text || '')}</div>` }) });
    }
    const g = JSON.parse(s.geo);
    const ll = toLatLngs(g.coordinates);
    if (s.kind === 'line') return L.polyline(ll, po);
    return L.polygon(g.type === 'Polygon' ? ll : ll, po);
  } catch { return null; }
}
export function render() {
  if (!group && c?.map) group = L.layerGroup().addTo(c.map);
  if (!group) return;
  const hidden = hiddenSet();
  for (const id of Object.keys(layers)) if ((!shapes[id] || hidden.has(id)) && editing?.id !== id) dropLayer(id);
  for (const s of Object.values(shapes)) {
    if (editing?.id === s.id || hidden.has(s.id)) continue;   // keep the layer the user is editing
    const key = JSON.stringify([s.geo, s.c, s.r, s.text, s.style, c.canManage(s)]);
    if (layers[s.id]?._tgKey === key) continue;
    dropLayer(s.id);
    const l = makeLayer(s, c.canManage(s));
    if (!l) continue;
    l._tgId = s.id; l._tgKey = key;
    const pop = () => popupHtml(shapes[s.id] || s);
    l.bindPopup(pop);
    l.addTo(group);
    // Thin lines are hard to hit with a finger: a wide invisible twin catches the tap.
    if (l instanceof L.Polyline) {
      const hit = (l instanceof L.Polygon ? L.polygon : L.polyline)(l.getLatLngs(),
        { pmIgnore: true, pane: 'tgShapes', weight: 24, opacity: 0, fill: false, interactive: true });
      hit.on('click', e => { L.DomEvent.stop(e); l.openPopup(e.latlng); });
      hit.addTo(group); l._tgHit = hit;
    }
    layers[s.id] = l;
  }
  // Safety net: any shape layer that is not the one we hold (left behind by an edit) goes away.
  group.eachLayer(l => { if (l._tgId && layers[l._tgId] !== l && editing?.id !== l._tgId) { l._tgHit?.remove(); l.remove(); } });
}
function popupHtml(s) {
  const t = c.t, esc = c.esc;
  const can = c.canManage(s) && available();
  let h = `<div class="pt-pop"><div><strong>${icon(s.kind)} ${t('shape_' + s.kind)}</strong></div>`;
  if (s.kind === 'text' && s.text) h += `<div class="txt">${esc(s.text)}</div>`;
  h += `<div class="muted small">${esc(s.authorName)} · ${c.dateTime(s.t)}</div>`;
  if (can) {
    const b = (a, label) => `<button class="btn small" data-sa="${a}" data-sid="${esc(s.id)}">${label}</button>`;
    h += '<div class="row wrap">';
    if (['line', 'polygon', 'rect', 'circle', 'cmarker'].includes(s.kind)) h += b('vertex', `✏️ ${t('shpEdit')}`);
    h += b('drag', `✋ ${t('shpMove')}`);
    if (['line', 'polygon', 'rect'].includes(s.kind)) h += b('rotate', `⟳ ${t('shpRotate')}`);
    if (s.kind === 'text') h += b('text', `📝 ${t('shpText')}`);
    if (s.kind !== 'marker') h += b('style', `🎨 ${t('shpStyle')}`);
    h += `<button class="btn small danger" data-sa="del" data-sid="${esc(s.id)}">🗑 ${t('deletePoint')}</button></div>`;
  }
  return h + '</div>';
}
function onPopup(e) {
  const el = e.popup.getElement(); if (!el) return;
  el.querySelectorAll('[data-sa]').forEach(btn => btn.onclick = () => {
    c.map.closePopup(); action(btn.dataset.sa, btn.dataset.sid);
  });
}
export function focus(id) {
  const l = layers[id]; if (!l) return;
  if (l.getBounds) c.map.fitBounds(l.getBounds(), { padding: [50, 50], maxZoom: 18 }); else c.map.setView(l.getLatLng(), Math.max(c.map.getZoom(), 16));
  l.openPopup?.();
}

// ---------- layer → stored fields ----------
function fieldsOf(kind, layer) {
  if (kind === 'circle' || kind === 'cmarker') { const p = layer.getLatLng(); return { c: [r6(p.lat), r6(p.lng)], r: Math.round(layer.getRadius() * 10) / 10 }; }
  if (kind === 'text' || kind === 'marker') { const p = layer.getLatLng(); return { c: [r6(p.lat), r6(p.lng)] }; }
  const geo = packGeometry(layer.toGeoJSON().geometry);
  return geo ? { geo } : null;
}

// ---------- drawing ----------
function startDraw(kind) {
  if (!available()) { c.toast(c.t('shpNoLib')); return; }
  if (c.isBusy?.()) { c.toast(c.t('recBusy')); return; }
  stopAll();
  drawing = kind;
  const po = pathOptions(style);
  c.map.pm.enableDraw(GM[kind], { snappable: true, continueDrawing: false, pathOptions: { ...po, pane: 'tgShapes' },
    templineStyle: { color: style.color, weight: style.weight }, hintlineStyle: { color: style.color, dashArray: '4 6' },
    markerStyle: { pmIgnore: false }, textOptions: { focusAfterDraw: false, removeIfEmpty: false } });
  paintBar();
  c.dlog('shapeDraw', { kind });
}
async function onCreate(e) {
  const kind = FROM_GM[e.shape]; const layer = e.layer;
  layer.remove();
  if (!kind || !drawing) return;
  drawing = null; paintBar();
  let f = fieldsOf(kind, layer);
  if (kind === 'text') {
    const text = (prompt(c.t('shpTextAsk')) || '').trim().slice(0, 200);
    if (!text) return;
    f = { ...f, text };
  }
  if (!f) { c.toast(c.t('shpTooBig')); return; }
  try {
    const r = await c.cloud.addShape(c.group.id, c.user, { kind, authorName: c.myName(), style, ...f });
    if (r === 'queued') c.toast(c.t('savedQueued'));
    c.dlog('shapeAdd', { kind, n: f.geo ? countVertices(JSON.parse(f.geo).coordinates) : 1, bytes: (f.geo || '').length });
  } catch (err) { c.toast(c.errText(err)); c.dlog('cloudErr', { where: 'shapeAdd', code: err?.code || null }); }
}
function startCut() {
  if (!available()) return;
  stopAll();
  editing = { id: null, mode: 'cut' };
  c.map.pm.enableGlobalCutMode({ allowSelfIntersection: false });
  paintBar();
}
async function onCut(e) {
  const id = e.originalLayer?._tgId; const s = shapes[id];
  e.layer?.remove();   // re-rendered from the cloud
  if (layers[id] === e.originalLayer) { e.originalLayer._tgHit?.remove(); delete layers[id]; }
  if (!s || !c.canManage(s)) return;
  const g = e.layer?.toGeoJSON?.().geometry;
  const geo = packGeometry(g);
  try {
    if (!geo) await c.cloud.deleteShape(c.group.id, id);
    else await c.cloud.updateShape(c.group.id, c.user, id, { geo });
    c.dlog('shapeCut', { kind: s.kind, empty: !geo });
  } catch (err) { c.toast(c.errText(err)); }
  render();
}

// ---------- editing an existing shape ----------
async function action(a, id) {
  const s = shapes[id]; if (!s || !c.canManage(s)) return;
  if (a === 'del') { await del(id); return; }
  if (a === 'text') {
    const text = (prompt(c.t('shpTextAsk'), s.text || '') || '').trim().slice(0, 200);
    if (!text || text === s.text) return;
    try { await c.cloud.updateShape(c.group.id, c.user, id, { text }); } catch (e) { c.toast(c.errText(e)); }
    return;
  }
  if (a === 'style') { stopAll(); editing = { id, mode: 'style', style: normStyle(s.style) }; showBar(); paintBar(); return; }
  stopAll();
  const l = layers[id]; if (!l?.pm) return;
  l._tgHit?.remove(); l._tgHit = null;   // the tap twin would stay at the old place while editing
  editing = { id, mode: a };
  if (a === 'vertex') l.pm.enable({ snappable: true, allowSelfIntersection: true });
  else if (a === 'drag') l.pm.enableLayerDrag ? l.pm.enableLayerDrag() : l.pm.enable();
  else if (a === 'rotate') l.pm.enableRotate();
  showBar(); paintBar();
  c.dlog('shapeEdit', { kind: s.kind, mode: a });
}
function disableLayer(l) {
  try { l?.pm?.disable?.(); } catch {}
  try { l?.pm?.disableLayerDrag?.(); } catch {}
  try { l?.pm?.disableRotate?.(); } catch {}
}
async function finishEdit(save) {
  const ed = editing; if (!ed) return;
  if (ed.mode === 'cut') { c.map.pm.disableGlobalCutMode(); editing = null; paintBar(); return; }
  const s = shapes[ed.id]; const l = layers[ed.id];
  disableLayer(l);
  const f = save && s && ed.mode !== 'style' ? fieldsOf(s.kind, l) : null;   // read before anything re-renders
  // Drop the edited layer first: the cloud write below re-renders at once (local cache) and must not find it.
  if (l) { l._tgHit?.remove(); l.remove(); if (layers[ed.id] === l) delete layers[ed.id]; }
  editing = null;
  if (save && s) {
    try {
      if (ed.mode === 'style') await c.cloud.updateShape(c.group.id, c.user, ed.id, { style: ed.style });
      else {
        if (!f) c.toast(c.t('shpTooBig'));
        else await c.cloud.updateShape(c.group.id, c.user, ed.id, f);
      }
    } catch (e) { c.toast(c.errText(e)); }
  }
  render(); paintBar();
}
function stopAll() {
  if (!c?.map?.pm) return;
  try { c.map.pm.disableDraw(); } catch {}
  try { c.map.pm.disableGlobalCutMode(); } catch {}
  drawing = null;
  if (editing && editing.mode !== 'cut' && editing.mode !== 'style') { disableLayer(layers[editing.id]); const id = editing.id; editing = null; dropLayer(id); }
  if (editing?.mode === 'style') { const id = editing.id; editing = null; dropLayer(id); }   // undo the live style preview
  editing = null;
  render();
}
export const isBusy = () => !!(drawing || editing);

// ---------- bottom bar ----------
export function open() { if (!available()) { c.toast(c.t('shpNoLib')); return; } c.closeOverlays(); showBar(); paintBar(); }
function showBar() { $('#shape-bar').classList.remove('hidden'); }
function hideBar() { stopAll(); $('#shape-bar').classList.add('hidden'); }
function curStyle() { return editing?.mode === 'style' ? editing.style : style; }
function setStyle(patch) {
  if (editing?.mode === 'style') { editing.style = normStyle({ ...editing.style, ...patch }); const l = layers[editing.id]; l?.setStyle?.(pathOptions(editing.style)); }
  else { style = normStyle({ ...style, ...patch }); try { localStorage.setItem(styleKey(), JSON.stringify(style)); } catch {} }
  paintBar();
}
function bindBar() {
  const bar = $('#shape-bar');
  bar.querySelectorAll('[data-sk]').forEach(b => b.onclick = () => startDraw(b.dataset.sk));
  $('#sb-cut').onclick = startCut;
  $('#sb-undo').onclick = () => { try { c.map.pm.Draw[GM[drawing]]?._removeLastVertex?.(); } catch {} };
  $('#sb-finish').onclick = () => {
    if (drawing) { try { c.map.pm.Draw[GM[drawing]]._finishShape(); } catch {} }
    else finishEdit(true);
  };
  $('#sb-cancel').onclick = () => { if (drawing || editing) { if (editing) finishEdit(false); else stopAll(); paintBar(); } else hideBar(); };
  $('#sb-close').onclick = hideBar;
  const sw = $('#sb-colors'); sw.innerHTML = '';
  for (const col of c.PALETTE) {
    const b = document.createElement('button'); b.className = 'sw'; b.style.background = col; b.dataset.c = col;
    b.onclick = () => setStyle({ color: col }); sw.append(b);
  }
  $('#sb-weight').onchange = e => setStyle({ weight: +e.target.value });
  $('#sb-dash').onchange = e => setStyle({ dash: e.target.value });
  $('#sb-fill').onchange = e => setStyle({ fill: +e.target.value });
}
function paintBar() {
  const t = c.t, s = curStyle();
  const busy = !!(drawing || editing);
  $('#sb-tools').classList.toggle('hidden', busy);
  $('#sb-active').classList.toggle('hidden', !busy);
  const multi = drawing === 'line' || drawing === 'polygon';
  $('#sb-undo').classList.toggle('hidden', !multi);
  $('#sb-finish').classList.toggle('hidden', !(multi || (editing && editing.mode !== 'cut')));
  $('#sb-info').textContent = drawing ? t('shpHint_' + drawing)
    : editing ? t('shpMode_' + editing.mode) : t('shpPick');
  $('#sb-style').classList.toggle('hidden', !!editing && editing.mode !== 'style');
  [...$('#sb-colors').children].forEach(b => b.classList.toggle('active', b.dataset.c === s.color));
  $('#sb-weight').value = String(s.weight); $('#sb-dash').value = s.dash; $('#sb-fill').value = String(s.fill);
}
