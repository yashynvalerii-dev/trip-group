import assert from 'node:assert/strict';
const { childrenOf, pathOf, subtreeOf, planImport, MAX_DEPTH } = await import('./public/js/folders.js');
const all = {
  a: { id: 'a', name: 'Поход', parent: null }, b: { id: 'b', name: 'День 2', parent: 'a' },
  c: { id: 'c', name: 'Ночёвка', parent: 'b' }, d: { id: 'd', name: 'Опасно', parent: null }, z: { id: 'z', name: 'Сирота', parent: 'gone' },
};
assert.deepEqual(childrenOf(all, null).map(f => f.id), ['d', 'a', 'z'].sort((x, y) => all[x].name.localeCompare(all[y].name)));
assert.deepEqual(pathOf(all, 'c').map(f => f.id), ['a', 'b', 'c']);
assert.deepEqual([...subtreeOf(all, 'a')].sort(), ['a', 'b', 'c']);
assert.equal(MAX_DEPTH, 3);
// import: reuse existing, cut depth, count limit
let r = planImport(all, null, [['Поход', 'День 2', 'X', 'Y'], ['Новая'], [], ['Новая', 'Под']]);
assert.deepEqual(r.plan.map(p => p.name), ['X', 'Новая', 'Под']);
assert.equal(r.target[0], r.plan[0].key); assert.equal(r.target[2], null); assert.equal(r.target[3], r.plan[2].key);
r = planImport(all, 'b', [['K', 'L']]);              // base at depth 2 → only one more level
assert.deepEqual(r.plan.map(p => p.name), ['K']);
r = planImport(all, null, [['N1'], ['N2']], 6);       // 5 exist, limit 6 → one new, the other stays at base
assert.equal(r.plan.length, 1); assert.equal(r.target[1], null);
console.log('check-folders OK');
