import assert from 'node:assert/strict';
const { waitLeft, toRing, GAP_MS, TYPES } = await import('./public/js/alerts.js');
assert.equal(waitLeft(0, 1e12), 0); assert.equal(waitLeft(1000, 1000 + 30000), GAP_MS - 30000); assert.equal(waitLeft(1000, 1000 + GAP_MS), 0);
const l = [{ id: 'a', active: true, authorUid: 'me' }, { id: 'b', active: true, authorUid: 'x' }, { id: 'c', active: false, authorUid: 'x' },
  { id: 'd', active: true, authorUid: 'x', seen: { me: 1 } }, { id: 'e', active: true, authorUid: 'x' }];
assert.deepEqual(toRing(l, 'me', ['e']).map(a => a.id), ['b']);
assert.deepEqual(Object.keys(TYPES), ['danger', 'look', 'stop', 'gather']);
console.log('check-alerts OK');
