// Unread-comment dots: where the dot goes for each kind of object.
import assert from 'node:assert';
import { anchorOf, dotClass, FRESH_MS } from './public/js/cmdots.js';
assert.deepEqual(anchorOf('points', { lat: 1, lng: 2 }), [1, 2]);
assert.deepEqual(anchorOf('routes', { pts: [{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }, { lat: 3, lng: 3 }] }), [2, 2]);
assert.equal(anchorOf('routes', { pts: [] }), null);
assert.deepEqual(anchorOf('shapes', { kind: 'text', c: [5, 6] }), [5, 6]);
assert.deepEqual(anchorOf('shapes', { kind: 'line', geo: JSON.stringify({ type: 'LineString', coordinates: [[10, 50], [11, 51], [12, 52]] }) }), [51, 11]);
assert.deepEqual(anchorOf('shapes', { kind: 'polygon', geo: JSON.stringify({ type: 'Polygon', coordinates: [[[10, 50], [12, 50], [12, 52], [10, 52], [10, 50]]] }) }), [51, 11]);
assert.equal(anchorOf('shapes', { kind: 'line', geo: 'bad' }), null);
assert.equal(dotClass(1000, 1000 + FRESH_MS - 1), 'cm-dot');
assert.equal(dotClass(1000, 1000 + FRESH_MS), 'cm-dot old');
console.log('PASS cmdots');
