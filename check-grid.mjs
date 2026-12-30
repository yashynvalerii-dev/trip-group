// Copied from Quest Game tests/grid.test.mjs (map-settings lines removed: Trip Group keeps the grid in its own settings).
// D-105: the Geohash grid on the map — levels by zoom, labels «лист · сектор», looks by the screen theme.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import Geohash from './public/vendor/latlon-geohash/latlon-geohash.js';
import {cellCount, cellDeg, pickLevel, gridIn, cellLabel, cleanGrid, gridStyle, changeGrid, GRID_DEFAULTS, GRID_PRESETS, GRID_LEVELS} from './public/js/grid.js';

test('the vendored library encodes as the standard says', () => {
  assert.equal(Geohash.encode(52.205, 0.119, 7), 'u120fxw');
});

test('cell sizes: GH6 ≈ 1.2 × 0.6 km, GH7 ≈ 150 m, GH8 ≈ 40 × 20 m', () => {
  assert.ok(Math.abs(cellDeg(6).lon * 111320 - 1222) < 5 && Math.abs(cellDeg(6).lat * 111320 - 611) < 5);
  assert.ok(Math.abs(cellDeg(7).lat * 111320 - 153) < 1);
  assert.ok(Math.abs(cellDeg(8).lon * 111320 - 38) < 1 && Math.abs(cellDeg(8).lat * 111320 - 19) < 1);
});

test('the level follows the zoom and never draws too many cells', () => {
  assert.equal(pickLevel(0.2, 52), 8); // close: 40 × 20 m cells are ≥ 64 px
  assert.equal(pickLevel(1, 52), 7);
  assert.equal(pickLevel(8, 52), 6);
  assert.equal(pickLevel(200, 52), 4);
  assert.equal(pickLevel(0.2, 52, {lat: 1, lon: 1}), 4, 'a huge view falls back to fewer cells');
  for (const p of GRID_LEVELS) assert.ok(p !== 5);
});

test('the cells in view: each label is the geohash of its own cell; the sheet lines are found', () => {
  const box = {south: 52.02, west: 13.74, north: 52.03, east: 13.76};
  const g = gridIn(box, 7);
  assert.ok(g.cells.length > 20 && g.cells.length < 200);
  for (const c of g.cells.slice(0, 10)) assert.equal(Geohash.encode(c.lat, c.lon, 7), c.hash);
  assert.deepEqual(cellLabel('u1pf4qh'), {sheet: 'u1pf', sector: '4qh'});
  assert.deepEqual(cellLabel('u1pf'), {sheet: 'u1pf', sector: ''});
});

test('looks: auto follows the theme, a preset is fixed, any change makes it «custom»; bad values fall back', () => {
  const g = cleanGrid({on: true});
  assert.deepEqual(gridStyle(g, 'grey'), {...GRID_PRESETS.night});
  assert.deepEqual(gridStyle(g, 'red'), {...GRID_PRESETS.black});
  const c = changeGrid(g, {width: 3}, 'black');
  assert.equal(c.preset, 'custom'); assert.equal(c.width, 3); assert.equal(c.colour, GRID_PRESETS.black.colour);
  assert.equal(changeGrid(c, {preset: 'contrast'}).colour, GRID_PRESETS.contrast.colour);
  assert.deepEqual(cleanGrid({on: 'yes', colour: 'red', width: 9, preset: 'neon'}), {...GRID_DEFAULTS});
});

// the owner's phone 2026-12-27: grid on in saved settings → the map built before its first view threw
// «Set map center and zoom first» and the map tab broke (two half maps, no tiles)
test('grid layer waits for the map view before drawing', async () => {
  const {createGridLayer} = await import('./public/js/grid.js');
  const handlers = {};
  const added = [];
  const map = {
    _loaded: false, panes: {},
    getPane(n) { return this.panes[n]; }, createPane(n) { this.panes[n] = {style: {}}; },
    on(ev, fn) { for (const e of ev.split(' ')) handlers[e] = fn; },
    getBounds() { throw new Error('Set map center and zoom first.'); },
    getSize: () => ({x: 0, y: 0}),
  };
  const L = {layerGroup: () => ({clearLayers() {}, addTo(m) { added.push(m); return this; }, remove() {}})};
  const grid = createGridLayer(L, map, {});
  assert.doesNotThrow(() => grid.set(true));
  assert.equal(grid.isOn(), true);
  assert.equal(typeof handlers.load, 'function', 'draws once the map gets its view');
});

test('zoomed far out the grid is not drawn (Trip Group fix: the world view froze the page)', () => {
  assert.ok(cellCount({lat: 160, lon: 360}, 4) > 400);
  assert.ok(cellCount({lat: 0.1, lon: 0.2}, 4) <= 4);
});
