import assert from 'node:assert/strict';
const { buildQuery, parseAnswer, CATS } = await import('./public/js/poi.js');
let q = buildQuery({ cat: 'supermarket', name: '', lat: 52.2, lng: 14.1, radius: 0 });
assert.match(q, /is_in\(52\.200000,14\.100000\)->\.all;/); assert.match(q, /nwr\[shop=supermarket\]\(area\.a\);/); assert.match(q, /out center tags 300;/);
q = buildQuery({ cat: 'water', name: 'Quelle', lat: 52.2, lng: 14.1, radius: 2000 });
assert.ok(!q.includes('is_in')); assert.equal((q.match(/around:2000/g) || []).length, 3); assert.match(q, /\[natural=spring\]\["name"~"Quelle",i\]/);
q = buildQuery({ cat: '', name: 'Re"we.*', lat: 1, lng: 2, radius: 500 });
assert.match(q, /nwr\["name"~"Re we",i\]\(around:500/);
assert.equal(buildQuery({ cat: '', name: '', lat: 1, lng: 2, radius: 0 }), '');
const a = parseAnswer({ elements: [{ type: 'area', id: 1, tags: { admin_level: '8', name: 'Gemeinde' } }, { type: 'area', id: 2, tags: { admin_level: '9', name: 'Dorf' } },
  { type: 'node', id: 5, lat: 1, lon: 2, tags: { name: 'Edeka' } }, { type: 'way', id: 6, center: { lat: 3, lon: 4 }, tags: {} }, { type: 'way', id: 7, tags: {} }] });
assert.equal(a.area, 'Dorf'); assert.equal(a.hasArea, true); assert.deepEqual(a.items.map(i => i.id), ['node/5', 'way/6']);
assert.equal(parseAnswer({}).hasArea, false);
assert.equal(Object.keys(CATS).length, 14);
console.log('check-poi OK');
{
  const { overpassError } = await import('./public/js/poi.js');
  const page = '<?xml version="1.0" encoding="UTF-8"?><html><body><p><strong style="color:#FF0000">Error</strong>: line 3: parse error: Unknown type "x" </p></body></html>';
  assert.equal(overpassError(page, 400), 'line 3: parse error: Unknown type "x"');
  assert.equal(overpassError('', 429), 'HTTP 429');
  console.log('check-poi errors OK');
}
{
  const { boxAround, PHRASES, CATS } = await import('./public/js/poi.js');
  const [w, s, e, n] = boxAround(52, 14, 2000);
  assert.ok(Math.abs((n - s) * 111320 - 4000) < 1); assert.ok(w < 14 && e > 14);
  assert.deepEqual(Object.keys(PHRASES).sort(), Object.keys(CATS).sort());
  console.log('check-poi fallback OK');
}
