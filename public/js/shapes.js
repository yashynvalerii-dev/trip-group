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
// ---------- measurements & labels ----------
const R = 6371008.8, rad = d => d * Math.PI / 180;
function hav(a, b) {   // [lng, lat] pairs → metres
  const dφ = rad(b[1] - a[1]), dλ = rad(b[0] - a[0]);
  const h = Math.sin(dφ / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dλ / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function lineLength(coords) {   // LineString or MultiLineString coordinates
  if (typeof coords[0][0] !== 'number') return coords.reduce((n, l) => n + lineLength(l), 0);
  let m = 0; for (let i = 1; i < coords.length; i++) m += hav(coords[i - 1], coords[i]); return m;
}
function ringArea(ring) {   // spherical excess, m²
  let s = 0;
  for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; s += rad(b[0] - a[0]) * (2 + Math.sin(rad(a[1])) + Math.sin(rad(b[1]))); }
  return Math.abs(s * R * R / 2);
}
export function polygonArea(g) {   // Polygon / MultiPolygon geometry; holes subtract
  const poly = rings => rings.reduce((n, r, i) => n + (i ? -1 : 1) * ringArea(r), 0);
  return g.type === 'MultiPolygon' ? g.coordinates.reduce((n, p) => n + poly(p), 0) : poly(g.coordinates);
}
export const fmtLen = m => m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`;
export const fmtArea = a => a < 10000 ? `${Math.round(a)} m²` : a < 1e6 ? `${(a / 10000).toFixed(2)} ha` : `${(a / 1e6).toFixed(2)} km²`;
/** Size text of a stored shape: length / area + perimeter / radius + area. */
export function measureText(s) {
  try {
    if (s.kind === 'circle') return `r ${fmtLen(s.r)} · ${fmtArea(Math.PI * s.r * s.r)}`;
    if (s.kind === 'line') return fmtLen(lineLength(JSON.parse(s.geo).coordinates));
    if (s.kind === 'polygon' || s.kind === 'rect') {
      const g = JSON.parse(s.geo);
      const per = lineLength(g.type === 'MultiPolygon' ? g.coordinates.map(p => p[0]) : [g.coordinates[0]]);
      return `${fmtArea(polygonArea(g))} · ${fmtLen(per)}`;
    }
  } catch {}
  return '';
}
export const SIZES = [10, 12, 14, 16, 20, 24, 28];   // older entries; any whole 1–28 px is allowed now
export const clampSize = v => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(28, Math.max(1, n)) : 14; };
export function normLabel(l = {}, color = '#212121') {
  l = l || {};
  return { text: String(l.text || '').slice(0, 60), size: Number.isInteger(l.size) && l.size >= 1 && l.size <= 28 ? l.size : 14,
    color: /^#[0-9a-f]{6}$/.test(l.color || '') ? l.color : color,
    side: ['above', 'on', 'below'].includes(l.side) ? l.side : 'above', repeat: !!l.repeat, flip: !!l.flip,
    pos: ['center', 'above', 'below', 'right', 'left'].includes(l.pos) ? l.pos : 'center',
    look: ['halo', 'box'].includes(l.look) ? l.look : null,   // null → default of the shape kind
    rot: Number.isFinite(l.rot) ? Math.max(-180, Math.min(180, Math.round(l.rot))) : 0 };
}
/** Visible label text: own label and/or the size (when the author switched sizes on). */
export function labelText(s) {
  const own = s.kind === 'text' ? '' : normLabel(s.label).text;
  return [own, s.measure ? measureText(s) : ''].filter(Boolean).join(' · ');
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
let style = null;             // style of the tool in use (draft until a shape is created)
let styles = {};              // tool → last successfully used style (this user, this phone)
let textLabel = null;         // last label look of the Text tool (size, colour, background, rotation)
let curKind = 'line';         // tool whose style the style row shows
let drawing = null;           // kind being drawn
let editing = null;           // { id, mode: 'vertex'|'drag'|'rotate'|'cut' }
const styleKey = () => `tg.shapeStyles.${c.user?.uid || 'anon'}`;
function loadStyles() {
  let o = {};
  try { o = JSON.parse(localStorage.getItem(styleKey()) || '{}'); } catch {}
  let legacy = null; try { legacy = JSON.parse(localStorage.getItem('tg.shapeStyle') || 'null'); } catch {}
  styles = {}; for (const k of KINDS) styles[k] = normStyle(o.styles?.[k] || legacy || {});
  textLabel = o.textLabel ? normLabel(o.textLabel) : null;
  curKind = KINDS.includes(o.cur) ? o.cur : 'line';
  style = { ...styles[curKind] };
}
function saveStyles() { try { localStorage.setItem(styleKey(), JSON.stringify({ styles, textLabel, cur: curKind })); } catch {} }
/** Remember the style a shape was really made / restyled with. */
function rememberStyle(kind, st) { styles[kind] = normStyle(st); saveStyles(); }
const $ = s => document.querySelector(s);

export function init(ctx) {
  c = ctx;
  loadStyles();
  if (!c.map.pm) return;  // Geoman missing (CDN unreachable on first start) → shapes are view-only
  c.map.createPane('tgShapes').style.zIndex = 390;
  group = L.layerGroup().addTo(c.map);
  try { c.map.pm.setLang(c.lang() === 'ru' ? 'ru' : 'en'); } catch {}
  c.map.pm.setGlobalOptions({ snappable: true, snapDistance: 20, allowSelfIntersection: true, layerGroup: group,
    markerStyle: { pmIgnore: false }, panes: { layerPane: 'tgShapes', vertexPane: 'markerPane', markerPane: 'markerPane' } });
  c.map.on('pm:create', onCreate);
  // While drawing, existing markers (points, text, icons) must not catch the tap: Leaflet markers do not pass clicks on
  // to the map, so when the new point snapped onto one, the click went to that marker and nothing was created.
  // Snapping still works (it uses the cursor position); only the click passes through.
  c.map.on('pm:drawstart', () => c.map.getContainer().classList.add('tg-drawing'));
  c.map.on('pm:drawend', () => c.map.getContainer().classList.remove('tg-drawing'));
  c.map.on('pm:cut', onCut);
  c.map.on('popupopen', onPopup);
  bindBar(); bindLabelDialog();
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
  render(); c.afterHide?.();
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
/** Icon & label size factor from the settings slider (this phone only). */
const K = () => { const k = +c?.scale?.(); return Number.isFinite(k) && k > 0 ? k : 1; };
const px = v => Math.round(v * K() * 10) / 10;
function makeLayer(s, manage) {
  const ign = { pmIgnore: !manage };
  const po = { ...pathOptions(s.style), ...ign, pane: 'tgShapes' };
  try {
    if (s.kind === 'circle') return L.circle(s.c, { ...po, radius: s.r });
    if (s.kind === 'cmarker') return L.circleMarker(s.c, { ...po, radius: px(s.r || 10) });
    if (s.kind === 'marker') return L.marker(s.c, ign);
    if (s.kind === 'text') {
      const st = normStyle(s.style), lb = normLabel(s.label, st.color);
      return L.marker(s.c, { ...ign, icon: L.divIcon({ className: 'shp-text-ic', iconSize: null,
        html: `<div class="shp-text ${lb.look || 'halo'}" style="color:${lb.color};font-size:${px(lb.size)}px;transform:translate(-50%,-50%) rotate(${lb.rot}deg)">${c.esc(s.text || '')}</div>` }) });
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
  const off = s => hidden.has(s.id) || !!c.folderHides?.(s);
  for (const id of Object.keys(layers)) if ((!shapes[id] || off(shapes[id])) && editing?.id !== id) dropLayer(id);
  for (const s of Object.values(shapes)) {
    if (editing?.id === s.id || off(s)) continue;   // keep the layer the user is editing
    const key = JSON.stringify([s.geo, s.c, s.r, s.text, s.style, s.label, s.measure, c.canManage(s), K()]);
    if (layers[s.id]?._tgKey === key) continue;
    dropLayer(s.id);
    const l = makeLayer(s, c.canManage(s));
    if (!l) continue;
    l._tgId = s.id; l._tgKey = key;
    applyLabel(l, s);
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
function applyLabel(l, s) {
  const txt = labelText(s); if (!txt || s.kind === 'text') return;
  const st = normStyle(s.style), lb = normLabel(s.label);
  const look = lb.look || (s.kind === 'line' ? 'halo' : 'box');
  const sz = px(lb.size);
  if (s.kind === 'line' && l.setText) {
    const dy = { above: -Math.round(st.weight / 2 + 4), on: Math.round(sz * 0.35), below: Math.round(st.weight / 2 + sz) }[lb.side];
    l.setText(lb.repeat ? txt + '\u00a0'.repeat(8) : txt, { repeat: lb.repeat, center: !lb.repeat, offset: dy, orientation: lb.flip ? 'flip' : 0,
      attributes: { fill: lb.color, 'font-size': sz, 'font-weight': 700, stroke: '#fff', 'stroke-width': look === 'box' ? sz * 0.7 : 3,
        'stroke-linejoin': 'round', 'paint-order': 'stroke', 'pointer-events': 'none' } });
    return;
  }
  let direction = 'center', offset = [0, { center: 0, above: -sz * 1.6, below: sz * 1.6 }[lb.pos] || 0];
  if (s.kind === 'marker') {
    // Default Leaflet pin: 25×41, tip at the point, tooltip anchor (16, −28) — offsets put the text right next to the pin.
    [direction, offset] = { above: ['top', [-16, -15]], below: ['bottom', [-16, 30]], right: ['right', [-1, 0]], left: ['left', [-30, 0]] }[lb.pos === 'center' ? 'above' : lb.pos] || ['top', [-16, -15]];
  }
  l.bindTooltip(`<span style="color:${lb.color};font-size:${sz}px">${c.esc(txt)}</span>`,
    { permanent: true, direction, offset, className: `shp-lbl ${look}`, interactive: false });
}
function popupHtml(s) {
  const t = c.t, esc = c.esc;
  const can = c.canManage(s) && available();
  let h = `<div class="pt-pop"><div><strong>${icon(s.kind)} ${t('shape_' + s.kind)}</strong></div>`;
  if (s.kind === 'text' && s.text) h += `<div class="txt">${esc(s.text)}</div>`;
  const own = normLabel(s.label).text;
  if (own && s.kind !== 'text') h += `<div class="txt"><b>${esc(own)}</b></div>`;
  const ms = measureText(s); if (ms) h += `<div class="small">📏 ${esc(ms)}</div>`;
  h += `<div class="muted small">${esc(s.authorName)} · ${c.dateTime(s.t)}</div>` + (c.folderLine?.(s) || '') + `<div class="row">${c.cmButton?.('shapes', s.id) || ''}</div>`;
  const ctr = centerOf(s);
  if (ctr) {
    const ll = `${ctr[0].toFixed(6)}, ${ctr[1].toFixed(6)}`;
    h += `<div class="row wrap"><button class="btn small" data-copy="${ll}">📋 ${t('copyCoords')}</button>`
      + (['circle', 'cmarker', 'text', 'marker'].includes(s.kind) ? `<button class="btn small" data-addr="${ctr[0].toFixed(6)},${ctr[1].toFixed(6)}">🏠 ${t('address')}</button><button class="btn small" data-wh="${ctr[0].toFixed(6)},${ctr[1].toFixed(6)}">ℹ️</button>` : '')
      + `<a class="btn small" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${ctr[0].toFixed(6)},${ctr[1].toFixed(6)}">🗺 Google Maps</a>`
      + (c.isOrganizer?.() ? `<button class="btn small" data-sa="area" data-sid="${esc(s.id)}">📥 ${t('areaAround')}</button>` : '') + `</div>`;
  }
  if (can) {
    const b = (a, label) => `<button class="btn small" data-sa="${a}" data-sid="${esc(s.id)}">${label}</button>`;
    h += '<div class="row wrap">';
    if (['line', 'polygon', 'rect', 'circle', 'cmarker'].includes(s.kind)) h += b('vertex', `✏️ ${t('shpEdit')}`);
    h += b('drag', `✋ ${t('shpMove')}`);
    if (['line', 'polygon', 'rect'].includes(s.kind)) h += b('rotate', `⟳ ${t('shpRotate')}`);
    h += b('label', `🏷 ${t(s.kind === 'text' ? 'shpText' : 'shpLabel')}`);
    if (s.kind !== 'marker') h += b('style', `🎨 ${t('shpStyle')}`);
    h += `<button class="btn small danger" data-sa="del" data-sid="${esc(s.id)}">🗑 ${t('deletePoint')}</button></div>`;
  }
  return h + '</div>';
}
/** One point for coordinates, Google Maps and an area order: the anchor of point shapes, the centre of the others. */
export function centerOf(s) {
  if (s.c && ['circle', 'cmarker', 'text', 'marker'].includes(s.kind)) return [s.c[0], s.c[1]];
  const l = layers[s.id];
  try { if (l?.getCenter && l._map) { const p = l.getCenter(); return [p.lat, p.lng]; } } catch {}
  try {
    const pts = []; const w = a => (typeof a[0] === 'number' ? pts.push(a) : a.forEach(w)); w(JSON.parse(s.geo).coordinates);
    const lat = pts.map(p => p[1]), lng = pts.map(p => p[0]);
    return [(Math.min(...lat) + Math.max(...lat)) / 2, (Math.min(...lng) + Math.max(...lng)) / 2];
  } catch { return null; }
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
  if (kind !== curKind) { curKind = kind; style = { ...styles[kind] }; saveStyles(); }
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
    if (textLabel) { const { text: _t, ...lb } = textLabel; f.label = lb; }   // the Text tool's last look
  }
  if (!f) { c.toast(c.t('shpTooBig')); return; }
  try {
    const used = { ...style };
    const r = await c.cloud.addShape(c.group.id, c.user, { kind, authorName: c.myName(), style: used, ...f });
    rememberStyle(kind, used);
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
  const s = shapes[id]; if (!s) return;
  if (a === 'area') { const p = centerOf(s); if (p) c.startAreaOrder({ id: '', lat: p[0], lng: p[1], emoji: icon(s.kind), name: normLabel(s.label).text || s.text || c.t('shape_' + s.kind) }); return; }
  if (!c.canManage(s)) return;
  if (a === 'del') { await del(id); return; }
  if (a === 'label') { openLabel(id); return; }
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
      if (ed.mode === 'style') { await c.cloud.updateShape(c.group.id, c.user, ed.id, { style: ed.style }); rememberStyle(s.kind, ed.style); }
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
const MINI = 'tg.shapeBarMini';
function setMini(on) { $('#shape-bar').classList.toggle('mini', on); try { localStorage.setItem(MINI, on ? '1' : ''); } catch {} }
function hideBar() { stopAll(); $('#shape-bar').classList.add('hidden'); }
function curStyle() { return editing?.mode === 'style' ? editing.style : style; }
function setStyle(patch) {
  if (editing?.mode === 'style') { editing.style = normStyle({ ...editing.style, ...patch }); const l = layers[editing.id]; l?.setStyle?.(pathOptions(editing.style)); }
  else style = normStyle({ ...style, ...patch });   // draft: kept for the tool once a shape is made with it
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
  $('#sb-collapse').onclick = () => setMini(true);
  $('#sbm-open').onclick = () => setMini(false);
  $('#sbm-undo').onclick = () => $('#sb-undo').click();
  $('#sbm-finish').onclick = () => $('#sb-finish').click();
  $('#sbm-cancel').onclick = () => $('#sb-cancel').click();
  try { setMini(localStorage.getItem(MINI) === '1'); } catch {}
  // While an object's card is open, drawing panels step aside; they come back when it closes.
  c.map.on('popupopen', () => document.querySelectorAll('#shape-bar, #img-bar').forEach(b => b.classList.add('away')));
  c.map.on('popupclose', () => document.querySelectorAll('#shape-bar, #img-bar').forEach(b => b.classList.remove('away')));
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
    : editing ? t('shpMode_' + editing.mode) : `${t('shpPick')} · ${t('shpStyleFor')}: ${t('shape_' + curKind)}`;
  $('#sbm-undo').classList.toggle('hidden', !multi);
  $('#sbm-finish').classList.toggle('hidden', !(multi || (editing && editing.mode !== 'cut')));
  $('#sbm-info').textContent = drawing ? `${icon(drawing)} ${t('shape_' + drawing)}` : editing ? t('shpStyle') : t('shapes');
  $('#sb-style').classList.toggle('hidden', !!editing && editing.mode !== 'style');
  [...$('#sb-colors').children].forEach(b => b.classList.toggle('active', b.dataset.c === s.color));
  $('#sb-weight').value = String(s.weight); $('#sb-dash').value = s.dash; $('#sb-fill').value = String(s.fill);
}

// ---------- label dialog ----------
let labelId = null, labelDraft = null;
function openLabel(id) {
  const s = shapes[id]; if (!s) return;
  labelId = id; labelDraft = normLabel(s.label, s.kind === 'text' ? normStyle(s.style).color : '#212121');
  const t = c.t, isLine = s.kind === 'line', isText = s.kind === 'text';
  $('#sl-title').textContent = t(isText ? 'shpText' : 'shpLabel');
  $('#sl-text').value = isText ? (s.text || '') : labelDraft.text;
  $('#sl-text').maxLength = isText ? 200 : 60;
  $('#sl-size').value = String(labelDraft.size); paintSize();
  $('#sl-line').classList.toggle('hidden', !isLine);
  $('#sl-area').classList.toggle('hidden', isLine || isText);
  $('#sl-rotrow').classList.toggle('hidden', !isText);
  $('#sl-mrow').classList.toggle('hidden', !['line', 'polygon', 'rect', 'circle'].includes(s.kind));
  $('#sl-side').value = labelDraft.side; $('#sl-repeat').checked = labelDraft.repeat; $('#sl-flip').checked = labelDraft.flip;
  const posOpts = s.kind === 'marker' ? ['above', 'below', 'right', 'left'] : ['center', 'above', 'below'];
  $('#sl-pos').innerHTML = posOpts.map(v => `<option value="${v}">${t({ center: 'lblCenter', above: 'lblAbove', below: 'lblBelow', right: 'lblRight', left: 'lblLeft' }[v])}</option>`).join('');
  $('#sl-pos').value = posOpts.includes(labelDraft.pos) ? labelDraft.pos : posOpts[0];
  $('#sl-look').value = labelDraft.look || (isLine || isText ? 'halo' : 'box'); $('#sl-rot').value = String(labelDraft.rot); $('#sl-rotv').textContent = `${labelDraft.rot}°`;
  $('#sl-measure').checked = !!s.measure; $('#sl-mval').textContent = measureText(s);
  const sw = $('#sl-colors'); sw.innerHTML = '';
  for (const col of ['#212121', '#ffffff', ...c.PALETTE.filter(x => x !== '#212121')]) {
    const b = document.createElement('button'); b.className = 'sw'; b.style.background = col; b.dataset.c = col;
    b.onclick = () => { labelDraft.color = col; paintLabelColors(); }; sw.append(b);
  }
  paintLabelColors();
  $('#sl-msg').textContent = '';
  $('#dlg-shape').classList.remove('hidden');
}
function paintLabelColors() { [...$('#sl-colors').children].forEach(b => b.classList.toggle('active', b.dataset.c === labelDraft.color)); if ($('#sl-prev')) paintSize(); }
async function saveLabel() {
  const s = shapes[labelId]; if (!s) return;
  const text = $('#sl-text').value.trim();
  const label = normLabel({ ...labelDraft, text: s.kind === 'text' ? '' : text, size: clampSize($('#sl-size').value), side: $('#sl-side').value,
    repeat: $('#sl-repeat').checked, flip: $('#sl-flip').checked, pos: $('#sl-pos').value, rot: +$('#sl-rot').value, look: $('#sl-look').value });
  delete label.text; if (s.kind !== 'text') label.text = text.slice(0, 60);
  const patch = { label, measure: $('#sl-measure').checked };
  if (s.kind === 'text') { if (!text) { $('#sl-msg').textContent = c.t('shpTextAsk'); return; } patch.text = text.slice(0, 200); }
  try {
    await c.cloud.updateShape(c.group.id, c.user, labelId, patch);
    if (s.kind === 'text') { textLabel = normLabel(label); saveStyles(); }
    c.dlog('shapeLabel', { kind: s.kind, len: text.length, measure: patch.measure, repeat: label.repeat });
    $('#dlg-shape').classList.add('hidden');
  } catch (e) { $('#sl-msg').textContent = c.errText(e); }
}
function paintSize() {
  const v = clampSize($('#sl-size').value);
  const pv = $('#sl-prev'); pv.style.fontSize = `${v}px`; pv.style.color = labelDraft?.color || '#212121';
  $('#sl-size').classList.toggle('bad', String(v) !== String($('#sl-size').value).trim());
}
export function bindLabelDialog() {
  $('#sl-minus').onclick = () => { $('#sl-size').value = String(clampSize(+$('#sl-size').value - 1)); paintSize(); };
  $('#sl-plus').onclick = () => { $('#sl-size').value = String(clampSize(+$('#sl-size').value + 1)); paintSize(); };
  $('#sl-size').oninput = paintSize;
  $('#sl-size').onchange = () => { $('#sl-size').value = String(clampSize($('#sl-size').value)); paintSize(); };
  $('#sl-save').onclick = saveLabel;
  $('#sl-cancel').onclick = () => $('#dlg-shape').classList.add('hidden');
  $('#sl-rot').oninput = e => { $('#sl-rotv').textContent = `${e.target.value}°`; };
}
