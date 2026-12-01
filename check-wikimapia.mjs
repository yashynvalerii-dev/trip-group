import assert from 'node:assert/strict';
const { cellsFor, cellBbox, splitLang, parseBox, recent, lon2x, lat2y } = await import('./public/js/wikimapia.js');
// JHQ area at zoom 15 → a handful of cells, bbox order lon_min,lat_min,lon_max,lat_max
const cells = cellsFor(51.165, 6.291, 51.183, 6.343);
assert.ok(cells && cells.length >= 4 && cells.length <= 24, String(cells?.length));
const [w, s, e, n] = cellBbox(cells[0]).split(',').map(Number);
assert.ok(w < e && s < n && Math.abs(w - 6.29) < 0.02 && Math.abs(n - 51.18) < 0.02);
assert.equal(cellsFor(50, 5, 52, 8), null, 'wide view → no requests');
assert.equal(lon2x(0, 1), 1); assert.equal(lat2y(0, 1), 1);
assert.deepEqual(splitLang('Hauptquartier (de)'), { name: 'Hauptquartier', lang: 'de' });
assert.deepEqual(splitLang('Former JHQ Rhinedahlen'), { name: 'Former JHQ Rhinedahlen', lang: null });
const items = parseBox({ found: '2', folder: [
  { id: '5545654', name: 'Ehemal. JHQ Rheindahlen (de)', url: 'https://wikimapia.org/5545654/', location: { lat: 51.17, lon: 6.32 },
    polygon: [{ x: 6.31, y: 51.16 }, { x: 6.33, y: 51.16 }, { x: 6.33, y: 51.18 }] },
  { id: '1', name: 'Point only', location: { lat: 51.1, lon: 6.3 } }] });
assert.equal(items.length, 2);
assert.deepEqual(items[0].ring[0], [51.16, 6.31]); assert.equal(items[0].lang, 'de'); assert.equal(items[0].name, 'Ehemal. JHQ Rheindahlen');
assert.equal(items[1].ring.length, 0); assert.deepEqual(items[1].c, [51.1, 6.3]);
assert.throws(() => parseBox({ debug: { code: 1004, message: 'Key limit has been reached' } }), e => e.wmCode === 1004);
assert.deepEqual(recent([0, 100000, 400000], 450000), [400000]);
console.log('check-wikimapia OK');
