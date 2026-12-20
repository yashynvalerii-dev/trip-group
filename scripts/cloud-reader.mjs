// Trip Group cloud reader (from dev-hub guides/templates/firebase-cloud). Runs in GitHub Actions only.
// Reads every report over the Firestore REST API with a short-lived token, verifies each part and the hash chain,
// rebuilds the NDJSON events and writes SUMMARIES to reports/cloud/. Raw data never leaves the runner.
// Full working example with sensors/game statistics: RADAR_FOX branch ops/cloud-reports, scripts/cloud-reader.mjs.
import {createHash} from 'node:crypto';
import {mkdirSync, writeFileSync} from 'node:fs';
export const PROJECT = 'tripgroup', COLLECTION = 'diag_reports';
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const sha = t => createHash('sha256').update(t, 'utf8').digest('hex');

export function decode(fields = {}) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    if ('stringValue' in v) out[k] = v.stringValue; else if ('integerValue' in v) out[k] = Number(v.integerValue);
    else if ('doubleValue' in v) out[k] = v.doubleValue; else if ('booleanValue' in v) out[k] = v.booleanValue;
    else if ('nullValue' in v) out[k] = null; else if ('timestampValue' in v) out[k] = v.timestampValue;
  }
  return out;
}
export async function listAll(fetchImpl, token, path, pageSize = 300) {
  const docs = []; let pageToken = '';
  do {
    const r = await fetchImpl(`${BASE}/${path}?pageSize=${pageSize}${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`,
      {headers: {Authorization: `Bearer ${token}`}});
    if (!r.ok) throw Error(`Firestore ${r.status} for ${path}: ${(await r.text()).slice(0, 300)}`);
    const j = await r.json();
    for (const d of j.documents || []) docs.push({id: d.name.split('/').pop(), ...decode(d.fields)});
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return docs;
}
// Integrity contract: every index present, every sha256 matches, chain matches the root,
// parts == partCount and the last event seq == uploadedSeq. Anything else → INCOMPLETE/FAIL in the summary.
export function assemble(root, parts) {
  const sorted = [...parts].sort((a, b) => a.index - b.index), problems = [];
  let chain = '';
  sorted.forEach((p, i) => { if (p.index !== i) problems.push(`missing part before ${p.index}`);
    if (sha(p.body) !== p.sha256) problems.push(`part ${p.index} sha256 mismatch`); chain = sha(chain + p.sha256); });
  if (sorted.length !== root.partCount) problems.push(`parts ${sorted.length} != partCount ${root.partCount}`);
  if (chain !== (root.chainSha256 || '')) problems.push('hash chain mismatch');
  const events = [];
  for (const line of sorted.map(p => p.body).join('').split('\n')) { if (!line) continue; try { events.push(JSON.parse(line)); } catch { problems.push('unparsable line'); } }
  if ((events.at(-1)?.seq ?? 0) !== root.uploadedSeq) problems.push(`last seq ${events.at(-1)?.seq} != uploadedSeq ${root.uploadedSeq}`);
  return {events, problems, ok: problems.length === 0};
}
// Project-specific summary. Never output coordinates, tracks, e-mail or uid.
const q = (arr, p) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))]; };
export function summarize(id, root, {events, problems, ok}) {
  const types = {}; for (const e of events) types[e.type] = (types[e.type] || 0) + 1;
  const start = events.find(e => e.type === 'start') || {};
  const fixes = events.filter(e => e.type === 'fix');
  const acc = fixes.map(f => f.acc).filter(Number.isFinite), dt = fixes.map(f => f.dt).filter(Number.isFinite);
  const sent = fixes.filter(f => f.sent);
  const moved = sent.map(f => f.move).filter(Number.isFinite).reduce((a, b) => a + b, 0);
  const errors = {};
  for (const e of events.filter(e => /Err$/.test(e.type))) { const k = `${e.type}:${e.where || ''}:${e.code ?? e.msg ?? ''}`.slice(0, 120); errors[k] = (errors[k] || 0) + 1; }
  const t0 = events[0]?.t, t1 = events.at(-1)?.t;
  return {
    id: id.slice(0, 8), date: (root.startedAt || '').slice(0, 10), build: root.build || null, status: root.status, ok, problems,
    device: start.device || null, provider: start.provider || null, organizer: start.organizer ?? null, standalone: start.standalone ?? null,
    minutes: t0 && t1 ? Math.round((t1 - t0) / 6000) / 10 : 0, events: events.length,
    gps: { fixes: fixes.length, sent: sent.length, accMedian: q(acc, 0.5), accP90: q(acc, 0.9), accMax: acc.length ? Math.max(...acc) : null,
           dtMedianMs: q(dt, 0.5), dtMaxMs: dt.length ? Math.max(...dt) : null, gapsOver60s: dt.filter(x => x > 60000).length,
           movedKm: Math.round(moved / 10) / 100 },
    hidden: events.filter(e => e.type === 'vis' && e.hidden).length,
    offline: events.filter(e => (e.type === 'conn' && e.on === false) || (e.type === 'net' && e.online === false)).length,
    membersMax: Math.max(0, ...events.filter(e => e.type === 'members').map(e => e.n)),
    stop: events.find(e => e.type === 'stop')?.reason || null, errors, types,
    // link with the server (v0.29.5+): listeners, data only from the phone's memory, slow confirmations, entry steps, user reports
    link: {
      listenErrs: events.filter(e => e.type === 'listenErr').map(e => `${e.name}:${e.code}`).slice(0, 20),
      cacheOnly: events.filter(e => e.type === 'snap' && e.cache).map(e => e.name).slice(0, 30),
      backFromCache: events.filter(e => e.type === 'snap' && !e.cache && Number.isFinite(e.after)).map(e => ({ name: e.name, afterS: Math.round(e.after / 1000) })).slice(0, 30),
      slowAcks: events.filter(e => e.type === 'ack').length,
      ackMaxS: Math.round(Math.max(0, ...events.filter(e => e.type === 'ack').map(e => e.ms)) / 1000),
      offMaxS: Math.round(Math.max(0, ...events.filter(e => e.type === 'conn' && e.on && Number.isFinite(e.offMs)).map(e => e.offMs)) / 1000),
      cacheReads: events.filter(e => e.type === 'cacheRead').map(e => `${e.name}:${e.why}`).slice(0, 10),
      enter: events.filter(e => e.type === 'enter').map(e => `${e.step}${Number.isFinite(e.ms) ? ':' + Math.round(e.ms / 100) / 10 + 's' : ''}${e.cache ? ':cache' : ''}${e.code ? ':' + e.code : ''}`).slice(0, 10),
      userReports: events.filter(e => e.type === 'userReport').map(e => new Date(e.t).toISOString().slice(0, 16)),
      // feature traces without personal data (counts and error texts of map-data services)
      edits: events.filter(e => /^(shape|point)/.test(e.type)).map(e => ({ t: new Date(e.t).toISOString().slice(11, 19), type: e.type, ...Object.fromEntries(Object.entries(e).filter(([k]) => ['kind', 'mode', 'n', 'code', 'where', 'empty'].includes(k))) })).slice(0, 40),
      osm: events.filter(e => /^(osmData|osmObj|poi|overpass)/.test(e.type) && e.type !== 'osmObjTap').map(e => ({ type: e.type, ...Object.fromEntries(Object.entries(e).filter(([k]) => ['n', 'cells', 'msg', 'errs', 'on', 'near', 'cat', 'src', 'err', 'meta'].includes(k))) })).slice(0, 20),
    },
  };
}
export function assertSafe(obj) {
  const text = JSON.stringify(obj);
  for (const re of [/"(lat|lon|latitude|longitude|ownerUid|uid|email)"\s*:/i, /[\w.+-]@[a-z0-9-]+\.[a-z]{2,}/i, /\b\d{1,3}\.\d{5,}\b/])
    if (re.test(text)) throw Error(`privacy check failed: ${re}`);
}
// Retention (owner decision 2026-12-11): reports older than 60 days are deleted from Firestore. Needs a delete right
// for the reader's service account; without it the reader only says so and carries on reading.
export const KEEP_DAYS = 60;
export const tooOld = (root, now = Date.now()) => !!root.startedAt && now - Date.parse(root.startedAt) > KEEP_DAYS * 86400000;
async function remove(fetchImpl, token, path) {
  const r = await fetchImpl(`${BASE}/${path}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw Error(`delete ${r.status}`);
}
export async function run({fetchImpl = fetch, token = process.env.FIRESTORE_TOKEN, outDir = 'reports/cloud'} = {}) {
  if (!token) throw Error('FIRESTORE_TOKEN missing');
  mkdirSync(outDir, {recursive: true});
  const index = [];
  let deleted = 0, noRight = false;
  for (const root of await listAll(fetchImpl, token, COLLECTION, 100)) {
    if (tooOld(root) && !noRight) {
      try {
        for (const p of await listAll(fetchImpl, token, `${COLLECTION}/${root.id}/parts`)) await remove(fetchImpl, token, `${COLLECTION}/${root.id}/parts/${p.id}`);
        await remove(fetchImpl, token, `${COLLECTION}/${root.id}`); deleted++; continue;
      } catch (e) { noRight = true; console.log(`retention: cannot delete (${e.message}) — grant the reader a delete right`); }
    }
    const s = summarize(root.id, root, assemble(root, await listAll(fetchImpl, token, `${COLLECTION}/${root.id}/parts`)));
    assertSafe(s); writeFileSync(`${outDir}/${s.date}-${s.id}.json`, JSON.stringify(s, null, 2) + '\n'); index.push(s);
  }
  if (deleted) console.log(`retention: ${deleted} report(s) older than ${KEEP_DAYS} days deleted`);
  writeFileSync(`${outDir}/INDEX.json`, JSON.stringify(index.map(({types, ...x}) => x), null, 2) + '\n');
  return index;
}
if (import.meta.url === `file://${process.argv[1]}`) run().then(i => console.log(`OK ${i.length} report(s)`)).catch(e => { console.error(e.message); process.exit(1); });
