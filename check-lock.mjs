// Touch lock settings are kept within their ranges.
import assert from 'node:assert';
import { normCfg, DEFAULTS } from './public/js/lock.js';
assert.deepEqual(normCfg(undefined), DEFAULTS);
assert.deepEqual(normCfg({ hold: 3000, dim: 120, auto: 60, still: false, others: 30 }), { hold: 3000, dim: 100, auto: 60, still: false, others: 30 });
assert.deepEqual(normCfg({ hold: 7, dim: -1, auto: 13, others: 5 }), { hold: 2000, dim: 0, auto: 0, still: true, others: 0 });
console.log('PASS lock');
