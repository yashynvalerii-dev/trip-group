// Taken from Quest Game public/player/grid.js (owner 2026-12-29: "as in Quest Game, with settings"); changes: the pane name,
// and no drawing when zoomed so far out that even the sheets are too many (it froze the page; reported to Quest Game).
// The Geohash grid on the map (owner 2026-12-27, D-105): the open Geohash standard (Gustavo Niemeyer), the same cells
// and the same reading as STALKER GPS — «лист u1pf · сектор 4qh»: the sheet is the first 4 characters (GH4), the
// sector the rest (2 — GH6 ≈ 1.2 × 0.6 km, 3 — GH7 ≈ 150 × 150 m, 4 — GH8 ≈ 40 × 20 m). Like the grid overlays of
// hiking and military maps (UTM / MGRS): the cells follow the zoom, the style follows the screen theme unless the
// player picks his own. Codes — latlon-geohash (Chris Veness, MIT, vendor/latlon-geohash). Pure parts are tested
// (tests/grid.test.mjs); the Leaflet layer draws only what is in view.
import Geohash from '../vendor/latlon-geohash/latlon-geohash.js';

export const GRID_LEVELS = Object.freeze([4, 6, 7, 8]); // GH5 is skipped: sheet → 2-character sector, as in STALKER GPS
export const SHEET = 4;
export const GRID_PRESETS = Object.freeze({
  day: Object.freeze({colour: '#1c3d5a', width: 1, opacity: 0.55, font: 12, label: '#1c3d5a'}),
  night: Object.freeze({colour: '#a9bccf', width: 1, opacity: 0.5, font: 12, label: '#e3e9ef'}),
  black: Object.freeze({colour: '#6f7f6f', width: 1, opacity: 0.45, font: 12, label: '#b9c5b9'}),
  contrast: Object.freeze({colour: '#e8590c', width: 2, opacity: 0.85, font: 14, label: '#e8590c'}),
});
export const GRID_PRESET_IDS = Object.freeze(['auto', ...Object.keys(GRID_PRESETS), 'custom']);
export const GRID_COLOURS = Object.freeze(['#1c3d5a', '#a9bccf', '#6f7f6f', '#e8590c', '#2f9e44', '#c2255c', '#ffffff', '#14231c']);
export const GRID_WIDTHS = Object.freeze([1, 2, 3]);
export const GRID_OPACITIES = Object.freeze([0.3, 0.5, 0.8]);
export const GRID_FONTS = Object.freeze([10, 12, 14, 16]);
export const GRID_DEFAULTS = Object.freeze({on: false, preset: 'auto', ...GRID_PRESETS.day});
const MIN_CELL_PX = 64; // a cell smaller than this on the screen is too small to read
const MAX_CELLS = 400; // never more lines and labels than this in view

/** The grid settings of the phone, checked. */
export function cleanGrid(s) {
  const o = s && typeof s === 'object' ? s : {};
  const g = {...GRID_DEFAULTS};
  if (typeof o.on === 'boolean') g.on = o.on;
  if (GRID_PRESET_IDS.includes(o.preset)) g.preset = o.preset;
  if (GRID_COLOURS.includes(o.colour)) g.colour = o.colour;
  if (GRID_COLOURS.includes(o.label)) g.label = o.label;
  if (GRID_WIDTHS.includes(o.width)) g.width = o.width;
  if (GRID_OPACITIES.includes(o.opacity)) g.opacity = o.opacity;
  if (GRID_FONTS.includes(o.font)) g.font = o.font;
  return g;
}

/** The look in use: «auto» follows the screen theme (day / grey night / black / red night), a preset is fixed,
 *  «custom» is the player's own colours and sizes. */
export function gridStyle(grid, theme = 'day') {
  if (grid.preset === 'custom') return {colour: grid.colour, width: grid.width, opacity: grid.opacity, font: grid.font, label: grid.label};
  if (grid.preset !== 'auto') return {...GRID_PRESETS[grid.preset]};
  return {...GRID_PRESETS[theme === 'grey' ? 'night' : theme === 'black' || theme === 'red' ? 'black' : 'day']};
}

/** A change from the menu: picking a preset takes its values; changing one value makes the look «custom». */
export function changeGrid(grid, patch, theme = 'day') {
  if (patch.preset) return {...grid, ...(patch.preset === 'custom' ? {} : gridStyle({preset: patch.preset}, theme)), preset: patch.preset};
  const look = ['colour', 'width', 'opacity', 'font', 'label'].some(k => k in patch);
  return look ? {...grid, ...gridStyle(grid, theme), ...patch, preset: 'custom'} : {...grid, ...patch};
}

/** Cell size in degrees at a precision (5 bits a character, longitude takes the odd bit). */
export function cellDeg(precision) {
  const bits = 5 * precision;
  return {lat: 180 / 2 ** Math.floor(bits / 2), lon: 360 / 2 ** Math.ceil(bits / 2)};
}

/** The finest level whose cells are at least MIN_CELL_PX on the screen and few enough to draw. */
export function pickLevel(metersPerPixel, lat, spanDeg = null) {
  const kx = 111320 * Math.cos(lat * Math.PI / 180);
  for (const p of [...GRID_LEVELS].reverse()) {
    const d = cellDeg(p);
    const px = Math.min(d.lat * 111320, d.lon * kx) / metersPerPixel;
    const count = spanDeg ? Math.ceil(spanDeg.lat / d.lat + 1) * Math.ceil(spanDeg.lon / d.lon + 1) : 0;
    if (px >= MIN_CELL_PX && count <= MAX_CELLS) return p;
  }
  return SHEET;
}

/** How many cells a view of spanDeg {lat, lon} holds at a precision. Pure. */
export function cellCount(spanDeg, precision) {
  const d = cellDeg(precision);
  return Math.ceil(spanDeg.lat / d.lat + 1) * Math.ceil(spanDeg.lon / d.lon + 1);
}

/** The label of a cell: «лист u1pf» for a sheet; «лист u1pf · сектор 4qh» as two lines {sheet, sector}. */
export function cellLabel(hash) {
  return hash.length <= SHEET ? {sheet: hash, sector: ''} : {sheet: hash.slice(0, SHEET), sector: hash.slice(SHEET)};
}

/** The cells in a bounding box {south, west, north, east} at a precision → {lines: {lat: [], lon: []}, cells: [{hash, lat, lon}]}. */
export function gridIn(box, precision) {
  const d = cellDeg(precision);
  const lat0 = Math.floor((box.south + 90) / d.lat) * d.lat - 90, lon0 = Math.floor((box.west + 180) / d.lon) * d.lon - 180;
  const lat = [], lon = [], cells = [];
  for (let y = lat0; y <= box.north + 1e-12; y += d.lat) lat.push(y);
  for (let x = lon0; x <= box.east + 1e-12; x += d.lon) lon.push(x);
  for (const y of lat) for (const x of lon) {
    const cy = y + d.lat / 2, cx = x + d.lon / 2;
    if (cy < -90 || cy > 90) continue;
    cells.push({hash: Geohash.encode(cy, ((cx + 540) % 360) - 180, precision), lat: cy, lon: cx});
  }
  return {lines: {lat, lon}, cells, sheetLat: precision > SHEET ? lat.filter(v => isMultiple(v + 90, cellDeg(SHEET).lat)) : [],
    sheetLon: precision > SHEET ? lon.filter(v => isMultiple(v + 180, cellDeg(SHEET).lon)) : []};
}
const isMultiple = (v, step) => Math.abs(v / step - Math.round(v / step)) < 1e-9;

/** The Leaflet layer: redraws the cells in view on every move; style(): the look in use. */
export function createGridLayer(L, map, {style = () => GRID_PRESETS.day, pane = 'tgGrid'} = {}) {
  if (!map.getPane(pane)) { map.createPane(pane); map.getPane(pane).style.zIndex = 350; map.getPane(pane).style.pointerEvents = 'none'; }
  const group = L.layerGroup();
  let on = false;
  function draw() {
    group.clearLayers();
    // Leaflet has no bounds before the first setView («Set map center and zoom first»): wait for its 'load'
    if (!on || !map._loaded) return;
    const size0 = map.getSize();
    if (!size0.x || !size0.y) return;
    const b = map.getBounds(), s = style();
    const box = {south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast()};
    const c = map.getCenter(), size = map.getSize();
    const mpp = map.distance(map.containerPointToLatLng([0, size.y / 2]), map.containerPointToLatLng([size.x, size.y / 2])) / size.x;
    const span = {lat: box.north - box.south, lon: box.east - box.west};
    const level = pickLevel(mpp, c.lat, span);
    // Trip Group fix 2026-12-30: zoomed far out even the sheets are too many (the whole world ≈ a million cells) —
    // the page froze building them. Like UTM / MGRS overlays, the grid is simply not drawn there.
    if (cellCount(span, level) > MAX_CELLS) return;
    const g = gridIn(box, level);
    const line = (pts, w) => L.polyline(pts, {pane, color: s.colour, weight: w, opacity: s.opacity, interactive: false}).addTo(group);
    for (const y of g.lines.lat) line([[y, box.west - 1], [y, box.east + 1]], s.width);
    for (const x of g.lines.lon) line([[box.south - 1, x], [box.north + 1, x]], s.width);
    for (const y of g.sheetLat) line([[y, box.west - 1], [y, box.east + 1]], s.width + 2);
    for (const x of g.sheetLon) line([[box.south - 1, x], [box.north + 1, x]], s.width + 2);
    for (const cell of g.cells) {
      const {sheet, sector} = cellLabel(cell.hash);
      const html = `<span class="qg-gh" style="color:${s.label};font-size:${s.font}px">${sector ? `<small>${sheet}</small><b>${sector}</b>` : `<b>${sheet}</b>`}</span>`;
      L.marker([cell.lat, cell.lon], {pane, interactive: false, keyboard: false,
        icon: L.divIcon({className: 'qg-gh-icon', html, iconSize: null})}).addTo(group);
    }
  }
  map.on('load moveend zoomend resize', draw);
  return {
    set(v) { on = Boolean(v); if (on) group.addTo(map); else group.remove(); draw(); },
    redraw: draw,
    isOn: () => on,
  };
}
