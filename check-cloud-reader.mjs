// Reader self-test with a fake Firestore (runs before the real read).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { rmSync, readFileSync } from 'node:fs';
import { run } from './scripts/cloud-reader.mjs';
const sha = t => createHash('sha256').update(t, 'utf8').digest('hex');
const ev = [
  { seq: 1, t: 1000, type: 'start', device: 'S88Pro · Android · Chrome', provider: 'google', organizer: true },
  { seq: 2, t: 2000, type: 'fix', acc: 8, dt: null, move: null, sent: true },
  { seq: 3, t: 7000, type: 'fix', acc: 12, dt: 5000, move: 15, sent: true },
  { seq: 4, t: 90000, type: 'fix', acc: 30, dt: 83000, move: 4, sent: false },
  { seq: 5, t: 91000, type: 'cloudErr', where: 'pos', code: 'PERMISSION_DENIED' },
  { seq: 6, t: 95000, type: 'stop', reason: 'close' },
];
const body = ev.map(e => JSON.stringify(e) + '\n').join('');
const s = sha(body), chain = sha('' + s);
const str = v => ({ stringValue: v }), int = v => ({ integerValue: String(v) });
const root = { name: 'x/diag_reports/11111111-2222-4333-8444-555555555555', fields: { schema: str('TRIPGROUP_DIAG_V1'), status: str('COMPLETE'),
  startedAt: str('2026-11-15T12:00:00Z'), build: str('0.2.0'), uploadedSeq: int(6), partCount: int(1), chainSha256: str(chain), ownerUid: str('U') } };
const part = { name: 'x/parts/e-00000', fields: { index: int(0), sha256: str(s), body: str(body), ownerUid: str('U') } };
const fake = async url => ({ ok: true, json: async () => ({ documents: url.includes('/parts') ? [part] : [root] }) });
rmSync('tmp-reports', { recursive: true, force: true });
const [r] = await run({ fetchImpl: fake, token: 't', outDir: 'tmp-reports' });
assert.equal(r.ok, true, r.problems.join());
assert.equal(r.gps.fixes, 3); assert.equal(r.gps.sent, 2); assert.equal(r.gps.gapsOver60s, 1);
assert.equal(r.gps.movedKm, 0.02); assert.equal(r.errors['cloudErr:pos:PERMISSION_DENIED'], 1);
assert.ok(!readFileSync('tmp-reports/INDEX.json', 'utf8').includes('"U"'));
assert.deepEqual(r.link.enter, []); assert.equal(r.link.slowAcks, 0);
const { tooOld } = await import('./scripts/cloud-reader.mjs');
assert.equal(tooOld({ startedAt: '2026-01-01T00:00:00Z' }, Date.parse('2026-03-05T00:00:00Z')), true);
assert.equal(tooOld({ startedAt: '2026-03-01T00:00:00Z' }, Date.parse('2026-03-05T00:00:00Z')), false);
rmSync('tmp-reports', { recursive: true, force: true });
console.log('check-cloud-reader OK');
