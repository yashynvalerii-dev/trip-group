// Firestore rules on the local emulator (CI). Fake identities only.
// Run: npx firebase emulators:exec --only firestore --project demo-test "node test/firestore-rules.test.mjs"
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, deleteDoc, writeBatch, collection, getDocs, updateDoc, Bytes, query, where } from 'firebase/firestore';

const OWNER = 'owner@example.test', RID = '11111111-2222-4333-8444-555555555555', G = 'ABCDEFGH';
const env = await initializeTestEnvironment({ projectId: 'demo-test', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
await env.withSecurityRulesDisabled(async c => { await setDoc(doc(c.firestore(), 'access', 'owner'), { email: OWNER }); });
const google = (uid, email) => env.authenticatedContext(uid, { email, email_verified: true, firebase: { sign_in_provider: 'google.com' } }).firestore();
const anon = uid => env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
const owner = google('U0', OWNER), org = google('U1', 'org@example.test'), a2 = anon('U2'), a3 = anon('U3');
const nobody = env.unauthenticatedContext().firestore();

// ---- groups ----
const g = { name: 'Trip', organizerUid: 'U1', createdAt: 1, expiresAt: 2, saved: false };
await assertFails(setDoc(doc(a2, 'groups', G), { ...g, organizerUid: 'U2' }));        // anonymous cannot create
await assertFails(setDoc(doc(org, 'groups', 'abc'), g));                                // bad code
await assertFails(setDoc(doc(org, 'groups', G), { ...g, organizerUid: 'U9' }));         // must be self
await assertSucceeds(setDoc(doc(org, 'groups', G), g));
await assertFails(getDocs(collection(a2, 'groups')));                                   // never listable
await assertFails(getDoc(doc(nobody, 'groups', G)));
await assertSucceeds(getDoc(doc(a2, 'groups', G)));                                     // by code
const m = (name, provider = 'anon') => ({ name, photo: null, provider, device: 'x', joinedAt: 1 });
await assertSucceeds(setDoc(doc(org, 'groups', G, 'members', 'U1'), m('org', 'google')));
await assertFails(getDocs(collection(a2, 'groups', G, 'members')));                     // not yet a member
await assertFails(setDoc(doc(a2, 'groups', G, 'members', 'U3'), m('fake')));           // only self
await assertSucceeds(setDoc(doc(a2, 'groups', G, 'members', 'U2'), m('fox')));
await assertSucceeds(getDocs(collection(a2, 'groups', G, 'members')));
await assertSucceeds(updateDoc(doc(a2, 'groups', G, 'members', 'U2'), { color: '#1e88e5' }));
await assertSucceeds(updateDoc(doc(a2, 'groups', G, 'members', 'U2'), { color: null }));
await assertFails(updateDoc(doc(a2, 'groups', G, 'members', 'U2'), { color: 'red; x' }));
await assertSucceeds(updateDoc(doc(a2, 'groups', G, 'members', 'U2'), { ava: 'data:image/jpeg;base64,/9j/AAA=', emoji: null, tag: 'фотограф' }));
await assertSucceeds(updateDoc(doc(a2, 'groups', G, 'members', 'U2'), { ava: null, emoji: '🦊', tag: null }));
await assertFails(updateDoc(doc(a2, 'groups', G, 'members', 'U2'), { ava: 'https://evil.example/x.png' }));
await assertFails(updateDoc(doc(a2, 'groups', G, 'members', 'U2'), { ava: 'data:image/jpeg;base64,' + 'A'.repeat(24001) }));
await assertFails(updateDoc(doc(a2, 'groups', G, 'members', 'U2'), { tag: 'x'.repeat(31) }));
await assertFails(updateDoc(doc(org, 'groups', G, 'members', 'U2'), { tag: 'not mine' }));
await assertFails(updateDoc(doc(a2, 'groups', G, 'members', 'U1'), { color: '#000000' }));   // not own
await assertFails(setDoc(doc(a3, 'groups', 'ZZZZZZZZ', 'members', 'U3'), m('x')));      // group must exist
await assertFails(updateDoc(doc(a2, 'groups', G), { name: 'mine' }));                   // not organizer
await assertSucceeds(updateDoc(doc(org, 'groups', G), { name: 'Trip 2' }));
await assertFails(updateDoc(doc(org, 'groups', G), { organizerUid: 'U3' }));            // U3 not a member
await assertSucceeds(updateDoc(doc(org, 'groups', G), { organizerUid: 'U2' }));         // hand over
await assertSucceeds(deleteDoc(doc(a2, 'groups', G, 'members', 'U1')));                 // new organizer may remove
await assertFails(deleteDoc(doc(org, 'groups', G)));

// ---- points (G: organizer now U2, members U2 + U1 removed; add U3 as member) ----
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'members', 'U3'), m('owl')));
const pt = (uid, o = {}) => ({ authorUid: uid, authorName: 'n', emoji: '⛺', text: 'camp', lat: 50.1, lng: 11.2, t: 1, createdAt: 1, ...o });
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'points', 'P1'), pt('U3')));
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'points', 'P2'), pt('U3')));
await assertFails(setDoc(doc(a3, 'groups', G, 'points', 'P3'), pt('U2')));                // must be own uid
await assertFails(setDoc(doc(a3, 'groups', G, 'points', 'P4'), pt('U3', { text: 'x'.repeat(501) })));
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'points', 'PN1'), pt('U3', { name: 'Родник' })));
await assertFails(setDoc(doc(a3, 'groups', G, 'points', 'PN2'), pt('U3', { name: 'x'.repeat(41) })));
await assertFails(setDoc(doc(a3, 'groups', G, 'points', 'PN3'), pt('U3', { name: 5 })));
await assertSucceeds(updateDoc(doc(a3, 'groups', G, 'points', 'PN1'), { name: 'Стоянка', editedBy: 'U3', editedAt: 2 }));
await assertSucceeds(deleteDoc(doc(a3, 'groups', G, 'points', 'PN1')));
await assertFails(setDoc(doc(a3, 'groups', G, 'points', 'P5'), pt('U3', { emoji: '' })));
await assertFails(setDoc(doc(a3, 'groups', G, 'points', 'P6'), pt('U3', { lat: 95 })));
await assertFails(setDoc(doc(org, 'groups', G, 'points', 'P7'), pt('U1')));               // U1 no longer a member
await assertFails(getDocs(collection(org, 'groups', G, 'points')));
await assertSucceeds(getDocs(collection(a2, 'groups', G, 'points')));
await assertFails(updateDoc(doc(a3, 'groups', G, 'points', 'P1'), { text: 'edited' }));                // editedBy missing
await assertSucceeds(updateDoc(doc(a3, 'groups', G, 'points', 'P1'), { text: 'edited', lat: 50.2, editedBy: 'U3', editedAt: 2 }));
await assertSucceeds(updateDoc(doc(a2, 'groups', G, 'points', 'P1'), { emoji: '🔥', editedBy: 'U2', editedAt: 3 }));     // organizer
await assertFails(updateDoc(doc(a3, 'groups', G, 'points', 'P1'), { authorUid: 'U2', editedBy: 'U3' }));               // author fixed
await assertFails(updateDoc(doc(a3, 'groups', G, 'points', 'P1'), { t: 5, editedBy: 'U3' }));                          // time fixed
await assertFails(updateDoc(doc(a3, 'groups', G, 'points', 'P1'), { lat: 99, editedBy: 'U3' }));
await assertSucceeds(deleteDoc(doc(a3, 'groups', G, 'points', 'P1')));                    // author
await assertSucceeds(deleteDoc(doc(a2, 'groups', G, 'points', 'P2')));                    // organizer

// ---- photos ----
const ph = (uid, n = 1000, o = {}) => ({ pointId: 'P9', authorUid: uid, kind: 'photo', mime: 'image/jpeg', w: 10, h: 10,
  bytes: Bytes.fromUint8Array(new Uint8Array(n)), t: 1, ...o });
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'points', 'P9'), pt('U3', { media: [{ id: 'M1', kind: 'photo', w: 10, h: 10, thumb: 'data:' }] })));
await assertFails(setDoc(doc(a3, 'groups', G, 'points', 'P8'), pt('U3', { media: Array.from({ length: 11 }, (_, i) => i) })));      // max 10
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'media', 'M1'), ph('U3')));
await assertFails(setDoc(doc(a3, 'groups', G, 'media', 'M2'), ph('U3', 500001)));                         // too big
await assertFails(setDoc(doc(a3, 'groups', G, 'media', 'M3'), ph('U2')));                                // not own
await assertFails(setDoc(doc(a3, 'groups', G, 'media', 'M4'), ph('U3', 10, { kind: 'video' })));
await assertSucceeds(getDoc(doc(a2, 'groups', G, 'media', 'M1')));
await assertFails(getDoc(doc(org, 'groups', G, 'media', 'M1')));                                         // not a member
await assertSucceeds(deleteDoc(doc(a2, 'groups', G, 'media', 'M1')));                                    // organizer
await assertSucceeds(setDoc(doc(a2, 'groups', G, 'media', 'M5'), ph('U2')));                              // organizer adds photo to P9
await assertSucceeds(deleteDoc(doc(a3, 'groups', G, 'media', 'M5')));                                    // point author removes it

// ---- routes (members: U2 organizer, U3) ----
const rt = (uid, o = {}) => ({ kind: 'drawn', authorUid: uid, authorName: 'n', name: 'r', color: '#1e88e5',
  pts: [{ lat: 50, lng: 11 }, { lat: 50.1, lng: 11.1 }], t: 1, dist: 100, dur: 0, createdAt: 1, ...o });
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'routes', 'R1'), rt('U3')));
// shapes
const sh = (uid, o = {}) => ({ kind: 'line', authorUid: uid, authorName: 'n', geo: '{"type":"LineString","coordinates":[[1,2],[3,4]]}', style: { color: '#e53935' }, t: 1, createdAt: 1, ...o });
const sh0 = sh; const shc = (uid, o) => Object.fromEntries(Object.entries(sh0(uid, o)).filter(([, v]) => v !== null));
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'shapes', 'S1'), sh('U3')));
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'shapes', 'S2'), shc('U3', { kind: 'circle', geo: null, c: [50, 11], r: 120 })));
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'shapes', 'S3'), shc('U3', { kind: 'text', geo: null, c: [50, 11], text: 'Зона Б' })));
await assertFails(setDoc(doc(a3, 'groups', G, 'shapes', 'S4'), sh('U2')));                                  // own uid only
await assertFails(setDoc(doc(a3, 'groups', G, 'shapes', 'S5'), sh('U3', { kind: 'blob' })));
await assertFails(setDoc(doc(a3, 'groups', G, 'shapes', 'S6'), sh('U3', { kind: 'circle', c: [1], r: 5 })));
await assertFails(setDoc(doc(a3, 'groups', G, 'shapes', 'S7'), sh('U3', { geo: 'x'.repeat(900001) })));
await assertFails(setDoc(doc(a3, 'groups', G, 'shapes', 'S8'), sh('U3', { kind: 'circle', c: [1, 2], r: 0 })));
await assertFails(setDoc(doc(a3, 'groups', G, 'shapes', 'S9'), shc('U3', { kind: 'polygon', geo: null, c: [1, 2] })));   // polygon needs geo
await assertSucceeds(getDocs(collection(a2, 'groups', G, 'shapes')));
await assertFails(updateDoc(doc(a3, 'groups', G, 'shapes', 'S1'), { kind: 'polygon', editedBy: 'U3', editedAt: 2 }));     // kind fixed
await assertSucceeds(updateDoc(doc(a3, 'groups', G, 'shapes', 'S1'), { style: { color: '#1e88e5' }, editedBy: 'U3', editedAt: 2 }));
await assertSucceeds(deleteDoc(doc(a3, 'groups', G, 'shapes', 'S2')));
await assertSucceeds(updateDoc(doc(a3, 'groups', G, 'shapes', 'S1'), { label: { text: 'Тропа', size: 14 }, measure: true, editedBy: 'U3', editedAt: 3 }));
await assertFails(updateDoc(doc(a3, 'groups', G, 'shapes', 'S1'), { measure: 'yes', editedBy: 'U3', editedAt: 4 }));
// Wikimapia filter presets in the catalogue
const wf = (uid, o = {}) => ({ kind: 'wmfilter', gid: G, gids: [G], vis: 'groups', name: 'Заброшки', corners: [0, 0, 0, 0, 0, 0, 0, 0], emoji: '🏚',
  cats: [{ id: null, name: 'ruins' }], status: 'ready', authorUid: uid, authorName: 'x', t: 1, ...o });
await assertSucceeds(setDoc(doc(a3, 'maps', 'WF1'), wf('U3')));
await assertFails(setDoc(doc(a3, 'maps', 'WF2'), wf('U3', { cats: [] })));
await assertFails(setDoc(doc(a3, 'maps', 'WF3'), wf('U3', { url: 'https://x' })));
await assertFails(setDoc(doc(a3, 'maps', 'WF4'), wf('U2')));
await assertSucceeds(deleteDoc(doc(a3, 'maps', 'WF1')));
// alerts
const al = (uid, o = {}) => ({ type: 'danger', text: 'Обвал', lat: 50, lng: 11, authorUid: uid, authorName: 'x', t: Date.now(), active: true, seen: {}, ...o });
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'alerts', 'A1'), al('U3')));
await assertFails(setDoc(doc(a3, 'groups', G, 'alerts', 'A2'), al('U3', { type: 'sos' })));
await assertFails(setDoc(doc(a3, 'groups', G, 'alerts', 'A3'), al('U3', { text: 'x'.repeat(101) })));
await assertFails(setDoc(doc(a3, 'groups', G, 'alerts', 'A4'), al('U3', { seen: { U2: 1 } })));
await assertFails(setDoc(doc(a3, 'groups', G, 'alerts', 'A5'), al('U2')));
await assertSucceeds(updateDoc(doc(a2, 'groups', G, 'alerts', 'A1'), { 'seen.U2': 5 }));                 // own mark
await assertFails(updateDoc(doc(a2, 'groups', G, 'alerts', 'A1'), { 'seen.U3': 5 }));                    // not someone else's
await assertFails(updateDoc(doc(a2, 'groups', G, 'alerts', 'A1'), { text: 'другое' }));
await assertSucceeds(setDoc(doc(a2, 'groups', G, 'alerts', 'A6'), al('U2')));
await assertFails(updateDoc(doc(a3, 'groups', G, 'alerts', 'A6'), { active: false, endedBy: 'U3', endedAt: 1 }));   // not author/organizer
await assertFails(deleteDoc(doc(a3, 'groups', G, 'alerts', 'A6')));                                               // active, fresh
await assertSucceeds(updateDoc(doc(a3, 'groups', G, 'alerts', 'A1'), { active: false, endedBy: 'U3', endedAt: 1 }));   // author ends
await assertFails(updateDoc(doc(a3, 'groups', G, 'alerts', 'A1'), { active: true, endedBy: 'U3', endedAt: 2 }));
await assertSucceeds(updateDoc(doc(a2, 'groups', G, 'alerts', 'A6'), { active: false, endedBy: 'U2', endedAt: 1 }));   // organizer
await env.withSecurityRulesDisabled(async x => { await setDoc(doc(x.firestore(), 'groups', G, 'alerts', 'A7'), al('U2', { active: false, t: Date.now() - 90000000 })); });
await assertSucceeds(deleteDoc(doc(a3, 'groups', G, 'alerts', 'A7')));                                            // ended > 24 h: anyone cleans
const cm = (uid, o = {}) => ({ col: 'shapes', oid: 'S1', authorUid: uid, authorName: 'x', text: 'Тут родник', t: 1, ...o });
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'comments', 'C1'), cm('U3')));
await assertSucceeds(setDoc(doc(a2, 'groups', G, 'comments', 'C2'), cm('U2')));
await assertFails(setDoc(doc(a3, 'groups', G, 'comments', 'C3'), cm('U2')));                    // own uid only
await assertFails(setDoc(doc(a3, 'groups', G, 'comments', 'C4'), cm('U3', { text: '' })));
await assertFails(setDoc(doc(a3, 'groups', G, 'comments', 'C5'), cm('U3', { text: 'x'.repeat(501) })));
await assertFails(setDoc(doc(a3, 'groups', G, 'comments', 'C6'), cm('U3', { col: 'members' })));
await assertSucceeds(updateDoc(doc(a3, 'groups', G, 'comments', 'C1'), { text: 'Тут родник, вода чистая', edited: true, editedAt: 2 }));
await assertFails(updateDoc(doc(a3, 'groups', G, 'comments', 'C2'), { text: 'чужой', edited: true, editedAt: 2 }));   // not author
await assertFails(deleteDoc(doc(a3, 'groups', G, 'comments', 'C2')));                           // object exists, not author/organizer
await assertSucceeds(deleteDoc(doc(a2, 'groups', G, 'comments', 'C2')));                        // author + organizer (U2)
await assertSucceeds(setDoc(doc(a2, 'groups', G, 'comments', 'C7'), cm('U2', { oid: 'GONE' })));
await assertSucceeds(deleteDoc(doc(a3, 'groups', G, 'comments', 'C7')));                        // object gone → cleanup
// remove / block members (owner 2026-12-20); U2 is the organizer here, U3 a member
await assertFails(setDoc(doc(a3, 'groups', G, 'bans', 'U9'), { name: 'x', t: 1 }));                  // only organizer
await assertFails(setDoc(doc(a2, 'groups', G, 'bans', 'U2'), { name: 'x', t: 1 }));                  // not self
await assertSucceeds(setDoc(doc(a2, 'groups', G, 'bans', 'U9'), { name: 'Злой', t: 1 }));
const a9 = anon('U9');
await assertSucceeds(getDoc(doc(a9, 'groups', G, 'bans', 'U9')));                                    // sees own entry
await assertFails(getDoc(doc(a3, 'groups', G, 'bans', 'U9')));
await assertFails(setDoc(doc(a9, 'groups', G, 'members', 'U9'), { name: 'Злой', provider: 'anon' })); // blocked cannot join
await assertSucceeds(deleteDoc(doc(a2, 'groups', G, 'bans', 'U9')));                                 // unblock
await assertSucceeds(setDoc(doc(a9, 'groups', G, 'members', 'U9'), { name: 'Злой', provider: 'anon' }));
await assertSucceeds(deleteDoc(doc(a2, 'groups', G, 'members', 'U9')));                              // organizer removes
await assertFails(deleteDoc(doc(a3, 'groups', G, 'members', 'U2')));                                 // member cannot
// entry by approval (owner 2026-12-20); U2 organizer
const a7 = anon('U7');
await assertFails(updateDoc(doc(a3, 'groups', G), { approval: true }));                                  // only organizer
await assertSucceeds(updateDoc(doc(a2, 'groups', G), { approval: true }));
await assertFails(setDoc(doc(a7, 'groups', G, 'members', 'U7'), { name: 'Новый', provider: 'anon' }));    // needs approval
await assertSucceeds(updateDoc(doc(a3, 'groups', G, 'members', 'U3'), { name: 'U3 new' }));              // existing member unaffected
await assertSucceeds(setDoc(doc(a7, 'groups', G, 'requests', 'U7'), { name: 'Новый', device: 'iPhone', provider: 'anon', t: 1 }));
await assertFails(setDoc(doc(a3, 'groups', G, 'requests', 'U3'), { name: 'x', provider: 'anon', t: 1 }));  // already a member
await assertFails(getDoc(doc(a3, 'groups', G, 'requests', 'U7')));                                      // not organizer
await assertSucceeds(getDoc(doc(a2, 'groups', G, 'requests', 'U7')));
await assertFails(setDoc(doc(a7, 'groups', G, 'approved', 'U7'), { t: 1 }));                             // cannot approve self
await assertSucceeds(setDoc(doc(a2, 'groups', G, 'approved', 'U7'), { t: 1 }));
await assertSucceeds(getDoc(doc(a7, 'groups', G, 'approved', 'U7')));
await assertSucceeds(setDoc(doc(a7, 'groups', G, 'members', 'U7'), { name: 'Новый', provider: 'anon' }));
await assertSucceeds(deleteDoc(doc(a2, 'groups', G, 'requests', 'U7')));
await assertSucceeds(updateDoc(doc(a2, 'groups', G), { approval: false }));
// video links (owner 2026-12-22): up to 5 in a point and in a comment; a comment may be links only
const lk = n => Array.from({ length: n }, (_, i) => 'https://drive.google.com/file/d/ID' + i + '/view');
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'points', 'PL1'), pt('U3', { links: lk(5) })));
await assertFails(setDoc(doc(a3, 'groups', G, 'points', 'PL2'), pt('U3', { links: lk(6) })));
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'comments', 'CL1'), cm('U3', { text: '', links: lk(1) })));
await assertFails(setDoc(doc(a3, 'groups', G, 'comments', 'CL2'), cm('U3', { links: lk(6) })));
// comment photos (owner 2026-12-20): up to 3, photo-only comment allowed, media linked by commentId
const cph = (uid, cid, o = {}) => ({ commentId: cid, authorUid: uid, kind: 'photo', mime: 'image/jpeg', w: 10, h: 10, bytes: Bytes.fromUint8Array(new Uint8Array(100)), t: 1, ...o });
const thumbs = n => Array.from({ length: n }, (_, i) => ({ id: 'CM' + i, kind: 'photo', w: 10, h: 10, thumb: 'data:' }));
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'comments', 'CP1'), cm('U3', { text: '', media: thumbs(2) })));   // photos only
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'comments', 'CP2'), cm('U3', { media: thumbs(10) })));
await assertFails(setDoc(doc(a3, 'groups', G, 'comments', 'CP3'), cm('U3', { media: thumbs(11) })));                // max 10
await assertFails(setDoc(doc(a3, 'groups', G, 'comments', 'CP4'), cm('U3', { text: '', media: [] })));             // empty
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'media', 'CM1'), cph('U3', 'CP1')));
await assertFails(setDoc(doc(a3, 'groups', G, 'media', 'CM2'), cph('U3', 'CP1', { pointId: 'P9' })));           // not both
await assertFails(setDoc(doc(a3, 'groups', G, 'media', 'CM3'), cph('U3', 'x'.repeat(41))));
await assertSucceeds(setDoc(doc(a2, 'groups', G, 'comments', 'CP5'), cm('U2', { media: thumbs(1) })));
await assertSucceeds(setDoc(doc(a2, 'groups', G, 'media', 'CM5'), cph('U2', 'CP5')));
await assertFails(deleteDoc(doc(a3, 'groups', G, 'media', 'CM5')));                                             // comment still there, not author
await assertSucceeds(deleteDoc(doc(a2, 'groups', G, 'comments', 'CP5')));
await assertSucceeds(deleteDoc(doc(a3, 'groups', G, 'media', 'CM5')));                                           // comment gone → any member cleans up
await assertSucceeds(deleteDoc(doc(a3, 'groups', G, 'media', 'CM1')));                                           // own
// folders
const fo = (uid, o = {}) => ({ name: 'Поход', emoji: '🥾', color: '#43a047', parent: null, depth: 1, authorUid: uid, authorName: 'x', t: 1, ...o });
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'folders', 'F1'), fo('U3')));
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'folders', 'F2'), fo('U3', { parent: 'F1', depth: 2 })));
await assertSucceeds(setDoc(doc(a2, 'groups', G, 'folders', 'F3'), fo('U2', { parent: 'F2', depth: 3 })));
await assertFails(setDoc(doc(a2, 'groups', G, 'folders', 'F4'), fo('U2', { parent: 'F3', depth: 4 })));      // max 3 levels
await assertFails(setDoc(doc(a2, 'groups', G, 'folders', 'F5'), fo('U2', { parent: 'F1', depth: 3 })));      // depth must match parent
await assertFails(setDoc(doc(a2, 'groups', G, 'folders', 'F6'), fo('U3')));                                  // own uid only
await assertFails(setDoc(doc(a2, 'groups', G, 'folders', 'F7'), fo('U2', { name: '' })));
await assertFails(updateDoc(doc(org, 'groups', G, 'folders', 'F1'), { name: 'чужая', editedBy: 'U1', editedAt: 1 })); // neither author nor organizer (U2 is organizer now)
await assertSucceeds(updateDoc(doc(a2, 'groups', G, 'folders', 'F1'), { name: 'Поход 1', editedBy: 'U2', editedAt: 1 }));  // organizer
await assertFails(updateDoc(doc(a3, 'groups', G, 'folders', 'F1'), { parent: 'F2', editedBy: 'U3', editedAt: 2 })); // no moving
await assertSucceeds(updateDoc(doc(a3, 'groups', G, 'shapes', 'S1'), { folder: 'F1', editedBy: 'U3', editedAt: 5 }));
await assertSucceeds(updateDoc(doc(a3, 'groups', G, 'shapes', 'S1'), { folder: null, editedBy: 'U3', editedAt: 6 }));
await assertFails(updateDoc(doc(a3, 'groups', G, 'shapes', 'S1'), { folder: 7, editedBy: 'U3', editedAt: 7 }));
await assertFails(deleteDoc(doc(org, 'groups', G, 'folders', 'F2')));
await assertSucceeds(deleteDoc(doc(a2, 'groups', G, 'folders', 'F3')));
await assertSucceeds(deleteDoc(doc(a3, 'groups', G, 'folders', 'F2')));
await assertSucceeds(setDoc(doc(a3, 'groups', G, 'routes', 'R2'), rt('U3', { kind: 'rec', dur: 60000 })));
await assertFails(setDoc(doc(a3, 'groups', G, 'routes', 'R3'), rt('U3', { pts: [{ lat: 1, lng: 1 }] })));     // ≥ 2 points
await assertFails(setDoc(doc(a3, 'groups', G, 'routes', 'R4'), rt('U3', { color: 'red' })));
await assertFails(setDoc(doc(a3, 'groups', G, 'routes', 'R5'), rt('U3', { kind: 'other' })));
await assertFails(setDoc(doc(a3, 'groups', G, 'routes', 'R6'), rt('U2')));                                    // own uid only
await assertFails(setDoc(doc(org, 'groups', G, 'routes', 'R7'), rt('U1')));                                   // not a member
await assertSucceeds(getDocs(collection(a2, 'groups', G, 'routes')));
await assertFails(getDocs(collection(org, 'groups', G, 'routes')));
await assertSucceeds(updateDoc(doc(a3, 'groups', G, 'routes', 'R1'), { name: 'Круг', editedBy: 'U3', editedAt: 2 }));
await assertSucceeds(updateDoc(doc(a2, 'groups', G, 'routes', 'R1'), { color: '#e53935', editedBy: 'U2', editedAt: 3 }));   // organizer
await assertFails(updateDoc(doc(a3, 'groups', G, 'routes', 'R1'), { kind: 'rec', editedBy: 'U3' }));
await assertFails(updateDoc(doc(a3, 'groups', G, 'routes', 'R1'), { name: 'x' }));                           // editedBy missing
await assertSucceeds(deleteDoc(doc(a3, 'groups', G, 'routes', 'R1')));
await assertSucceeds(deleteDoc(doc(a2, 'groups', G, 'routes', 'R2')));

// ---- offline areas (G organizer U2; members U2, U3) ----
const ar = (o = {}) => ({ gid: G, name: 'Озеро', lat: 50.9, lng: 11.0, radiusKm: 10, status: 'requested', requestedBy: 'U2', requestedAt: 1, ...o });
await assertSucceeds(setDoc(doc(a2, 'areas', 'A1'), ar()));
await assertFails(setDoc(doc(a3, 'areas', 'A2'), ar({ requestedBy: 'U3' })));                 // member, not organizer
await assertFails(setDoc(doc(a2, 'areas', 'A3'), ar({ radiusKm: 30 })));
await assertFails(setDoc(doc(a2, 'areas', 'A4'), ar({ status: 'ready' })));
await assertSucceeds(getDoc(doc(a3, 'areas', 'A1')));
await assertFails(getDoc(doc(org, 'areas', 'A1')));                                           // not a member
await assertSucceeds(getDocs(query(collection(a3, 'areas'), where('gid', '==', G))));
await assertSucceeds(updateDoc(doc(a3, 'areas', 'A1'), { usedAt: 5 }));
await assertFails(updateDoc(doc(a3, 'areas', 'A1'), { status: 'ready' }));
await assertFails(deleteDoc(doc(a3, 'areas', 'A1')));
await assertSucceeds(deleteDoc(doc(a2, 'areas', 'A1')));

// ---- map catalogue (organizer U2; members U2, U3; U1 outside) ----
const mp = (o = {}) => ({ kind: 'file', gid: G, gids: [G], vis: 'groups', name: 'JHQ', corners: [51.2, 6.3, 51.2, 6.35, 51.18, 6.3, 51.18, 6.35], w: 4096, h: 2201,
  mime: 'image/webp', size: 1500000, parts: 2, status: 'uploading', authorUid: 'U3', authorName: 'n', t: 1, ...o });
await assertSucceeds(setDoc(doc(a3, 'maps', 'M1'), mp()));
await assertFails(setDoc(doc(a3, 'maps', 'M2'), mp({ authorUid: 'U2' })));                      // own uid only
await assertFails(setDoc(doc(a3, 'maps', 'M3'), mp({ status: 'ready' })));
await assertFails(setDoc(doc(a3, 'maps', 'M4'), mp({ size: 30000000 })));
await assertFails(setDoc(doc(org, 'maps', 'M5'), mp({ authorUid: 'U1' })));                     // origin group: must be a member
await assertFails(setDoc(doc(a3, 'maps', 'M6'), mp({ vis: 'groups', gids: [] })));
await assertSucceeds(setDoc(doc(a3, 'maps', 'MA'), mp({ vis: 'all', gids: [] })));
await assertSucceeds(setDoc(doc(a3, 'maps', 'MK'), mp({ mime: 'application/vnd.google-earth.kmz', w: 0, h: 0 })));
await assertFails(setDoc(doc(a3, 'maps', 'MX'), mp({ mime: 'application/zip' })));
const tl = (o = {}) => ({ kind: 'tiles', gid: G, gids: [G], vis: 'groups', name: 'Topo', corners: [0, 0, 0, 0, 0, 0, 0, 0], url: 'https://t.example/{z}/{x}/{y}.png',
  subdomains: '', minZoom: 0, maxZoom: 19, tms: false, overlay: false, attribution: '', status: 'ready', authorUid: 'U3', authorName: 'n', t: 1, ...o });
await assertSucceeds(setDoc(doc(a3, 'maps', 'T1'), tl()));
await assertFails(setDoc(doc(a3, 'maps', 'T2'), tl({ url: 'http://insecure/{z}/{x}/{y}.png' })));
await assertFails(setDoc(doc(a3, 'maps', 'T3'), tl({ size: 5 })));
await assertSucceeds(getDoc(doc(org, 'maps', 'MA')));                                            // any signed-in user reads
await assertSucceeds(getDocs(query(collection(a2, 'maps'), where('gids', 'array-contains', G))));
await assertSucceeds(getDocs(query(collection(org, 'maps'), where('vis', '==', 'all'))));
await assertSucceeds(setDoc(doc(a3, 'maps', 'M1', 'parts', '0'), { b: Bytes.fromUint8Array(new Uint8Array(1000)) }));
await assertFails(setDoc(doc(a2, 'maps', 'M1', 'parts', '1'), { b: Bytes.fromUint8Array(new Uint8Array(10)) }));      // not the author
await assertFails(setDoc(doc(a3, 'maps', 'M1', 'parts', 'x'), { b: Bytes.fromUint8Array(new Uint8Array(10)) }));
await assertFails(getDoc(doc(a3, 'maps', 'M1', 'parts', '0')));                                  // worker only
await assertFails(updateDoc(doc(a3, 'maps', 'M1'), { status: 'ready', editedBy: 'U3', editedAt: 2 }));
await assertSucceeds(updateDoc(doc(a3, 'maps', 'M1'), { status: 'requested', editedBy: 'U3', editedAt: 2 }));
await assertFails(setDoc(doc(a3, 'maps', 'M1', 'parts', '1'), { b: Bytes.fromUint8Array(new Uint8Array(10)) }));      // no longer uploading
await assertSucceeds(updateDoc(doc(a3, 'maps', 'M1'), { vis: 'all', gids: [], corners: [1, 2, 3, 4, 5, 6, 7, 8], editedBy: 'U3', editedAt: 3 }));
await assertFails(updateDoc(doc(a3, 'maps', 'M1'), { corners: [1, 2], editedBy: 'U3', editedAt: 4 }));
await assertFails(updateDoc(doc(a2, 'maps', 'M1'), { name: 'mine', editedBy: 'U2', editedAt: 5 }));                    // not the author
await assertSucceeds(updateDoc(doc(a3, 'maps', 'T1'), { url: 'https://t2.example/{z}/{x}/{y}.png', editedBy: 'U3', editedAt: 6 }));
await assertFails(updateDoc(doc(a3, 'maps', 'T1'), { url: 'ftp://x', editedBy: 'U3', editedAt: 7 }));
// organizer hides an entry in his group; members read the hide list
await assertSucceeds(setDoc(doc(a2, 'groups', G, 'mapsHidden', 'MA'), { by: 'U2', t: 1 }));
await assertFails(setDoc(doc(a3, 'groups', G, 'mapsHidden', 'T1'), { by: 'U3', t: 1 }));
await assertSucceeds(getDocs(collection(a3, 'groups', G, 'mapsHidden')));
await assertFails(getDocs(collection(org, 'groups', G, 'mapsHidden')));
await assertSucceeds(deleteDoc(doc(a3, 'maps', 'M1', 'parts', '0')));
await assertFails(deleteDoc(doc(a2, 'maps', 'M1')));
for (const id of ['M1', 'MA', 'MK', 'T1']) await assertSucceeds(deleteDoc(doc(a3, 'maps', id)));

// ---- my groups ----
await assertSucceeds(setDoc(doc(a2, 'users', 'U2', 'groups', G), { name: 'Trip', joinedAt: 1 }));
await assertFails(getDocs(collection(a3, 'users', 'U2', 'groups')));

// ---- config ----
await env.withSecurityRulesDisabled(async cx => { await setDoc(doc(cx.firestore(), 'config', 'maps'), { cartoKey: 'k' }); });
await assertSucceeds(getDoc(doc(a2, 'config', 'maps')));
await assertFails(getDoc(doc(nobody, 'config', 'maps')));
await assertFails(setDoc(doc(owner, 'config', 'maps'), { cartoKey: 'x' }));

// ---- diag reports ----
const H = 'a'.repeat(64);
const root = (uid, o = {}) => ({ schema: 'TRIPGROUP_DIAG_V1', ownerUid: uid, status: 'OPEN', uploadedSeq: 10, partCount: 1, chainSha256: H, ...o });
const part = (uid, i, o = {}) => ({ ownerUid: uid, kind: 'events', index: i, firstSeq: 1, lastSeq: 10, sha256: H, body: 'x\n', ...o });
const commit = (db, r, parts) => { const b = writeBatch(db); parts.forEach(p => b.set(doc(db, 'diag_reports', RID, 'parts', 'e-' + String(p.index).padStart(5, '0')), p)); b.set(doc(db, 'diag_reports', RID), r); return b.commit(); };
await assertFails(getDoc(doc(owner, 'access', 'owner')));
await assertSucceeds(getDoc(doc(a2, 'diag_reports', RID)));                             // missing root readable
await assertFails(commit(nobody, root('U2'), [part('U2', 0)]));
await assertFails(commit(a2, root('U3'), [part('U3', 0)]));                             // cannot write as another uid
await assertSucceeds(commit(a2, root('U2'), [part('U2', 0)]));
await assertSucceeds(getDoc(doc(a2, 'diag_reports', RID)));                             // own root
await assertFails(getDoc(doc(a3, 'diag_reports', RID)));                                // someone else's root
await assertFails(getDoc(doc(a2, 'diag_reports', RID, 'parts', 'e-00000')));           // parts: owner only
await assertSucceeds(getDoc(doc(owner, 'diag_reports', RID, 'parts', 'e-00000')));
await assertSucceeds(getDocs(collection(owner, 'diag_reports')));
await assertFails(getDocs(collection(org, 'diag_reports')));
await assertSucceeds(setDoc(doc(a2, 'diag_reports', RID, 'parts', 'e-00000'), part('U2', 0)));   // identical re-send
await assertFails(setDoc(doc(a2, 'diag_reports', RID, 'parts', 'e-00000'), part('U2', 0, { body: 'y\n' })));
await assertFails(commit(a3, root('U3', { partCount: 2, uploadedSeq: 20 }), [part('U3', 1)]));   // hijack
await assertFails(commit(a2, root('U2', { partCount: 0 }), []));                        // progress never back
await assertSucceeds(commit(a2, root('U2', { partCount: 2, uploadedSeq: 20, status: 'COMPLETE' }), [part('U2', 1, { firstSeq: 11, lastSeq: 20 })]));
await assertFails(commit(a2, root('U2', { partCount: 3, uploadedSeq: 30 }), [part('U2', 2)]));   // frozen
await assertFails(deleteDoc(doc(owner, 'diag_reports', RID)));
await env.cleanup();
console.log('PASS firestore.rules');
