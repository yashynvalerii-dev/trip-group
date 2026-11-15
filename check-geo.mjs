import assert from 'node:assert/strict';
import { distance, shouldSend, makeCode, isCode, trackSegments, isStale, ageMinutes, displayName, deviceLabel } from './public/js/geo.js';

// distance: 1 deg latitude ~ 111.2 km
assert.ok(Math.abs(distance({ lat: 50, lng: 11 }, { lat: 51, lng: 11 }) - 111195) < 200);

// shouldSend: first fix always; respects interval; standing still (jitter) is ignored
const a = { lat: 50, lng: 11, acc: 8, t: 0 };
assert.equal(shouldSend(null, a), true);
assert.equal(shouldSend(null, { ...a, acc: 2515 }), false, 'coarse network fix never sent');
assert.equal(shouldSend(null, { ...a, acc: undefined }), false);
assert.equal(shouldSend(a, { lat: 50.001, lng: 11, acc: 8, t: 3000 }), false, 'too soon');
assert.equal(shouldSend(a, { lat: 50.00005, lng: 11, acc: 8, t: 6000 }), false, '5.5 m < 10 m threshold');
assert.equal(shouldSend(a, { lat: 50.0002, lng: 11, acc: 30, t: 6000 }), false, '22 m < accuracy 30 m');
assert.equal(shouldSend(a, { lat: 50.0002, lng: 11, acc: 8, t: 6000 }), true, '22 m moved');

// codes
for (let i = 0; i < 200; i++) assert.ok(isCode(makeCode()));
assert.equal(isCode('ABCD1234'), false, 'digit 1 not allowed');
assert.equal(isCode('abcdefgh'), false);

// track segments: tail filter, fading, gaps
const now = 1_000_000;
const pts = [{ t: now - 40 * 60000 }, { t: now - 20 * 60000 }, { t: now - 19 * 60000 }, { t: now - 10000 }]
  .map(p => ({ ...p, lat: 50, lng: 11 }));
const segs = trackSegments(pts, now, { tailMs: 30 * 60000, gapMs: 60000 });
assert.equal(segs.length, 2, 'point older than tail dropped');
assert.equal(segs[0].gap, false);
assert.equal(segs[1].gap, true, '19 min pause → dashed');
assert.ok(segs[1].opacity > segs[0].opacity, 'newer is more opaque');
assert.equal(trackSegments(pts, now, { tailMs: Infinity }).length, 3);

// glitch: 25 km jump in 10 s is not drawn; coarse stored point skipped
const jump = [{ lat: 51.15, lng: 10.84, t: now - 20000 }, { lat: 50.99, lng: 11.03, t: now - 10000 }, { lat: 50.9901, lng: 11.03, t: now - 5000 }];
assert.equal(trackSegments(jump, now).length, 1, 'impossible jump dropped');
assert.equal(trackSegments([{ lat: 50, lng: 11, t: now - 9000, acc: 2000 }, ...jump.slice(1)], now).length, 1);

// stale
assert.equal(isStale({ t: now - 6 * 60000 }, now), true);
assert.equal(isStale({ t: now - 4 * 60000 }, now), false);
assert.equal(isStale(null, now), true);
assert.equal(ageMinutes({ t: now - 125000 }, now), 2);

// names & device
assert.equal(displayName({ email: 'ivan.petrov@gmail.com' }), 'ivan.petrov');
assert.equal(displayName({ nick: '  Лиса ' }), 'Лиса');
assert.equal(deviceLabel('Mozilla/5.0 (Linux; Android 14) Chrome/130', 'S88Pro'), 'S88Pro · Android · Chrome');
assert.equal(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604', ''), 'iOS · Safari');
console.log('check-geo OK');
