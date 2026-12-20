// Unread-comment dots: where the dot goes for each kind of object.
import assert from 'node:assert';
import { anchorOf, dotColor, normCfg, DEFAULT_CFG } from './public/js/cmdots.js';
assert.deepEqual(anchorOf('points', { lat: 1, lng: 2 }), [1, 2]);
assert.deepEqual(anchorOf('routes', { pts: [{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }, { lat: 3, lng: 3 }] }), [2, 2]);
assert.equal(anchorOf('routes', { pts: [] }), null);
assert.deepEqual(anchorOf('shapes', { kind: 'text', c: [5, 6] }), [5, 6]);
assert.deepEqual(anchorOf('shapes', { kind: 'line', geo: JSON.stringify({ type: 'LineString', coordinates: [[10, 50], [11, 51], [12, 52]] }) }), [51, 11]);
assert.deepEqual(anchorOf('shapes', { kind: 'polygon', geo: JSON.stringify({ type: 'Polygon', coordinates: [[[10, 50], [12, 50], [12, 52], [10, 52], [10, 50]]] }) }), [51, 11]);
assert.equal(anchorOf('shapes', { kind: 'line', geo: 'bad' }), null);
const D = 86400000;
assert.equal(dotColor(0, undefined, D - 1), '#e53935');                 // default: day red
assert.equal(dotColor(0, undefined, D), '#9e9e9e');                     // older grey
const cfg = { ...normCfg({}), w: { on: true, color: '#000001' }, y: { on: true, color: '#000002' } };
assert.equal(dotColor(0, cfg, 3 * D), '#000001');                       // week
assert.equal(dotColor(0, cfg, 40 * D), '#000002');                      // month & season off → year
assert.equal(dotColor(0, cfg, 400 * D), '#9e9e9e');
assert.equal(normCfg({ d: { on: 'x', color: 'red' } }).d.color, DEFAULT_CFG.d.color);   // bad values dropped
console.log('PASS cmdots');
