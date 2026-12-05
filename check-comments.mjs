import assert from 'node:assert/strict';
const { groupComments, MAX_PER_OBJECT, MAX_LEN } = await import('./public/js/comments.js');
const g = groupComments([{ col: 'points', oid: 'a', t: 3 }, { col: 'points', oid: 'a', t: 1 }, { col: 'shapes', oid: 'a', t: 2 }]);
assert.deepEqual(Object.keys(g).sort(), ['points/a', 'shapes/a']);
assert.deepEqual(g['points/a'].map(x => x.t), [1, 3]);
assert.equal(MAX_PER_OBJECT, 200); assert.equal(MAX_LEN, 500);
console.log('check-comments OK');
