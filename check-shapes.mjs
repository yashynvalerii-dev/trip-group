import assert from 'node:assert/strict';
const { packGeometry, toLatLngs, countVertices, roundCoords, normStyle, pathOptions, MAX_VERTICES } = await import('./public/js/shapes.js');
const line = { type: 'LineString', coordinates: [[11.1234567, 50.9876543], [11.2, 50.9]] };
assert.equal(packGeometry(line), '{"type":"LineString","coordinates":[[11.123457,50.987654],[11.2,50.9]]}');
assert.deepEqual(toLatLngs(line.coordinates), [[50.9876543, 11.1234567], [50.9, 11.2]]);
const poly = { type: 'MultiPolygon', coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 0]]], [[[5, 5], [6, 5], [6, 6], [5, 5]]]] };
assert.equal(countVertices(poly.coordinates), 8);
assert.deepEqual(toLatLngs(poly.coordinates)[1][0][1], [5, 6]);
assert.equal(packGeometry({ type: 'LineString', coordinates: [[1, 2]] }), null, 'one vertex is not a shape');
assert.equal(packGeometry({ type: 'LineString', coordinates: Array.from({ length: MAX_VERTICES + 1 }, (_, i) => [i / 1e5, 0]) }), null);
assert.ok(packGeometry({ type: 'LineString', coordinates: Array.from({ length: MAX_VERTICES }, (_, i) => [i / 1e5, 50]) }).length < 900000, 'max fits the rule');
assert.deepEqual(roundCoords([[1.00000049, 2]]), [[1, 2]]);
assert.deepEqual(normStyle({ color: 'red', weight: 99, dash: 'x', fill: 3 }), { color: '#e53935', weight: 4, dash: 'solid', fill: 0.2 });
assert.equal(pathOptions({ color: '#1e88e5', weight: 4, dash: 'dashed', fill: 0 }).dashArray, '12 8');
console.log('check-shapes OK');
{
  const { lineLength, polygonArea, measureText, normLabel, labelText, fmtArea } = await import('./public/js/shapes.js');
  const { shapesToKml, circleRing } = await import('./public/js/geofiles.js');
  // 1° of latitude ≈ 111.2 km
  assert.ok(Math.abs(lineLength([[11, 50], [11, 51]]) - 111195) < 50);
  // 0.01° × 0.01° square at 50°N ≈ 1112 m × 715 m ≈ 79.5 ha; a hole of a quarter of it subtracts
  const sq = [[11, 50], [11.01, 50], [11.01, 50.01], [11, 50.01], [11, 50]];
  const a = polygonArea({ type: 'Polygon', coordinates: [sq] });
  assert.ok(Math.abs(a - 795000) < 8000, String(a));
  const hole = [[11, 50], [11.005, 50], [11.005, 50.005], [11, 50.005], [11, 50]];
  assert.ok(Math.abs(polygonArea({ type: 'Polygon', coordinates: [sq, hole] }) - a * 0.75) < 3000);
  assert.equal(fmtArea(795000), '79.50 ha');
  const shp = { kind: 'polygon', geo: JSON.stringify({ type: 'Polygon', coordinates: [sq] }), label: { text: 'Зона Б' }, measure: true };
  assert.match(measureText(shp), /ha · \d\.\d\d km/);
  assert.match(labelText(shp), /^Зона Б · /);
  assert.equal(labelText({ kind: 'line', geo: '{"type":"LineString","coordinates":[[11,50],[11,50.001]]}' }), '', 'no label, sizes off');
  assert.equal(measureText({ kind: 'circle', c: [50, 11], r: 100 }), 'r 100 m · 3.14 ha');
  assert.deepEqual(normLabel({ size: 99, rot: 400, side: 'x', pos: 'left', look: 'box' }), { text: '', size: 14, color: '#212121', side: 'above', repeat: false, flip: false, pos: 'left', look: 'box', rot: 180 });
  const ring = circleRing(50, 11, 1000);
  assert.equal(ring.length, 65); assert.deepEqual(ring[0], ring[64]);
  const kml = shapesToKml([shp, { kind: 'circle', c: [50, 11], r: 100, style: { color: '#1e88e5', weight: 3, fill: 0 } },
    { kind: 'text', c: [50, 11], text: 'Т' }, { kind: 'line', geo: 'broken' }], { names: s => ({ name: s.label?.text || s.kind, desc: '' }) });
  assert.equal((kml.match(/<Placemark>/g) || []).length, 3, 'broken geometry skipped');
  assert.ok(kml.includes('<name>Зона Б</name>') && kml.includes('<color>ffe5881e</color>') && kml.includes('<fill>0</fill>'));
  console.log('check-shapes labels/KML OK');
}
{
  const { clampSize, normLabel } = await import('./public/js/shapes.js');
  assert.equal(clampSize(0), 1); assert.equal(clampSize(1), 1); assert.equal(clampSize(6.4), 6); assert.equal(clampSize(99), 28); assert.equal(clampSize('x'), 14);
  assert.equal(normLabel({ size: 6 }).size, 6); assert.equal(normLabel({ size: 6.5 }).size, 14); assert.equal(normLabel({ size: 1 }).size, 1);
  console.log('check-shapes sizes OK');
}
