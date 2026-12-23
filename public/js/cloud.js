import { MAX_PHOTOS } from './photo.js';
// Firebase layer: auth, groups/members (Firestore), positions/tracks (Realtime Database).
// Config comes from Firebase Hosting (/__/firebase/init.json) — nothing secret in Git.
const V = '10.14.1';
const SDK = `https://www.gstatic.com/firebasejs/${V}`;

let fb = null; // { app, auth, db, rtdb, m: {...modules} }
let errorSink = () => {};
export function setErrorSink(fn) { errorSink = fn; }
function warn(where, e) { console.warn(where, e?.code, e?.message); errorSink(where, e); }
// Diagnostics of the link with the server (owner decision 2026-12-11): listener starts / errors, data from the
// server or only from the phone's memory, slow write confirmations. Names only — no ids, no contents.
let diagSink = () => {};
export function setDiagSink(fn) { diagSink = fn; }
const snapState = {};
/** Pure: short listener name from a reference or query ("groups/x/points" → "points"). */
export function refName(ref) {
  const p = ref?.path || ref?._query?.path?.canonicalString?.() || ref?._query?.path?.segments?.join('/') || '';
  return String(p).split('/').filter(Boolean).pop() || 'query';
}
function wrapOnSnapshot(orig) {
  return (ref, ...args) => {
    const name = refName(ref);
    const iNext = args.findIndex(a => typeof a === 'function');
    if (iNext < 0) return orig(ref, ...args);
    const next = args[iNext], err = typeof args[iNext + 1] === 'function' ? args[iNext + 1] : null;
    diagSink('listen', { name });
    const a2 = [...args];
    a2[iNext] = s => {
      const cache = !!s?.metadata?.fromCache, pend = !!s?.metadata?.hasPendingWrites;
      const prev = snapState[name];
      if (!prev || prev.cache !== cache) diagSink('snap', { name, cache, pend, n: s?.size ?? (s?.exists?.() ? 1 : 0), after: prev ? Date.now() - prev.t : null });
      snapState[name] = { cache, t: Date.now() };
      next(s);
    };
    a2[iNext + 1] = e => { diagSink('listenErr', { name, code: e?.code || null }); if (err) err(e); };
    return orig(ref, ...a2);
  };
}

/** Wait for the server, but not forever: offline writes are already applied locally (and persisted),
 *  so after `ms` we report 'queued'. A later failure is reported to the error sink. */
export function queued(promise, where = 'write', ms = 1500) {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; resolve('queued'); } }, ms);
    const t0 = Date.now();
    promise.then(v => { const dt = Date.now() - t0; if (dt > 3000) diagSink('ack', { where, ms: dt });
      if (!done) { done = true; clearTimeout(timer); resolve(v ?? 'ok'); } },
      e => { if (!done) { done = true; clearTimeout(timer); reject(e); } else warn(where, e); });
  });
}

export async function initCloud() {
  if (fb) return fb;
  // Offline start: the last good config is kept on the device (the service worker never touches /__/*).
  let c = null;
  try {
    const res = await fetch('/__/firebase/init.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('init.json ' + res.status);
    c = await res.json();
    try { localStorage.setItem('tg.fbcfg', JSON.stringify(c)); } catch {}
  } catch (e) {
    try { c = JSON.parse(localStorage.getItem('tg.fbcfg') || 'null'); } catch {}
    if (!c) throw e;
  }
  if (c.projectId !== 'tripgroup' || !c.apiKey || !c.authDomain) throw new Error('Firebase not configured');
  if (!c.databaseURL) c.databaseURL = 'https://tripgroup-default-rtdb.europe-west1.firebasedatabase.app';
  const [appM, authM, fsM, dbM] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-auth.js`),
    import(`${SDK}/firebase-firestore.js`),
    import(`${SDK}/firebase-database.js`),
  ]);
  const app = appM.initializeApp(c); // authDomain left as served (see dev-hub guide, error 3)
  // Persistent Firestore cache: data visible offline, offline writes survive a page reload.
  let db;
  try { db = fsM.initializeFirestore(app, { localCache: fsM.persistentLocalCache({ tabManager: fsM.persistentMultipleTabManager() }) }); }
  catch { db = fsM.getFirestore(app); }
  fb = { app, auth: authM.getAuth(app), db, rtdb: dbM.getDatabase(app),
         // Firestore and Realtime Database export some functions with the same name (serverTimestamp, query,
         // startAt…): the RTDB ones win in `m`; Firestore-only code uses fsServerTimestamp.
         m: { ...authM, ...fsM, ...dbM, rtRef: dbM.ref, rtSet: dbM.set, rtGet: dbM.get, fsServerTimestamp: fsM.serverTimestamp, fsQuery: fsM.query, fsWhere: fsM.where } };
  fb.m.onSnapshot = wrapOnSnapshot(fsM.onSnapshot);
  return fb;
}

// ---------- auth ----------
export function onUser(cb) { return fb.m.onAuthStateChanged(fb.auth, cb); }

export async function signInGoogle() {
  const provider = new fb.m.GoogleAuthProvider();
  try { return await fb.m.signInWithPopup(fb.auth, provider); }
  catch (e) {
    if (e.code === 'auth/popup-blocked') return fb.m.signInWithRedirect(fb.auth, provider);
    throw e;
  }
}
export function signInAnon() { return fb.m.signInAnonymously(fb.auth); }
export function signOut() { return fb.m.signOut(fb.auth); }
export function isGoogle(user) {
  return !!user && user.providerData.some(p => p.providerId === 'google.com');
}

// ---------- groups ----------
const DAY = 86400000;

export async function createGroup(user, name, code, profile) {
  const { doc, setDoc, fsServerTimestamp: serverTimestamp } = fb.m;
  await setDoc(doc(fb.db, 'groups', code), {
    name: name.slice(0, 60), organizerUid: user.uid, createdAt: serverTimestamp(),
    expiresAt: Date.now() + 30 * DAY, saved: false,
  });
  await joinGroup(user, code, profile);
  return code;
}

/** A document from the server, but if the server does not answer within `ms` — from the phone's memory
 *  (offline entry into a known group must work; owner 2026-12-11: never leave the user on "Joining…"). */
async function getFast(ref, ms = 6000) {
  const { getDoc, getDocFromCache } = fb.m;
  const server = getDoc(ref);
  const timeout = new Promise(r => setTimeout(() => r('slow'), ms));
  const first = await Promise.race([server.then(s => ({ s }), e => ({ e })), timeout]);
  if (first !== 'slow' && !first.e) return { s: first.s, cache: !!first.s.metadata?.fromCache };
  // The server said "no access" (e.g. this phone was removed from the group): the cached copy is out of date, never
  // fall back to it. Otherwise a removed member's own cached record says "still a member" and joining is skipped.
  if (first !== 'slow' && first.e?.code === 'permission-denied') throw first.e;
  try { const s = await getDocFromCache(ref); diagSink('cacheRead', { name: refName(ref), why: first === 'slow' ? 'slow' : first.e?.code || 'err' }); return { s, cache: true }; }
  catch { if (first !== 'slow' && first.e) throw first.e; const s = await server; return { s, cache: !!s.metadata?.fromCache }; }
}
export async function getGroup(code) {
  const { doc } = fb.m;
  const { s, cache } = await getFast(doc(fb.db, 'groups', code));
  return s.exists() ? { id: s.id, ...s.data(), _fromCache: cache } : null;
}

export async function joinGroup(user, code, profile) {
  const { doc, setDoc, getDoc, fsServerTimestamp: serverTimestamp } = fb.m;
  const g = await getGroup(code);
  if (!g) return null;
  // Blocked by the organizer: say so instead of a queued write that the server will refuse.
  try { const bn = await getFast(doc(fb.db, 'groups', code, 'bans', user.uid), 4000); if (bn.s.exists()) { const e = new Error('banned'); e.code = 'tg/banned'; throw e; } }
  catch (e) { if (e?.code === 'tg/banned') throw e; }
  let member = false;
  try { member = (await getFast(doc(fb.db, 'groups', code, 'members', user.uid))).s.exists(); } catch {}
  if (!member && g.approval) {
    // Entry by approval (owner 2026-12-20): without the organizer's yes, leave a request and wait.
    let ok = false;
    try { ok = (await getDoc(doc(fb.db, 'groups', code, 'approved', user.uid))).exists(); } catch {}
    if (!ok) {
      await setDoc(doc(fb.db, 'groups', code, 'requests', user.uid), { name: String(profile.name || '').slice(0, 24),
        device: String(profile.device || '').slice(0, 80), provider: profile.provider === 'google' ? 'google' : 'anon', t: Date.now() });
      return { ...g, pending: true };
    }
  }
  if (!member) {
    await queued(setDoc(doc(fb.db, 'groups', code, 'members', user.uid), { ...profile, joinedAt: serverTimestamp() }), 'join');
    await queued(setDoc(doc(fb.db, 'users', user.uid, 'groups', code), { name: g.name, joinedAt: serverTimestamp() }), 'join');
  }
  await queued(fb.m.rtSet(fb.m.rtRef(fb.rtdb, `mem/${code}/${user.uid}`), true), 'join');
  return g;
}

/** Own track colour, visible to the whole group (null = automatic). */
export async function setMemberColor(user, code, color) {
  const { doc, updateDoc } = fb.m;
  await queued(updateDoc(doc(fb.db, 'groups', code, 'members', user.uid), { color: color || null }), 'color');
}

/** Own look on the map (null = as by default), visible to the whole group. */
export async function setMemberProfile(user, code, p) {
  const { doc, updateDoc } = fb.m;
  await queued(updateDoc(doc(fb.db, 'groups', code, 'members', user.uid),
    { ava: p?.ava || null, emoji: p?.emoji || null, tag: (p?.tag || '').trim().slice(0, 30) || null }), 'profile');
}

export async function leaveGroup(user, code) {
  const { doc, deleteDoc } = fb.m;
  await fb.m.rtSet(fb.m.rtRef(fb.rtdb, `pos/${code}/${user.uid}`), null);
  await fb.m.rtSet(fb.m.rtRef(fb.rtdb, `mem/${code}/${user.uid}`), null);
  await deleteDoc(doc(fb.db, 'groups', code, 'members', user.uid));
  await deleteDoc(doc(fb.db, 'users', user.uid, 'groups', code));
  await deleteDoc(doc(fb.db, 'groups', code, 'approved', user.uid)).catch(() => {});
}

// ---------- organizer: remove / block members (owner 2026-12-20) ----------
/** RTDB must know the organizer to let them cut a member's live access; written by the organizer's app. */
export async function claimOrgRtdb(code, uid) {
  try { await fb.m.rtSet(fb.m.rtRef(fb.rtdb, `org/${code}`), uid); } catch {}   // already set (same uid or another) → refused, fine
}
/** Remove a member (e.g. a duplicate entry); block: also prevents joining again. */
export async function removeMember(code, uid, name, block) {
  const { doc, writeBatch } = fb.m;
  if (block) await fb.m.rtSet(fb.m.rtRef(fb.rtdb, `ban/${code}/${uid}`), true);
  await fb.m.rtSet(fb.m.rtRef(fb.rtdb, `pos/${code}/${uid}`), null).catch(() => {});
  await fb.m.rtSet(fb.m.rtRef(fb.rtdb, `mem/${code}/${uid}`), null);
  const b = writeBatch(fb.db);
  if (block) b.set(doc(fb.db, 'groups', code, 'bans', uid), { name: String(name || '').slice(0, 24), t: Date.now() });
  b.delete(doc(fb.db, 'groups', code, 'members', uid));
  b.delete(doc(fb.db, 'groups', code, 'approved', uid));   // coming back needs a new approval (when it is on)
  await b.commit();
}
// ---------- entry by approval (owner 2026-12-20) ----------
export async function setApproval(code, on) {
  const { doc, updateDoc } = fb.m;
  await fb.m.rtSet(fb.m.rtRef(fb.rtdb, `appr/${code}`), !!on);
  await updateDoc(doc(fb.db, 'groups', code), { approval: !!on });
}
export function watchRequests(code, cb) {
  const { collection, onSnapshot } = fb.m;
  return onSnapshot(collection(fb.db, 'groups', code, 'requests'), s => cb(s.docs.map(d => ({ uid: d.id, ...d.data() }))), e => warn('requests', e));
}
/** Let in: approval mark (Firestore) + live access (RTDB), then the request goes away. */
export async function approveRequest(code, uid) {
  const { doc, setDoc, deleteDoc } = fb.m;
  await fb.m.rtSet(fb.m.rtRef(fb.rtdb, `mem/${code}/${uid}`), true);   // first: the newcomer's phone re-writes it on entry
  await setDoc(doc(fb.db, 'groups', code, 'approved', uid), { t: Date.now() });
  await deleteDoc(doc(fb.db, 'groups', code, 'requests', uid));
}
export async function declineRequest(code, uid, name, block) {
  const { doc, deleteDoc, setDoc } = fb.m;
  if (block) {
    await fb.m.rtSet(fb.m.rtRef(fb.rtdb, `ban/${code}/${uid}`), true);
    await setDoc(doc(fb.db, 'groups', code, 'bans', uid), { name: String(name || '').slice(0, 24), t: Date.now() });
  }
  await deleteDoc(doc(fb.db, 'groups', code, 'requests', uid));
}
/** The waiting newcomer watches its request: 'approved' | 'declined' | 'banned' | 'waiting'. */
export function watchMyRequest(code, uid, cb) {
  const { doc, onSnapshot } = fb.m;
  let req = true, appr = false, ban = false;
  const emit = () => cb(ban ? 'banned' : appr ? 'approved' : req ? 'waiting' : 'declined');
  const u = [
    onSnapshot(doc(fb.db, 'groups', code, 'approved', uid), s => { appr = s.exists(); emit(); }, () => {}),
    onSnapshot(doc(fb.db, 'groups', code, 'bans', uid), s => { ban = s.exists(); emit(); }, () => {}),
    onSnapshot(doc(fb.db, 'groups', code, 'requests', uid), s => { if (s.metadata.fromCache) return; req = s.exists(); emit(); }, () => {}),
  ];
  return () => u.forEach(f => f());
}
export async function cancelRequest(code, uid) {
  const { doc, deleteDoc } = fb.m;
  try { await deleteDoc(doc(fb.db, 'groups', code, 'requests', uid)); } catch {}
}

export async function unblock(code, uid) {
  const { doc, deleteDoc } = fb.m;
  await deleteDoc(doc(fb.db, 'groups', code, 'bans', uid));
  await fb.m.rtSet(fb.m.rtRef(fb.rtdb, `ban/${code}/${uid}`), null);
}
export function watchBans(code, cb) {
  const { collection, onSnapshot } = fb.m;
  return onSnapshot(collection(fb.db, 'groups', code, 'bans'), s => cb(s.docs.map(d => ({ uid: d.id, ...d.data() }))), e => warn('bans', e));
}
/** After being removed: forget the group in my list (my own document). */
export async function forgetGroup(user, code) {
  const { doc, deleteDoc } = fb.m;
  try { await deleteDoc(doc(fb.db, 'users', user.uid, 'groups', code)); } catch {}
}
export async function amBanned(user, code) {
  const { doc, getDoc } = fb.m;
  try { return (await getDoc(doc(fb.db, 'groups', code, 'bans', user.uid))).exists(); } catch { return false; }
}

// ---------- group name (owner 2026-12-23: the organizer renames the group) ----------
export async function renameGroup(code, name) {
  const { doc, updateDoc } = fb.m;
  await updateDoc(doc(fb.db, 'groups', code), { name: String(name).slice(0, 40) });
}
/** Live group document: name, organizer, entry by approval. */
export function watchGroup(code, cb) {
  const { doc, onSnapshot } = fb.m;
  return onSnapshot(doc(fb.db, 'groups', code), s => { if (s.exists()) cb({ id: s.id, ...s.data() }); }, e => warn('group', e));
}
/** Keep the name in my own list of groups up to date. */
export async function syncMyGroupName(user, code, name) {
  const { doc, setDoc } = fb.m;
  try { await setDoc(doc(fb.db, 'users', user.uid, 'groups', code), { name }, { merge: true }); } catch {}
}

export async function myGroups(user) {
  const { collection, getDocs } = fb.m;
  const s = await getDocs(collection(fb.db, 'users', user.uid, 'groups'));
  return s.docs.map(d => ({ id: d.id, ...d.data() }));
}

export function watchMembers(code, cb, onErr) {
  const { collection, onSnapshot } = fb.m;
  return onSnapshot(collection(fb.db, 'groups', code, 'members'),
    s => cb(s.docs.map(d => ({ uid: d.id, ...d.data() })), { fromCache: !!s.metadata?.fromCache }),
    e => { warn('members', e); onErr?.(e); });
}

// ---------- owner-managed public config (map keys etc.) ----------
export async function getMapConfig() {
  const { doc, getDoc } = fb.m;
  try { const s = await getDoc(doc(fb.db, 'config', 'maps')); return s.exists() ? s.data() : {}; }
  catch (e) { warn('config', e); return {}; }
}

/** Wake the trip-group-maps worker right away (owner decision 2026-12-01). The token (config/maps.dispatchToken)
 * can only start that repository's workflow; without it the hourly schedule picks the order up. */
let dispatchToken;
export async function wakeMapsWorker() {
  try {
    dispatchToken ??= (await getMapConfig()).dispatchToken || '';
    if (!dispatchToken) return false;
    const r = await fetch('https://api.github.com/repos/yashynvalerii-dev/trip-group-maps/actions/workflows/areas.yml/dispatches', {
      method: 'POST', headers: { Authorization: `Bearer ${dispatchToken}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: 'main' }) });
    if (!r.ok) warn('wake', new Error(`HTTP ${r.status}`));
    return r.ok;
  } catch (e) { warn('wake', e); return false; }
}

// ---------- offline area maps (orders handled by the trip-group-maps worker) ----------
export function watchAreas(gid, cb) {
  const { collection, onSnapshot, fsQuery, fsWhere } = fb.m;
  return onSnapshot(fsQuery(collection(fb.db, 'areas'), fsWhere('gid', '==', gid)),
    s => cb(s.docs.map(d => ({ id: d.id, ...d.data() }))), e => warn('areas', e));
}
export async function orderArea(gid, user, a) {
  const { collection, doc, setDoc } = fb.m;
  const ref = doc(collection(fb.db, 'areas'));
  await queued(setDoc(ref, { gid, name: a.name.slice(0, 60), lat: round(a.lat), lng: round(a.lng), radiusKm: Math.round(a.radiusKm * 10) / 10,
    status: 'requested', requestedBy: user.uid, requestedAt: Date.now() }), 'areaOrder');
  wakeMapsWorker();
  return ref.id;
}
export function reportAreaUse(id) {
  const { doc, updateDoc } = fb.m;
  return queued(updateDoc(doc(fb.db, 'areas', id), { usedAt: Date.now() }), 'areaUse');
}
export function deleteArea(id) {
  const { doc, deleteDoc } = fb.m;
  return queued(deleteDoc(doc(fb.db, 'areas', id)), 'areaDel');
}

// ---------- map catalogue (files published by the trip-group-maps worker; tile sources as URL templates) ----------
export const MAP_PART = 900000;
/** Entries visible in group gid: everyone's, those listing gid, and older entries added in gid. cb(list) */
export function watchCatalog(gid, cb) {
  const { collection, onSnapshot, fsQuery, fsWhere } = fb.m;
  const parts = [{}, {}, {}];
  const emit = () => { const all = {}; for (const p of parts) Object.assign(all, p); cb(Object.values(all)); };
  const qs = [fsWhere('vis', '==', 'all'), fsWhere('gids', 'array-contains', gid), fsWhere('gid', '==', gid)];
  const uns = qs.map((w, i) => onSnapshot(fsQuery(collection(fb.db, 'maps'), w),
    s => { parts[i] = Object.fromEntries(s.docs.map(d => [d.id, { id: d.id, ...d.data() }])); emit(); }, e => warn('catalog', e)));
  return () => uns.forEach(u => u());
}
export function watchHiddenMaps(gid, cb) {
  const { collection, onSnapshot } = fb.m;
  return onSnapshot(collection(fb.db, 'groups', gid, 'mapsHidden'), s => cb(new Set(s.docs.map(d => d.id))), e => warn('mapsHidden', e));
}
export function hideMap(gid, mid, uid, hide = true) {
  const { doc, setDoc, deleteDoc } = fb.m;
  const ref = doc(fb.db, 'groups', gid, 'mapsHidden', mid);
  return queued(hide ? setDoc(ref, { by: uid, t: Date.now() }) : deleteDoc(ref), 'mapHide');
}
export function watchMapsUsage(cb) {
  const { doc, onSnapshot } = fb.m;
  return onSnapshot(doc(fb.db, 'config', 'mapsUsage'), s => cb(s.exists() ? s.data() : null), e => warn('mapsUsage', e));
}
const vis = o => ({ vis: o.vis === 'all' ? 'all' : 'groups', gids: (o.gids || []).slice(0, 10) });
/** Upload a picture / KMZ / KML in parts; the worker publishes it. onProgress(done, total). → entry id */
export async function shareMap(gid, user, meta, bytes, onProgress = () => {}, visibility = {}) {
  const { collection, doc, setDoc, updateDoc, Bytes } = fb.m;
  const ref = doc(collection(fb.db, 'maps'));
  const parts = Math.ceil(bytes.length / MAP_PART);
  await setDoc(ref, { kind: 'file', gid, ...vis({ gids: [gid], ...visibility }), name: meta.name.slice(0, 60), corners: meta.corners.flat().map(x => Math.round(x * 1e6) / 1e6),
    w: meta.w, h: meta.h, mime: meta.mime, size: bytes.length, parts, status: 'uploading', authorUid: user.uid, authorName: meta.authorName.slice(0, 24), t: Date.now() });
  for (let i = 0; i < parts; i++) {
    await setDoc(doc(fb.db, 'maps', ref.id, 'parts', String(i)), { b: Bytes.fromUint8Array(bytes.subarray(i * MAP_PART, (i + 1) * MAP_PART)) });
    onProgress(i + 1, parts);
  }
  await updateDoc(ref, { status: 'requested', editedBy: user.uid, editedAt: Date.now() });
  wakeMapsWorker();
  return ref.id;
}
const tileFields = t => ({ url: t.url, subdomains: t.subdomains || '', minZoom: Math.round(+t.minZoom || 0), maxZoom: Math.round(+t.maxZoom || 19),
  tms: !!t.tms, overlay: !!t.overlay, attribution: (t.attribution || '').slice(0, 200) });
export async function addTileSource(gid, user, t, authorName, visibility = {}) {
  const { collection, doc, setDoc } = fb.m;
  const ref = doc(collection(fb.db, 'maps'));
  await queued(setDoc(ref, { kind: 'tiles', gid, ...vis({ gids: [gid], ...visibility }), name: t.name.slice(0, 60), corners: [0, 0, 0, 0, 0, 0, 0, 0],
    ...tileFields(t), status: 'ready', authorUid: user.uid, authorName: authorName.slice(0, 24), t: Date.now() }), 'tilesAdd');
  return ref.id;
}
/** A Wikimapia filter preset in the catalogue (names and category numbers only). vis: 'all' | 'groups' (this group). */
export async function shareWmFilter(gid, user, p, authorName, visibility = 'groups') {
  const { collection, doc, setDoc } = fb.m;
  const ref = doc(collection(fb.db, 'maps'));
  const cats = p.cats.slice(0, 30).map(x => ({ id: Number.isFinite(x.id) ? x.id : null, name: String(x.name).slice(0, 60) }));
  await queued(setDoc(ref, { kind: 'wmfilter', gid, ...vis({ vis: visibility, gids: [gid] }), name: p.name.slice(0, 60), corners: [0, 0, 0, 0, 0, 0, 0, 0],
    emoji: (p.emoji || '').slice(0, 16), cats, status: 'ready', authorUid: user.uid, authorName: authorName.slice(0, 24), t: Date.now() }), 'wmfShare');
  return ref.id;
}
/** Author edits: name, corners, visibility, tile source fields. */
export function updateMap(id, user, patch) {
  const { doc, updateDoc } = fb.m;
  const o = { editedBy: user.uid, editedAt: Date.now() };
  if (patch.name != null) o.name = patch.name.slice(0, 60);
  if (patch.corners) o.corners = patch.corners.flat().map(x => Math.round(x * 1e6) / 1e6);
  if (patch.vis) Object.assign(o, vis(patch));
  if (patch.tiles) Object.assign(o, tileFields(patch.tiles));
  return queued(updateDoc(doc(fb.db, 'maps', id), o), 'mapEdit');
}
export function deleteMap(id) {
  const { doc, deleteDoc } = fb.m;
  return queued(deleteDoc(doc(fb.db, 'maps', id)), 'mapDel');
}

// ---------- points ----------
/** Point + its photos in one atomic batch. photos: [{ full: Uint8Array, thumb: dataURL, w, h }] */
export async function addPoint(code, user, p, photos = []) {
  const { collection, doc, writeBatch, Bytes, fsServerTimestamp } = fb.m;
  const b = writeBatch(fb.db);
  const pref = doc(collection(fb.db, 'groups', code, 'points'));
  const media = [];
  for (const ph of photos.slice(0, MAX_PHOTOS)) {
    const mref = doc(collection(fb.db, 'groups', code, 'media'));
    b.set(mref, { pointId: pref.id, authorUid: user.uid, kind: 'photo', mime: 'image/jpeg', w: ph.w, h: ph.h,
      bytes: Bytes.fromUint8Array(ph.full), t: Date.now() });
    media.push({ id: mref.id, kind: 'photo', w: ph.w, h: ph.h, thumb: ph.thumb });
  }
  b.set(pref, {
    authorUid: user.uid, authorName: p.authorName.slice(0, 24), emoji: p.emoji, name: (p.name || '').slice(0, 40), text: p.text.slice(0, 500),
    lat: round(p.lat), lng: round(p.lng), t: Date.now(), createdAt: fsServerTimestamp(), media, ...(p.folder ? { folder: p.folder } : {}),
    ...(p.links?.length ? { links: p.links.slice(0, 5) } : {}),
  });
  return queued(b.commit(), 'pointAdd');
}
/** Edit: emoji/name/text/position, keep some photos, add new ones, delete removed ones — one batch. */
export async function updatePoint(code, user, point, { emoji, name = '', text, lat, lng, keep = [], add = [], links = point.links || [] }) {
  const { collection, doc, writeBatch, Bytes, fsServerTimestamp } = fb.m;
  const b = writeBatch(fb.db);
  const keepIds = new Set(keep.map(m => m.id));
  for (const m of point.media || []) if (!keepIds.has(m.id)) b.delete(doc(fb.db, 'groups', code, 'media', m.id));
  const media = [...keep];
  for (const ph of add.slice(0, 3 - keep.length)) {
    const mref = doc(collection(fb.db, 'groups', code, 'media'));
    b.set(mref, { pointId: point.id, authorUid: user.uid, kind: 'photo', mime: 'image/jpeg', w: ph.w, h: ph.h,
      bytes: Bytes.fromUint8Array(ph.full), t: Date.now() });
    media.push({ id: mref.id, kind: 'photo', w: ph.w, h: ph.h, thumb: ph.thumb });
  }
  b.update(doc(fb.db, 'groups', code, 'points', point.id), {
    emoji, name: name.slice(0, 40), text: text.slice(0, 500), lat: round(lat), lng: round(lng), media, links: links.slice(0, 5), editedBy: user.uid, editedAt: fsServerTimestamp(),
  });
  return queued(b.commit(), 'pointEdit');
}

/** Import many points: items [{lat,lng,name,text,t,photos:[]}]; batches stay below Firestore's 500 writes. */
export async function importPoints(code, user, authorName, emoji, items, onProgress = () => {}) {
  const { collection, doc, writeBatch, Bytes, fsServerTimestamp } = fb.m;
  let b = writeBatch(fb.db), ops = 0, bytes = 0, done = 0;
  const flush = async () => { if (ops) await b.commit(); b = writeBatch(fb.db); ops = 0; bytes = 0; };
  for (const it of items) {
    const size = (it.photos || []).reduce((a, p) => a + p.full.length + p.thumb.length, 0);
    if (ops + MAX_PHOTOS + 1 > 400 || bytes + size > 8_000_000) await flush();
    const pref = doc(collection(fb.db, 'groups', code, 'points'));
    const media = [];
    for (const ph of (it.photos || []).slice(0, MAX_PHOTOS)) {
      const mref = doc(collection(fb.db, 'groups', code, 'media'));
      b.set(mref, { pointId: pref.id, authorUid: user.uid, kind: 'photo', mime: 'image/jpeg', w: ph.w, h: ph.h,
        bytes: Bytes.fromUint8Array(ph.full), t: Date.now() });
      media.push({ id: mref.id, kind: 'photo', w: ph.w, h: ph.h, thumb: ph.thumb }); ops++;
    }
    b.set(pref, { authorUid: user.uid, authorName: authorName.slice(0, 24), emoji, name: (it.name || '').slice(0, 40), text: it.text.slice(0, 500),
      lat: round(it.lat), lng: round(it.lng), t: Math.round(it.t || Date.now()), createdAt: fsServerTimestamp(), media, ...(it.folder ? { folder: it.folder } : {}) });
    ops++; bytes += size; done++;
    onProgress(done);
  }
  await flush();
}

/** Full photo bytes (for KMZ export). */
export async function loadPhotoBytes(code, id) {
  const { doc, getDoc } = fb.m;
  const s = await getDoc(doc(fb.db, 'groups', code, 'media', id));
  return s.exists() ? s.data().bytes.toUint8Array() : null;
}

export async function deletePoint(code, point) {
  const { doc, writeBatch } = fb.m;
  const b = writeBatch(fb.db);
  for (const m of point.media || []) b.delete(doc(fb.db, 'groups', code, 'media', m.id));
  b.delete(doc(fb.db, 'groups', code, 'points', point.id));
  const r = await queued(b.commit(), 'pointDel');
  dropComments(code, 'points', point.id);
  return r;
}
/** Full-size photo as an object URL. */
export async function loadPhoto(code, id) {
  const { doc, getDoc } = fb.m;
  const s = await getDoc(doc(fb.db, 'groups', code, 'media', id));
  if (!s.exists()) throw new Error('not found');
  const d = s.data();
  return URL.createObjectURL(new Blob([d.bytes.toUint8Array()], { type: d.mime || 'image/jpeg' }));
}
export function watchPoints(code, cb) {
  const { collection, onSnapshot } = fb.m;
  return onSnapshot(collection(fb.db, 'groups', code, 'points'), { includeMetadataChanges: true },
    s => cb(s.docs.map(d => ({ id: d.id, ...d.data() })), s.docs.filter(d => d.metadata.hasPendingWrites).length), e => warn('points', e));
}

// ---------- routes (drawn) & recorded tracks ----------
const cleanPts = pts => pts.map(p => {
  const o = { lat: round(p.lat), lng: round(p.lng) };
  if (Number.isFinite(p.t)) o.t = Math.round(p.t);
  if (Number.isFinite(p.alt)) o.alt = Math.round(p.alt * 10) / 10;
  return o;
});
export async function addRoute(code, user, r) {
  const { collection, doc, setDoc, fsServerTimestamp } = fb.m;
  const ref = doc(collection(fb.db, 'groups', code, 'routes'));
  await queued(setDoc(ref, {
    kind: r.kind, authorUid: user.uid, authorName: r.authorName.slice(0, 24), name: (r.name || '').slice(0, 60), color: r.color,
    pts: cleanPts(r.pts), t: Math.round(r.t || Date.now()), dist: Math.round(r.dist || 0), dur: Math.round(r.dur || 0), createdAt: fsServerTimestamp(),
    ...(r.folder ? { folder: r.folder } : {}),
  }), 'routeAdd');
  return ref.id;
}
export async function updateRoute(code, user, id, patch) {
  const { doc, updateDoc, fsServerTimestamp } = fb.m;
  const o = { editedBy: user.uid, editedAt: fsServerTimestamp() };
  if ('name' in patch) o.name = (patch.name || '').slice(0, 60);
  if ('color' in patch) o.color = patch.color;
  if ('pts' in patch) { o.pts = cleanPts(patch.pts); o.dist = Math.round(patch.dist || 0); }
  return queued(updateDoc(doc(fb.db, 'groups', code, 'routes', id), o), 'routeEdit');
}
export function deleteRoute(code, id) {
  const { doc, deleteDoc } = fb.m;
  const r = queued(deleteDoc(doc(fb.db, 'groups', code, 'routes', id)), 'routeDel');
  r.then(() => dropComments(code, 'routes', id), () => {});
  return r;
}
export function watchRoutes(code, cb) {
  const { collection, onSnapshot } = fb.m;
  return onSnapshot(collection(fb.db, 'groups', code, 'routes'), { includeMetadataChanges: true },
    s => cb(s.docs.map(d => ({ id: d.id, ...d.data() })), s.docs.filter(d => d.metadata.hasPendingWrites).length), e => warn('routes', e));
}

// ---------- shapes (Leaflet-Geoman) ----------
const SHAPE_FIELDS = ['geo', 'c', 'r', 'text', 'style', 'label', 'measure'];
function shapeFields(o) {
  const out = {};
  for (const k of SHAPE_FIELDS) if (k in o && o[k] != null) out[k] = k === 'text' ? String(o[k]).slice(0, 200) : o[k];
  return out;
}
export async function addShape(code, user, s) {
  const { collection, doc, setDoc, fsServerTimestamp } = fb.m;
  const ref = doc(collection(fb.db, 'groups', code, 'shapes'));
  return queued(setDoc(ref, { kind: s.kind, authorUid: user.uid, authorName: s.authorName.slice(0, 24), ...shapeFields(s),
    t: Date.now(), createdAt: fsServerTimestamp(), ...(s.folder ? { folder: s.folder } : {}) }), 'shapeAdd');
}
export async function updateShape(code, user, id, patch) {
  const { doc, updateDoc, fsServerTimestamp } = fb.m;
  return queued(updateDoc(doc(fb.db, 'groups', code, 'shapes', id), { ...shapeFields(patch), editedBy: user.uid, editedAt: fsServerTimestamp() }), 'shapeEdit');
}
export function deleteShape(code, id) {
  const { doc, deleteDoc } = fb.m;
  const r = queued(deleteDoc(doc(fb.db, 'groups', code, 'shapes', id)), 'shapeDel');
  r.then(() => dropComments(code, 'shapes', id), () => {});
  return r;
}
export function watchShapes(code, cb) {
  const { collection, onSnapshot } = fb.m;
  return onSnapshot(collection(fb.db, 'groups', code, 'shapes'), { includeMetadataChanges: true },
    s => cb(s.docs.map(d => ({ id: d.id, ...d.data() })), s.docs.filter(d => d.metadata.hasPendingWrites).length), e => warn('shapes', e));
}

// ---------- attention alerts ----------
export function watchAlerts(code, cb) {
  const { collection, onSnapshot } = fb.m;
  return onSnapshot(collection(fb.db, 'groups', code, 'alerts'), s => cb(s.docs.map(d => ({ id: d.id, ...d.data() }))), e => warn('alerts', e));
}
export function addAlert(code, user, a) {
  const { collection, doc, setDoc, fsServerTimestamp } = fb.m;
  return queued(setDoc(doc(collection(fb.db, 'groups', code, 'alerts')), { type: a.type, text: (a.text || '').slice(0, 100), lat: round(a.lat), lng: round(a.lng),
    authorUid: user.uid, authorName: a.authorName.slice(0, 24), t: Date.now(), createdAt: fsServerTimestamp(), active: true, seen: {} }), 'alertAdd');
}
export function endAlert(code, user, id) {
  const { doc, updateDoc, fsServerTimestamp } = fb.m;
  return queued(updateDoc(doc(fb.db, 'groups', code, 'alerts', id), { active: false, endedBy: user.uid, endedAt: fsServerTimestamp() }), 'alertEnd');
}
export function seeAlert(code, user, id) {
  const { doc, updateDoc } = fb.m;
  return queued(updateDoc(doc(fb.db, 'groups', code, 'alerts', id), { [`seen.${user.uid}`]: Date.now() }), 'alertSeen');
}
export function deleteAlert(code, id) {
  const { doc, deleteDoc } = fb.m;
  // only used for cleaning up old ended alerts: two phones may race for the same one, so failures are not errors
  return deleteDoc(doc(fb.db, 'groups', code, 'alerts', id));
}

// ---------- comments ----------
export function watchComments(code, cb) {
  const { collection, onSnapshot } = fb.m;
  return onSnapshot(collection(fb.db, 'groups', code, 'comments'), s => cb(s.docs.map(d => ({ id: d.id, ...d.data() }))), e => warn('comments', e));
}
/** Comment + its photos (≤ 3, same compression as point photos) in one atomic batch. */
export function addComment(code, user, col, oid, authorName, text, photos = [], links = []) {
  const { collection, doc, writeBatch, Bytes, fsServerTimestamp } = fb.m;
  const b = writeBatch(fb.db);
  const cref = doc(collection(fb.db, 'groups', code, 'comments'));
  const media = [];
  for (const ph of photos.slice(0, MAX_PHOTOS)) {
    const mref = doc(collection(fb.db, 'groups', code, 'media'));
    b.set(mref, { commentId: cref.id, authorUid: user.uid, kind: 'photo', mime: 'image/jpeg', w: ph.w, h: ph.h,
      bytes: Bytes.fromUint8Array(ph.full), t: Date.now() });
    media.push({ id: mref.id, kind: 'photo', w: ph.w, h: ph.h, thumb: ph.thumb });
  }
  b.set(cref, { col, oid, authorUid: user.uid, authorName: authorName.slice(0, 24), text: text.slice(0, 500), t: Date.now(),
    createdAt: fsServerTimestamp(), ...(media.length ? { media } : {}), ...(links.length ? { links: links.slice(0, 5) } : {}) });
  return queued(b.commit(), 'commentAdd');
}
export function editComment(code, id, text) {
  const { doc, updateDoc, fsServerTimestamp } = fb.m;
  return queued(updateDoc(doc(fb.db, 'groups', code, 'comments', id), { text: text.slice(0, 500), edited: true, editedAt: fsServerTimestamp() }), 'commentEdit');
}
/** Comment and its photos go together (author or organizer). */
export function deleteComment(code, id, media = []) {
  const { doc, writeBatch } = fb.m;
  const b = writeBatch(fb.db);
  b.delete(doc(fb.db, 'groups', code, 'comments', id));
  for (const m of media) b.delete(doc(fb.db, 'groups', code, 'media', m.id));
  return queued(b.commit(), 'commentDel');
}
/** After an object is deleted its comments go too (rules allow it once the object is gone). Best effort. */
export async function dropComments(code, col, oid) {
  try {
    const { collection, getDocs, fsQuery, fsWhere, doc, deleteDoc } = fb.m;
    const s = await getDocs(fsQuery(collection(fb.db, 'groups', code, 'comments'), fsWhere('oid', '==', oid)));
    for (const d of s.docs) {
      if (d.data().col !== col) continue;
      await queued(deleteDoc(doc(fb.db, 'groups', code, 'comments', d.id)), 'commentDel');
      // photos after the comment: once it is gone, rules let any member clean them up
      for (const m of d.data().media || []) await queued(deleteDoc(doc(fb.db, 'groups', code, 'media', m.id)), 'commentDel').catch(() => {});
    }
  } catch (e) { warn('commentsDrop', e); }
}

// ---------- folders ----------
export function watchFolders(code, cb) {
  const { collection, onSnapshot } = fb.m;
  return onSnapshot(collection(fb.db, 'groups', code, 'folders'), s => cb(s.docs.map(d => ({ id: d.id, ...d.data() }))), e => warn('folders', e));
}
/** f: { name, emoji, color, parent, depth, authorName } → new id */
export async function addFolder(code, user, f) {
  const { collection, doc, setDoc, fsServerTimestamp } = fb.m;
  const ref = doc(collection(fb.db, 'groups', code, 'folders'));
  await queued(setDoc(ref, { name: f.name.slice(0, 40), emoji: f.emoji || '', color: f.color, parent: f.parent || null, depth: f.depth,
    authorUid: user.uid, authorName: f.authorName.slice(0, 24), t: Date.now(), createdAt: fsServerTimestamp() }), 'folderAdd');
  return ref.id;
}
export function updateFolder(code, user, id, patch) {
  const { doc, updateDoc, fsServerTimestamp } = fb.m;
  return queued(updateDoc(doc(fb.db, 'groups', code, 'folders', id), {
    name: patch.name.slice(0, 40), emoji: patch.emoji || '', color: patch.color, editedBy: user.uid, editedAt: fsServerTimestamp() }), 'folderEdit');
}
export function deleteFolder(code, id) {
  const { doc, deleteDoc } = fb.m;
  return queued(deleteDoc(doc(fb.db, 'groups', code, 'folders', id)), 'folderDel');
}
/** Put objects into a folder (null = none). items: [{ col: 'points'|'routes'|'shapes', id }] */
export async function moveToFolder(code, user, items, folder) {
  const { doc, writeBatch, fsServerTimestamp } = fb.m;
  for (let i = 0; i < items.length; i += 400) {
    const b = writeBatch(fb.db);
    for (const it of items.slice(i, i + 400))
      b.update(doc(fb.db, 'groups', code, it.col, it.id), { folder: folder || null, editedBy: user.uid, editedAt: fsServerTimestamp() });
    await queued(b.commit(), 'folderMove');
  }
}

// ---------- positions & tracks ----------
// Track points go through a queue kept on the device: a point written while offline survives a reload.
const QKEY = 'tg.trkq', QMAX = 5000;
const loadQ = () => { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch { return []; } };
const saveQ = q => { try { localStorage.setItem(QKEY, JSON.stringify(q.slice(-QMAX))); } catch {} };
let trkQ = null;
const q = () => (trkQ ??= loadQ());
function writeTrack(item) {
  const { rtRef, rtSet } = fb.m;
  rtSet(rtRef(fb.rtdb, item.path), item.val)
    .then(() => dropQ(item.path))
    .catch(e => { if (/permission/i.test(e?.code || e?.message || '')) dropQ(item.path); else warn('trk', e); });
}
function dropQ(path) { trkQ = q().filter(x => x.path !== path); saveQ(trkQ); }
export function pendingTrack() { return q().length; }
/** Re-send queued track points (after a reload). Already stored points are refused by the rules and dropped. */
export function replayTrackQueue(uid) { for (const it of q().filter(x => x.uid === uid)) writeTrack(it); }

export function sendPosition(code, uid, fix, hd = null) {
  const { rtRef, rtSet, push } = fb.m;
  const p = { lat: round(fix.lat), lng: round(fix.lng), acc: Math.round(fix.acc || 0), t: fix.t, ...(Number.isFinite(hd) ? { hd, hdT: fix.t } : {}) };
  rtSet(rtRef(fb.rtdb, `pos/${code}/${uid}`), p).catch(e => warn('pos', e));
  const key = push(rtRef(fb.rtdb, `trk/${code}/${uid}`)).key;
  const item = { uid, path: `trk/${code}/${uid}/${key}`, val: { lat: p.lat, lng: p.lng, t: p.t } };
  trkQ = [...q(), item]; saveQ(trkQ);
  writeTrack(item);
}
/** Direction only (turned on the spot): no new position or track point. */
export function sendHeading(code, uid, hd) {
  const { rtRef, update } = fb.m;
  update(rtRef(fb.rtdb, `pos/${code}/${uid}`), { hd, hdT: Date.now() }).catch(e => warn('hd', e));
}
/** "I'm here" while standing still: only the hb time, no new track point. */
export function heartbeat(code, uid) {
  const { rtRef, update } = fb.m;
  update(rtRef(fb.rtdb, `pos/${code}/${uid}`), { hb: Date.now() }).catch(e => warn('hb', e));
}
const round = x => Math.round(x * 1e6) / 1e6;

export function watchPositions(code, cb) {
  const { rtRef, onValue } = fb.m;
  return onValue(rtRef(fb.rtdb, `pos/${code}`), s => cb(s.val() || {}),
    e => warn('positions', e));
}

/** Track points of one member since `since` (ms); cb(point) for each new point. */
export function watchTrack(code, uid, since, cb) {
  const { rtRef, query, orderByChild, startAt, onChildAdded } = fb.m;
  const q = query(rtRef(fb.rtdb, `trk/${code}/${uid}`), orderByChild('t'), startAt(since));
  return onChildAdded(q, s => cb(s.val()), e => warn('track', e));
}

export function watchConnection(cb) {
  const { rtRef, onValue } = fb.m;
  return onValue(rtRef(fb.rtdb, '.info/connected'), s => cb(!!s.val()));
}

// ---------- technical reports (diag_reports) ----------
export const diagBackend = {
  async getRoot(id) {
    const { doc, getDoc } = fb.m;
    const s = await getDoc(doc(fb.db, 'diag_reports', id));
    return s.exists() ? s.data() : null;
  },
  async commit(id, root, parts) {
    const uid = fb.auth.currentUser?.uid; if (!uid) throw new Error('not signed in');
    const { doc, writeBatch } = fb.m;
    const b = writeBatch(fb.db);
    for (const p of parts) b.set(doc(fb.db, 'diag_reports', id, 'parts', p.id), { ...p.data, ownerUid: uid });
    b.set(doc(fb.db, 'diag_reports', id), { ...root, ownerUid: uid });
    await b.commit();
  },
};
