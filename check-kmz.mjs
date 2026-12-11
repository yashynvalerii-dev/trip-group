import assert from 'node:assert/strict';
const { latLonBoxCorners, quadCorners, isAxisAligned, lodActive, resolvePath, mimeOf } = await import('./public/js/kmz.js');
assert.deepEqual(latLonBoxCorners(0.015, 0.01, 0.005, 0), [[0.015, 0], [0.015, 0.005], [0.01, 0], [0.01, 0.005]]);
// 90° rotation swaps width and height around the centre (at the equator the scale is 1)
const r = latLonBoxCorners(1, -1, 2, -2, 90);
assert.deepEqual(r[0], [-2, -1]);   // counter-clockwise: the NW corner (2 W, 1 N) turns to 1 W, 2 S
assert.deepEqual(quadCorners('0.005,0.01 0.01,0.01 0.01,0.015 0.005,0.015'), [[0.015, 0.005], [0.015, 0.01], [0.01, 0.005], [0.01, 0.01]]);
assert.equal(quadCorners('1,2 3,4'), null);
assert.ok(isAxisAligned(latLonBoxCorners(1, 0, 1, 0)) && !isAxisAligned(r));
assert.ok(lodActive(100, { min: 64, max: -1 }) && !lodActive(50, { min: 64, max: -1 }) && !lodActive(200, { min: 0, max: 128 }));
assert.equal(resolvePath('1', '0_0.png'), '1/0_0.png');
assert.equal(resolvePath('a/b', '../c/./x%20y.png'), 'a/c/x y.png');
assert.equal(resolvePath('', 'https://example.com/x.png'), null);
assert.equal(mimeOf('t/a.JPG'), 'image/jpeg'); assert.equal(mimeOf('x.tif'), null);
console.log('check-kmz OK');
{
  const fs = await import('node:fs');
  const css = fs.readFileSync('./public/styles.css', 'utf8');
  // Leaflet positions .leaflet-marker-icon with transform: a `scale` there moves the icon away from its place
  for (const rule of css.split('}')) if (/leaflet-marker-icon|\.kmz-ic\s*[,{]/.test(rule.split('{')[0] || '') && /\bscale\s*:/.test(rule)) throw new Error('scale on a positioned marker: ' + rule.trim().slice(0, 80));
  console.log('check-kmz no-scale-on-marker OK');
}
