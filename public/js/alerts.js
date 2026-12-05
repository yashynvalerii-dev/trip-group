// "Attention" alerts (owner decisions 2026-12-05): any member sends one at their GPS place or a place on the map,
// with a type and a short text; it lives until its author or the organizer ends it. Others get waves on the map,
// a banner, vibration, a short sound and (if allowed, while the app is alive) a system notification; they answer "👍 I see".
// One alert per 2 minutes from one person; history of the last 24 h; one tap turns an alert into a point.
export const TYPES = {
  danger: { emoji: '⚠️', color: '#e53935' }, look: { emoji: '👀', color: '#1e88e5' },
  stop: { emoji: '🛑', color: '#fb8c00' }, gather: { emoji: '📣', color: '#43a047' },
};
export const MAX_TEXT = 100, GAP_MS = 2 * 60000, HISTORY_MS = 24 * 3600000;

let c = null;
let alerts = {};              // id → alert
let markers = {};             // id → Leaflet marker (active alerts only)
let draft = { type: 'danger', text: '', place: null };   // place: { lat, lng } chosen on the map, null = my GPS
let audio = null;
const $ = s => document.querySelector(s);
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const notifiedKey = () => `tg.alNotified.${c.group?.id || ''}`;
const dismissedKey = () => `tg.alDismissed.${c.group?.id || ''}`;
const cleaned = new Set();

/** Pure: may this phone send now? (tested in check-alerts.mjs) */
export const waitLeft = (lastSent, now) => Math.max(0, (lastSent || 0) + GAP_MS - now);
/** Pure: alerts that should ring on this phone. */
export function toRing(list, me, notified) {
  return list.filter(a => a.active && a.authorUid !== me && !notified.includes(a.id) && !(a.seen && a.seen[me]));
}

export function init(ctx) {
  c = ctx;
  $('#btn-alert').onclick = openDialog;
  $('#al-send').onclick = send;
  $('#al-here').onclick = () => { draft.place = null; paintPlace(); };
  $('#al-pick').onclick = () => { $('#dlg-alert').classList.add('hidden'); c.startPick(ll => { if (ll) draft.place = ll; reopen(); }); };
  $('#al-text').oninput = e => { draft.text = e.target.value.slice(0, MAX_TEXT); };
  const box = $('#al-types'); box.innerHTML = '';
  for (const [k, v] of Object.entries(TYPES)) {
    const b = document.createElement('button'); b.className = 'btn small'; b.dataset.k = k;
    b.textContent = `${v.emoji} ${c.t('al_' + k)}`; b.onclick = () => { draft.type = k; paintTypes(); };
    box.append(b);
  }
  // sounds need one user gesture first
  const unlock = () => { try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); audio.resume?.(); } catch {} };
  document.addEventListener('pointerdown', unlock, { once: true });
  $('#alb-show').onclick = () => { const id = $('#al-banner').dataset.id; hideBanner(); focus(id); };
  $('#alb-seen').onclick = () => { const id = $('#al-banner').dataset.id; seen(id); hideBanner(); };
  $('#alb-close').onclick = () => { const id = $('#al-banner').dataset.id; const d = lsGet(dismissedKey(), []); d.push(id); lsSet(dismissedKey(), d.slice(-200)); hideBanner(); };
}

export function setAlerts(list) {
  alerts = Object.fromEntries(list.map(a => [a.id, a]));
  const now = Date.now();
  // History older than a day goes away (rules let any member remove ended old ones).
  for (const a of list) if (!a.active && a.t < now - HISTORY_MS && !cleaned.has(a.id)) { cleaned.add(a.id); c.cloud.deleteAlert(c.group.id, a.id).catch(() => {}); }
  render();
  const notified = lsGet(notifiedKey(), []);
  const ring = toRing(list, c.user.uid, notified);
  if (ring.length) {
    lsSet(notifiedKey(), [...notified, ...ring.map(a => a.id)].slice(-300));
    for (const a of ring) notify(a);
  }
  paintBanner();
  if (!$('#dlg-alert').classList.contains('hidden')) renderHistory();
}

const dist = a => { const f = c.myFix(); return f ? c.distance(f, a) : null; };
const km = m => m == null ? '' : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
function title(a) { return `${TYPES[a.type]?.emoji || '⚠️'} ${a.authorName}${a.text ? `: ${a.text}` : ''}`; }

function notify(a) {
  c.dlog('alertIn', { type: a.type, hidden: document.hidden });
  try { navigator.vibrate?.([400, 150, 400, 150, 800]); } catch {}
  beep();
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    const d = km(dist(a));
    navigator.serviceWorker?.ready.then(r => r.showNotification(title(a), {
      body: `${c.t('al_' + a.type)}${d ? ` · ${d}` : ''}`, tag: `al-${a.id}`, renotify: true, vibrate: [400, 150, 400, 150, 800], data: { url: '/' } })).catch(() => {});
  }
}
function beep() {
  try {
    if (!audio) return;
    const t0 = audio.currentTime;
    for (const [i, f] of [880, 660, 880].entries()) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f; o.connect(g); g.connect(audio.destination);
      g.gain.setValueAtTime(0.0001, t0 + i * 0.22); g.gain.exponentialRampToValueAtTime(0.3, t0 + i * 0.22 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.22 + 0.2);
      o.start(t0 + i * 0.22); o.stop(t0 + i * 0.22 + 0.21);
    }
  } catch {}
}

// ---------- banner ----------
function paintBanner() {
  const me = c.user.uid, dismissed = lsGet(dismissedKey(), []);
  const a = Object.values(alerts).filter(x => x.active && x.authorUid !== me && !(x.seen && x.seen[me]) && !dismissed.includes(x.id)).sort((x, y) => y.t - x.t)[0];
  const b = $('#al-banner');
  if (!a) { b.classList.add('hidden'); return; }
  b.dataset.id = a.id; b.style.setProperty('--ac', TYPES[a.type]?.color || '#e53935');
  const d = km(dist(a));
  $('#alb-text').textContent = `${title(a)}${d ? ` · ${d}` : ''}`;
  b.classList.remove('hidden');
}
function hideBanner() { $('#al-banner').classList.add('hidden'); setTimeout(paintBanner, 300); }

// ---------- map ----------
function render() {
  if (!c.map) return;
  for (const [id, m] of Object.entries(markers)) if (!alerts[id]?.active) { m.remove(); delete markers[id]; }
  for (const a of Object.values(alerts)) {
    if (!a.active) continue;
    const ty = TYPES[a.type] || TYPES.danger;
    const icon = L.divIcon({ className: '', iconSize: [40, 40], iconAnchor: [20, 20], popupAnchor: [0, -16],
      html: `<div class="al-mk" style="--ac:${ty.color}"><i class="w"></i><i class="w w2"></i><i class="w w3"></i><div class="em">${ty.emoji}</div></div>` });
    if (!markers[a.id]) markers[a.id] = L.marker([a.lat, a.lng], { icon, zIndexOffset: 2000, pmIgnore: true }).addTo(c.map).bindPopup(() => popup(alerts[a.id] || a));
    else markers[a.id].setLatLng([a.lat, a.lng]);
  }
}
function seenNames(a) { return Object.keys(a.seen || {}).map(uid => c.memberName(uid)).filter(Boolean); }
function popup(a) {
  const t = c.t, esc = c.esc, me = c.user.uid, can = a.authorUid === me || c.isOrganizer();
  const names = seenNames(a), total = Math.max(0, c.memberCount() - 1), d = km(dist(a));
  return `<div class="pt-pop"><div><strong>${TYPES[a.type]?.emoji || '⚠️'} ${t('al_' + a.type)}</strong></div>`
    + (a.text ? `<div class="txt">${esc(a.text)}</div>` : '')
    + `<div class="muted small">${esc(a.authorName)} · ${c.dateTime(a.t)}${d ? ` · ${d}` : ''}</div>`
    + `<div class="small">👍 ${t('alSeen')}: ${names.length ? esc(names.join(', ')) : '—'} (${names.length} ${t('of')} ${total})</div>`
    + `<div class="row wrap">`
    + (a.authorUid !== me && !(a.seen && a.seen[me]) ? `<button class="btn small primary" data-al="seen" data-id="${esc(a.id)}">👍 ${t('alSeeBtn')}</button>` : '')
    + `<button class="btn small" data-al="point" data-id="${esc(a.id)}">📍 ${t('alToPoint')}</button>`
    + (can ? `<button class="btn small danger" data-al="end" data-id="${esc(a.id)}">✕ ${t('alEnd')}</button>` : '') + `</div></div>`;
}
export function onPopup(el) {
  el?.querySelectorAll('[data-al]').forEach(b => b.onclick = () => action(b.dataset.al, b.dataset.id));
}
async function action(a, id) {
  if (a === 'seen') { c.map.closePopup(); return seen(id); }
  if (a === 'end') { if (!confirm(c.t('alEndAsk'))) return; c.map.closePopup(); try { await c.cloud.endAlert(c.group.id, c.user, id); c.dlog('alertEnd'); } catch (e) { c.toast(c.errText(e)); } return; }
  if (a === 'point') { const x = alerts[id]; if (!x) return; c.map.closePopup(); $('#dlg-alert').classList.add('hidden');
    c.openPointDialog({ lat: x.lat, lng: x.lng, src: 'map', emoji: TYPES[x.type]?.emoji, name: (x.text || c.t('al_' + x.type)).slice(0, 40), text: `${x.authorName} · ${c.dateTime(x.t)}${x.text ? `\n${x.text}` : ''}` }); }
}
async function seen(id) { try { await c.cloud.seeAlert(c.group.id, c.user, id); c.dlog('alertSeen'); } catch (e) { c.toast(c.errText(e)); } }
function focus(id) { const a = alerts[id]; if (!a) return; c.map.setView([a.lat, a.lng], Math.max(c.map.getZoom(), 16)); markers[id]?.openPopup(); }

// ---------- send dialog & history ----------
function openDialog() {
  c.closeOverlays(); draft = { type: draft.type, text: '', place: null };
  $('#al-text').value = ''; $('#al-msg').textContent = '';
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().then(p => c.dlog('alertNotifPerm', { p })).catch(() => {});
  reopen();
}
function reopen() { paintTypes(); paintPlace(); renderHistory(); $('#dlg-alert').classList.remove('hidden'); }
function paintTypes() { [...$('#al-types').children].forEach(b => b.classList.toggle('active', b.dataset.k === draft.type)); }
function paintPlace() {
  $('#al-here').classList.toggle('active', !draft.place); $('#al-pick').classList.toggle('active', !!draft.place);
  const f = c.myFix();
  $('#al-where').textContent = draft.place ? `🗺 ${draft.place.lat.toFixed(5)}, ${draft.place.lng.toFixed(5)}` : f ? `📍 ±${Math.round(f.acc)} m` : c.t('noFix');
}
async function send() {
  const t = c.t, msg = $('#al-msg');
  const left = waitLeft(lsGet('tg.alLast', 0), Date.now());
  if (left) { msg.textContent = `${t('alWait')} ${Math.ceil(left / 1000)} s`; return; }
  const f = c.myFix(), at = draft.place || (f ? { lat: f.lat, lng: f.lng } : null);
  if (!at) { msg.textContent = t('noFix'); return; }
  if (!confirm(`${t('alSendAsk')}\n${TYPES[draft.type].emoji} ${t('al_' + draft.type)}${draft.text ? `: ${draft.text}` : ''}`)) return;
  const btn = $('#al-send'); btn.disabled = true;
  try {
    await c.cloud.addAlert(c.group.id, c.user, { type: draft.type, text: draft.text.trim().slice(0, MAX_TEXT), lat: at.lat, lng: at.lng, authorName: c.myName() });
    lsSet('tg.alLast', Date.now());
    c.dlog('alertOut', { type: draft.type, onMap: !!draft.place, len: draft.text.length });
    $('#dlg-alert').classList.add('hidden'); c.toast(t('alSent'));
  } catch (e) { msg.textContent = c.errText(e); }
  btn.disabled = false;
}
function renderHistory() {
  const t = c.t, esc = c.esc, me = c.user.uid, now = Date.now();
  const list = Object.values(alerts).filter(a => a.active || a.t >= now - HISTORY_MS).sort((x, y) => y.t - x.t);
  const ul = $('#al-history'); ul.innerHTML = '';
  if (!list.length) { ul.innerHTML = `<li class="muted small">${t('alNone')}</li>`; return; }
  for (const a of list) {
    const can = a.authorUid === me || c.isOrganizer(), n = Object.keys(a.seen || {}).length;
    const li = document.createElement('li'); li.className = 'pm-item' + (a.active ? '' : ' dim');
    li.innerHTML = `<span class="pm-em">${TYPES[a.type]?.emoji || '⚠️'}</span><div class="grow pm-body">`
      + `<div class="pm-title ellipsis">${esc(a.text || t('al_' + a.type))}</div>`
      + `<div class="muted small">${esc(a.authorName)} · ${c.dateTime(a.t)} · ${a.active ? `🔴 ${t('alActive')}` : t('alEnded')} · 👍${n}</div></div>`
      + `<div class="pm-acts"><button class="btn small" data-a="map">🗺</button><button class="btn small" data-a="point">📍</button>`
      + (a.active && can ? `<button class="btn small danger" data-a="end">✕</button>` : '') + `</div>`;
    li.querySelector('[data-a="map"]').onclick = () => { $('#dlg-alert').classList.add('hidden'); if (a.active) focus(a.id); else c.map.setView([a.lat, a.lng], Math.max(c.map.getZoom(), 16)); };
    li.querySelector('[data-a="point"]').onclick = () => action('point', a.id);
    li.querySelector('[data-a="end"]')?.addEventListener('click', () => action('end', a.id));
    ul.append(li);
  }
}
export function clear() { for (const m of Object.values(markers)) m.remove(); markers = {}; alerts = {}; $('#al-banner')?.classList.add('hidden'); }
