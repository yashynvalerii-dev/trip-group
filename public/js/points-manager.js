// Points manager screen: list, filters, sort, selection, edit/delete, import & export (KML/KMZ/GPX).
import { distance } from './geo.js';
import { toKml, toGpx, parseKml, parseGpx, readKmz, makeZip, importText, IMPORT_LIMIT } from './geofiles.js';
import { compressPhoto } from './photo.js';

let c = null;                       // context from app.js
const $ = s => document.querySelector(s);
const f = { q: '', author: '', emoji: '', period: 'all', photos: false, sort: 'new' };
let selecting = false; const selected = new Set();
let importItems = null, importKmz = null, importEmoji = '📍';

export function init(ctx) {
  c = ctx;
  $('#pm-close').onclick = close;
  $('#pm-add').onclick = () => { close(); c.openPointDialog(null); };
  $('#pm-q').oninput = e => { f.q = e.target.value.trim().toLowerCase(); render(); };
  $('#pm-author').onchange = e => { f.author = e.target.value; render(); };
  $('#pm-emoji').onchange = e => { f.emoji = e.target.value; render(); };
  $('#pm-period').onchange = e => { f.period = e.target.value; render(); };
  $('#pm-sort').onchange = e => { f.sort = e.target.value; render(); };
  $('#pm-photos').onchange = e => { f.photos = e.target.checked; render(); };
  $('#pm-select').onclick = () => { selecting = !selecting; selected.clear(); render(); };
  $('#pm-all').onclick = () => { const v = visible(); const all = v.every(p => selected.has(p.id)); v.forEach(p => all ? selected.delete(p.id) : selected.add(p.id)); render(); };
  $('#pm-del').onclick = bulkDelete;
  $('#pm-export').onclick = () => openExport();
  $('#pm-import').onclick = openImport;
  for (const fmt of ['kmz', 'kml', 'gpx']) $(`#ex-${fmt}`).onclick = () => doExport(fmt);
  $('#im-file').onchange = e => readImport(e.target.files[0]);
  $('#im-go').onclick = doImport;
}

export function open() { selecting = false; selected.clear(); fillSelects(); $('#pm').classList.remove('hidden'); render(); }
export function close() { $('#pm').classList.add('hidden'); }
export function refresh() { if (!$('#pm').classList.contains('hidden')) { fillSelects(); render(); } }

function fillSelects() {
  const t = c.t, pts = Object.values(c.points);
  const authors = [...new Map(pts.map(p => [p.authorUid, p.authorName])).entries()];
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
    (!f.q || (p.text || '').toLowerCase().includes(f.q) || (p.authorName || '').toLowerCase().includes(f.q) || p.emoji === f.q)
    && (!f.author || (f.author === 'me' ? p.authorUid === c.user.uid : p.authorUid === f.author))
    && (!f.emoji || p.emoji === f.emoji)
    && (!f.photos || p.media?.length)
    && p.t >= from && p.t < to);
  const dist = p => me ? distance(me, p) : Infinity;
  const cmp = { new: (a, b) => b.t - a.t, old: (a, b) => a.t - b.t, near: (a, b) => dist(a) - dist(b),
    author: (a, b) => a.authorName.localeCompare(b.authorName) || b.t - a.t }[f.sort];
  return list.sort(cmp);
}

const km = m => !Number.isFinite(m) ? '' : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;

function render() {
  const t = c.t, esc = c.esc, list = visible(), me = c.myFix;
  $('#pm-count').textContent = `${list.length} / ${Object.keys(c.points).length}`;
  $('#pm-selbar').classList.toggle('hidden', !selecting);
  $('#pm-select').classList.toggle('active', selecting);
  $('#pm-selcount').textContent = selected.size;
  $('#pm-del').disabled = !selected.size || [...selected].some(id => !c.points[id] || !c.canManage(c.points[id]));
  const ul = $('#pm-list'); ul.innerHTML = '';
  if (!list.length) { ul.innerHTML = `<li class="muted">${t('noPoints')}</li>`; return; }
  for (const p of list) {
    const li = document.createElement('li'); li.className = 'pm-item';
    const pic = p.media?.[0]?.thumb ? `<img class="pm-th" src="${esc(p.media[0].thumb)}" alt="">` : `<span class="pm-em">${esc(p.emoji)}</span>`;
    const first = (p.text || '').split('\n')[0];
    li.innerHTML = (selecting ? `<input type="checkbox" class="pm-chk" ${selected.has(p.id) ? 'checked' : ''}>` : '')
      + pic
      + `<div class="grow pm-body"><div class="pm-title">${esc(p.emoji)} ${esc(p.authorName)} · ${c.dateTime(p.t)}</div>`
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
  const ids = [...selected].filter(id => c.points[id]);
  if (!ids.length || !confirm(`${c.t('deleteSelected')}: ${ids.length}?`)) return;
  let n = 0;
  for (const id of ids) { try { await c.cloud.deletePoint(c.group.id, c.points[id]); n++; } catch (e) { c.toast(c.errText(e)); break; } }
  c.dlog('pointBulkDel', { n }); selected.clear(); render();
}

// ---------- export ----------
function exportList() { const sel = [...selected].map(id => c.points[id]).filter(Boolean); return selecting && sel.length ? sel : visible(); }
function openExport() {
  $('#ex-count').textContent = `${c.t('points')}: ${exportList().length}`;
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
  const pts = exportList(); if (!pts.length) return;
  const name = c.group.name || 'Trip Group';
  const msg = $('#ex-msg'); msg.textContent = c.t('working');
  try {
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
  importItems = null; importKmz = null; $('#im-file').value = '';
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
    if (ext === 'kmz') { importKmz = await readKmz(file); importItems = parseKml(importKmz.kml); }
    else { const text = await file.text(); importKmz = null; importItems = ext === 'gpx' || /<gpx\b/i.test(text) ? parseGpx(text) : parseKml(text); }
    const n = importItems.length, take = Math.min(n, IMPORT_LIMIT);
    const pics = importKmz ? importItems.reduce((a, it) => a + Math.min(3, it.images.length), 0) : 0;
    $('#im-info').textContent = `${c.t('found')}: ${n}. ${c.t('willImport')}: ${take}${n > IMPORT_LIMIT ? ` (${c.t('limit')} ${IMPORT_LIMIT})` : ''}${pics ? ` · 📷 ${pics}` : ''}`;
    $('#im-go').disabled = !take;
  } catch (e) { $('#im-info').textContent = ''; $('#im-msg').textContent = `${c.t('importBad')}: ${e?.message || e}`; }
}
async function doImport() {
  if (!importItems?.length) return;
  const btn = $('#im-go'); btn.disabled = true;
  const msg = $('#im-msg');
  try {
    const items = [];
    const src = importItems.slice(0, IMPORT_LIMIT);
    for (const [i, it] of src.entries()) {
      const photos = [];
      if (importKmz) for (const s of it.images.slice(0, 3)) {
        msg.textContent = `${c.t('working')} 📷 ${i + 1}/${src.length}`;
        try { const blob = await importKmz.file(s); if (blob) photos.push(await compressPhoto(blob)); } catch {}
      }
      items.push({ lat: it.lat, lng: it.lng, text: importText(it), t: it.t, photos });
    }
    await c.cloud.importPoints(c.group.id, c.user, c.myName(), importEmoji, items, n => { msg.textContent = `${c.t('working')} ${n}/${items.length}`; });
    c.dlog('import', { n: items.length, photos: items.reduce((a, x) => a + x.photos.length, 0), kmz: !!importKmz });
    msg.textContent = `${c.t('done')}: ${items.length}`;
    importItems = null;
  } catch (e) { msg.textContent = c.errText(e); c.dlog('importErr', { msg: String(e?.message || e).slice(0, 200) }); btn.disabled = false; }
}
