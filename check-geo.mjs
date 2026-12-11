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
{
  const { pathLength, climb, simplify, fitPoints, recordStep } = await import('./public/js/geo.js');
  const line = Array.from({ length: 101 }, (_, i) => ({ lat: 50 + i * 0.0001, lng: 11 }));
  assert.ok(Math.abs(pathLength(line) - 1112) < 5, 'about 1.1 km');
  assert.equal(simplify(line, 1).length, 2, 'straight line → 2 points');
  const zig = Array.from({ length: 50 }, (_, i) => ({ lat: 50 + i * 0.001, lng: 11 + (i % 2) * 0.001 }));
  assert.equal(simplify(zig, 5).length, 50, 'zigzag kept');
  assert.ok(fitPoints(zig, 10).length <= 10);
  assert.deepEqual(climb([{ alt: 100 }, { alt: 101 }, { alt: 110 }, { alt: 105 }, { alt: 104 }]), { up: 10, down: 5 });
  assert.deepEqual(climb([{ lat: 1 }]), { up: 0, down: 0 });
  assert.equal(recordStep(null, { lat: 50, lng: 11 }), true);
  assert.equal(recordStep({ lat: 50, lng: 11 }, { lat: 50.00003, lng: 11, acc: 4 }), false, '3 m < 5 m');
  assert.equal(recordStep({ lat: 50, lng: 11 }, { lat: 50.0001, lng: 11, acc: 4 }), true, '11 m');
  assert.equal(recordStep({ lat: 50, lng: 11 }, { lat: 50.0001, lng: 11, acc: 20 }), false, '11 m < accuracy');
  console.log('check-geo routes OK');
}
{
  const { presence } = await import('./public/js/geo.js');
  const M = 60000, now = 100 * M;
  assert.equal(presence(null, now).state, 'none');
  assert.deepEqual(presence({ t: now - 2 * M }, now), { state: 'live', min: 0 });
  assert.deepEqual(presence({ t: now - 12 * M, hb: now - 1 * M }, now), { state: 'still', min: 12 });
  assert.deepEqual(presence({ t: now - 12 * M, hb: now - 7 * M }, now), { state: 'lost', min: 7 });
  assert.deepEqual(presence({ t: now - 9 * M }, now), { state: 'lost', min: 9 });   // old client without hb
  console.log('check-geo presence OK');
}
{
  const { fmtDuration } = await import('./public/js/geo.js');
  const u = { lt1: '<1', min: 'мин', h: 'ч', d: 'дн', mo: 'мес', y: 'г' };
  assert.equal(fmtDuration(0, u), '<1'); assert.equal(fmtDuration(45, u), '45 мин');
  assert.equal(fmtDuration(985, u), '16 ч 25 мин'); assert.equal(fmtDuration(4261, u), '2 дн 23 ч');
  assert.equal(fmtDuration(120, u), '2 ч'); assert.equal(fmtDuration(95 * 1440, u), '3 мес 5 дн');
  assert.equal(fmtDuration(426 * 1440, u), '1 г 2 мес');
  console.log('check-geo duration OK');
}
{
  const { trimRing } = await import('./public/js/diag.js');
  const now = 1e12, ev = Array.from({ length: 100 }, (_, i) => ({ t: now - i * 1000, type: 'x', pad: 'y'.repeat(100) }));
  if (trimRing([...ev, { t: now - 2 * 86400000 }], now).length !== 100) throw new Error('ring age');
  const small = trimRing(ev, now, 3000); if (JSON.stringify(small).length > 3000 || !small.length) throw new Error('ring size');
  const { refName } = await import('./public/js/cloud.js');
  if (refName({ path: 'groups/AB/points' }) !== 'points' || refName({ _query: { path: { segments: ['groups', 'x', 'alerts'] } } }) !== 'alerts' || refName(null) !== 'query') throw new Error('refName');
  console.log('check-geo diag OK');
}
