// Touch lock settings are kept within their ranges.
import assert from 'node:assert';
import { normCfg, DEFAULTS } from './public/js/lock.js';
assert.deepEqual(normCfg(undefined), DEFAULTS);
assert.deepEqual(normCfg({ hold: 3000, dim: 95, auto: 60 }), { hold: 3000, dim: 80, auto: 60 });
assert.deepEqual(normCfg({ hold: 7, dim: -1, auto: 13 }), { hold: 2000, dim: 0, auto: 0 });
console.log('PASS lock');
