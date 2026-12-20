// Direction nose: angle maths, when to send, when to show.
import assert from 'node:assert';
import { angleDiff, shouldSendHeading, shownHeading, SEND_MIN_MS, SHOW_MAX_AGE_MS } from './public/js/heading.js';
assert.equal(angleDiff(350, 10), 20);
assert.equal(angleDiff(10, 350), 20);
assert.equal(angleDiff(0, 180), 180);
assert.equal(shouldSendHeading(null, 90, 0), true);
assert.equal(shouldSendHeading(null, null, 0), false);
assert.equal(shouldSendHeading({ hd: 0, t: 0 }, 30, SEND_MIN_MS - 1), false);    // too soon
assert.equal(shouldSendHeading({ hd: 0, t: 0 }, 10, SEND_MIN_MS), false);         // turned too little
assert.equal(shouldSendHeading({ hd: 350, t: 0 }, 15, SEND_MIN_MS), true);        // across north
assert.equal(shownHeading({ hd: 90, hdT: 0 }, SHOW_MAX_AGE_MS, false), 90);
assert.equal(shownHeading({ hd: 90, hdT: 0 }, SHOW_MAX_AGE_MS + 1, false), null); // too old
assert.equal(shownHeading({ hd: 90, hdT: 0 }, 0, true), null);                    // out of touch
assert.equal(shownHeading({ lat: 1 }, 0, false), null);
console.log('PASS heading');
import { facingSvg, normLook } from './public/js/heading.js';
assert.deepEqual(normLook({ dir: 'x', colour: 'red', size: 'huge' }), { dir: 'nose', colour: 'member', size: 'normal' });
assert.match(facingSvg({ dir: 'beam' }, 90, '#123456', 36, 'u/1'), /radialGradient id="tgb-u1"/);
assert.match(facingSvg({ dir: 'line', colour: 'blue' }, 10, '#123456', 36, 'u'), /stroke="#1c7ed6"/);
assert.match(facingSvg({}, null, '#123456', 36, 'u'), /class="nose hidden"/);
assert.match(facingSvg({}, 45, '#123456', 36, 'u'), /fill="#123456".*|rotate\(45deg\)/s);
console.log('PASS heading look');
