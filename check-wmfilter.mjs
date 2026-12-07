import assert from 'node:assert/strict';
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { addCat, removeCat, effective, suggestLocal, defaults, sameCat } = await import('./public/js/wmfilter.js');
const { parseCategories, MAX_FILTER_CATS } = await import('./public/js/wikimapia.js');
let l = addCat([], { id: 5, name: 'Ruins' }); l = addCat(l, { id: 5, name: 'Руины' }); l = addCat(l, { id: null, name: 'castle' }); l = addCat(l, { id: null, name: 'Castle' });
assert.equal(l.length, 2); assert.equal(removeCat(l, { id: null, name: 'CASTLE' }).length, 1);
const ps = defaults('ru'); assert.equal(ps[0].name, 'Заброшки'); assert.ok(ps.every(p => p.cats.length));
const st = { presets: [{ id: 'p', cats: [{ id: 1, name: 'a' }, { id: 2, name: 'b' }] }], active: 'p', extra: [{ id: 2, name: 'b' }, ...[3, 4, 5, 6, 7].map(i => ({ id: i, name: 'c' + i }))] };
const e = effective(st); assert.equal(e.cats.length, MAX_FILTER_CATS); assert.equal(e.cut, 7 - MAX_FILTER_CATS);
assert.deepEqual(suggestLocal('забр зд', [{ name: 'Заброшенное здание', amount: 5 }, { name: 'Здание' }, { name: 'Заброшенный завод', amount: 9 }]).map(x => x.name), ['Заброшенное здание']);
assert.ok(sameCat({ id: null, name: ' Ruins' }, { id: null, name: 'ruins' }));
assert.deepEqual(parseCategories({ categories: [{ id: '45', name: 'Ruins', amount: '120' }, { id: 'x', name: 'bad' }, { id: 3 }] }), [{ id: 45, name: 'Ruins', amount: 120 }]);
assert.deepEqual(parseCategories([{ id: 1, title: 'Church' }]), [{ id: 1, name: 'Church', amount: 0 }]);
console.log('check-wmfilter OK');
{
  const { nextPause } = await import('./public/js/wikimapia.js');
  const a = nextPause(null, 1000); assert.equal(a.level, 0); assert.equal(a.until, 1000 + 15 * 60000);
  const b = nextPause(a, 2000); assert.equal(b.level, 1); assert.equal(b.until - 2000, 30 * 60000);
  const c2 = nextPause({ ...b, level: 2 }, 3000); assert.equal(c2.level, 2);
  const d = nextPause(b, 2000 + 2 * 86400000); assert.equal(d.level, 0);
  console.log('check-wmfilter pause OK');
}
{
  const { pickCategory } = await import('./public/js/wmfilter.js');
  const l = [{ id: 1, name: 'Ruins of castle', amount: 50 }, { id: 2, name: 'ruins', amount: 10 }, { id: 3, name: 'Ruined building', amount: 90 }];
  assert.equal(pickCategory('Ruins', l).id, 2); assert.equal(pickCategory('xyz', l).id, 3); assert.equal(pickCategory('a', []), null);
  console.log('check-wmfilter pick OK');
}
