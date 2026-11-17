import assert from 'node:assert/strict';
const { estimateMB, pickCleanup } = await import('./public/js/offline.js');
const [lo, hi] = estimateMB(10); assert.ok(lo >= 1 && lo < hi && hi <= 15, `${lo}-${hi}`);
assert.ok(estimateMB(25)[1] < 100, 'max radius fits the 95 MB file limit (upper estimate)');
const now = 1e12, MB = 1048576;
const L = { a: { aid: 'a', size: 10 * MB, expiresAt: now - 1, lastUsedAt: 5 }, b: { aid: 'b', size: 20 * MB, expiresAt: now + 1, lastUsedAt: 1 },
  c: { aid: 'c', size: 30 * MB, expiresAt: now + 1, lastUsedAt: 9 } };
assert.deepEqual(pickCleanup(L, now, 1e12), ['a'], 'only expired when space is plentiful');
assert.deepEqual(pickCleanup(L, now, 0, 25 * MB), ['a', 'b'], 'then least recently used until enough free');
console.log('check-offline OK');
