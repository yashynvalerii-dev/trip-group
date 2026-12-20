// Routes drawn on the map (🚩 start, numbered points, 🏁 finish) and recorded GPS tracks (⏺ ⏸ ⏹).
import { distance, pathLength, climb, fitPoints, recordStep } from './geo.js';

let c = null;                                   // context from app.js
const $ = s => document.querySelector(s);
let routes = {}, layers = {};
let draw = null;                                // { pts: [], editId|null, layer }
let rec = null;                                 // { pts, paused, startT, activeMs, resumedAt }
let recTimer = null, saveDraft = null;

// ---------- formatting ----------
export const fmtDist = m => !Number.isFinite(m) ? '' : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`;
export const fmtDur = ms => { const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
export function stats(r) {
  const o = { dist: r.dist || pathLength(r.pts), dur: r.dur || 0 };
  if (r.kind === 'rec' && o.dur > 0) o.kmh = Math.round(o.dist / o.dur * 3600 * 10) / 10;
  const cl = climb(r.pts); if (cl.up || cl.down) o.climb = cl;
  return o;
}

// ---------- hidden routes (per device, per group) ----------
const hiddenKey = () => `tg.hidden.${c.group?.id}`;
function hiddenSet() { try { return new Set(JSON.parse(localStorage.getItem(hiddenKey()) || '[]')); } catch { return new Set(); } }
export function isHidden(id) { return hiddenSet().has(id); }
export function toggleHidden(id) {
  const s = hiddenSet(); s.has(id) ? s.delete(id) : s.add(id);
  try { localStorage.setItem(hiddenKey(), JSON.stringify([...s])); } catch {}
  render(); c.afterHide?.();
}

export function init(ctx) {
  c = ctx;
  $('#btn-draw').onclick = () => startDraw(null);
  $('#btn-rec').onclick = () => rec ? null : startRec();
  $('#rb-undo').onclick = () => { if (draw?.pts.length) { draw.pts.pop(); renderDraw(); } };
  $('#rb-cancel').onclick = cancelDraw;
  $('#rb-finish').onclick = finishDraw;
  $('#rb-pause').onclick = togglePause;
  $('#rb-stop').onclick = stopRec;
  $('#rt-save').onclick = saveRoute;
  $('#rt-discard').onclick = () => discardRec(false);
  $('#rt-cancel').onclick = cancelSave;
  c.map.on('click', e => { if (draw) { draw.pts.push({ lat: e.latlng.lat, lng: e.latlng.lng }); renderDraw(); } });
  c.map.on('popupopen', e => {
    const el = e.popup.getElement(); if (!el) return;
    el.querySelector('[data-rhide]')?.addEventListener('click', () => { c.map.closePopup(); toggleHidden(el.querySelector('[data-rhide]').dataset.rhide); });
    el.querySelector('[data-rmeta]')?.addEventListener('click', () => { c.map.closePopup(); editMeta(el.querySelector('[data-rmeta]').dataset.rmeta); });
    el.querySelector('[data-rpts]')?.addEventListener('click', () => { c.map.closePopup(); startDraw(el.querySelector('[data-rpts]').dataset.rpts); });
    el.querySelector('[data-rdel]')?.addEventListener('click', () => { c.map.closePopup(); del(el.querySelector('[data-rdel]').dataset.rdel); });
  });
}

export function setRoutes(list) { routes = Object.fromEntries(list.map(r => [r.id, r])); render(); }
export function list() { return Object.values(routes); }
export function get(id) { return routes[id]; }
export function clear() {
  Object.values(layers).forEach(l => l.remove()); layers = {}; routes = {};
  if (draw) cancelDraw();
  stopTimer(); rec = null; $('#route-bar').classList.add('hidden'); $('#btn-rec').classList.remove('recording');
}

// ---------- map rendering ----------
const vIcon = (html, cls = '') => L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13], html: `<div class="rv ${cls}">${html}</div>` });
const flag = (e, anchorX = 4) => L.divIcon({ className: '', iconSize: [24, 24], iconAnchor: [anchorX, 22], html: `<div class="rflag">${e}</div>` });

function addVertices(layer, pts, kind, color, finished, draggable = false, onDrag = null) {
  pts.forEach((p, i) => {
    let icon;
    if (i === 0) icon = flag('🚩');
    else if (finished && i === pts.length - 1) icon = flag('🏁');
    else if (kind === 'drawn') icon = vIcon(`<span style="border-color:${color}">${i}</span>`);
    else return;
    const m = L.marker([p.lat, p.lng], { icon, draggable, interactive: draggable || kind === 'drawn', zIndexOffset: -50 }).addTo(layer);
    if (draggable && onDrag) m.on('drag', e => onDrag(i, e.target.getLatLng()));
  });
}

export function render() {
  if (!c?.map) return;
  const hidden = hiddenSet();
  for (const [id, l] of Object.entries(layers)) if (!routes[id] || hidden.has(id) || draw?.editId === id) { l.remove(); delete layers[id]; }
  for (const r of Object.values(routes)) {
    if (hidden.has(r.id) || c.folderHides?.(r) || draw?.editId === r.id) { if (layers[r.id]) { layers[r.id].remove(); delete layers[r.id]; } continue; }
    layers[r.id]?.remove();
    const g = L.layerGroup().addTo(c.map);
    const line = L.polyline(r.pts.map(p => [p.lat, p.lng]), { color: r.color, weight: 5, opacity: 0.85 }).addTo(g);
    addVertices(g, r.pts, r.kind, r.color, true);
    line.bindPopup(() => popup(r));
    layers[r.id] = g;
  }
}

function popup(r) {
  const t = c.t, esc = c.esc, st = stats(r);
  const can = c.canManage(r);
  return `<div class="pt-pop"><strong>${r.kind === 'rec' ? '⏺' : '〰️'} ${esc(r.name || t(r.kind === 'rec' ? 'track' : 'route'))}</strong>`
    + `<div class="muted small">${esc(r.authorName)} · ${c.dateTime(r.t)}</div>` + (c.folderLine?.(r) || '')
    + `<div>${fmtDist(st.dist)}${st.dur ? ` · ${fmtDur(st.dur)}` : ''}${st.kmh ? ` · ${st.kmh} km/h` : ''}${st.climb ? ` · ↗${st.climb.up} m ↘${st.climb.down} m` : ''}</div>`
    + `<div class="row wrap">${c.cmButton?.('routes', r.id) || ''}<button class="btn small" data-rhide="${esc(r.id)}">🙈 ${t('hide')}</button>`
    + (can ? `<button class="btn small" data-rmeta="${esc(r.id)}">✏️ ${t('edit')}</button>`
      + (r.kind === 'drawn' ? `<button class="btn small" data-rpts="${esc(r.id)}">📐 ${t('editPts')}</button>` : '')
      + `<button class="btn small danger" data-rdel="${esc(r.id)}">🗑</button>` : '') + '</div></div>';
}

export function focus(id) {
  const r = routes[id]; if (!r) return;
  if (isHidden(id)) toggleHidden(id);
  c.map.fitBounds(r.pts.map(p => [p.lat, p.lng]), { padding: [50, 50], maxZoom: 17 });
}

export async function del(id) {
  if (!confirm(c.t('deleteRouteConfirm'))) return;
  try { await c.cloud.deleteRoute(c.group.id, id); c.dlog('routeDel'); } catch (e) { c.toast(c.errText(e)); }
}

// ---------- drawing ----------
function bar(mode) {
  $('#route-bar').classList.remove('hidden');
  for (const b of ['#rb-undo', '#rb-cancel', '#rb-finish']) $(b).classList.toggle('hidden', mode !== 'draw');
  for (const b of ['#rb-pause', '#rb-stop']) $(b).classList.toggle('hidden', mode !== 'rec');
}
export function startDraw(editId, first = null) {
  if (rec) { c.toast(c.t('recBusy')); return; }
  if (draw) cancelDraw();
  const r = editId ? routes[editId] : null;
  draw = { pts: r ? r.pts.map(p => ({ lat: p.lat, lng: p.lng })) : first ? [{ lat: first.lat, lng: first.lng }] : [], editId: r?.id || null, color: r?.color || c.myColor(), layer: L.layerGroup().addTo(c.map) };
  c.closeOverlays();
  bar('draw'); render(); renderDraw();
  c.dlog('drawStart', { edit: !!r });
}
function renderDraw() {
  if (!draw) return;
  draw.layer.clearLayers();
  const pts = draw.pts;
  if (pts.length > 1) L.polyline(pts.map(p => [p.lat, p.lng]), { color: draw.color, weight: 5, opacity: 0.9, dashArray: '8 6' }).addTo(draw.layer);
  addVertices(draw.layer, pts, 'drawn', draw.color, false, true, (i, ll) => {
    pts[i] = { lat: ll.lat, lng: ll.lng };
    const line = draw.layer.getLayers().find(l => l instanceof L.Polyline);
    line?.setLatLngs(pts.map(p => [p.lat, p.lng])); info();
  });
  info();
}
function info() {
  const n = draw.pts.length, t = c.t;
  $('#rb-info').textContent = n === 0 ? t('drawTapStart') : n === 1 ? t('drawTapNext') : `${n} ${t('ptsShort')} · ${fmtDist(pathLength(draw.pts))}`;
  $('#rb-finish').disabled = n < 2; $('#rb-undo').disabled = n < 1;
}
function cancelDraw() {
  if (!draw) return;
  draw.layer.remove(); const wasEdit = draw.editId; draw = null;
  $('#route-bar').classList.add('hidden');
  if (wasEdit) render();
}
async function finishDraw() {
  if (!draw || draw.pts.length < 2) return;
  if (draw.editId) {
    const d = draw; draw = null; d.layer.remove(); $('#route-bar').classList.add('hidden');
    try { await c.cloud.updateRoute(c.group.id, c.user, d.editId, { pts: d.pts, dist: pathLength(d.pts) }); c.dlog('routeEditPts', { n: d.pts.length }); }
    catch (e) { c.toast(c.errText(e)); }
    render();
    return;
  }
  openSave({ kind: 'drawn', pts: draw.pts.slice(), color: draw.color, name: '' });
}

// ---------- recording ----------
const recKey = () => `tg.rec.${c.group?.id}.${c.user?.uid}`;
function persist() { try { rec ? localStorage.setItem(recKey(), JSON.stringify(rec)) : localStorage.removeItem(recKey()); } catch {} }
function activeMs() { return rec ? rec.activeMs + (rec.paused ? 0 : Date.now() - rec.resumedAt) : 0; }

function startRec() {
  if (draw) cancelDraw();
  rec = { pts: [], paused: false, startT: Date.now(), activeMs: 0, resumedAt: Date.now() };
  persist(); showRec(); c.dlog('recStart', { alt: !!c.settings.recAlt });
}
/** Called from app.js after the map opens: resume an unfinished recording. */
export function resumeIfAny() {
  let saved = null; try { saved = JSON.parse(localStorage.getItem(recKey()) || 'null'); } catch {}
  if (!saved) return;
  rec = saved;
  if (confirm(c.t('recResume'))) { if (!rec.paused) rec.resumedAt = Date.now(); persist(); showRec(); c.dlog('recResume', { n: rec.pts.length }); }
  else { rec.paused = true; persist(); showRec(); stopRec(); }
}
function showRec() {
  bar('rec'); $('#btn-rec').classList.add('recording');
  $('#rb-pause').textContent = rec.paused ? `▶ ${c.t('resume')}` : `⏸ ${c.t('pause')}`;
  stopTimer(); recTimer = setInterval(recInfo, 1000); recInfo();
}
function stopTimer() { clearInterval(recTimer); recTimer = null; }
function recInfo() {
  if (!rec) return;
  $('#rb-info').textContent = `${rec.paused ? '⏸' : '⏺'} ${fmtDur(activeMs())} · ${fmtDist(pathLength(rec.pts))}`;
}
function togglePause() {
  if (!rec) return;
  if (rec.paused) { rec.paused = false; rec.resumedAt = Date.now(); }
  else { rec.activeMs += Date.now() - rec.resumedAt; rec.paused = true; }
  persist(); showRec(); c.dlog('recPause', { paused: rec.paused });
}
/** GPS fix from app.js (only precise fixes are passed in). */
export function onFix(fix, alt) {
  if (!rec || rec.paused) return;
  const last = rec.pts[rec.pts.length - 1];
  if (!recordStep(last, fix, 5)) return;
  const p = { lat: fix.lat, lng: fix.lng, t: fix.t };
  if (c.settings.recAlt && Number.isFinite(alt)) p.alt = alt;
  rec.pts.push(p); persist(); recInfo();
  drawRecLive();
}
let recLine = null;
function drawRecLive() {
  if (!rec?.pts.length) return;
  const ll = rec.pts.map(p => [p.lat, p.lng]);
  if (!recLine) recLine = L.polyline(ll, { color: '#d32f2f', weight: 4, opacity: 0.8 }).addTo(c.map);
  else recLine.setLatLngs(ll);
}
function stopRec() {
  if (!rec) return;
  if (!rec.paused) { rec.activeMs += Date.now() - rec.resumedAt; rec.paused = true; }
  persist(); stopTimer();
  if (rec.pts.length < 2) { c.toast(c.t('recShort')); discardRec(true); return; }
  const d = new Date(rec.startT), p = n => String(n).padStart(2, '0');
  openSave({ kind: 'rec', pts: rec.pts.slice(), color: c.myColor(), name: `${c.t('track')} ${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`,
    t: rec.startT, dur: rec.activeMs });
}
function discardRec(silent = false) {
  if (!silent && !confirm(c.t('recDiscardConfirm'))) return;
  rec = null; persist(); stopTimer(); recLine?.remove(); recLine = null;
  $('#route-bar').classList.add('hidden'); $('#btn-rec').classList.remove('recording');
  $('#dlg-route').classList.add('hidden'); saveDraft = null;
  c.dlog('recDiscard');
}

// ---------- save / edit dialog ----------
function paintSw(box, cur, onPick) {
  box.innerHTML = '';
  for (const col of c.PALETTE) {
    const b = document.createElement('button'); b.className = 'sw' + (col === cur ? ' active' : ''); b.style.background = col;
    b.onclick = () => { onPick(col); paintSw(box, col, onPick); };
    box.append(b);
  }
}
function openSave(draft) {
  saveDraft = draft;
  $('#rt-title').textContent = c.t(draft.editId ? 'edit' : draft.kind === 'rec' ? 'saveTrack' : 'saveRoute');
  $('#rt-name').value = draft.name || '';
  const st = stats({ ...draft, dist: pathLength(draft.pts) });
  $('#rt-stats').textContent = `${draft.pts.length} ${c.t('ptsShort')} · ${fmtDist(st.dist)}${draft.dur ? ` · ${fmtDur(draft.dur)}` : ''}${st.climb ? ` · ↗${st.climb.up} m ↘${st.climb.down} m` : ''}`;
  paintSw($('#rt-colors'), draft.color, col => { saveDraft.color = col; });
  $('#rt-discard').classList.toggle('hidden', draft.kind !== 'rec' || !!draft.editId);
  $('#rt-msg').textContent = '';
  $('#dlg-route').classList.remove('hidden');
}
export function editMeta(id) {
  const r = routes[id]; if (!r) return;
  openSave({ editId: id, kind: r.kind, pts: r.pts, color: r.color, name: r.name, dur: r.dur });
}
async function saveRoute() {
  const d = saveDraft; if (!d) return;
  const btn = $('#rt-save'); btn.disabled = true;
  try {
    const name = $('#rt-name').value.trim();
    if (d.editId) {
      await c.cloud.updateRoute(c.group.id, c.user, d.editId, { name, color: d.color });
      c.dlog('routeEdit');
    } else {
      const pts = fitPoints(d.pts, 4000);
      await c.cloud.addRoute(c.group.id, c.user, { kind: d.kind, authorName: c.myName(), name, color: d.color, pts,
        t: d.t || Date.now(), dist: pathLength(d.pts), dur: d.dur || 0 });
      c.dlog(d.kind === 'rec' ? 'recSave' : 'routeSave', { n: d.pts.length, kept: pts.length, distM: Math.round(pathLength(d.pts)), durS: Math.round((d.dur || 0) / 1000) });
      if (d.kind === 'rec') { rec = null; persist(); recLine?.remove(); recLine = null; $('#btn-rec').classList.remove('recording'); }
      else { draw?.layer.remove(); draw = null; }
      $('#route-bar').classList.add('hidden');
    }
    $('#dlg-route').classList.add('hidden'); saveDraft = null;
  } catch (e) { $('#rt-msg').textContent = c.errText(e); c.dlog('cloudErr', { where: 'routeSave', code: e?.code || null }); }
  finally { btn.disabled = false; }
}
/** Dialog "Cancel": for a new drawn route go back to drawing; for a recording keep it stopped (save later). */
export function cancelSave() {
  const d = saveDraft; $('#dlg-route').classList.add('hidden'); saveDraft = null;
  if (d?.kind === 'rec' && !d.editId && rec) showRec();
}
export const isRecording = () => !!rec;
export const isDrawing = () => !!draw;
