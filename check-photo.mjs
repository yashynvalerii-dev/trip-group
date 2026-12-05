import assert from 'node:assert/strict';
globalThis.window = globalThis;
const { fitSize, FULL_MAX_BYTES, THUMB_MAX_CHARS } = await import('./public/js/photo.js');
assert.deepEqual(fitSize(4000, 3000, 1600), { w: 1600, h: 1200 });
assert.deepEqual(fitSize(3000, 4000, 1600), { w: 1200, h: 1600 });
assert.deepEqual(fitSize(800, 600, 1600), { w: 800, h: 600 }, 'never upscale');
assert.ok(FULL_MAX_BYTES < 500000, 'below rules limit');
assert.ok(THUMB_MAX_CHARS < 24000);
console.log('check-photo OK');
{
  const { iconScale, AVA_MAX_CHARS } = await import('./public/js/photo.js');
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  if (!near(iconScale(30), 1) || !near(iconScale(100), 3) || !near(iconScale(1), 0.4) || !near(iconScale(500), 3) || !near(iconScale('x'), 1)) throw new Error('iconScale');
  if (!(AVA_MAX_CHARS < 24000)) throw new Error('ava limit');
  console.log('check-photo scale OK');
}
