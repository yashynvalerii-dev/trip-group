import assert from 'node:assert/strict';
const { fitTransform, cornersOf, boxCorners, groundOverlayKml } = await import('./public/js/images.js');
// a picture 2000×1000 px, scale 0.5, rotated 10°, shifted — recover it from 3 and from 5 noisy pairs
const a = 10 * Math.PI / 180, k = 0.5, T = (u, v) => [k * (u * Math.cos(a) - v * Math.sin(a)) + 1000, k * (u * Math.sin(a) + v * Math.cos(a)) + 2000];
const mk = pts => pts.map(([u, v], i) => { const [x, y] = T(u, v); return { u, v, x: x + (i % 2 ? 0.3 : -0.3), y }; });
for (const pairs of [mk([[0, 0], [2000, 0], [0, 1000]]), mk([[100, 100], [1900, 200], [300, 900], [1500, 800], [1000, 500]])]) {
  const f = fitTransform(pairs);
  const [x, y] = f(2000, 1000), [ex, ey] = T(2000, 1000);
  assert.ok(Math.hypot(x - ex, y - ey) < 2, `affine corner off by ${Math.hypot(x - ex, y - ey)}`);
}
assert.equal(fitTransform(mk([[0, 0], [1, 1]])), null, 'needs 3 pairs');
assert.equal(fitTransform(mk([[0, 0], [2000, 0], [0, 1000]]), true), null, 'perspective needs 4');
// perspective: exact homography recovered from 4 pairs
const H = (u, v) => { const w = 0.0001 * u + 0.0002 * v + 1; return [(2 * u + 0.3 * v + 50) / w, (-0.2 * u + 1.8 * v + 70) / w]; };
const hp = [[0, 0], [1000, 0], [0, 800], [1000, 800], [500, 400]].map(([u, v]) => { const [x, y] = H(u, v); return { u, v, x, y }; });
const fh = fitTransform(hp, true);
const [hx, hy] = fh(250, 600), [hex, hey] = H(250, 600);
assert.ok(Math.hypot(hx - hex, hy - hey) < 0.01);
assert.equal(cornersOf((u, v) => [u, v], 4, 2).length, 4);
assert.deepEqual(boxCorners([51, 6], [50, 7]), [[51, 6], [51, 7], [50, 6], [50, 7]]);
const kml = groundOverlayKml('JHQ <map>', 'files/map.webp', boxCorners([51.2, 6.3], [51.18, 6.35]));
assert.ok(kml.includes('<gx:LatLonQuad><coordinates>6.3,51.18 6.35,51.18 6.35,51.2 6.3,51.2</coordinates>') && kml.includes('JHQ &lt;map&gt;'));
console.log('check-images OK');
