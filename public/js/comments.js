// Comments on points, routes and shapes (owner decisions 2026-12-05): any member writes (≤ 500 chars, 200 per object);
// the author edits ("edited" mark); author or organizer deletes; unread dot remembered on this phone; no sound.
export const MAX_PER_OBJECT = 200, MAX_LEN = 500;

let c = null;
let byKey = {};               // "col/oid" → [comment…] sorted by time
let read = {};                // "col/oid" → time of the newest comment seen here
let open = null;              // { col, oid, title } of the open dialog
let editing = null;           // comment id being edited
const $ = s => document.querySelector(s);
const key = (col, oid) => `${col}/${oid}`;
const rkey = () => `tg.cmRead.${c.group?.id || ''}`;

export function init(ctx) {
  c = ctx;
  $('#cm-send').onclick = send;
  $('#cm-text').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); };
  $('#cm-cancel-edit').onclick = () => { editing = null; $('#cm-text').value = ''; paintInput(); };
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
  $('#cm-text').value = ''; $('#cm-msg').textContent = '';
  renderList(); paintInput();
  $('#dlg-cm').classList.remove('hidden');
  c.dlog('commentsOpen', { col, n: count(col, oid) });
}
function paintInput() {
  $('#cm-cancel-edit').classList.toggle('hidden', !editing);
  $('#cm-send').textContent = editing ? '✓' : '➤';
}
function renderList() {
  const { col, oid } = open, t = c.t, esc = c.esc, me = c.user.uid, org = c.isOrganizer();
  const ul = $('#cm-list'); ul.innerHTML = '';
  const l = list(col, oid);
  if (!l.length) ul.innerHTML = `<li class="muted small">${t('cmNone')}</li>`;
  for (const x of l) {
    const li = document.createElement('li'); li.className = 'cm-item' + (x.authorUid === me ? ' mine' : '');
    li.innerHTML = `<div class="small muted"><b>${esc(x.authorName)}</b> · ${c.dateTime(x.t)}${x.edited ? ` · ${t('cmEdited')}` : ''}</div>`
      + `<div class="cm-txt">${esc(x.text)}</div>`
      + `<div class="cm-acts">${x.authorUid === me ? `<button class="btn small" data-a="edit">✏️</button>` : ''}`
      + (x.authorUid === me || org ? `<button class="btn small" data-a="del">🗑</button>` : '') + `</div>`;
    li.querySelector('[data-a="edit"]')?.addEventListener('click', () => { editing = x.id; $('#cm-text').value = x.text; paintInput(); $('#cm-text').focus(); });
    li.querySelector('[data-a="del"]')?.addEventListener('click', async () => {
      if (!confirm(t('cmDelAsk'))) return;
      try { await c.cloud.deleteComment(c.group.id, x.id); c.dlog('commentDel', { own: x.authorUid === me }); } catch (e) { c.toast(c.errText(e)); }
    });
    ul.append(li);
  }
  ul.scrollTop = ul.scrollHeight;
  markRead(col, oid); c.onRead?.();
}
async function send() {
  if (!open) return;
  const text = $('#cm-text').value.trim().slice(0, MAX_LEN);
  if (!text) return;
  if (!editing && count(open.col, open.oid) >= MAX_PER_OBJECT) { $('#cm-msg').textContent = c.t('cmLimit'); return; }
  const btn = $('#cm-send'); btn.disabled = true;
  try {
    if (editing) { await c.cloud.editComment(c.group.id, editing, text); c.dlog('commentEdit'); }
    else { await c.cloud.addComment(c.group.id, c.user, open.col, open.oid, c.myName(), text); c.dlog('commentAdd', { col: open.col, len: text.length }); }
    editing = null; $('#cm-text').value = ''; $('#cm-msg').textContent = ''; paintInput();
  } catch (e) { $('#cm-msg').textContent = c.errText(e); }
  btn.disabled = false;
}
