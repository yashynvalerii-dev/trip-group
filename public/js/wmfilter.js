// Wikimapia filter (owner decisions 2026-12-07): show only objects of chosen categories — any of them, "all that belongs
// to the theme". Smart line with suggestions (known categories first, then Wikimapia's category search after a pause),
// recent and pinned categories, editable presets (each a themed set of categories), a name filter, a quick 🔽 button on
// the map, and sharing one preset through the map catalogue (its own tab). Personal: kept on this phone.
import { MAX_FILTER_CATS } from './wikimapia.js';

const KEY = 'tg.wmFilter', SUGG_KEY = 'tg.wmCats', SUGG_TTL = 30 * 86400000;
// Defaults use Wikimapia's text category query (English names); the owner edits them freely.
export const DEFAULT_PRESETS = [
  { id: 'd-aband', emoji: '🏚', name: { ru: 'Заброшки', en: 'Abandoned' }, cats: ['abandoned', 'ruins', 'unfinished building'] },
  { id: 'd-mil', emoji: '🎖', name: { ru: 'Военное', en: 'Military' }, cats: ['military', 'barracks', 'bunker', 'firing range'] },
  { id: 'd-castle', emoji: '🏰', name: { ru: 'Замки и руины', en: 'Castles & ruins' }, cats: ['castle', 'fortress', 'ruins', 'manor'] },
  { id: 'd-church', emoji: '⛪', name: { ru: 'Храмы', en: 'Churches' }, cats: ['church', 'monastery', 'chapel'] },
  { id: 'd-hist', emoji: '🏛', name: { ru: 'Памятники и история', en: 'Monuments & history' }, cats: ['monument', 'memorial', 'museum', 'historic'] },
  { id: 'd-water', emoji: '💧', name: { ru: 'Вода', en: 'Water' }, cats: ['spring', 'well', 'fountain'] },
  { id: 'd-nature', emoji: '🏕', name: { ru: 'Природа', en: 'Nature' }, cats: ['lake', 'rock', 'nature reserve', 'forest'] },
];

// ---------- pure helpers (check-wmfilter.mjs) ----------
const norm = s => String(s || '').trim().toLowerCase();
export const sameCat = (a, b) => (a.id != null && b.id != null ? a.id === b.id : norm(a.name) === norm(b.name));
export function addCat(list, cat) { return list.some(x => sameCat(x, cat)) ? list : [...list, { id: cat.id ?? null, name: cat.name }]; }
export const removeCat = (list, cat) => list.filter(x => !sameCat(x, cat));
/** Categories in effect: the active preset's + extra ones, without repeats, capped. */
export function effective(state) {
  const p = state.presets.find(x => x.id === state.active);
  let out = [];
  // only real Wikimapia category numbers: words are not understood by Wikimapia (checked 2026-12-08)
  for (const cat of [...(p?.cats || []), ...state.extra]) if (cat.id != null) out = addCat(out, cat);
  return { cats: out.slice(0, MAX_FILTER_CATS), cut: Math.max(0, out.length - MAX_FILTER_CATS) };
}
/** Local suggestions: names containing every typed word, known categories first by use. */
export function suggestLocal(q, known) {
  const words = norm(q).split(/\s+/).filter(Boolean); if (!words.length) return [];
  return known.filter(k => words.every(w => norm(k.name).includes(w))).sort((a, b) => (b.amount || 0) - (a.amount || 0)).slice(0, 12);
}
export function defaults(lang) {
  return DEFAULT_PRESETS.map(p => ({ id: p.id, emoji: p.emoji, name: p.name[lang] || p.name.en, cats: p.cats.map(n => ({ id: null, name: n })), std: true }));
}

let c = null, st = null, editing = null, timer = 0, ctl = null;
const $ = s => document.querySelector(s);
function load() {
  try { st = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { st = null; }
  st = { mode: 'all', active: null, extra: [], name: '', recent: [], pinned: [], presets: null, ...(st || {}) };
  if (!Array.isArray(st.presets)) st.presets = defaults(c.lang());
  for (const p of st.presets) if (p.id === 'd-mil' && p.emoji === '🪖') p.emoji = '🎖';   // 🪖 is missing on some Windows fonts
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} }
function apply() {
  const on = st.mode === 'filter';
  c.wm.setFilter(on ? { cats: effective(st).cats, name: st.name } : { cats: [], name: '' });
  paintControl();
}
function knownCats() {
  let o = {}; try { o = JSON.parse(localStorage.getItem(SUGG_KEY) || '{}'); } catch {}
  const cats = new Map();
  const put = x => { const k = x.id != null ? `#${x.id}` : norm(x.name); if (!cats.has(k) || x.amount) cats.set(k, x); };
  for (const q of Object.values(o.q || {})) if (Date.now() - q.t < SUGG_TTL) q.list.forEach(put);
  [...st.pinned, ...st.recent, ...st.presets.flatMap(p => p.cats)].forEach(put);
  return [...cats.values()];
}
function rememberSearch(q, list) {
  let o = {}; try { o = JSON.parse(localStorage.getItem(SUGG_KEY) || '{}'); } catch {}
  o.q = o.q || {}; o.q[norm(q)] = { t: Date.now(), list };
  const ks = Object.keys(o.q).sort((a, b) => o.q[b].t - o.q[a].t).slice(0, 150);
  o.q = Object.fromEntries(ks.map(k => [k, o.q[k]]));
  try { localStorage.setItem(SUGG_KEY, JSON.stringify(o)); } catch {}
}
const searched = q => { try { const o = JSON.parse(localStorage.getItem(SUGG_KEY) || '{}'); const e = o.q?.[norm(q)]; return e && Date.now() - e.t < SUGG_TTL; } catch { return false; } };

export function init(ctx) {
  c = ctx; load();
  bindSuggest($('#wmf-q'), $('#wmf-sugg'), cat => { st.extra = addCat(st.extra, cat); st.mode = 'filter'; noteUse(cat); save(); apply(); paint(); });
  bindSuggest($('#wmp-q'), $('#wmp-sugg'), cat => { if (!editing) return; editing.cats = addCat(editing.cats, cat); noteUse(cat); paintEditor(); });
  document.querySelectorAll('input[name="wmf-mode"]').forEach(r => r.onchange = () => { st.mode = r.value; save(); apply(); paint(); });
  $('#wmf-name').onchange = () => { st.name = $('#wmf-name').value.trim().slice(0, 60); save(); apply(); };
  $('#wmf-new').onclick = () => openEditor(null);
  $('#wmf-reset').onclick = () => { if (!confirm(c.t('wmfResetAsk'))) return; st.presets = [...defaults(c.lang()), ...st.presets.filter(p => !p.std && !String(p.id).startsWith('d-'))]; st.active = null; save(); apply(); paint(); };
  $('#wmp-save').onclick = saveEditor;
  $('#wmp-del').onclick = () => { if (!editing || !confirm(c.t('wmfDelAsk'))) return; st.presets = st.presets.filter(p => p.id !== editing.id); if (st.active === editing.id) st.active = null; save(); apply(); $('#dlg-wmp').classList.add('hidden'); paint(); };
  $('#wmp-share').onclick = share;
  $('#wmp-cancel').onclick = () => $('#dlg-wmp').classList.add('hidden');
  apply();
  // a preset chosen before category numbers were known: find them once the layer is on
  const p = st.presets.find(x => x.id === st.active);
  if (st.mode === 'filter' && p?.cats.some(x => x.id == null) && c.wm.isOn()) resolvePreset(p).then(ok => { if (ok) { apply(); paint(); } });
}

// ---------- smart line ----------
function bindSuggest(input, ul, pick) {
  const show = list => {
    ul.innerHTML = '';
    for (const x of list) {
      const li = document.createElement('li');
      li.innerHTML = `${c.esc(x.name)}${x.amount ? ` <span class="muted small">(${x.amount})</span>` : ''}`;
      li.onclick = () => { pick(x); input.value = ''; ul.innerHTML = ''; };
      ul.append(li);
    }
  };
  input.oninput = () => {
    const q = input.value.trim(); clearTimeout(timer);
    if (!q) { ul.innerHTML = ''; return; }
    const local = suggestLocal(q, knownCats());
    show(local.filter(x => x.id != null));
    if (q.length < 3 || local.filter(x => x.id != null).length >= 6 || searched(q)) return;
    // ask Wikimapia only after a pause in typing (one counted request, remembered 30 days)
    timer = setTimeout(async () => {
      try {
        const list = await c.wm.searchCategories(q); rememberSearch(q, list);
        if (input.value.trim() === q) show(suggestLocal(q, knownCats()).filter(x => x.id != null));
        c.dlog('wmfSuggest', { n: list.length });
      } catch (e) { c.dlog('wmfSuggestErr', { msg: String(e?.message || e).slice(0, 80) }); }
    }, 800);
  };
  input.onkeydown = e => { if (e.key === 'Enter') { const first = ul.querySelector('li'); if (first) first.click(); } };
}
function noteUse(cat) { st.recent = [{ id: cat.id ?? null, name: cat.name, amount: cat.amount || 0 }, ...removeCat(st.recent, cat)].slice(0, 10); save(); }

// ---------- settings section ----------
export function paint() {
  if (!st) return;
  const t = c.t, esc = c.esc;
  document.querySelectorAll('input[name="wmf-mode"]').forEach(r => { r.checked = r.value === st.mode; });
  $('#wmf-name').value = st.name;
  const pb = $('#wmf-presets'); pb.innerHTML = '';
  for (const p of st.presets) {
    const b = document.createElement('span'); b.className = 'chip' + (st.active === p.id && st.mode === 'filter' ? ' on' : '');
    b.innerHTML = `<button class="btn small" data-a="use">${esc(p.emoji)} ${esc(p.name)}</button><button class="btn small" data-a="edit">✏️</button>`;
    b.querySelector('[data-a="use"]').onclick = () => usePreset(p.id);
    b.querySelector('[data-a="edit"]').onclick = () => openEditor(p.id);
    pb.append(b);
  }
  const eff = effective(st);
  const cb = $('#wmf-chips'); cb.innerHTML = '';
  for (const cat of st.extra) {
    const b = document.createElement('button'); b.className = 'btn small chip on'; b.textContent = `${cat.name} ✕`;
    b.onclick = () => { st.extra = removeCat(st.extra, cat); save(); apply(); paint(); };
    cb.append(b);
  }
  $('#wmf-info').textContent = st.mode === 'filter' ? `${t('wmfActive')}: ${eff.cats.map(x => x.name).join(', ') || '—'}${eff.cut ? ` · ${t('wmfCut').replace('{n}', MAX_FILTER_CATS)}` : ''}` : t('wmfAllShown');
  const rb = $('#wmf-recent'); rb.innerHTML = '';
  const pinned = st.pinned.map(x => ({ ...x, pin: true })), recent = st.recent.filter(x => !st.pinned.some(y => sameCat(x, y)));
  for (const cat of [...pinned, ...recent]) {
    const s = document.createElement('span'); s.className = 'chip';
    s.innerHTML = `<button class="btn small" data-a="add">${esc(cat.name)}</button><button class="btn small" data-a="pin">${cat.pin ? '★' : '☆'}</button>`;
    s.querySelector('[data-a="add"]').onclick = () => { st.extra = addCat(st.extra, cat); st.mode = 'filter'; save(); apply(); paint(); };
    s.querySelector('[data-a="pin"]').onclick = () => { st.pinned = cat.pin ? removeCat(st.pinned, cat) : addCat(st.pinned, cat); save(); paint(); };
    rb.append(s);
  }
}
/** Pure: the best Wikimapia category for a word — exact name first, else the one with most objects. */
export function pickCategory(word, list) {
  const w = norm(word);
  return list.find(x => norm(x.name) === w) || [...list].sort((a, b) => (b.amount || 0) - (a.amount || 0))[0] || null;
}
let resolving = false;
/** Words in a preset → Wikimapia category numbers (one queued search per word, English names; done once, kept). */
async function resolvePreset(p) {
  const words = p.cats.filter(x => x.id == null); if (!words.length || resolving) return true;
  resolving = true;
  let i = 0, ok = true;
  try {
    for (const w of words) {
      c.toast(c.t('wmfResolving').replace('{i}', ++i).replace('{n}', words.length).replace('{w}', w.name));
      let best = null;
      try { best = pickCategory(w.name, await c.wm.searchCategories(w.name, 'en')); }
      catch (e) { ok = false; c.dlog('wmfResolveErr', { msg: String(e?.message || e).slice(0, 80), code: e.wmCode ?? null }); break; }
      p.cats = best ? addCat(removeCat(p.cats, w), { id: best.id, name: best.name, amount: best.amount }) : removeCat(p.cats, w);
      if (best) p.cats = p.cats.map(x => (x.id === best.id ? { ...x, amount: best.amount } : x));
      save();
    }
  } finally { resolving = false; }
  c.dlog('wmfResolve', { words: words.length, left: p.cats.filter(x => x.id == null).length, n: p.cats.length });
  if (ok) c.toast(p.cats.length ? c.t('wmfResolved').replace('{c}', p.cats.map(x => x.name).join(', ')) : c.t('wmfResolvedNone'));
  return ok;
}
async function usePreset(id) {
  if (st.active === id && st.mode === 'filter') { st.active = null; if (!st.extra.length) st.mode = 'all'; }
  else {
    const p = st.presets.find(x => x.id === id);
    if (p && p.cats.some(x => x.id == null) && !(await resolvePreset(p))) { paint(); return; }   // stopped by the limit: try later
    st.active = id; st.mode = 'filter';
  }
  save(); apply(); paint();
  c.dlog('wmfPreset', { std: String(id).startsWith('d-'), on: st.active === id });
}
export function showAll() { st.mode = 'all'; save(); apply(); paint(); }

// ---------- preset editor ----------
function openEditor(id) {
  const p = id ? st.presets.find(x => x.id === id) : null;
  editing = p ? JSON.parse(JSON.stringify(p)) : { id: `u-${Date.now().toString(36)}`, emoji: '⭐', name: '', cats: [], isNew: true };
  $('#wmp-emoji').value = editing.emoji; $('#wmp-name').value = editing.name; $('#wmp-q').value = ''; $('#wmp-sugg').innerHTML = ''; $('#wmp-msg').textContent = '';
  $('#wmp-del').classList.toggle('hidden', !p);
  $('#wmp-vis').value = 'groups';
  paintEditor();
  $('#dlg-wmp').classList.remove('hidden');
}
function paintEditor() {
  const box = $('#wmp-cats'); box.innerHTML = '';
  for (const cat of editing.cats) {
    const b = document.createElement('button'); b.className = 'btn small chip on'; b.textContent = `${cat.name}${cat.amount ? ` (${cat.amount})` : cat.id == null ? ' ?' : ''} ✕`;
    b.onclick = () => { editing.cats = removeCat(editing.cats, cat); paintEditor(); };
    box.append(b);
  }
  $('#wmp-count').textContent = `${editing.cats.length}${editing.cats.length > MAX_FILTER_CATS ? ` · ${c.t('wmfCut').replace('{n}', MAX_FILTER_CATS)}` : ''}`;
}
function readEditor() {
  editing.emoji = $('#wmp-emoji').value.trim().slice(0, 8) || '⭐';
  editing.name = $('#wmp-name').value.trim().slice(0, 40);
}
function saveEditor() {
  readEditor();
  if (!editing.name) { $('#wmp-msg').textContent = c.t('folderNoName'); return; }
  if (!editing.cats.length) { $('#wmp-msg').textContent = c.t('wmfNoCats'); return; }
  const { isNew, ...p } = editing;
  const i = st.presets.findIndex(x => x.id === p.id);
  if (i >= 0) st.presets[i] = { ...p, std: false }; else st.presets.push({ ...p, std: false });
  save(); apply(); paint(); $('#dlg-wmp').classList.add('hidden');
  c.dlog('wmfPresetSave', { n: p.cats.length, isNew: !!isNew });
}
async function share() {
  readEditor();
  if (!editing.name || !editing.cats.length) { $('#wmp-msg').textContent = c.t(editing.name ? 'wmfNoCats' : 'folderNoName'); return; }
  if (!c.group) { $('#wmp-msg').textContent = c.t('wmfNeedGroup'); return; }
  try {
    await c.cloud.shareWmFilter(c.group.id, c.user, { name: editing.name, emoji: editing.emoji, cats: editing.cats }, c.myName(), $('#wmp-vis').value);
    $('#wmp-msg').textContent = c.t('wmfShared'); c.dlog('wmfShare', { n: editing.cats.length, vis: $('#wmp-vis').value });
  } catch (e) { $('#wmp-msg').textContent = c.errText(e); }
}
/** "Take" from the catalogue: a copy of the shared preset becomes one of mine. */
export function take(d) {
  const p = { id: `u-${Date.now().toString(36)}`, emoji: d.emoji || '⭐', name: String(d.name || '').slice(0, 40),
    cats: (d.cats || []).map(x => ({ id: Number.isFinite(x.id) ? x.id : null, name: String(x.name || '').slice(0, 60) })).filter(x => x.name), from: d.id, std: false };
  st.presets.push(p); save(); paint(); c.toast(c.t('wmfTaken').replace('{n}', p.name));
  c.dlog('wmfTake', { n: p.cats.length });
}
export const hasCopy = mid => !!st?.presets.some(p => p.from === mid);

// ---------- quick button on the map ----------
export function control(map) {
  if (ctl) return ctl;
  const C = L.Control.extend({
    onAdd() {
      const box = L.DomUtil.create('div', 'leaflet-bar wmf-ctl');
      box.innerHTML = `<a href="#" role="button" class="wmf-btn" title="Wikimapia">🔽</a><div class="wmf-menu hidden"></div>`;
      L.DomEvent.disableClickPropagation(box); L.DomEvent.disableScrollPropagation(box);
      box.querySelector('.wmf-btn').onclick = e => { e.preventDefault(); const m = box.querySelector('.wmf-menu'); m.classList.toggle('hidden'); if (!m.classList.contains('hidden')) paintMenu(m); };
      return box;
    },
  });
  ctl = new C({ position: 'topleft' });
  return ctl;
}
function paintMenu(m) {
  const t = c.t, esc = c.esc; m.innerHTML = '';
  const item = (label, on, fn) => { const b = document.createElement('button'); b.className = 'btn small' + (on ? ' primary' : ''); b.textContent = label; b.onclick = () => { fn(); paintMenu(m); }; m.append(b); };
  item(`🟨 ${t('wmfAll')}`, st.mode === 'all', showAll);
  for (const p of st.presets) item(`${p.emoji} ${p.name}`, st.mode === 'filter' && st.active === p.id, () => usePreset(p.id));
  item(`↺ ${t('wmfRefresh')}`, false, () => { m.classList.add('hidden'); c.wm.refreshHere(); });
  item(`⚙ ${t('wmfSetup')}`, false, () => { m.classList.add('hidden'); c.wm.openSettings(); });
}
function paintControl() {
  const b = ctl?.getContainer?.()?.querySelector('.wmf-btn'); if (!b) return;
  b.classList.toggle('on', st.mode === 'filter');
}
export function showControl(on) {
  if (!c?.map) return;
  const k = control(c.map);
  if (on && !k._map) { k.addTo(c.map); paintControl(); } else if (!on && k._map) k.remove();
}
