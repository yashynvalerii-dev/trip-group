// Comments on points, routes and shapes (owner decisions 2026-12-05): any member writes (≤ 500 chars, 200 per object);
// the author edits ("edited" mark); author or organizer deletes; unread dot remembered on this phone; no sound.
export const MAX_PER_OBJECT = 200, MAX_LEN = 500;

import { MAX_PHOTOS } from './photo.js';
import * as vlinks from './videolinks.js';

let c = null;
let byKey = {};               // "col/oid" → [comment…] sorted by time
let read = {};                // "col/oid" → time of the newest comment seen here
let open = null;              // { col, oid, title } of the open dialog
let editing = null;           // comment id being edited
let draftLinks = [];          // video links for the new comment (owner 2026-12-22)
let draft = [];               // photos picked for the new comment: [{ full, thumb, w, h }] (≤ MAX_PHOTOS)
const $ = s => document.querySelector(s);
const key = (col, oid) => `${col}/${oid}`;
const rkey = () => `tg.cmRead.${c.group?.id || ''}`;

export function init(ctx) {
  c = ctx;
  $('#cm-send').onclick = send;
  $('#cm-text').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); };
  $('#cm-cancel-edit').onclick = () => { editing = null; $('#cm-text').value = ''; paintInput(); };
  $('#cm-add-photo').onclick = () => $('#cm-photo').click();
  $('#cm-add-link').onclick = () => { const b = $('#cm-vlinks'); b.classList.toggle('hidden'); if (!b.classList.contains('hidden')) b.querySelector('.vl-in')?.focus(); };
  $('#cm-photo').onchange = async e => { await addPhotos(e.target.files); e.target.value = ''; };
}
/** Same compression and limits as point photos. */
async function addPhotos(files) {
  for (const f of [...files]) {
    if (draft.length >= MAX_PHOTOS) break;
    try {
      const t0 = Date.now(), p = await c.compressPhoto(f);
      draft.push(p);
      c.dlog('photo', { inKb: Math.round(f.size / 1024), outKb: Math.round(p.full.length / 1024), w: p.w, h: p.h, ms: Date.now() - t0, where: 'comment' });
    } catch (e) { $('#cm-msg').textContent = c.t('photoError'); c.dlog('photoErr', { msg: String(e?.message || e).slice(0, 200), where: 'comment' }); }
  }
  paintInput();
}
export function setGroup() { byKey = {}; try { read = JSON.parse(localStorage.getItem(rkey()) || '{}'); } catch { read = {}; } }
/** Pure grouping (tested in check-comments.mjs). */
export function groupComments(list) {
  const out = {};
  for (const x of list) (out[key(x.col, x.oid)] ||= []).push(x);
  for (const k in out) out[k].sort((a, b) => a.t - b.t);
  return out;
}
export function setComments(list) { byKey = groupComments(list); if (open) renderList(); }

export const list = (col, oid) => byKey[key(col, oid)] || [];
export const count = (col, oid) => list(col, oid).length;
/** Someone else wrote after I last looked at this object's comments. */
export function unread(col, oid) {
  const l = list(col, oid), last = read[key(col, oid)] || 0;
  return l.some(x => x.t > last && x.authorUid !== c.user.uid);
}
/** Time of the newest unread comment from someone else (0 = nothing unread). */
export function newestUnread(col, oid) {
  const last = read[key(col, oid)] || 0;
  let n = 0; for (const x of list(col, oid)) if (x.t > last && x.authorUid !== c.user.uid && x.t > n) n = x.t;
  return n;
}
/** Everything counts as read on this phone (owner 2026-12-20: button under the dot colours in Settings). → how many objects. */
export function markAllRead() {
  let n = 0;
  for (const [k, l] of Object.entries(byKey)) {
    const [col, oid] = k.split('/');
    if (unread(col, oid)) n++;
    read[k] = Math.max(read[k] || 0, ...l.map(x => x.t));
  }
  try { localStorage.setItem(rkey(), JSON.stringify(read)); } catch {}
  c.onRead?.();
  return n;
}
function markRead(col, oid) {
  const l = list(col, oid); if (!l.length) return;
  read[key(col, oid)] = Math.max(...l.map(x => x.t));
  try { localStorage.setItem(rkey(), JSON.stringify(read)); } catch {}
}
/** Small badge for lists and cards: "💬3" with a dot when there is something new. */
export function badge(col, oid) {
  const n = count(col, oid); if (!n) return '';
  return `<span class="cm-badge${unread(col, oid) ? ' new' : ''}">💬${n}</span>`;
}
/** Button for object cards on the map. */
export function button(col, oid) {
  const n = count(col, oid);
  return `<button class="btn small cm-btn${unread(col, oid) ? ' new' : ''}" data-cm="${c.esc(col)}/${c.esc(oid)}">💬 ${n || c.t('cmAdd')}</button>`;
}
/** Lines for export descriptions: "Ivan, 05.12 14:30: text". */
export function exportText(col, oid) {
  return list(col, oid).map(x => `${x.authorName}, ${c.dateTime(x.t)}: ${x.text}`).join('\n');
}

export function openFor(col, oid, title) {
  open = { col, oid, title }; editing = null;
  $('#cm-title').textContent = `💬 ${title || ''}`;
  $('#cm-text').value = ''; $('#cm-msg').textContent = ''; draft = []; draftLinks = []; $('#cm-vlinks').classList.add('hidden');
  renderList(); paintInput();
  $('#dlg-cm').classList.remove('hidden');
  c.dlog('commentsOpen', { col, n: count(col, oid) });
}
function paintInput() {
  $('#cm-cancel-edit').classList.toggle('hidden', !editing);
  $('#cm-send').textContent = editing ? '✓' : '➤';
  // photos are added with a new comment only; editing changes the text
  $('#cm-add-photo').classList.toggle('hidden', !!editing);
  $('#cm-add-link').classList.toggle('hidden', !!editing);
  if (editing) $('#cm-vlinks').classList.add('hidden');
  vlinks.editor($('#cm-vlinks'), () => draftLinks, l => { draftLinks = l; });
  $('#cm-add-link').classList.toggle('on', draftLinks.length > 0);
  $('#cm-add-photo').disabled = draft.length >= MAX_PHOTOS;
  const box = $('#cm-photos'); box.innerHTML = ''; box.classList.toggle('hidden', !!editing || !draft.length);
  draft.forEach((p, i) => {
    const d = document.createElement('div'); d.className = 'th';
    d.innerHTML = `<img src="${p.thumb}" alt=""><button>✕</button>`;
    d.querySelector('button').onclick = () => { draft.splice(i, 1); paintInput(); };
    box.append(d);
  });
}
function renderList() {
  const { col, oid } = open, t = c.t, esc = c.esc, me = c.user.uid, org = c.isOrganizer();
  const ul = $('#cm-list'); ul.innerHTML = '';
  const l = list(col, oid);
  if (!l.length) ul.innerHTML = `<li class="muted small">${t('cmNone')}</li>`;
  for (const x of l) {
    const li = document.createElement('li'); li.className = 'cm-item' + (x.authorUid === me ? ' mine' : '');
    li.innerHTML = `<div class="small muted"><b>${esc(x.authorName)}</b> · ${c.dateTime(x.t)}${x.edited ? ` · ${t('cmEdited')}` : ''}</div>`
      + (x.text ? `<div class="cm-txt">${esc(x.text)}</div>` : '')
      + (x.media?.length ? `<div class="thumbs cm-thumbs">${x.media.map(m => `<img src="${esc(m.thumb || '')}" data-photo="${esc(m.id)}" alt="">`).join('')}</div>` : '')
      + vlinks.buttons(x.links)
      + `<div class="cm-acts">${x.authorUid === me ? `<button class="btn small" data-a="edit">✏️</button>` : ''}`
      + (x.authorUid === me || org ? `<button class="btn small" data-a="del">🗑</button>` : '') + `</div>`;
    li.querySelectorAll('[data-photo]').forEach(img => { img.onclick = () => c.showPhoto(img.dataset.photo, img.src); });
    li.querySelector('[data-a="edit"]')?.addEventListener('click', () => { editing = x.id; $('#cm-text').value = x.text; paintInput(); $('#cm-text').focus(); });
    li.querySelector('[data-a="del"]')?.addEventListener('click', async () => {
      if (!confirm(t('cmDelAsk'))) return;
      try { await c.cloud.deleteComment(c.group.id, x.id, x.media || []); c.dlog('commentDel', { own: x.authorUid === me }); } catch (e) { c.toast(c.errText(e)); }
    });
    ul.append(li);
  }
  ul.scrollTop = ul.scrollHeight;
  markRead(col, oid); c.onRead?.();
}
async function send() {
  if (!open) return;
  const text = $('#cm-text').value.trim().slice(0, MAX_LEN);
  const pend = editing ? '' : vlinks.pending($('#cm-vlinks'));
  const links = editing ? [] : [...new Set([...draftLinks, ...(pend ? [pend] : [])])].slice(0, vlinks.MAX_LINKS);
  if (!text && (editing || (!draft.length && !links.length))) return;
  if (!editing && count(open.col, open.oid) >= MAX_PER_OBJECT) { $('#cm-msg').textContent = c.t('cmLimit'); return; }
  const btn = $('#cm-send'); btn.disabled = true;
  try {
    if (editing) { await c.cloud.editComment(c.group.id, editing, text); c.dlog('commentEdit'); }
    else { await c.cloud.addComment(c.group.id, c.user, open.col, open.oid, c.myName(), text, draft, links); c.dlog('commentAdd', { col: open.col, len: text.length, photos: draft.length, links: links.length }); }
    editing = null; draft = []; draftLinks = []; $('#cm-vlinks').classList.add('hidden'); $('#cm-text').value = ''; $('#cm-msg').textContent = ''; paintInput();
  } catch (e) { $('#cm-msg').textContent = c.errText(e); }
  btn.disabled = false;
}
