// Technical session reports → Firestore diag_reports/{uuid}, uploaded in parts while the app runs.
// Pattern and planner from dev-hub guides/FIREBASE_CLOUD_DATA.md (proven in Radar Fox b0034).
// No coordinates, e-mails or group codes are recorded: only GPS quality, timings, errors and device info.
export const COLLECTION = 'diag_reports';
export const SCHEMA = 'TRIPGROUP_DIAG_V1';
export const PART_CHARS = 100000;
export const BATCH_PARTS = 20;
const FLUSH_MS = 120000, RETRY_MS = 30000, MAX_EVENTS = 50000;

export async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Plan commits from the SERVER root and local events (template planner, unchanged logic). */
export async function planCommits(remote, events, { finished = false, build = null, startedAt = null } = {}) {
  if (remote?.status === 'COMPLETE') return [];
  let seq = remote?.uploadedSeq || 0, index = remote?.partCount || 0, chain = remote?.chainSha256 || '', count = remote?.eventCount || 0;
  const lines = events.filter(e => Number.isInteger(e?.seq) && e.seq > seq).sort((a, b) => a.seq - b.seq)
    .map(e => ({ seq: e.seq, text: JSON.stringify(e).slice(0, 4000) + '\n' }));
  const parts = []; let cur = null;
  for (const l of lines) {
    if (cur && cur.body.length + l.text.length > PART_CHARS) { parts.push(cur); cur = null; }
    if (!cur) cur = { body: '', firstSeq: l.seq, lastSeq: l.seq, lines: 0 };
    cur.body += l.text; cur.lastSeq = l.seq; cur.lines++;
  }
  if (cur) parts.push(cur);
  const commits = [];
  for (let i = 0; i < parts.length || (finished && i === 0); i += BATCH_PARTS) {
    const out = [];
    for (const p of parts.slice(i, i + BATCH_PARTS)) {
      const s = await sha256(p.body); chain = await sha256(chain + s);
      out.push({ id: 'e-' + String(index).padStart(5, '0'), data: { kind: 'events', index, firstSeq: p.firstSeq, lastSeq: p.lastSeq, sha256: s, body: p.body } });
      index++; count += p.lines; seq = p.lastSeq;
    }
    const last = i + BATCH_PARTS >= parts.length;
    commits.push({ parts: out, root: { schema: SCHEMA, status: finished && last ? 'COMPLETE' : 'OPEN', build, startedAt,
      updatedAt: new Date().toISOString(), finishedAt: finished && last ? new Date().toISOString() : null,
      uploadedSeq: seq, partCount: index, chainSha256: chain, eventCount: count } });
  }
  return commits;
}

// ---------- local journal (owner decision 2026-12-11) ----------
// The same events also go to a journal on this device: last 24 h, ≤ 1.5 MB, kept across reloads, also from before a group
// is opened (entry steps). It is what "Download report" saves when sending is impossible. No coordinates, as everywhere here.
const RING_KEY = 'tg.diagRing', RING_MS = 24 * 3600000, RING_CHARS = 1500000;
let ring = null, ringTimer = null;
function loadRing() { if (ring) return; try { ring = JSON.parse(localStorage.getItem(RING_KEY) || '[]'); if (!Array.isArray(ring)) ring = []; } catch { ring = []; } }
/** Pure: keep the last day and at most `chars` of JSON (oldest go first). */
export function trimRing(list, now, chars = RING_CHARS, ms = RING_MS) {
  let out = list.filter(e => now - (e.t || 0) < ms), s = JSON.stringify(out);
  while (s.length > chars && out.length) { out = out.slice(Math.ceil(out.length / 10)); s = JSON.stringify(out); }
  return out;
}
export function ringSave() { if (!ring) return; clearTimeout(ringTimer); ringTimer = null; ring = trimRing(ring, Date.now()); try { localStorage.setItem(RING_KEY, JSON.stringify(ring)); } catch {} }
export function ringPush(e) { loadRing(); ring.push(e); if (!ringTimer) ringTimer = setTimeout(ringSave, 10000); }
export function ringExport() { loadRing(); ring = trimRing(ring, Date.now()); return ring.slice(); }

/** One report per map session. backend = { getRoot(id), commit(id, root, parts) }. */
export function createReporter({ backend, build, enabled = () => true, onStatus = () => {} }) {
  let id = null, events = [], seq = 0, startedAt = null, timer = null, queue = Promise.resolve();
  let finished = false, lastError = null, uploadedSeq = 0;

  function log(type, data = {}) {
    if (!id || finished) return;
    if (events.length >= MAX_EVENTS) return;
    const e = { seq: ++seq, t: Date.now(), type, ...data };
    events.push(e); ringPush({ ...e, sid: id.slice(0, 8) });
  }
  function flush(final = false) {
    queue = queue.then(async () => {
      if (!id || !enabled()) return;
      try {
        const remote = await backend.getRoot(id);
        for (const c of await planCommits(remote, events, { finished: final, build, startedAt })) {
          await backend.commit(id, c.root, c.parts);
          uploadedSeq = c.root.uploadedSeq;
        }
        lastError = null;
        // keep memory small: drop what is safely on the server
        events = events.filter(e => e.seq > uploadedSeq);
      } catch (e) {
        lastError = e?.code || e?.message || String(e);
        clearTimeout(timer); timer = setTimeout(() => flush(), RETRY_MS);
      }
      onStatus({ id, sent: uploadedSeq, total: seq, error: lastError });
    });
    return queue;
  }
  return {
    start(info) {
      id = crypto.randomUUID(); events = []; seq = 0; uploadedSeq = 0; finished = false;
      startedAt = new Date().toISOString();
      log('start', info);
      clearInterval(timer); timer = setInterval(() => flush(), FLUSH_MS);
      setTimeout(() => flush(), 5000);
      return id;
    },
    log,
    flush: () => flush(false),
    async stop(reason = 'close') {
      if (!id) return;
      log('stop', { reason });
      clearInterval(timer); clearTimeout(timer);
      await flush(true);
      finished = true;
    },
    status: () => ({ id, sent: uploadedSeq, total: seq, error: lastError }),
    active: () => !!id && !finished,
  };
}
