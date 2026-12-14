import assert from 'node:assert/strict';
const { caption, titleOf, boxQuery, nearQuery, cellsFor } = await import('./public/js/osmdata.js');
assert.deepEqual(caption('man_made', 'surveillance'), { key: 'Сооружение', val: 'Камера наблюдения' });
assert.deepEqual(caption('camera:mount', 'tree'), { key: 'Крепление камеры', val: 'На дереве' });
assert.deepEqual(caption('zzz', 'qqq'), { key: '', val: '' });
assert.equal(titleOf({ man_made: 'surveillance', surveillance: 'outdoor' }), 'Камера наблюдения');
assert.equal(titleOf({ name: 'Edeka', shop: 'supermarket' }), 'Edeka');
assert.equal(titleOf({ foo: 'bar' }), 'foo=bar');
assert.match(boxQuery([52, 13, 52.01, 13.01]), /node\(52\.000000,13\.000000,52\.010000,13\.010000\)\(if:count_tags\(\) > 0\);way\(/);
assert.match(nearQuery(52.05, 13.11), /nwr\(around:15,52\.050000,13\.110000\)/);
const cells = cellsFor(52.049, 13.11, 52.052, 13.116); assert.ok(cells && cells.length >= 1 && cells.length <= 6);
for (const c of cells) { const [s, w, n, e] = c.bbox; assert.ok(s < n && w < e); }
assert.equal(cellsFor(52, 13, 52.5, 13.5), null);
console.log('check-osmdata OK');
