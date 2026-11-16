import assert from 'node:assert/strict';
globalThis.window = globalThis;
const { fitSize, FULL_MAX_BYTES, THUMB_MAX_CHARS } = await import('./public/js/photo.js');
assert.deepEqual(fitSize(4000, 3000, 1600), { w: 1600, h: 1200 });
assert.deepEqual(fitSize(3000, 4000, 1600), { w: 1200, h: 1600 });
assert.deepEqual(fitSize(800, 600, 1600), { w: 800, h: 600 }, 'never upscale');
assert.ok(FULL_MAX_BYTES < 500000, 'below rules limit');
assert.ok(THUMB_MAX_CHARS < 24000);
console.log('check-photo OK');
