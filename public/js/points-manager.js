// Points manager screen: list, filters, sort, selection, edit/delete, import & export (KML/KMZ/GPX).
import { distance } from './geo.js';
import { toKml, toGpx, parseKml, parseGpx, readKmz, makeZip, importFields, pointLabel, IMPORT_LIMIT, routesToKml, routesToGpx, parseLines, shapesToKml, treeToKml, pointsRoutesGpx } from './geofiles.js';
import { MAX_FOLDERS, MAX_DEPTH, childrenOf, pathOf, subtreeOf, planImport } from './folders.js';
import { pathLength, fitPoints } from './geo.js';
import { fmtDist, fmtDur, stats } from './routes.js';
import { compressPhoto, MAX_PHOTOS } from './photo.js';

let c = null;                       // context from app.js
const $ = s => document.querySelector(s);
const f = { q: '', author: '', emoji: '', period: 'all', photos: false, sort: 'new' };
let selecting = false; const selected = new Set();
let importItems = null, importLines = null, importKmz = null, importEmoji = '📍';
let tab = 'p';
let cur = null;                     // folder shown in the manager (null = top level)
let exportFolder = null;            // folder being exported (null = the list as filtered)
let fEdit = null, fColor = '#43a047';
const LINE_LIMIT = 50;

export function init(ctx) {
  c = ctx;
  $('#pm-close').onclick = close;
  $('#pm-tab-p').onclick = () => setTab('p');
  $('#pm-tab-r').onclick = () => setTab('r');
  $('#pm-tab-s').onclick = () => setTab('s');
  $('#pm-add').onclick = () => { close(); tab === 'r' ? c.routes.startDraw(null) : tab === 's' ? c.shapes.open() : c.openPointDialog(null); };
  $('#pm-q').oninput = e => { f.q = e.target.value.trim().toLowerCase(); jumpToResults(); render(); };
  $('#pm-author').onchange = e => { f.author = e.target.value; render(); };
  $('#pm-emoji').onchange = e => { f.emoji = e.target.value; render(); };
  $('#pm-period').onchange = e => { f.period = e.target.value; render(); };
  $('#pm-sort').onchange = e => { f.sort = e.target.value; render(); };
  $('#pm-photos').onchange = e => { f.photos = e.target.checked; render(); };
  $('#pm-select').onclick = () => { selecting = !selecting; selected.clear(); render(); };
  $('#pm-all').onclick = () => { const v = tab === 'r' ? visibleRoutes() : tab === 's' ? visibleShapes() : visible(); const all = v.every(p => selected.has(p.id)); v.forEach(p => all ? selected.delete(p.id) : selected.add(p.id)); render(); };
  $('#pm-del').onclick = bulkDelete;
  $('#pm-export').onclick = () => { exportFolder = null; openExport(); };
  $('#pm-fnew').onclick = () => openFolder(null);
  $('#fd-save').onclick = saveFolder;
  $('#pm-move').onclick = openMove;
  $('#pm-import').onclick = openImport;
  for (const fmt of ['kmz', 'kml', 'gpx']) $(`#ex-${fmt}`).onclick = () => doExport(fmt);
  $('#im-file').onchange = e => readImport(e.target.files[0]);
  $('#im-go').onclick = doImport;
}

export function open() { selecting = false; selected.clear(); fillSelects(); $('#pm').classList.remove('hidden'); render(); }
export function close() { $('#pm').classList.add('hidden'); }
export function refresh() { if (!$('#pm').classList.contains('hidden')) { fillSelects(); render(); } }
function setTab(x) {
  tab = x; selecting = false; selected.clear();
  $('#pm-tab-p').classList.toggle('active', x === 'p'); $('#pm-tab-r').classList.toggle('active', x === 'r'); $('#pm-tab-s').classList.toggle('active', x === 's');
  $('#pm-list').classList.toggle('hidden', x !== 'p'); $('#pm-rlist').classList.toggle('hidden', x !== 'r'); $('#pm-slist').classList.toggle('hidden', x !== 's');
  $('#pm-import').classList.toggle('hidden', x === 's');
  for (const id of ['#pm-emoji', '#pm-photos']) $(id).closest('label, select').classList.toggle('hidden', x !== 'p');
  fillSelects(); render();
}

function fillSelects() {
  const t = c.t, pts = Object.values(c.points);
  const authors = [...new Map([...pts, ...c.routes.list(), ...c.shapes.list()].map(p => [p.authorUid, p.authorName])).entries()];
  const a = $('#pm-author'), cur = f.author;
  a.innerHTML = `<option value="">${t('allAuthors')}</option><option value="me">${t('mine')}</option>`
    + authors.map(([uid, n]) => `<option value="${c.esc(uid)}">${c.esc(n)}</option>`).join('');
  a.value = [...a.options].some(o => o.value === cur) ? cur : '';
  const e = $('#pm-emoji'), curE = f.emoji;
  e.innerHTML = `<option value="">${t('allEmoji')}</option>` + [...new Set(pts.map(p => p.emoji))].map(x => `<option>${c.esc(x)}</option>`).join('');
  e.value = [...e.options].some(o => o.value === curE) ? curE : '';
}

function visible() {
  const now = new Date(); const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const from = { all: 0, today: day0, yesterday: day0 - 86400000, week: day0 - 6 * 86400000 }[f.period] || 0;
  const to = f.period === 'yesterday' ? day0 : Infinity;
  const me = c.myFix;
  let list = Object.values(c.points).filter(p =>
    (!f.q || (p.name || '').toLowerCase().includes(f.q) || (p.text || '').toLowerCase().includes(f.q) || (p.authorName || '').toLowerCase().includes(f.q) || p.emoji === f.q || inComments('points', p.id))
    && (!f.author || (f.author === 'me' ? p.authorUid === c.user.uid : p.authorUid === f.author))
    && (!f.emoji || p.emoji === f.emoji)
    && (!f.photos || p.media?.length)
    && inCur(p) && p.t >= from && p.t < to);
  const dist = p => me ? distance(me, p) : Infinity;
  const cmp = { new: (a, b) => b.t - a.t, old: (a, b) => a.t - b.t, near: (a, b) => dist(a) - dist(b),
    author: (a, b) => a.authorName.localeCompare(b.authorName) || b.t - a.t }[f.sort];
  return list.sort(cmp);
}

function visibleRoutes() {
  const now = new Date(); const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const from = { all: 0, today: day0, yesterday: day0 - 86400000, week: day0 - 6 * 86400000 }[f.period] || 0;
  const to = f.period === 'yesterday' ? day0 : Infinity;
  const me = c.myFix;
  const dist = r => me ? Math.min(...r.pts.map(p => distance(me, p))) : Infinity;
  const list = c.routes.list().filter(r =>
    (!f.q || (r.name || '').toLowerCase().includes(f.q) || (r.authorName || '').toLowerCase().includes(f.q) || inComments('routes', r.id))
    && (!f.author || (f.author === 'me' ? r.authorUid === c.user.uid : r.authorUid === f.author))
    && inCur(r) && r.t >= from && r.t < to);
  const cmp = { new: (a, b) => b.t - a.t, old: (a, b) => a.t - b.t, near: (a, b) => dist(a) - dist(b),
    author: (a, b) => a.authorName.localeCompare(b.authorName) || b.t - a.t }[f.sort];
  return list.sort(cmp);
}

function visibleShapes() {
  const now = new Date(); const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const from = { all: 0, today: day0, yesterday: day0 - 86400000, week: day0 - 6 * 86400000 }[f.period] || 0;
  const to = f.period === 'yesterday' ? day0 : Infinity;
  const list = c.shapes.list().filter(s =>
    (!f.q || (s.text || '').toLowerCase().includes(f.q) || (s.label?.text || '').toLowerCase().includes(f.q) || (s.authorName || '').toLowerCase().includes(f.q) || c.t('shape_' + s.kind).toLowerCase().includes(f.q) || inComments('shapes', s.id))
    && (!f.author || (f.author === 'me' ? s.authorUid === c.user.uid : s.authorUid === f.author))
    && inCur(s) && s.t >= from && s.t < to);
  const cmp = { old: (a, b) => a.t - b.t, author: (a, b) => a.authorName.localeCompare(b.authorName) || b.t - a.t }[f.sort] || ((a, b) => b.t - a.t);
  return list.sort(cmp);
}
const shapeBytes = s => JSON.stringify(s).length;
function renderShapes() {
  const t = c.t, esc = c.esc, list = visibleShapes(), all = c.shapes.list();
  const kb = Math.round(all.reduce((n, s) => n + shapeBytes(s), 0) / 1024);
  $('#pm-count').textContent = `${list.length} / ${all.length} · ${kb} KB`;
  $('#pm-selbar').classList.toggle('hidden', !selecting);
  $('#pm-select').classList.toggle('active', selecting);
  $('#pm-selcount').textContent = selected.size;
  $('#pm-del').disabled = !selected.size || [...selected].some(id => !c.shapes.get(id) || !c.canManage(c.shapes.get(id)));
  $('#pm-move').disabled = $('#pm-del').disabled;
  const ul = $('#pm-slist'); ul.innerHTML = '';
  if (!list.length) { ul.innerHTML = `<li class="muted">${t('noShapes')}</li>`; return; }
  for (const s of list) {
    const hidden = c.shapes.isHidden(s.id), col = s.style?.color || '#e53935';
    const li = document.createElement('li'); li.className = 'pm-item' + (hidden ? ' dim' : '') + (c.folders.hides(s) ? ' fhid' : '');
    li.innerHTML = (selecting ? `<input type="checkbox" class="pm-chk" ${selected.has(s.id) ? 'checked' : ''}>` : '')
      + `<span class="pm-kind" style="color:${esc(col)}">${c.shapes.icon(s.kind)}</span>`
      + `<div class="grow pm-body"><div class="pm-title ellipsis">${esc((s.kind === 'text' ? s.text : s.label?.text) || t('shape_' + s.kind))} ${c.comments.badge('shapes', s.id)}</div>`
      + `<div class="muted small">${esc(s.authorName)} · ${c.dateTime(s.t)}${hidden ? ` · ${t('hidden')}` : ''}</div>`
      + (c.shapes.measureText(s) ? `<div class="small">📏 ${esc(c.shapes.measureText(s))}</div>` : '') + `</div>`
      + `<div class="pm-acts"><button class="btn small" data-a="map">🗺</button><button class="btn small" data-a="vis">${hidden ? '👁' : '🙈'}</button>`
      + (c.canManage(s) ? `<button class="btn small" data-a="del">🗑</button>` : '') + `</div>`;
    li.querySelector('.pm-chk')?.addEventListener('change', e => { e.target.checked ? selected.add(s.id) : selected.delete(s.id); render(); });
    li.querySelector('[data-a="map"]').onclick = () => { if (hidden) c.shapes.toggleHidden(s.id); close(); c.shapes.focus(s.id); };
    li.querySelector('[data-a="vis"]').onclick = () => { c.shapes.toggleHidden(s.id); render(); };
    li.querySelector('[data-a="del"]')?.addEventListener('click', async () => { await c.shapes.del(s.id); render(); });
    ul.append(li);
  }
}

function renderRoutes() {
  const t = c.t, esc = c.esc, list = visibleRoutes();
  $('#pm-count').textContent = `${list.length} / ${c.routes.list().length}`;
  $('#pm-selbar').classList.toggle('hidden', !selecting);
  $('#pm-select').classList.toggle('active', selecting);
  $('#pm-selcount').textContent = selected.size;
  $('#pm-del').disabled = !selected.size || [...selected].some(id => !c.routes.get(id) || !c.canManage(c.routes.get(id)));
  $('#pm-move').disabled = $('#pm-del').disabled;
  const ul = $('#pm-rlist'); ul.innerHTML = '';
  if (!list.length) { ul.innerHTML = `<li class="muted">${t('noRoutes')}</li>`; return; }
  for (const r of list) {
    const st = stats(r), hidden = c.routes.isHidden(r.id);
    const li = document.createElement('li'); li.className = 'pm-item' + (hidden ? ' dim' : '') + (c.folders.hides(r) ? ' fhid' : '');
    li.innerHTML = (selecting ? `<input type="checkbox" class="pm-chk" ${selected.has(r.id) ? 'checked' : ''}>` : '')
      + `<span class="pm-kind" style="color:${esc(r.color)}">${r.kind === 'rec' ? '⏺' : '〰️'}</span>`
      + `<div class="grow pm-body"><div class="pm-title ellipsis">${esc(r.name || t(r.kind === 'rec' ? 'track' : 'route'))} ${c.comments.badge('routes', r.id)}</div>`
      + `<div class="muted small">${esc(r.authorName)} · ${c.dateTime(r.t)}${hidden ? ` · ${t('hidden')}` : ''}</div>`
      + `<div class="small">${fmtDist(st.dist)}${st.dur ? ` · ${fmtDur(st.dur)}` : ''}${st.kmh ? ` · ${st.kmh} km/h` : ''}${st.climb ? ` · ↗${st.climb.up} ↘${st.climb.down} m` : ''}</div></div>`
      + `<div class="pm-acts"><button class="btn small" data-a="map">🗺</button><button class="btn small" data-a="vis">${hidden ? '👁' : '🙈'}</button>`
      + (c.canManage(r) ? `<button class="btn small" data-a="edit">✏️</button>` + (r.kind === 'drawn' ? `<button class="btn small" data-a="pts">📐</button>` : '')
        + `<button class="btn small" data-a="del">🗑</button>` : '') + `</div>`;
    li.querySelector('.pm-chk')?.addEventListener('change', e => { e.target.checked ? selected.add(r.id) : selected.delete(r.id); render(); });
    li.querySelector('[data-a="map"]').onclick = () => { close(); c.routes.focus(r.id); };
    li.querySelector('[data-a="vis"]').onclick = () => { c.routes.toggleHidden(r.id); render(); };
    li.querySelector('[data-a="edit"]')?.addEventListener('click', () => c.routes.editMeta(r.id));
    li.querySelector('[data-a="pts"]')?.addEventListener('click', () => { close(); c.routes.startDraw(r.id); });
    li.querySelector('[data-a="del"]')?.addEventListener('click', () => c.routes.del(r.id));
    ul.append(li);
  }
}

const km = m => !Number.isFinite(m) ? '' : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;

/** Search covers all three tabs (owner 2026-12-20, option A): each tab shows how many it found. */
function tabCounts() { return { p: visible().length, r: visibleRoutes().length, s: visibleShapes().length }; }
function paintTabs() {
  const n = f.q ? tabCounts() : null;
  for (const [el, x, key] of [[$('#pm-tab-p'), 'p', 'points'], [$('#pm-tab-r'), 'r', 'routes'], [$('#pm-tab-s'), 's', 'shapesTab']])
  { el.textContent = c.t(key) + (n ? ` · ${n[x]}` : ''); el.classList.toggle('hit', !!n?.[x]); }
}
/** While typing: if the open tab found nothing and another tab did, open that one. */
function jumpToResults() {
  if (!f.q) return;
  const n = tabCounts();
  if (n[tab]) return;
  const x = ['p', 'r', 's'].find(k => n[k]);
  if (x) setTab(x);
}
function render() {
  paintTabs();
  renderFolders();
  if (tab === 'r') return renderRoutes();
  if (tab === 's') return renderShapes();
  const t = c.t, esc = c.esc, list = visible(), me = c.myFix;
  $('#pm-count').textContent = `${list.length} / ${Object.keys(c.points).length}`;
  $('#pm-selbar').classList.toggle('hidden', !selecting);
  $('#pm-select').classList.toggle('active', selecting);
  $('#pm-selcount').textContent = selected.size;
  $('#pm-del').disabled = !selected.size || [...selected].some(id => !c.points[id] || !c.canManage(c.points[id]));
  $('#pm-move').disabled = $('#pm-del').disabled;
  const ul = $('#pm-list'); ul.innerHTML = '';
  if (!list.length) { ul.innerHTML = `<li class="muted">${t('noPoints')}</li>`; return; }
  for (const p of list) {
    const li = document.createElement('li'); li.className = 'pm-item' + (c.folders.hides(p) ? ' fhid' : '');
    const pic = p.media?.[0]?.thumb ? `<img class="pm-th" src="${esc(p.media[0].thumb)}" alt="">` : `<span class="pm-em">${esc(p.emoji)}</span>`;
    const first = (p.text || '').split('\n')[0];
    li.innerHTML = (selecting ? `<input type="checkbox" class="pm-chk" ${selected.has(p.id) ? 'checked' : ''}>` : '')
      + pic
      + `<div class="grow pm-body"><div class="pm-title">${esc(p.emoji)} ${p.name ? esc(p.name) : `${esc(p.authorName)} · ${c.dateTime(p.t)}`} ${c.comments.badge('points', p.id)}</div>`
      + (p.name ? `<div class="muted small">${esc(p.authorName)} · ${c.dateTime(p.t)}</div>` : '')
      + (first ? `<div class="pm-text ellipsis">${esc(first)}</div>` : '')
      + `<div class="muted small">${me ? km(distance(me, p)) : ''}${p.media?.length ? ` · 📎${p.media.length}` : ''}</div></div>`
      + `<div class="pm-acts"><button class="btn small" data-a="map">🗺</button>`
      + (c.canManage(p) ? `<button class="btn small" data-a="edit">✏️</button><button class="btn small" data-a="del">🗑</button>` : '') + `</div>`;
    li.querySelector('.pm-chk')?.addEventListener('change', e => { e.target.checked ? selected.add(p.id) : selected.delete(p.id); render(); });
    li.querySelector('[data-a="map"]').onclick = () => { close(); c.focusPoint(p.id); };
    li.querySelector('[data-a="edit"]')?.addEventListener('click', () => { close(); c.openPointDialog(null, p.id); });
    li.querySelector('[data-a="del"]')?.addEventListener('click', async () => {
      if (!confirm(t('deleteConfirm'))) return;
      try { await c.cloud.deletePoint(c.group.id, p); c.dlog('pointDel'); } catch (e) { c.toast(c.errText(e)); }
    });
    li.querySelector('.pm-th')?.addEventListener('click', () => c.showPhoto(p.media[0].id, p.media[0].thumb));
    ul.append(li);
  }
}

async function bulkDelete() {
  if (tab === 's') {
    const ids = [...selected].filter(id => c.shapes.get(id));
    if (!ids.length || !confirm(`${c.t('deleteSelected')}: ${ids.length}?`)) return;
    for (const id of ids) await c.shapes.del(id, false);
    c.dlog('shapeBulkDel', { n: ids.length }); selected.clear(); render(); return;
  }
  if (tab === 'r') {
    const ids = [...selected].filter(id => c.routes.get(id));
    if (!ids.length || !confirm(`${c.t('deleteSelected')}: ${ids.length}?`)) return;
    for (const id of ids) { try { await c.cloud.deleteRoute(c.group.id, id); } catch (e) { c.toast(c.errText(e)); break; } }
    c.dlog('routeBulkDel', { n: ids.length }); selected.clear(); render(); return;
  }
  const ids = [...selected].filter(id => c.points[id]);
  if (!ids.length || !confirm(`${c.t('deleteSelected')}: ${ids.length}?`)) return;
  let n = 0;
  for (const id of ids) { try { await c.cloud.deletePoint(c.group.id, c.points[id]); n++; } catch (e) { c.toast(c.errText(e)); break; } }
  c.dlog('pointBulkDel', { n }); selected.clear(); render();
}

// ---------- export ----------
function exportList() {
  if (tab === 's') { const sel = [...selected].map(id => c.shapes.get(id)).filter(Boolean); return selecting && sel.length ? sel : visibleShapes(); }
  if (tab === 'r') { const sel = [...selected].map(id => c.routes.get(id)).filter(Boolean); return selecting && sel.length ? sel : visibleRoutes(); }
  const sel = [...selected].map(id => c.points[id]).filter(Boolean); return selecting && sel.length ? sel : visible();
}
function openExport() {
  if (exportFolder) {
    const o = subtreeObjs(exportFolder), f = c.folders.get(exportFolder);
    $('#ex-count').textContent = `📁 ${f?.name || ''}: ${o.points.length + o.routes.length + o.shapes.length}`;
    $('#ex-kmz').classList.remove('hidden'); $('#ex-gpx').classList.remove('hidden');
  } else {
    $('#ex-count').textContent = `${c.t(tab === 'r' ? 'routes' : tab === 's' ? 'shapesTab' : 'points')}: ${exportList().length}`;
    $('#ex-kmz').classList.toggle('hidden', tab !== 'p');
    $('#ex-gpx').classList.toggle('hidden', tab === 's');
  }
  $('#ex-msg').textContent = '';
  $('#dlg-export').classList.remove('hidden');
}
function fileBase() {
  const d = new Date(); const p = n => String(n).padStart(2, '0');
  return `tripgroup-${(c.group.name || c.group.id).replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40)}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
async function doExport(fmt) {
  if (exportFolder) return exportFolderAs(fmt);
  const pts = withComments(exportList(), tab === 'r' ? 'routes' : tab === 's' ? 'shapes' : 'points'); if (!pts.length) return;
  const name = c.group.name || 'Trip Group';
  const msg = $('#ex-msg'); msg.textContent = c.t('working');
  try {
    if (tab === 's') {
      const names = s => {
        const own = s.kind === 'text' ? s.text : (s.label?.text || '');
        const ms = c.shapes.measureText(s);
        return { name: own || c.t('shape_' + s.kind), desc: [ms, `${s.authorName} · ${c.dateTime(s.t)}`, s.note].filter(Boolean).join('\n') };
      };
      download(new Blob([shapesToKml(pts, { name, names })], { type: 'application/vnd.google-earth.kml+xml' }), fileBase() + '-shapes.kml');
      c.dlog('export', { fmt: 'kml', n: pts.length, shapes: true }); msg.textContent = c.t('done'); return;
    }
    if (tab === 'r') {
      if (fmt === 'gpx') download(new Blob([routesToGpx(pts, { name })], { type: 'application/gpx+xml' }), fileBase() + '-routes.gpx');
      else download(new Blob([routesToKml(pts, { name })], { type: 'application/vnd.google-earth.kml+xml' }), fileBase() + '-routes.kml');
      c.dlog('export', { fmt, n: pts.length, routes: true }); msg.textContent = c.t('done'); return;
    }
    if (fmt === 'kml') download(new Blob([toKml(pts, { name })], { type: 'application/vnd.google-earth.kml+xml' }), fileBase() + '.kml');
    else if (fmt === 'gpx') download(new Blob([toGpx(pts, { name })], { type: 'application/gpx+xml' }), fileBase() + '.gpx');
    else {
      const files = { 'doc.kml': toKml(pts, { name, photoHref: id => `files/${id}.jpg` }) };
      const media = pts.flatMap(p => p.media || []);
      let i = 0;
      for (const m of media) {
        msg.textContent = `${c.t('working')} ${++i}/${media.length}`;
        const bytes = await c.cloud.loadPhotoBytes(c.group.id, m.id);
        if (bytes) files[`files/${m.id}.jpg`] = bytes;
      }
      download(await makeZip(files), fileBase() + '.kmz');
    }
    c.dlog('export', { fmt, n: pts.length });
    msg.textContent = c.t('done');
  } catch (e) { msg.textContent = c.errText(e); c.dlog('exportErr', { fmt, msg: String(e?.message || e).slice(0, 200) }); }
}

// ---------- import ----------
function openImport() {
  importItems = null; importLines = null; importKmz = null; $('#im-file').value = '';
  $('#im-info').textContent = c.t('importHint'); $('#im-go').disabled = true; $('#im-msg').textContent = '';
  const box = $('#im-emoji'); box.innerHTML = '';
  for (const e of ['📍', ...c.PRESET]) {
    const b = document.createElement('button'); b.textContent = e; b.classList.toggle('active', e === importEmoji);
    b.onclick = () => { importEmoji = e; [...box.children].forEach(x => x.classList.toggle('active', x === b)); };
    box.append(b);
  }
  $('#dlg-import').classList.remove('hidden');
}
async function readImport(file) {
  if (!file) return;
  $('#im-msg').textContent = ''; $('#im-go').disabled = true;
  try {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    let text;
    if (ext === 'kmz') { importKmz = await readKmz(file); text = importKmz.kml; importItems = parseKml(text); }
    else { text = await file.text(); importKmz = null; importItems = ext === 'gpx' || /<gpx\b/i.test(text) ? parseGpx(text) : parseKml(text); }
    importLines = parseLines(text);
    const n = importItems.length, take = Math.min(n, IMPORT_LIMIT), nl = Math.min(importLines.length, LINE_LIMIT);
    const pics = importKmz ? importItems.reduce((a, it) => a + Math.min(3, it.images.length), 0) : 0;
    $('#im-info').textContent = `${c.t('found')}: ${n}${importLines.length ? ` + ${c.t('linesFound')}: ${importLines.length}` : ''}. `
      + `${c.t('willImport')}: ${take}${nl ? ` + ${nl} 〰️` : ''}${n > IMPORT_LIMIT ? ` (${c.t('limit')} ${IMPORT_LIMIT})` : ''}${pics ? ` · 📷 ${pics}` : ''}`;
    $('#im-go').disabled = !take && !nl;
  } catch (e) { $('#im-info').textContent = ''; $('#im-msg').textContent = `${c.t('importBad')}: ${e?.message || e}`; }
}
async function doImport() {
  if (!importItems?.length && !importLines?.length) return;
  const btn = $('#im-go'); btn.disabled = true;
  const msg = $('#im-msg');
  try {
    const items = [];
    const src = importItems.slice(0, IMPORT_LIMIT);
    const lines = (importLines || []).slice(0, LINE_LIMIT);
    const folderOf = await createImportFolders([...src.map(it => it.path), ...lines.map(ln => ln.path)], msg);
    for (const [i, it] of src.entries()) {
      const photos = [];
      if (importKmz) for (const s of it.images.slice(0, MAX_PHOTOS)) {
        msg.textContent = `${c.t('working')} 📷 ${i + 1}/${src.length}`;
        try { const blob = await importKmz.file(s); if (blob) photos.push(await compressPhoto(blob)); } catch {}
      }
      items.push({ lat: it.lat, lng: it.lng, ...importFields(it), t: it.t, photos, folder: folderOf(i) });
    }
    if (items.length) await c.cloud.importPoints(c.group.id, c.user, c.myName(), importEmoji, items, n => { msg.textContent = `${c.t('working')} ${n}/${items.length}`; });
    for (const [i, ln] of lines.entries()) {
      msg.textContent = `${c.t('working')} 〰️ ${i + 1}/${lines.length}`;
      const pts = fitPoints(ln.pts, 4000);
      const durs = ln.pts.filter(p => p.t).map(p => p.t);
      await c.cloud.addRoute(c.group.id, c.user, { kind: ln.kind, authorName: c.myName(), name: ln.name || '', color: c.PALETTE[i % c.PALETTE.length],
        pts, t: durs[0] || Date.now(), dist: pathLength(ln.pts), dur: durs.length > 1 ? durs[durs.length - 1] - durs[0] : 0, folder: folderOf(src.length + i) });
    }
    c.dlog('import', { n: items.length, lines: lines.length, photos: items.reduce((a, x) => a + x.photos.length, 0), kmz: !!importKmz });
    msg.textContent = `${c.t('done')}: ${items.length}${lines.length ? ` + ${lines.length} 〰️` : ''}`;
    importItems = null; importLines = null;
  } catch (e) { msg.textContent = c.errText(e); c.dlog('importErr', { msg: String(e?.message || e).slice(0, 200) }); btn.disabled = false; }
}

// ---------- folders ----------
const fmap = () => Object.fromEntries(c.folders.list().map(f => [f.id, f]));
const isOrg = () => !!c.isOrganizer?.();
/** Objects shown in the current folder; a search looks through every folder. */
/** The search also finds objects whose comments contain the text (owner 2026-12-20). */
function inComments(col, id) { return c.comments.list(col, id).some(x => (x.text || '').toLowerCase().includes(f.q)); }
function inCur(o) { return f.q ? true : c.folders.of(o) === cur; }
function subtreeObjs(id) {
  const ids = subtreeOf(fmap(), id), inside = o => ids.has(c.folders.of(o));
  return { ids, points: Object.values(c.points).filter(inside), routes: c.routes.list().filter(inside), shapes: c.shapes.list().filter(inside) };
}
const canEditFolder = f => f && (f.authorUid === c.user.uid || isOrg());

function renderFolders() {
  const t = c.t, esc = c.esc, all = fmap();
  if (cur && !all[cur]) cur = null;
  const crumbs = $('#pm-crumbs'); crumbs.innerHTML = '';
  const crumb = (label, id, last) => { const b = document.createElement('button'); b.textContent = label; if (last) b.className = 'cur'; b.onclick = () => { cur = id; selected.clear(); render(); }; crumbs.append(b); };
  crumb(`📁 ${t('allFolders')}`, null, !cur);
  for (const [i, f] of pathOf(all, cur).entries()) { crumbs.append('›'); crumb(`${f.emoji || ''} ${f.name}`.trim(), f.id, i === pathOf(all, cur).length - 1); }
  $('#pm-fbar').classList.toggle('hidden', !!f.q);
  const ul = $('#pm-flist'); ul.innerHTML = '';
  if (f.q) return;
  for (const fo of childrenOf(all, cur)) {
    const o = subtreeObjs(fo.id), n = o.points.length + o.routes.length + o.shapes.length, sub = o.ids.size - 1;
    const hid = c.folders.isHidden(fo.id);
    const li = document.createElement('li'); li.className = 'pm-item' + (hid ? ' dim' : '');
    li.innerHTML = `<span class="fld-em" style="--fc:${esc(fo.color || '#888')}">${esc(fo.emoji || '📁')}</span>`
      + `<div class="grow pm-body"><div class="pm-title ellipsis">${esc(fo.name)}</div>`
      + `<div class="muted small">${t('folderInside')}: ${n}${sub ? ` · 📁${sub}` : ''} · ${esc(fo.authorName || '')}${hid ? ` · ${t('hidden')}` : ''}</div></div>`
      + `<div class="pm-acts"><button class="btn small" data-a="vis">${hid ? '👁' : '🙈'}</button><button class="btn small" data-a="exp">⬇</button>`
      + (canEditFolder(fo) ? `<button class="btn small" data-a="edit">⚙</button><button class="btn small" data-a="del">🗑</button>` : '') + `</div>`;
    li.querySelector('.pm-body').onclick = () => { cur = fo.id; selected.clear(); render(); };
    li.querySelector('.fld-em').onclick = li.querySelector('.pm-body').onclick;
    li.querySelector('[data-a="vis"]').onclick = () => { c.folders.toggleHidden(fo.id); c.refreshMapObjects(); render(); c.dlog('folderVis', { hidden: !hid }); };
    li.querySelector('[data-a="exp"]').onclick = () => { exportFolder = fo.id; openExport(); };
    li.querySelector('[data-a="edit"]')?.addEventListener('click', () => openFolder(fo.id));
    li.querySelector('[data-a="del"]')?.addEventListener('click', () => delFolder(fo.id));
    ul.append(li);
  }
}

function openFolder(id) {
  const t = c.t, fo = id ? c.folders.get(id) : null;
  if (!fo) {
    if (c.folders.count() >= MAX_FOLDERS) { c.toast(t('folderLimit')); return; }
    if (cur && pathOf(fmap(), cur).length >= MAX_DEPTH) { c.toast(t('folderDeep')); return; }
  }
  fEdit = id; fColor = fo?.color || c.PALETTE[c.folders.count() % c.PALETTE.length];
  $('#fd-title').textContent = t(fo ? 'folderEdit' : 'folderNew');
  $('#fd-name').value = fo?.name || ''; $('#fd-emoji').value = fo?.emoji || ''; $('#fd-msg').textContent = '';
  const box = $('#fd-colors'); box.innerHTML = '';
  for (const col of c.PALETTE) {
    const b = document.createElement('button'); b.className = 'sw' + (col === fColor ? ' active' : ''); b.style.background = col;
    b.onclick = () => { fColor = col; [...box.children].forEach(x => x.classList.toggle('active', x === b)); };
    box.append(b);
  }
  $('#dlg-folder').classList.remove('hidden');
}
async function saveFolder() {
  const t = c.t, name = $('#fd-name').value.trim().slice(0, 40), emoji = $('#fd-emoji').value.trim().slice(0, 8);
  if (!name) { $('#fd-msg').textContent = t('folderNoName'); return; }
  const btn = $('#fd-save'); btn.disabled = true;
  try {
    if (fEdit) await c.cloud.updateFolder(c.group.id, c.user, fEdit, { name, emoji, color: fColor });
    else await c.cloud.addFolder(c.group.id, c.user, { name, emoji, color: fColor, parent: cur, depth: pathOf(fmap(), cur).length + 1, authorName: c.myName() });
    c.dlog(fEdit ? 'folderEdit' : 'folderAdd', { depth: pathOf(fmap(), cur).length + 1 });
    $('#dlg-folder').classList.add('hidden');
  } catch (e) { $('#fd-msg').textContent = c.errText(e); }
  btn.disabled = false;
}
async function delFolder(id) {
  const t = c.t, all = fmap(), fo = all[id]; if (!fo) return;
  const o = subtreeObjs(id), me = c.user.uid;
  const foreign = [...o.points, ...o.routes, ...o.shapes].some(x => x.authorUid !== me) || [...o.ids].some(fid => all[fid]?.authorUid !== me);
  if (foreign && !isOrg()) { c.toast(t('folderForeign')); return; }
  const what = t('folderDelWhat').replace('{f}', o.ids.size).replace('{p}', o.points.length).replace('{s}', o.shapes.length).replace('{r}', o.routes.length);
  if (!confirm(`${t('folderDelAsk').replace('{n}', fo.name)}\n${what}`)) return;
  try {
    for (const p of o.points) await c.cloud.deletePoint(c.group.id, p);
    for (const s of o.shapes) await c.shapes.del(s.id, false);
    for (const r of o.routes) await c.cloud.deleteRoute(c.group.id, r.id);
    const order = [...o.ids].sort((a, b) => (all[b]?.depth || 0) - (all[a]?.depth || 0));
    for (const fid of order) await c.cloud.deleteFolder(c.group.id, fid);
    if (o.ids.has(cur)) cur = fo.parent || null;
    c.dlog('folderDel', { folders: o.ids.size, points: o.points.length, shapes: o.shapes.length, routes: o.routes.length });
  } catch (e) { c.toast(c.errText(e)); }
  render();
}

function openMove() {
  const t = c.t, esc = c.esc, all = fmap();
  const ul = $('#fm-list'); ul.innerHTML = ''; $('#fm-msg').textContent = '';
  const add = (label, id, depth) => {
    const li = document.createElement('li'); li.style.paddingLeft = `${6 + depth * 18}px`; li.innerHTML = label;
    li.onclick = () => doMove(id); ul.append(li);
  };
  add(esc(t('noFolder')), null, 0);
  const walk = (parent, d) => { for (const fo of childrenOf(all, parent)) { add(`${esc(fo.emoji || '📁')} ${esc(fo.name)}`, fo.id, d); walk(fo.id, d + 1); } };
  walk(null, 0);
  $('#dlg-fmove').classList.remove('hidden');
}
async function doMove(folder) {
  const col = tab === 'r' ? 'routes' : tab === 's' ? 'shapes' : 'points';
  const getObj = id => tab === 'r' ? c.routes.get(id) : tab === 's' ? c.shapes.get(id) : c.points[id];
  const objs = [...selected].map(getObj).filter(Boolean);
  if (objs.some(o => !c.canManage(o))) { $('#fm-msg').textContent = c.t('folderCantMove'); return; }
  try {
    await c.cloud.moveToFolder(c.group.id, c.user, objs.map(o => ({ col, id: o.id })), folder);
    c.dlog('folderMove', { n: objs.length, col });
    $('#dlg-fmove').classList.add('hidden'); selected.clear(); selecting = false; render();
  } catch (e) { $('#fm-msg').textContent = c.errText(e); }
}

/** Import: KML folder paths → our folders under the current one; returns index → folder id. */
async function createImportFolders(paths, msg) {
  if (!paths.some(p => p?.length)) return () => cur;
  const all = fmap(), { plan, target } = planImport(all, cur, paths);
  const idOf = { '': null };
  const resolve = k => (k in idOf ? idOf[k] : k);
  for (const [i, p] of plan.entries()) {
    msg.textContent = `${c.t('working')} 📁 ${i + 1}/${plan.length}`;
    const parent = resolve(p.parentKey) || null;
    const depth = (parent ? (all[parent]?.depth || pathOf(all, parent).length) : 0) + 1;
    const id = await c.cloud.addFolder(c.group.id, c.user, { name: p.name, emoji: '', color: c.PALETTE[(c.folders.count() + i) % c.PALETTE.length], parent, depth, authorName: c.myName() });
    idOf[p.key] = id; all[id] = { id, name: p.name, parent, depth };
  }
  c.dlog('importFolders', { n: plan.length });
  return i => resolve(target[i] ?? '') || null;
}

async function exportFolderAs(fmt) {
  const all = fmap(), root = all[exportFolder]; if (!root) return;
  const msg = $('#ex-msg'); msg.textContent = c.t('working');
  const names = s => { const own = s.kind === 'text' ? s.text : (s.label?.text || ''); const ms = c.shapes.measureText(s);
    return { name: own || c.t('shape_' + s.kind), desc: [ms, `${s.authorName} · ${c.dateTime(s.t)}`, s.note].filter(Boolean).join('\n') }; };
  const at = id => o => c.folders.of(o) === id;
  const node = id => ({ name: `${all[id].emoji || ''} ${all[id].name}`.trim(), points: withComments(Object.values(c.points).filter(at(id)), 'points'),
    routes: withComments(c.routes.list().filter(at(id)), 'routes'), shapes: withComments(c.shapes.list().filter(at(id)), 'shapes'), children: childrenOf(all, id).map(f => node(f.id)) });
  const tree = node(exportFolder), o = subtreeObjs(exportFolder);
  const base = `${fileBase()}-${root.name.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 30)}`;
  try {
    if (fmt === 'gpx') download(new Blob([pointsRoutesGpx(o.points, o.routes, { name: root.name })], { type: 'application/gpx+xml' }), base + '.gpx');
    else if (fmt === 'kml') download(new Blob([treeToKml(tree, { names })], { type: 'application/vnd.google-earth.kml+xml' }), base + '.kml');
    else {
      const files = { 'doc.kml': treeToKml(tree, { names, photoHref: id => `files/${id}.jpg` }) };
      const media = o.points.flatMap(p => p.media || []); let i = 0;
      for (const m of media) {
        msg.textContent = `${c.t('working')} ${++i}/${media.length}`;
        const bytes = await c.cloud.loadPhotoBytes(c.group.id, m.id); if (bytes) files[`files/${m.id}.jpg`] = bytes;
      }
      download(await makeZip(files), base + '.kmz');
    }
    c.dlog('export', { fmt, folder: true, n: o.points.length + o.routes.length + o.shapes.length });
    msg.textContent = c.t('done');
  } catch (e) { msg.textContent = c.errText(e); }
}

/** Export copies with comments in their descriptions ("Ivan, 05.12 14:30: …"); points get them in the text, others in `note`. */
function withComments(list, col) {
  return list.map(o => {
    const txt = c.comments.exportText(col, o.id); if (!txt) return o;
    return col === 'points' ? { ...o, text: [o.text, `💬\n${txt}`].filter(Boolean).join('\n\n') } : { ...o, note: `💬\n${txt}` };
  });
}
