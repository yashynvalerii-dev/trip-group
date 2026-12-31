import { t, getLang, setLang, LANGS } from './i18n.js';
import { distance, shouldSend, makeCode, isCode, trackSegments, isStale, ageMinutes, presence, fmtDuration, HEARTBEAT_MS, displayName, colorFor, deviceLabel } from './geo.js';
import * as cloud from './cloud.js';
import { createReporter, ringPush, ringSave, ringExport } from './diag.js';
import { compressPhoto, compressAvatar, iconScale, MAX_PHOTOS } from './photo.js';
import { parseCoordinateText } from './coords.js';
import * as pm from './points-manager.js';
import * as routes from './routes.js';
import { layerDefs, makeCustomLayer, checkCustom, quadkey } from './layers.js';
import * as offline from './offline.js';
import * as shapes from './shapes.js';
import * as folders from './folders.js';
import * as comments from './comments.js';
import * as cmdots from './cmdots.js';
import * as heading from './heading.js';
import * as lockScr from './lock.js';
import * as vlinks from './videolinks.js';
import * as deeplink from './deeplink.js';
import { createGridLayer, gridStyle, changeGrid, cleanGrid, GRID_PRESET_IDS, GRID_COLOURS, GRID_WIDTHS, GRID_OPACITIES, GRID_FONTS } from './grid.js';
import * as alerts from './alerts.js';
import * as geocode from './geocode.js';
import * as poi from './poi.js';
import * as whatshere from './whatshere.js';
import * as wmfilter from './wmfilter.js';
import * as osmobj from './osmobj.js';
import * as osmdata from './osmdata.js';
import * as images from './images.js';
import * as wikimapia from './wikimapia.js';
import { makeZip, loadJSZip } from './geofiles.js';

export const VERSION = '0.40.8';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

// ---------- settings (per device) ----------
const settings = (() => {
  const d = { tailMs: 30 * 60000, intervalS: 5, moveM: 10, staleMin: 5, diag: true, wake: true, maxAccM: 50, color: null, trackOpacity: 1, trackWidth: 4, trackStyle: 'solid', trackFade: true, joinGaps: true, recAlt: false, scale: 30, prof: { ava: '', emoji: '', tag: '' }, theme: 'light', lock: { hold: 2000, dim: 100, auto: 0 }, cmBadgeOp: 50, nose: { dir: 'nose', colour: 'member', size: 'normal' }, layer: 'osm', customLayers: [], overlays: [] };
  try { return { ...d, ...JSON.parse(localStorage.getItem('tg.settings') || '{}') }; } catch { return d; }
})();
applyTheme();   // night theme from the start, home screen included
function saveSettings() { try { localStorage.setItem('tg.settings', JSON.stringify(settings)); } catch {} }

// ---------- state ----------
let user = null;
let group = null;          // { id, name, organizerUid, ... }
let unsub = [];            // listeners of the open group
let trackUnsub = {};       // uid -> unsubscribe
let members = {};          // uid -> member doc
let positions = {};        // uid -> {lat,lng,acc,t}
let tracks = {};           // uid -> [points]
let map = null, markers = {}, trackLayers = {}, zoomCtl = null, gridLayer = null, bottomRO = null;
let watchId = null, lastSent = null, myFix = null, connected = true, gpsState = 'wait';
let fittedOnce = false;
let reporter = null, lastFixT = 0, deviceInfo = '', discT = 0;   // discT: since when the server is out of reach
let wakeLock = null;
let points = {}, pointMarkers = {}, pointDraft = null, draftPhotos = [];
const PRESET = ['⛺', '💧', '⚠️', '👁', '🍄', '🚗', '🔥', '🚻', '🅿️', '❓'];
// Inside a map session events go to the report (and the local journal); before it (entry steps) to the journal only.
const dlog = (type, data) => { if (reporter?.active()) reporter.log(type, data); else ringPush({ t: Date.now(), type, ...(data || {}) }); };

// ---------- i18n ----------
function applyI18n() {
  document.documentElement.lang = getLang();
  $$('[data-t]').forEach(el => { el.textContent = t(el.dataset.t); });
  $$('[data-tp]').forEach(el => { el.placeholder = t(el.dataset.tp); });
  $$('[data-tt]').forEach(el => { el.title = t(el.dataset.tt); el.setAttribute('aria-label', t(el.dataset.tt)); });   // tooltip + screen-reader name for icon-only buttons
  $$('.langs').forEach(box => {
    box.innerHTML = '';
    for (const l of LANGS) {
      const b = document.createElement('button');
      b.className = 'btn small' + (l === getLang() ? ' active' : '');
      b.textContent = l.toUpperCase();
      b.onclick = () => { setLang(l); applyI18n(); renderAll(); renderPoints(); };
      box.append(b);
    }
  });
  const tail = $('#sel-tail');
  [...tail.options].forEach(o => {
    o.textContent = o.value === 'Infinity' ? t('tailAll')
      : (+o.value >= 3600000 ? `${+o.value / 3600000} ${t('hours')}` : `${+o.value / 60000} ${t('min')}`);
  });
  $('#btn-me').title = t('centerMe'); $('#btn-point').title = t('pointHint');
  $('#btn-shapes').title = t('shapes'); $('#btn-draw').title = t('drawRoute'); $('#btn-rec').title = t('recordTrack'); $('#btn-fit').title = t('fitAll');
  $('#loading-text').textContent = t('loading');
  $('#build').textContent = `Trip Group v${VERSION}`;
  $$('.ver').forEach(el => { el.textContent = `v${VERSION}`; });
}

// ---------- screens ----------
function show(id) {
  $$('.screen').forEach(s => s.classList.toggle('hidden', s.id !== id));
}
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.add('hidden'), 2200);
}
function errText(e) { return `${t('error')}: ${e?.code || e?.message || e}`; }

const PALETTE = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#00897b', '#1e88e5', '#3949ab', '#8e24aa', '#d81b60', '#6d4c41', '#212121'];
const validColor = c => typeof c === 'string' && /^#[0-9a-f]{6}$/.test(c);
/** Member colour: chosen by the member (shared with the group) or a stable random one. */
function memberColor(uid) { const c = members[uid]?.color; return validColor(c) ? c : colorFor(uid); }

function avatarHtml(m, uid, size = 28) {
  const name = m?.name || '?';
  if (m?.ava) return `<img class="ava" src="${esc(m.ava)}" alt="" style="width:${size}px;height:${size}px">`;
  if (m?.emoji) return `<span class="ava emo" style="background:${validColor(m?.color) ? m.color : colorFor(uid)};width:${size}px;height:${size}px;font-size:${Math.round(size * 0.6)}px">${esc(m.emoji)}</span>`;
  if (m?.photo) return `<img class="ava" src="${encodeURI(m.photo)}" alt="" referrerpolicy="no-referrer" style="width:${size}px;height:${size}px">`;
  return `<span class="ava" style="background:${validColor(m?.color) ? m.color : colorFor(uid)};width:${size}px;height:${size}px">${esc(name[0]?.toUpperCase() || '?')}</span>`;
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- long-press menu, addresses, search ----------
async function copyText(txt) {
  try { await navigator.clipboard.writeText(txt); toast(`${t('copied')}: ${txt}`); }
  catch { prompt(t('copied'), txt); }
}
/** Address from OSM; when there is none (or no connection) the coordinates are copied instead. */
async function copyAddress(lat, lng) {
  const ll = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
  toast(t('addrLooking'));
  const a = await geocode.reverse(lat, lng);
  dlog('addrCopy', { found: !!a.text, named: !!a.name });
  if (!a.text) { toast(t('addrNone')); setTimeout(() => copyText(ll), 1200); return; }
  try { await navigator.clipboard.writeText(a.text); toast(`${t('copied')}: ${a.text}${a.name ? ` (${a.name})` : ''}`); }
  catch { prompt(t('copied'), a.text); }
}
function openCtxMenu(ll) {
  const el = document.createElement('div'); el.className = 'ctx-menu';
  const item = (label, fn) => { const b = document.createElement('button'); b.className = 'btn small'; b.textContent = label; b.onclick = () => { map.closePopup(); fn(); }; el.append(b); };
  item(`📍 ${t('ctxPoint')}`, () => openPointDialog({ lat: ll.lat, lng: ll.lng, src: 'map' }));
  item(`〰️ ${t('ctxRoute')}`, () => routes.startDraw(null, { lat: ll.lat, lng: ll.lng }));
  item(`🔷 ${t('ctxShape')}`, () => shapes.open());
  item(`ℹ️ ${t('ctxWhat')}`, () => whatshere.open(ll));
  item(`🔎 ${t('ctxFind')}`, () => poi.open(ll));
  item(`🏠 ${t('ctxAddr')}`, () => copyAddress(ll.lat, ll.lng));
  item(`📋 ${t('copyCoords')}`, () => copyText(`${ll.lat.toFixed(6)}, ${ll.lng.toFixed(6)}`));
  L.popup({ closeButton: true, className: 'ctx-pop', autoPanPadding: [20, 60] }).setLatLng(ll).setContent(el).openOn(map);
  dlog('ctxMenu');
}
const GEOCODER_JS = 'https://unpkg.com/leaflet-control-geocoder@3.3.1/dist/Control.Geocoder.js';
const GEOCODER_CSS = 'https://unpkg.com/leaflet-control-geocoder@3.3.1/dist/Control.Geocoder.css';
let searchMark = null;
/** Search by address: the leaflet-control-geocoder control, fed by our throttled and cached Nominatim calls (no suggestions while typing). */
async function addSearch() {
  try {
    if (!L.Control.Geocoder) {
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = GEOCODER_CSS; document.head.append(css);
      await new Promise((ok, bad) => { const s = document.createElement('script'); s.src = GEOCODER_JS; s.onload = ok; s.onerror = bad; document.head.append(s); });
    }
    if (!map || !L.Control.Geocoder) return;
    const geocoder = { geocode: async q => (await geocode.search(q, getLang())).map(r => ({ name: r.name, center: L.latLng(r.lat, r.lng),
      bbox: r.bbox ? L.latLngBounds([r.bbox[0], r.bbox[2]], [r.bbox[1], r.bbox[3]]) : L.latLngBounds([r.lat, r.lng], [r.lat, r.lng]) })) };
    let attributed = false;
    L.Control.geocoder({ geocoder, defaultMarkGeocode: false, collapsed: true, position: 'topleft', placeholder: t('searchPh'), errorMessage: t('searchNone'), showResultIcons: false })
      .on('startgeocode', () => { if (!attributed) { map.attributionControl.addAttribution(`${t('searchBy')} © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> (Nominatim)`); attributed = true; } })
      .on('markgeocode', e => {
        const g = e.geocode; map.fitBounds(g.bbox, { maxZoom: 16 });
        searchMark?.remove();
        const el = document.createElement('div'); el.className = 'pt-pop';
        el.innerHTML = `<div class="txt">${esc(g.name)}</div>`;
        const row = document.createElement('div'); row.className = 'row wrap';
        const b1 = document.createElement('button'); b1.className = 'btn small primary'; b1.textContent = `📍 ${t('ctxPoint')}`;
        b1.onclick = () => { map.closePopup(); searchMark?.remove(); openPointDialog({ lat: g.center.lat, lng: g.center.lng, src: 'map', name: g.name.split(',')[0].slice(0, 40), text: g.name }); };
        const b2 = document.createElement('button'); b2.className = 'btn small'; b2.textContent = '✕';
        b2.onclick = () => { map.closePopup(); searchMark?.remove(); searchMark = null; };
        row.append(b1, b2); el.append(row);
        searchMark = L.marker(g.center, { pmIgnore: true }).addTo(map).bindPopup(el).openPopup();
        dlog('search', { n: 1 });
      }).addTo(map);
  } catch (e) { dlog('searchLoadErr', { msg: String(e?.message || e).slice(0, 100) }); }
}

// ---------- own look & icon scale ----------
const hasProfile = () => !!(settings.profTouched || settings.prof?.ava || settings.prof?.emoji || settings.prof?.tag);
function applyScale() {
  document.documentElement.style.setProperty('--mk-k', iconScale(settings.scale).toFixed(3));
  const v = $('#scale-val'); if (v) v.textContent = String(settings.scale);
  clearTimeout(applyScale.t); applyScale.t = setTimeout(() => { try { shapes.render(); } catch {} }, 150);   // drawn shapes: labels, text, circle markers
}
function paintProfile() {
  const p = settings.prof || {};
  $('#prof-prev').innerHTML = avatarHtml({ ...members[user?.uid], name: members[user?.uid]?.name || '?', ...p, color: settings.color }, user?.uid || '', 40);
  $('#prof-emoji').value = p.emoji || ''; $('#prof-tag').value = p.tag || '';
}
async function setProfile(patch) {
  settings.prof = { ava: '', emoji: '', tag: '', ...settings.prof, ...patch }; settings.profTouched = true; saveSettings(); paintProfile();
  dlog('profile', { ava: !!settings.prof.ava, emoji: !!settings.prof.emoji, tagLen: settings.prof.tag.length });
  if (group) { try { await cloud.setMemberProfile(user, group.id, settings.prof); } catch (e) { toast(errText(e)); dlog('cloudErr', { where: 'profile', code: e?.code || null }); } }
}
applyScale();

// ---------- profile ----------
async function myDevice() {
  let model = '';
  try { model = (await navigator.userAgentData?.getHighEntropyValues?.(['model']))?.model || ''; } catch {}
  return deviceLabel(navigator.userAgent, model);
}
async function myProfile() {
  const device = await myDevice();
  if (cloud.isGoogle(user)) {
    return { name: displayName({ email: user.email }), photo: user.photoURL || null, provider: 'google', device };
  }
  return { name: displayName({ nick: localStorage.getItem('tg.nick') || '' }), photo: null, provider: 'anon', device };
}

// ---------- login ----------
function setupLogin() {
  $('#in-nick').value = localStorage.getItem('tg.nick') || '';
  $('#btn-google').onclick = async () => {
    $('#login-msg').textContent = '';
    try { await cloud.signInGoogle(); } catch (e) { $('#login-msg').textContent = errText(e); }
  };
  $('#btn-anon').onclick = async () => {
    const nick = $('#in-nick').value.trim();
    if (!nick) { $('#login-msg').textContent = t('nickRequired'); return; }
    localStorage.setItem('tg.nick', nick.slice(0, 24));
    $('#login-msg').textContent = '';
    try { await cloud.signInAnon(); } catch (e) { $('#login-msg').textContent = errText(e); }
  };
}

// ---------- home ----------
async function showHome() {
  closeGroup();
  show('scr-home');
  const p = await myProfile();
  $('#me-chip').innerHTML = `${avatarHtml(p, user.uid)} ${esc(p.name)}`;
  const google = cloud.isGoogle(user);
  $('#btn-create').disabled = !google; $('#in-gname').disabled = !google;
  $('#create-note').classList.toggle('hidden', google);
  $('#home-msg').textContent = '';
  const ul = $('#my-groups'); ul.innerHTML = '';
  try {
    const list = await cloud.myGroups(user);
    for (const g of list) {
      const li = document.createElement('li');
      li.innerHTML = `<span class="grow">${esc(g.name || g.id)} <span class="muted small mono">${g.id}</span></span>`;
      const b = document.createElement('button'); b.className = 'btn small'; b.textContent = t('open');
      b.onclick = () => enterGroup(g.id);
      li.append(b); ul.append(li);
    }
  } catch (e) { $('#home-msg').textContent = errText(e); }
}

function setupHome() {
  $('#btn-signout').onclick = () => cloud.signOut();
  $('#btn-join').onclick = () => {
    const code = $('#in-code').value.trim().toUpperCase();
    if (!isCode(code)) { $('#home-msg').textContent = t('badCode'); return; }
    enterGroup(code);
  };
  $('#btn-create').onclick = async () => {
    const name = $('#in-gname').value.trim() || 'Trip';
    try {
      const code = await cloud.createGroup(user, name, makeCode(), await myProfile());
      history.replaceState(null, '', `/?g=${code}`);
      await enterGroup(code, true);
    } catch (e) { $('#home-msg').textContent = errText(e); }
  };
}

// ---------- group / map ----------
async function enterGroup(code, alreadyJoined = false) {
  $('#home-msg').textContent = '';
  $('#loading-text').textContent = t('joining'); show('scr-loading');
  const t0 = Date.now();
  dlog('enter', { step: 'start', joined: alreadyJoined, online: navigator.onLine, vis: document.visibilityState });
  try {
    const g = alreadyJoined ? await cloud.getGroup(code) : await cloud.joinGroup(user, code, await myProfile());
    dlog('enter', { step: g ? 'ok' : 'notFound', ms: Date.now() - t0, cache: !!g?._fromCache });
    if (!g) { await showHome(); $('#home-msg').textContent = t('groupNotFound'); return; }
    if (g.pending) { showWaiting(g); return; }
    group = g;
    history.replaceState(null, '', `/?g=${code}`);
    openMap();
    if (validColor(settings.color)) cloud.setMemberColor(user, code, settings.color).catch(e => dlog('cloudErr', { where: 'color', code: e?.code || null }));
    if (hasProfile()) cloud.setMemberProfile(user, code, settings.prof).catch(e => dlog('cloudErr', { where: 'profile', code: e?.code || null }));
  } catch (e) { dlog('enter', { step: 'error', ms: Date.now() - t0, code: e?.code || null, msg: String(e?.message || e).slice(0, 160) }); await showHome();
    $('#home-msg').textContent = e?.code === 'tg/banned' ? t('youBlocked') : errText(e); }
}

function openMap() {
  show('scr-map');
  $('#g-name').textContent = group.name;
  $('#btn-grp-rename').classList.toggle('hidden', group.organizerUid !== user.uid);
  // the group document live: a new name (or organizer, entry by approval) reaches everyone at once
  let listedName = group.name;
  unsub.push(cloud.watchGroup(group.id, g => {
    if (!group || g.id !== group.id) return;
    Object.assign(group, { name: g.name, organizerUid: g.organizerUid, approval: !!g.approval });
    $('#g-name').textContent = group.name;
    $('#btn-grp-rename').classList.toggle('hidden', group.organizerUid !== user.uid);
    if (g.name !== listedName) { listedName = g.name; cloud.syncMyGroupName(user, group.id, g.name); }
  }));
  if (!map) {
    if (L.PM) L.PM.setOptIn(true);   // Geoman edits only our own shapes (pmIgnore: false)
    map = L.map('map', { zoomControl: false, attributionControl: true, pmIgnore: false, boxCollector: false }).setView([50.98, 11.03], 13);
    setBaseLayer(settings.layer); applyOverlays();
    cloud.getMapConfig().then(cfg => { mapCfg = cfg; renderLayerList(); if (settings.layer === 'carto') setBaseLayer('carto'); });
    const zoomClass = () => map.getContainer().classList.toggle('z15', map.getZoom() >= 15);
    map.on('zoomend', zoomClass); zoomClass();
    map.on('contextmenu', e => { if (!pickReturn && !routes.isDrawing() && !shapes.isBusy() && !images.isBusy()) openCtxMenu(e.latlng); });
    addSearch();
    map.on('popupopen', e => {
      // a coloured "Close" at the bottom of every card: the ✕ at the top is often off-screen (owner 2026-12-24)
      const pc = e.popup.getElement()?.querySelector('.leaflet-popup-content');
      if (pc && !pc.querySelector(':scope > .pop-close')) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'btn pop-close'; b.textContent = t('close');
        b.onclick = ev => { ev.stopPropagation(); map.closePopup(e.popup); };
        pc.append(b);
      }
      e.popup.getElement()?.querySelectorAll('[data-photo]').forEach(img => { img.onclick = () => showPhoto(img.dataset.photo, img.src); });
      const cp = e.popup.getElement()?.querySelector('[data-copy]');
      if (cp) cp.onclick = () => { copyText(cp.dataset.copy); dlog('coordsCopy'); };
      const ad = e.popup.getElement()?.querySelector('[data-addr]');
      if (ad) ad.onclick = () => { const [la, ln] = ad.dataset.addr.split(',').map(Number); copyAddress(la, ln); };
      const wh = e.popup.getElement()?.querySelector('[data-wh]');
      if (wh) wh.onclick = () => { const [la, ln] = wh.dataset.wh.split(',').map(Number); map.closePopup(); whatshere.open({ lat: la, lng: ln }); };
      alerts.onPopup(e.popup.getElement());
      const cmb = e.popup.getElement()?.querySelector('[data-cm]');
      if (cmb) cmb.onclick = () => {
        const [col, id] = cmb.dataset.cm.split('/');
        const o = col === 'points' ? points[id] : col === 'routes' ? routes.get(id) : shapes.get(id);
        const title = !o ? '' : col === 'points' ? `${o.emoji} ${o.name || o.authorName}` : col === 'routes' ? (o.name || t(o.kind === 'rec' ? 'track' : 'route'))
          : `${shapes.icon(o.kind)} ${(o.kind === 'text' ? o.text : o.label?.text) || t('shape_' + o.kind)}`;
        map.closePopup(); comments.openFor(col, id, title);
      };
      const ab = e.popup.getElement()?.querySelector('[data-area]');
      if (ab) ab.onclick = () => { map.closePopup(); offline.startOrder(points[ab.dataset.area]); };
      const ed = e.popup.getElement()?.querySelector('[data-edit]');
      if (ed) ed.onclick = () => { map.closePopup(); openPointDialog(null, ed.dataset.edit); };
      const b = e.popup.getElement()?.querySelector('[data-del]');
      if (b) b.onclick = async () => {
        if (!confirm(t('deleteConfirm'))) return;
        try { await cloud.deletePoint(group.id, points[b.dataset.del] || { id: b.dataset.del }); dlog('pointDel'); map.closePopup(); }
        catch (err) { toast(errText(err)); }
      };
    });
  }
  setTimeout(() => map.invalidateSize(), 50);
  fittedOnce = false;
  reporter?.start({ build: VERSION, device: deviceInfo, provider: cloud.isGoogle(user) ? 'google' : 'anon',
    organizer: group.organizerUid === user.uid, lang: getLang(), online: navigator.onLine,
    standalone: matchMedia('(display-mode: standalone)').matches, settings: (({ prof, customLayers, ...rest }) => rest)(settings) });
  let seenMe = false; const gid = group.id;
  if (group.organizerUid === user.uid) cloud.claimOrgRtdb(gid, user.uid);
  unsub.push(cloud.watchMembers(group.id, (list, meta) => {
    // Removed by the organizer: the server no longer lists me (after it did) → leave the map.
    if (list.some(m => m.uid === user.uid)) seenMe = true;
    else if (seenMe && !meta?.fromCache) { removedFromGroup(gid); return; }
    members = Object.fromEntries(list.map(m => [m.uid, m]));
    dlog('members', { n: list.length });
    for (const uid of Object.keys(members)) subscribeTrack(uid);
    renderAll();
  }, e => { if (e?.code === 'permission-denied') removedFromGroup(gid); }));
  if (group.organizerUid === user.uid) {
    unsub.push(cloud.watchBans(group.id, list => { bans = list; renderBans(); }));
    unsub.push(cloud.watchRequests(group.id, onRequests));
  } else { bans = []; renderBans(); onRequests([]); }
  unsub.push(cloud.watchPoints(group.id, (list, pending) => {
    pendPoints = pending; renderStatus();
    points = Object.fromEntries(list.map(p => [p.id, p])); renderPoints(); pm.refresh();
    $('#pm-n').textContent = list.length ? ` ${list.length}` : '';
  }));
  if (!routesReady) {
    routes.init(routesCtx());
    shapes.init(Object.assign(routesCtx(), { lang: getLang, isBusy: () => routes.isDrawing(),
      isOrganizer: () => group?.organizerUid === user.uid, scale: () => iconScale(settings.scale), startAreaOrder: p => offline.startOrder(p) }));
    $('#btn-shapes').onclick = () => shapes.open();
    images.init(Object.assign(routesCtx(), { startPick, parseCoords: parseCoordinateText, makeZip, loadZip: loadJSZip, refreshLayers: () => renderLayerList(),
      checkCustom, addCustomLayer, removeCustomLayer, hasCustomLayer: id => settings.customLayers.some(x => x.id === id),
      setLayersBadge: n => { const b = $('#layers-badge'); b.textContent = n > 9 ? '9+' : String(n); b.classList.toggle('hidden', !n); },
      openAreas: () => offline.open(), wmTake: d => wmfilter.take(d), wmHasCopy: mid => wmfilter.hasCopy(mid) }));
    wikimapia.init(Object.assign(routesCtx(), { lang: getLang, onToggle: on => wmfilter.showControl(on), onSettings: () => wmfilter.paint() }));
    wmfilter.init(Object.assign(routesCtx(), { lang: getLang, wm: wikimapia }));
    osmobj.init(Object.assign(routesCtx(), { lang: getLang, openPointDialog, copyAddress, whatsHere: ll => whatshere.open(ll),
      isBusy: () => !!pickReturn || routes.isDrawing() || shapes.isBusy() || images.isBusy() }));
    osmdata.init(Object.assign(routesCtx(), { lang: getLang, openPointDialog, whatsHere: ll => whatshere.open(ll), renderLayers: renderLayerList }));
    // classic + / − next to the zoom badge (owner 2026-12-24): Leaflet's own zoom control, one tap = one zoom level
    // Geohash grid as in Quest Game (owner 2026-12-29): their grid.js unchanged, the look follows our night themes
    if (!gridLayer) { gridLayer = createGridLayer(L, map, { style: () => gridStyle(cleanGrid(settings.grid), screenTheme()) }); gridLayer.set(cleanGrid(settings.grid).on); }
    // measure the bottom-right corner and the attribution (ResizeObserver) so nothing at the bottom overlaps
    if (!bottomRO && 'ResizeObserver' in window) {
      const scr = $('#scr-map'), br = map.getContainer().querySelector('.leaflet-bottom.leaflet-right');
      bottomRO = new ResizeObserver(() => {
        const at = map.getContainer().querySelector('.leaflet-control-attribution');
        scr.style.setProperty('--br-h', Math.round(br?.offsetHeight || 0) + 'px');
        scr.style.setProperty('--attr-h', Math.round(at?.offsetHeight || 0) + 'px');
      });
      if (br) bottomRO.observe(br);
      const at = map.getContainer().querySelector('.leaflet-control-attribution'); if (at) bottomRO.observe(at);
    }
    if (!zoomCtl) zoomCtl = L.control.zoom({ position: 'bottomright', zoomInTitle: t('zoomIn'), zoomOutTitle: t('zoomOut') }).addTo(map);
    wmReady = true;
    cmdots.init(Object.assign(routesCtx(), { points: () => points, routes, shapes, comments }));
    const oc = routesCtx();   // keeps live getters for group/user
    Object.defineProperties(oc, {
      points: { get: () => points }, myFix: { get: () => (myFix?.acc <= settings.maxAccM ? myFix : null) },
    });
    offline.init(Object.assign(oc, {
      isOrganizer: () => group?.organizerUid === user.uid, startPick, parseCoords: parseCoordinateText, lang: getLang,
      refreshLayers: () => { renderLayerList(); if (settings.layer === 'offline') setBaseLayer('offline'); } }));
    routesReady = true;
  }
  unsub.push(cloud.watchAreas(group.id, list => offline.setAreas(list)));
  images.refresh();
  unsub.push(cloud.watchCatalog(group.id, list => images.setCatalog(list)));
  unsub.push(cloud.watchHiddenMaps(group.id, set => images.setHidden(set)));
  unsub.push(cloud.watchMapsUsage(u => images.setUsage(u)));
  folders.setGroup(group.id); comments.setGroup();
  unsub.push(cloud.watchAlerts(group.id, list => alerts.setAlerts(list)));
  unsub.push(cloud.watchComments(group.id, list => { comments.setComments(list); renderPoints(); pm.refresh(); }));
  unsub.push(cloud.watchFolders(group.id, list => { folders.setFolders(list); refreshMapObjects(); pm.refresh(); }));
  unsub.push(cloud.watchShapes(group.id, (list, pending) => { pendShapes = pending; renderStatus(); shapes.setShapes(list); dotsRender(); pm.refresh(); }));
  unsub.push(cloud.watchRoutes(group.id, (list, pending) => { pendRoutes = pending; renderStatus(); routes.setRoutes(list); dotsRender(); pm.refresh(); }));
  cloud.replayTrackQueue(user.uid);
  setTimeout(() => routes.resumeIfAny(), 800);
  unsub.push(cloud.watchPositions(group.id, p => { positions = p; drawPositions(); if (!fittedOnce) fitAll(); }));
  unsub.push(cloud.watchConnection(c => {
    if (c !== connected) dlog('conn', { on: c, offMs: c && discT ? Date.now() - discT : null });
    discT = c ? 0 : discT || Date.now(); connected = c; renderStatus();
  }));
  startGps();
  requestWake();
  unsub.push((() => { const i = setInterval(renderAll, 15000); return () => clearInterval(i); })());
  unsub.push((() => { const i = setInterval(renderStatus, 5000); return () => clearInterval(i); })());
  unsub.push((() => { const i = setInterval(beat, 30000); return () => clearInterval(i); })());
}

function closeGroup(reason = 'close') {
  if (group) reporter?.stop(reason);
  unsub.forEach(u => { try { u(); } catch {} }); unsub = [];
  alerts.clear(); poi.clear();
  Object.values(trackUnsub).forEach(u => { try { u(); } catch {} }); trackUnsub = {};
  stopGps(); releaseWake();
  members = {}; positions = {}; tracks = {};
  if (map) { Object.values(markers).forEach(m => m.remove()); Object.values(trackLayers).forEach(l => l.remove()); }
  markers = {}; trackLayers = {};
  if (map) Object.values(pointMarkers).forEach(m => m.remove());
  lockScr.unlock(); routes.clear(); shapes.clear(); cmdots.clear(); $('#shape-bar').classList.add('hidden');
  points = {}; pointMarkers = {}; $('#pm').classList.add('hidden'); $('#pick').classList.add('hidden'); pickReturn = null;
  group = null; lastSent = null;
}

function subscribeTrack(uid) {
  if (trackUnsub[uid]) return;
  const since = Number.isFinite(settings.tailMs) ? Date.now() - settings.tailMs : 0;
  tracks[uid] = [];
  trackUnsub[uid] = cloud.watchTrack(group.id, uid, since, p => {
    const arr = tracks[uid]; arr.push(p);
    if (arr.length > 6000) arr.splice(0, arr.length - 6000);
    scheduleRender();
  });
}
function resubscribeTracks() {
  Object.values(trackUnsub).forEach(u => { try { u(); } catch {} }); trackUnsub = {}; tracks = {};
  for (const uid of Object.keys(members)) subscribeTrack(uid);
}

let renderPending = false;
function scheduleRender() {
  if (renderPending) return; renderPending = true;
  requestAnimationFrame(() => { renderPending = false; renderAll(); });
}

function renderAll() {
  if (!group || !map) return;
  const now = Date.now();
  const staleMs = settings.staleMin * 60000;
  const uids = new Set([...Object.keys(members), ...Object.keys(positions)]);
  $('#m-count').textContent = Object.keys(members).length;
  for (const uid of uids) {
    const m = members[uid]; const p = positions[uid];
    // marker
    if (m && p) {
      const pr = presence(p, now, staleMs), stale = pr.state === 'lost';
      const label = esc(m.name) + (m.tag ? ` <i>${esc(m.tag)}</i>` : '') + presenceText(pr, ' · ');
      const inner = m.ava ? `<img src="${esc(m.ava)}" alt="">` : m.emoji ? `<span class="emo">${esc(m.emoji)}</span>` : m.photo ? `<img src="${encodeURI(m.photo)}" alt="" referrerpolicy="no-referrer">` : esc((m.name || '?')[0].toUpperCase());
      const hd = uid === user.uid ? (stale ? null : heading.current()) : heading.shownHeading(p, now, stale);
      const nose = heading.facingSvg(settings.nose, hd, memberColor(uid), 36, uid);
      const html = `<div class="mk${uid === user.uid ? ' me' : ''}${stale ? ' stale' : ''}">${nose}<div class="pin" style="background:${memberColor(uid)}">${inner}</div><div class="lbl">${label}</div></div>`;
      const icon = L.divIcon({ html, className: '', iconSize: [36, 36], iconAnchor: [18, 18] });
      if (!markers[uid]) markers[uid] = L.marker([p.lat, p.lng], { icon }).addTo(map);
      else { markers[uid].setLatLng([p.lat, p.lng]); markers[uid].setIcon(icon); }
      markers[uid].setZIndexOffset(uid === user.uid ? 1000 : 0);
    } else if (markers[uid]) { markers[uid].remove(); delete markers[uid]; }
    // track
    if (trackLayers[uid]) trackLayers[uid].clearLayers(); else trackLayers[uid] = L.layerGroup().addTo(map);
    if (m && tracks[uid]?.length > 1) {
      const color = memberColor(uid);
      const w = settings.trackWidth;
      const dash = { solid: null, dashed: `${w * 3} ${w * 2}`, dotted: `1 ${w * 2}` }[settings.trackStyle] ?? null;
      const gapDash = settings.trackStyle === 'solid' ? `${w * 1.5} ${w * 2}` : `1 ${w * 4}`;
      for (const s of trackSegments(tracks[uid], now, { tailMs: settings.tailMs, maxAccM: settings.maxAccM })) {
        if (s.gap && !settings.joinGaps) continue;   // app was minimised: no connecting line
        L.polyline([[s.a.lat, s.a.lng], [s.b.lat, s.b.lng]], {
          color, weight: w, opacity: (settings.trackFade ? s.opacity : 1) * settings.trackOpacity,
          dashArray: s.gap ? gapDash : dash, lineCap: settings.trackStyle === 'dotted' ? 'round' : 'butt', interactive: false,
        }).addTo(trackLayers[uid]);
      }
    }
  }
  renderMembers(now, staleMs);
  renderStatus();
}

const durUnits = () => ({ lt1: t('durLt1'), min: t('minShort'), h: t('durH'), d: t('durD'), mo: t('durMo'), y: t('durY') });
function presenceText(pr, sep = '') {
  if (pr.state === 'still') return `${sep}${t('standing')} ${fmtDuration(pr.min, durUnits())}`;
  if (pr.state === 'lost') return `${sep}${t('noLink')} ${fmtDuration(pr.min, durUnits())}`;
  return '';
}
// Standing still sends no positions; every 2 min tell the group "I'm here" (only while the app is open).
let lastBeat = 0;
function beat() {
  const now = Date.now();
  if (!group || !lastSent || document.visibilityState !== 'visible') return;
  if (now - lastSent.t < HEARTBEAT_MS || now - lastBeat < HEARTBEAT_MS) return;
  cloud.heartbeat(group.id, user.uid); lastBeat = now;
}

function renderMembers(now, staleMs) {
  const ul = $('#members'); ul.innerHTML = '';
  const list = Object.values(members).sort((a, b) => (a.uid === user.uid ? -1 : b.uid === user.uid ? 1 : a.name.localeCompare(b.name)));
  for (const m of list) {
    const p = positions[m.uid];
    const pr = presence(p, now, staleMs), stale = pr.state === 'lost';
    const when = !p ? t('noPosition') : presenceText(pr) || t('now');
    const tags = [m.uid === group.organizerUid ? t('organizer') : '', m.uid === user.uid ? t('you') : ''].filter(Boolean).join(', ');
    const li = document.createElement('li');
    if (stale) li.className = 'li-stale';
    li.innerHTML = `${avatarHtml(m, m.uid)}<span class="grow"><strong>${esc(m.name)}</strong>${m.tag ? ` <i class="small">${esc(m.tag)}</i>` : ''}${tags ? ` <span class="muted small">(${tags})</span>` : ''}<br><span class="muted small">${esc(m.device || '')}</span></span><span class="muted small">${when}</span>`;
    if (p) li.onclick = () => { map.setView([p.lat, p.lng], Math.max(map.getZoom(), 16)); togglePanel(null); };
    if (group.organizerUid === user.uid && m.uid !== user.uid) {
      const kb = document.createElement('button'); kb.className = 'btn small'; kb.textContent = '🚫'; kb.title = t('memberRemove');
      kb.onclick = e => { e.stopPropagation(); openKick(m); };
      li.append(kb);
    }
    ul.append(li);
  }
}

// ---------- entry by approval (owner 2026-12-20) ----------
let waitUnsub = null, requests = [], seenReq = new Set();
/** Newcomer: the group wants the organizer's yes — wait on a screen with Cancel. */
function showWaiting(g) {
  waitUnsub?.();
  $('#wait-group').textContent = g.name || '';
  show('scr-wait');
  dlog('enter', { step: 'waitApproval' });
  history.replaceState(null, '', `/?g=${g.id}`);
  waitUnsub = cloud.watchMyRequest(g.id, user.uid, async st => {
    if (st === 'waiting') return;
    waitUnsub?.(); waitUnsub = null;
    dlog('enter', { step: 'approval', st });
    if (st === 'approved') { enterGroup(g.id); return; }
    history.replaceState(null, '', '/'); await showHome();
    $('#home-msg').textContent = t(st === 'banned' ? 'youBlocked' : 'reqDeclined');
  });
  $('#wait-cancel').onclick = async () => {
    waitUnsub?.(); waitUnsub = null;
    await cloud.cancelRequest(g.id, user.uid);
    history.replaceState(null, '', '/'); showHome();
  };
}
/** Organizer: requests in the invite window, a counter on the Invite button, a toast for each new one. */
function onRequests(list) {
  requests = list.sort((a, b) => a.t - b.t);
  for (const r of requests) if (!seenReq.has(r.uid)) { seenReq.add(r.uid); toast(`${t('reqNew')}: ${r.name}`); }
  const b = $('#inv-badge'); b.textContent = String(requests.length); b.classList.toggle('hidden', !requests.length);
  renderRequests();
}
function renderRequests() {
  const box = $('#inv-requests'); if (!box) return;
  box.innerHTML = '';
  const org = group?.organizerUid === user.uid;
  box.classList.toggle('hidden', !org || !requests.length);
  if (!org || !requests.length) return;
  const ul = document.createElement('ul'); ul.className = 'list';
  for (const r of requests) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="grow"><strong>${esc(r.name)}</strong><br><span class="muted small">${esc(r.device || '')} · ${dateTime(r.t)}</span></span>`
      + `<button class="btn small primary" data-a="ok">✅</button><button class="btn small" data-a="no">✖</button><button class="btn small" data-a="ban">🚫</button>`;
    const act = async (fn, what) => {
      li.querySelectorAll('button').forEach(x => { x.disabled = true; });
      try { await fn(); dlog('request', { what }); } catch (e) { toast(errText(e)); li.querySelectorAll('button').forEach(x => { x.disabled = false; }); }
    };
    li.querySelector('[data-a="ok"]').onclick = () => act(() => cloud.approveRequest(group.id, r.uid), 'ok');
    li.querySelector('[data-a="no"]').onclick = () => { if (confirm(t('reqDeclineAsk').replace('{n}', r.name))) act(() => cloud.declineRequest(group.id, r.uid, r.name, false), 'no'); };
    li.querySelector('[data-a="ban"]').onclick = () => { if (confirm(t('memberBlockAsk').replace('{n}', r.name)) && confirm(t('memberSureAsk').replace('{n}', r.name))) act(() => cloud.declineRequest(group.id, r.uid, r.name, true), 'ban'); };
    ul.append(li);
  }
  box.innerHTML = `<div class="muted small">${t('reqTitle')}</div>`; box.append(ul);
}

// ---------- organizer: remove a duplicate / block someone (owner 2026-12-20) ----------
let bans = [], kickUid = null, removedOnce = null;
function openKick(m) {
  kickUid = m.uid;
  $('#kick-name').textContent = m.name || '';
  $('#kick-msg').textContent = '';
  $('#dlg-kick').classList.remove('hidden');
}
async function doKick(block) {
  const m = members[kickUid]; if (!m || !group) return;
  // three steps (owner 2026-12-20): the dialog with explanations, what exactly happens, and a final "sure?"
  const nm = m.name || '?';
  if (!confirm(t(block ? 'memberBlockAsk' : 'memberDupAsk').replace('{n}', nm))) return;
  if (!confirm(t('memberSureAsk').replace('{n}', nm))) return;
  const btns = $$('#dlg-kick button'); btns.forEach(b => { b.disabled = true; });
  try {
    await cloud.removeMember(group.id, m.uid, m.name, block);
    dlog('memberRemove', { block });
    $('#dlg-kick').classList.add('hidden'); toast(t(block ? 'memberBlocked' : 'memberRemoved'));
  } catch (e) { $('#kick-msg').textContent = errText(e); dlog('cloudErr', { where: 'memberRemove', code: e?.code || null }); }
  btns.forEach(b => { b.disabled = false; });
}
function renderBans() {
  const box = $('#bans'); if (!box) return;
  box.innerHTML = ''; box.classList.toggle('hidden', !bans.length);
  if (!bans.length) return;
  box.innerHTML = `<div class="muted small">${t('blockedList')}</div>`;
  const ul = document.createElement('ul'); ul.className = 'list';
  for (const b of bans) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="grow">🚫 ${esc(b.name || '?')} <span class="muted small">${dateTime(b.t)}</span></span><button class="btn small">${t('unblock')}</button>`;
    li.querySelector('button').onclick = async () => {
      if (!confirm(t('unblockAsk'))) return;
      try { await cloud.unblock(group.id, b.uid); dlog('memberUnblock'); } catch (e) { toast(errText(e)); }
    };
    ul.append(li);
  }
  box.append(ul);
}
/** The organizer removed me: tell why, forget the group here, go back to the group list. */
async function removedFromGroup(code) {
  if (removedOnce === code || group?.id !== code) return;
  removedOnce = code;
  dlog('removed');
  const banned = await cloud.amBanned(user, code);
  closeGroupKeepNothing();
  await cloud.forgetGroup(user, code);
  history.replaceState(null, '', '/'); await showHome();
  $('#home-msg').textContent = t(banned ? 'youBlocked' : 'youRemoved');
}

function renderStatus() {
  const el = $('#status');
  let msg = t('gpsWaiting'), bad = false;
  if (gpsState === 'denied') { msg = t('gpsDenied'); bad = true; }
  else if (gpsState === 'error') { msg = t('gpsError'); bad = true; }
  else if (gpsState === 'coarse') msg = `${t('gpsCoarse')} · ±${Math.round(myFix?.acc || 0)} m`;
  else if (gpsState === 'ok') msg = `${t('sending')} · ±${Math.round(myFix?.acc || 0)} m${wakeLock && !wakeLock.released ? ' · ☀' : ''}`;
  if (!connected) { msg = discT ? `${t('offline')} · ${fmtDuration((Date.now() - discT) / 60000, durUnits())}` : t('offline'); bad = true; }
  const pend = pendPoints + pendRoutes + pendShapes + (cloud.pendingTrack?.() || 0);
  if (pend) msg += ` · ⏳ ${pend} ${t('pending')}`;
  el.textContent = msg; el.classList.toggle('bad', bad);
}

function fitAll() {
  const pts = Object.entries(positions).filter(([uid]) => members[uid]).map(([, p]) => [p.lat, p.lng]);
  if (myFix && myFix.acc <= settings.maxAccM) pts.push([myFix.lat, myFix.lng]);
  if (!pts.length) return;
  fittedOnce = true;
  if (pts.length === 1) map.setView(pts[0], 16);
  else map.fitBounds(pts, { padding: [60, 60], maxZoom: 17 });
}

// ---------- points ----------
const hhmm = ms => new Date(ms).toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit' });
const dateTime = ms => new Date(ms).toLocaleString(getLang(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

function renderPoints() {
  if (!map) return;
  for (const [id, m] of Object.entries(pointMarkers)) if (!points[id]) { m.remove(); delete pointMarkers[id]; }
  for (const p of Object.values(points)) {
    if (folders.hides(p)) { pointMarkers[p.id]?.remove(); delete pointMarkers[p.id]; continue; }   // folder hidden on this phone
    // Own name shown from zoom 15 (CSS class on the map), otherwise the usual "nick · time" label.
    const clip = p.media?.length || p.links?.length ? ' 📎' : '';
    const label = `<span class="la">${esc(p.authorName)} · ${hhmm(p.t)}${clip}</span>` + (p.name ? `<span class="ln">${esc(p.name)}${clip}</span>` : '');
    const icon = L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -14],
      html: `<div class="pt${p.name ? ' named' : ''}"><div class="em">${esc(p.emoji)}</div><div class="lbl">${label}</div></div>` });
    const canDel = canManage(p);
    const pop = `<div class="pt-pop"><div class="em">${esc(p.emoji)}</div>${p.name ? `<div class="pt-name">${esc(p.name)}</div>` : ''}${p.text ? `<div class="txt">${esc(p.text)}</div>` : ''}`
      + (p.media?.length ? `<div class="thumbs">${p.media.map(m => `<img src="${esc(m.thumb || '')}" data-photo="${esc(m.id)}" alt="">`).join('')}</div>` : '')
      + vlinks.buttons(p.links)
      + `<div class="muted small">${esc(p.authorName)} · ${dateTime(p.t)}</div>` + folderLine(p)
      + `<div class="row wrap">${comments.button('points', p.id)}${deeplink.button('points', p.id, p.name || p.emoji)}</div>`
      + `<div class="row"><button class="btn small" data-copy="${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}">📋 ${t('copyCoords')}</button><button class="btn small" data-addr="${p.lat.toFixed(6)},${p.lng.toFixed(6)}">🏠 ${t('address')}</button><button class="btn small" data-wh="${p.lat.toFixed(6)},${p.lng.toFixed(6)}">ℹ️</button>`
      + `<a class="btn small" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${p.lat.toFixed(6)},${p.lng.toFixed(6)}">🗺 Google Maps</a></div>`
      + (group.organizerUid === user.uid ? `<button class="btn small" data-area="${esc(p.id)}">📥 ${t('areaAround')}</button>` : '')
      + (canDel ? `<div class="row"><button class="btn small" data-edit="${esc(p.id)}">✏️ ${t('edit')}</button>`
        + `<button class="btn small danger" data-del="${esc(p.id)}">🗑 ${t('deletePoint')}</button></div>` : '') + '</div>';
    if (!pointMarkers[p.id]) pointMarkers[p.id] = L.marker([p.lat, p.lng], { icon, zIndexOffset: -100 }).addTo(map).bindPopup(pop);
    else { pointMarkers[p.id].setIcon(icon); pointMarkers[p.id].setPopupContent(pop); }
  }
  dotsRender();
}
/** Unread-comment dots; shapes and routes may not be ready yet on the first call. */
function dotsRender() { if (routesReady) { try { cmdots.render(); } catch (e) { dlog('cmdotsErr', { msg: String(e?.message || e).slice(0, 80) }); } deeplink.tryFocus(); } }

// ---------- point editor (create / edit) ----------
const canManage = p => p.authorUid === user.uid || group?.organizerUid === user.uid;
const fmtLL = (lat, lng) => `${lat.toFixed(6)}, ${lng.toFixed(6)}`;

/** where: null → my GPS; {lat,lng,src}; or edit an existing point (pointId). */
function openPointDialog(where, pointId = null) {
  if (!group) return;
  const p = pointId ? points[pointId] : null;
  if (p) {
    pointDraft = { mode: 'edit', id: p.id, lat: p.lat, lng: p.lng, src: 'point', emoji: p.emoji, keep: [...(p.media || [])], links: [...(p.links || [])] };
    $('#in-ptext').value = p.text || ''; $('#in-pname').value = p.name || '';
    $('#in-emoji').value = PRESET.includes(p.emoji) ? '' : p.emoji;
  } else {
    if (!where) {
      if (!myFix || myFix.acc > settings.maxAccM) { where = { src: 'none' }; }
      else where = { lat: myFix.lat, lng: myFix.lng, src: 'gps' };
    }
    const { name: preName = '', text: preText = '', emoji: preEmoji = '', ...pos } = where;   // an alert turned into a point brings these
    pointDraft = { mode: 'new', ...pos, emoji: preEmoji || (pointDraft?.mode === 'new' ? pointDraft.emoji : PRESET[0]), keep: [], links: [] };
    $('#in-ptext').value = preText; $('#in-pname').value = preName; $('#in-emoji').value = preEmoji && !PRESET.includes(preEmoji) ? preEmoji : '';
  }
  draftPhotos = []; $('#pt-msg').textContent = ''; $('#in-coords').value = ''; $('#in-coords').classList.remove('ok');
  $('#pt-title').textContent = t(p ? 'editPoint' : 'newPoint');
  renderDraftPhotos(); renderWhere(); paintEmoji();
  vlinks.editor($('#pt-vlinks'), () => pointDraft.links, l => { pointDraft.links = l; });
  $('#dlg-point').classList.remove('hidden');
}
function reopenPointDialog() { renderDraftPhotos(); renderWhere(); paintEmoji(); $('#dlg-point').classList.remove('hidden'); }
function renderWhere() {
  const d = pointDraft; const el = $('#pt-where');
  if (!Number.isFinite(d.lat)) { el.textContent = t('noFix'); el.classList.add('bad'); return; }
  el.classList.remove('bad');
  const label = { gps: t('whereMe'), map: t('whereMap'), coords: t('whereCoords'), point: t('wherePoint') }[d.src] || '';
  el.textContent = `${label}: ${fmtLL(d.lat, d.lng)}`;
}
function paintEmoji() {
  [...$('#emoji-preset').children].forEach(b => b.classList.toggle('active', b.textContent === pointDraft?.emoji && !$('#in-emoji').value));
}
async function savePoint() {
  const d = pointDraft;
  const custom = $('#in-emoji').value.trim();
  const emoji = [...(custom || d.emoji || '')].slice(0, 4).join('');
  if (!emoji) { $('#pt-msg').textContent = t('pickEmoji'); return; }
  if (!Number.isFinite(d.lat)) { $('#pt-msg').textContent = t('noFix'); return; }
  const text = $('#in-ptext').value.trim();
  const name = $('#in-pname').value.trim().slice(0, 40);
  const pend = vlinks.pending($('#pt-vlinks'));   // a link typed but not added with ＋
  const links = [...new Set([...(d.links || []), ...(pend ? [pend] : [])])].slice(0, vlinks.MAX_LINKS);
  const btn = $('#btn-pt-save'); btn.disabled = true;
  try {
    if (d.mode === 'edit') {
      const r = await cloud.updatePoint(group.id, user, points[d.id], { emoji, name, text, lat: d.lat, lng: d.lng, keep: d.keep, add: draftPhotos, links });
      if (r === 'queued') toast(t('savedQueued'));
      dlog('pointEdit', { src: d.src, photosKept: d.keep.length, photosAdded: draftPhotos.length });
    } else {
      const me = members[user.uid];
      const r = await cloud.addPoint(group.id, user, { lat: d.lat, lng: d.lng, emoji, name, text, links, authorName: me?.name || (await myProfile()).name }, draftPhotos);
      if (r === 'queued') toast(t('savedQueued'));
      dlog('pointAdd', { src: d.src, named: !!name, textLen: text.length, custom: !!custom, photos: draftPhotos.length,
        kb: draftPhotos.map(p => Math.round(p.full.length / 1024)) });
    }
    draftPhotos = []; $('#dlg-point').classList.add('hidden');
  } catch (e) { $('#pt-msg').textContent = errText(e); dlog('cloudErr', { where: d.mode === 'edit' ? 'pointEdit' : 'pointAdd', code: e?.code || null }); }
  finally { btn.disabled = false; }
}

function renderDraftPhotos() {
  const box = $('#pt-photos'); box.innerHTML = '';
  const keep = pointDraft?.keep || [];
  keep.forEach((m, i) => {
    const d = document.createElement('div'); d.className = 'th';
    d.innerHTML = `<img src="${esc(m.thumb || '')}" alt=""><button>✕</button>`;
    d.querySelector('button').onclick = () => { keep.splice(i, 1); renderDraftPhotos(); };
    box.append(d);
  });
  draftPhotos.forEach((p, i) => {
    const d = document.createElement('div'); d.className = 'th';
    d.innerHTML = `<img src="${p.thumb}" alt=""><button>✕</button>`;
    d.querySelector('button').onclick = () => { draftPhotos.splice(i, 1); renderDraftPhotos(); };
    box.append(d);
  });
  $('#btn-add-photo').disabled = keep.length + draftPhotos.length >= MAX_PHOTOS;
}
async function addDraftPhotos(files) {
  for (const f of [...files]) {
    if ((pointDraft?.keep?.length || 0) + draftPhotos.length >= MAX_PHOTOS) break;
    try {
      const t0 = Date.now();
      const p = await compressPhoto(f);
      draftPhotos.push(p);
      dlog('photo', { inKb: Math.round(f.size / 1024), outKb: Math.round(p.full.length / 1024), w: p.w, h: p.h, ms: Date.now() - t0 });
    } catch (e) { $('#pt-msg').textContent = t('photoError'); dlog('photoErr', { msg: String(e?.message || e).slice(0, 200) }); }
  }
  renderDraftPhotos();
}

// ---------- pick a location on the map ----------
let pickReturn = null;
let routesReady = false;
let pendPoints = 0, pendRoutes = 0, pendShapes = 0, wmReady = false;
let mapCfg = {}, baseLayer = null;
function allBaseDefs() {
  const defs = layerDefs(mapCfg);
  if (offline.hasLocal()) defs.push({ id: 'offline', label: 'Protomaps', make: () => offline.makeOfflineLayer(getLang()) });
  for (const c of settings.customLayers || []) if (!c.overlay) defs.push({ id: 'c:' + c.id, label: '🔧', name: c.name, make: () => makeCustomLayer(c) });
  return defs;
}
function setBaseLayer(id) {
  const defs = allBaseDefs();
  const def = defs.find(d => d.id === id) || defs[0];
  baseLayer?.remove();
  baseLayer = def.make().addTo(map);
  if (baseLayer.bringToBack) baseLayer.bringToBack();
  settings.layer = def.id; saveSettings(); renderLayerList();
  dlog('layer', { id: def.id.startsWith('c:') ? 'custom' : def.id });
}
const overlayLayers = {};
function applyOverlays() {
  for (const [id, l] of Object.entries(overlayLayers)) if (!settings.overlays.includes(id) || !settings.customLayers.some(c => c.id === id && c.overlay)) { l.remove(); delete overlayLayers[id]; }
  for (const c of settings.customLayers) if (c.overlay && settings.overlays.includes(c.id) && !overlayLayers[c.id]) overlayLayers[c.id] = makeCustomLayer(c).addTo(map);
}
function renderLayerList() {
  const box = $('#layers-list'); if (!box) return;
  box.innerHTML = '';
  for (const d of allBaseDefs()) {
    const b = document.createElement('button');
    b.className = 'btn small' + (d.id === settings.layer ? ' active' : '');
    b.textContent = d.id.startsWith('c:') ? `🔧 ${d.name}` : `${t('layer_' + d.id)} · ${d.label}`;
    b.onclick = () => { setBaseLayer(d.id); $('#panel-layers').classList.add('hidden'); };
    box.append(b);
  }
  images.renderList($('#img-list'));
  const ov = (settings.customLayers || []).filter(c => c.overlay);
  $('#overlays-box').classList.remove('hidden');
  const ob = $('#overlays-list'); ob.innerHTML = '';
  if (wmReady) {   // Wikimapia overlay: switch + its settings
    const r = document.createElement('div'); r.className = 'row img-row';
    r.innerHTML = `<label class="check grow"><input type="checkbox" ${wikimapia.isOn() ? 'checked' : ''}> <span>🟨 ${t('wmLayer')}</span></label><button class="btn small">⚙</button>`;
    r.querySelector('input').onchange = e => wikimapia.setOn(e.target.checked);
    r.querySelector('button').onclick = () => wikimapia.openSettings();
    ob.append(r);
  }
  {   // OSM objects overlay (OpenFreeMap vector tiles): switch + its settings
    const r = document.createElement('div'); r.className = 'row img-row';
    r.innerHTML = `<label class="check grow"><input type="checkbox" ${osmobj.isOn() ? 'checked' : ''}> <span>🔎 ${t('ooLayer')}</span></label><button class="btn small">⚙</button>`;
    r.querySelector('input').onchange = e => osmobj.setOn(e.target.checked);
    r.querySelector('button').onclick = () => osmobj.openSettings();
    ob.append(r);
  }
  {   // raw OSM data with all tags (Overpass): switch + its settings
    const r = document.createElement('div'); r.className = 'row img-row';
    r.innerHTML = `<label class="check grow"><input type="checkbox" ${osmdata.isOn() ? 'checked' : ''}> <span>🧩 ${t('odLayer')}</span></label><button class="btn small">⚙</button>`;
    r.querySelector('input').onchange = e => osmdata.setOn(e.target.checked);
    r.querySelector('button').onclick = () => osmdata.openSettings();
    ob.append(r);
  }
  for (const c of ov) {
    const l = document.createElement('label'); l.className = 'check';
    l.innerHTML = `<input type="checkbox" ${settings.overlays.includes(c.id) ? 'checked' : ''}> <span>🔧 ${esc(c.name)}</span>`;
    l.querySelector('input').onchange = e => {
      settings.overlays = settings.overlays.filter(x => x !== c.id).concat(e.target.checked ? [c.id] : []);
      saveSettings(); applyOverlays();
    };
    ob.append(l);
  }
}

// ---------- custom (advanced) map sources ----------
let csEdit = null;
async function syncCustomHosts() {
  // Tell the service worker which custom hosts the user allowed to keep for offline.
  const hostsOf = c => {
    const subs = (c.subdomains || '').includes(',') ? c.subdomains.split(',').map(x => x.trim()) : [...(c.subdomains || '')];
    const list = /\{s\}/.test(c.url) ? subs.filter(Boolean) : [''];
    return list.map(x => { try { return new URL(c.url.replace(/\{s\}/g, x).replace(/\{[^}]+\}/g, '0')).hostname; } catch { return null; } });
  };
  const all = [...new Set((settings.customLayers || []).filter(c => c.cache).flatMap(hostsOf).filter(Boolean))];
  try { const cache = await caches.open('tg-config'); await cache.put('/__tg/custom-hosts', new Response(JSON.stringify(all))); } catch {}
}
function openCustom() {
  togglePanel(null);
  renderCustomList(); fillCustomForm(null);
  $('#dlg-custom').classList.remove('hidden');
}
function renderCustomList() {
  const ul = $('#custom-list'); ul.innerHTML = '';
  for (const c of settings.customLayers) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="grow">🔧 ${esc(c.name)} <span class="muted small">${c.overlay ? t('overlays') : ''}</span></span>`
      + `<button class="btn small" data-a="e">✏️</button><button class="btn small" data-a="d">🗑</button>`;
    li.querySelector('[data-a="e"]').onclick = () => fillCustomForm(c);
    li.querySelector('[data-a="d"]').onclick = () => {
      if (!confirm(t('csDeleteConfirm'))) return;
      settings.customLayers = settings.customLayers.filter(x => x.id !== c.id);
      settings.overlays = settings.overlays.filter(x => x !== c.id);
      if (settings.layer === 'c:' + c.id) setBaseLayer('osm');
      saveSettings(); applyOverlays(); renderCustomList(); renderLayerList(); syncCustomHosts(); fillCustomForm(null);
    };
    ul.append(li);
  }
}
function fillCustomForm(c) {
  csEdit = c?.id || null;
  $('#cs-name').value = c?.name || ''; $('#cs-url').value = c?.url || ''; $('#cs-sub').value = c?.subdomains || '';
  $('#cs-min').value = c?.minZoom ?? 0; $('#cs-max').value = c?.maxZoom ?? 19; $('#cs-attr').value = c?.attribution || '';
  $('#cs-tms').checked = !!c?.tms; $('#cs-overlay').checked = !!c?.overlay; $('#cs-cache').checked = !!c?.cache;
  $('#cs-msg').textContent = ''; $('#cs-preview').classList.add('hidden');
}
/** A tile source connected from the map catalogue (or updated from it when quiet). */
function addCustomLayer(def, quiet = false) {
  const i = settings.customLayers.findIndex(x => x.id === def.id);
  if (i >= 0) { if (JSON.stringify(settings.customLayers[i]) === JSON.stringify(def)) return; settings.customLayers[i] = def; }
  else if (quiet) return; else settings.customLayers.push(def);
  if (def.overlay && !settings.overlays.includes(def.id) && !quiet) settings.overlays.push(def.id);
  saveSettings(); syncCustomHosts();
  if (map) { overlayLayers[def.id]?.remove(); delete overlayLayers[def.id]; applyOverlays(); if (settings.layer === 'c:' + def.id) setBaseLayer(settings.layer); }
  renderLayerList();
}
function removeCustomLayer(id) {
  settings.customLayers = settings.customLayers.filter(x => x.id !== id);
  settings.overlays = settings.overlays.filter(x => x !== id);
  if (settings.layer === 'c:' + id) setBaseLayer('osm');
  saveSettings(); applyOverlays(); renderLayerList(); syncCustomHosts();
}
function readCustomForm() {
  return { id: csEdit || Math.random().toString(36).slice(2, 10), name: $('#cs-name').value.trim() || 'Custom', url: $('#cs-url').value.trim(),
    subdomains: $('#cs-sub').value.trim(), minZoom: +$('#cs-min').value || 0, maxZoom: +$('#cs-max').value || 19,
    attribution: $('#cs-attr').value.trim(), tms: $('#cs-tms').checked, overlay: $('#cs-overlay').checked, cache: $('#cs-cache').checked };
}
function testCustom() {
  const c = readCustomForm(); const err = checkCustom(c);
  const msg = $('#cs-msg'); const img = $('#cs-preview');
  if (err) { msg.textContent = t('csErr_' + err); msg.className = 'small bad'; return; }
  const z = Math.round(Math.max(c.minZoom, Math.min(c.maxZoom, map ? map.getZoom() : 12)));
  const center = map ? map.getCenter() : L.latLng(50.98, 11.03);
  const pt = L.CRS.EPSG3857.latLngToPoint(center, z).divideBy(256).floor();
  const subs = (c.subdomains || '').includes(',') ? c.subdomains.split(',').map(x => x.trim()) : [...(c.subdomains || 'a')];
  const y = c.tms ? (2 ** z - 1 - pt.y) : pt.y;
  const url = c.url.replace(/\{s\}/g, subs[0] || 'a').replace(/\{z\}/g, z).replace(/\{x\}/g, pt.x)
    .replace(/\{-y\}/g, 2 ** z - 1 - pt.y).replace(/\{y\}/g, y).replace(/\{r\}/g, '').replace(/\{q\}/g, quadkey(pt.x, pt.y, z));
  img.classList.remove('hidden'); msg.textContent = '…'; msg.className = 'small';
  img.crossOrigin = c.cache ? 'anonymous' : null;
  img.onload = () => { msg.textContent = `✓ ${t('csOk')}`; dlog('customTest', { ok: true, cache: c.cache }); };
  img.onerror = () => { msg.textContent = `✕ ${t('csFail')}`; msg.className = 'small bad'; dlog('customTest', { ok: false, cache: c.cache }); };
  img.src = url;
}
function saveCustom() {
  const c = readCustomForm(); const err = checkCustom(c);
  if (err) { $('#cs-msg').textContent = t('csErr_' + err); $('#cs-msg').className = 'small bad'; return; }
  const i = settings.customLayers.findIndex(x => x.id === c.id);
  if (i >= 0) settings.customLayers[i] = c; else settings.customLayers.push(c);
  if (c.overlay && !settings.overlays.includes(c.id)) settings.overlays.push(c.id);
  saveSettings(); syncCustomHosts();
  if (map) { overlayLayers[c.id]?.remove(); delete overlayLayers[c.id]; applyOverlays(); if (settings.layer === 'c:' + c.id) setBaseLayer(settings.layer); }
  renderCustomList(); renderLayerList(); fillCustomForm(null);
  dlog('customSave', { overlay: c.overlay, cache: c.cache });
  toast('✓');
}

/** "📁 Поход › День 2" line for object cards (empty when the object is in no folder). */
function folderLine(o) {
  const f = folders.of(o); if (!f) return '';
  return `<div class="small fld-line">📁 ${folders.pathOf(Object.fromEntries(folders.list().map(x => [x.id, x])), f).map(x => esc(`${x.emoji || ''} ${x.name}`.trim())).join(' › ')}</div>`;
}
function refreshMapObjects() { try { routes.render(); } catch {} try { shapes.render(); } catch {} renderPoints(); }
function routesCtx() {
  return {
    folderLine, folderHides: o => folders.hides(o), cmButton: (col, id) => comments.button(col, id) + deeplink.button(col, id), afterHide: () => dotsRender(),
    map, get group() { return group; }, get user() { return user; }, settings, t, esc, toast, errText, dlog, cloud, PALETTE, dateTime,
    canManage: r => r.authorUid === user.uid || group?.organizerUid === user.uid,
    myName: () => members[user.uid]?.name || displayName({ email: user.email, nick: localStorage.getItem('tg.nick') || '' }),
    myColor: () => { const mc = members[user.uid]?.color; if (validColor(mc)) return mc;
      let h = 0; for (const ch of user.uid) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; },
    closeOverlays: () => { $('#pm').classList.add('hidden'); togglePanel(null); map.closePopup(); },
  };
}
function startPick(onDone) {
  pickReturn = onDone;
  $('#dlg-point').classList.add('hidden'); $('#pm').classList.add('hidden');
  if (Number.isFinite(pointDraft?.lat)) map.setView([pointDraft.lat, pointDraft.lng], Math.max(map.getZoom(), 16));
  $('#pick').classList.remove('hidden');
}
function endPick(ok) {
  $('#pick').classList.add('hidden');
  const c = map.getCenter();
  const cb = pickReturn; pickReturn = null;
  cb?.(ok ? { lat: c.lat, lng: c.lng } : null);
}

async function showPhoto(id, thumb) {
  const img = $('#photo-full'); img.src = thumb; $('#photo-msg').textContent = t('photoLoading');
  $('#dlg-photo').classList.remove('hidden');
  try {
    const url = await cloud.loadPhoto(group.id, id);
    img.onload = () => URL.revokeObjectURL(url);
    img.src = url; $('#photo-msg').textContent = '';
  } catch (e) { $('#photo-msg').textContent = errText(e); }
}

// ---------- screen wake lock (keeps the screen on while the map is open) ----------
async function requestWake() {
  if (!group || !settings.wake || document.hidden) return;
  if (!('wakeLock' in navigator)) { dlog('wake', { ok: false, why: 'unsupported' }); return; }
  if (wakeLock && !wakeLock.released) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    dlog('wake', { ok: true });
    wakeLock.addEventListener('release', () => dlog('wake', { released: true }));
  } catch (e) { dlog('wake', { ok: false, why: String(e?.name || e) }); }
  renderStatus();
}
function releaseWake() { try { wakeLock?.release(); } catch {} wakeLock = null; }

// Under the touch lock others may be redrawn less often to save power (owner 2026-12-21, setting).
let posPending = false, posDrawT = 0, posTimer = 0;
function drawPositions() {
  const every = lockScr.othersEveryMs();
  if (!every) { posDrawT = Date.now(); renderAll(); return; }
  posPending = true;
  if (posTimer) return;
  posTimer = setTimeout(() => { posTimer = 0; if (posPending) { posPending = false; posDrawT = Date.now(); renderAll(); } },
    Math.max(0, every - (Date.now() - posDrawT)));
}

function applyTheme() {
  const THEMES = ['light', 'grey', 'black', 'red'];
  const th = THEMES.includes(settings.theme) ? settings.theme : 'light';
  if (th === 'light') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = th;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', { light: '#1f6f4a', grey: '#232725', black: '#000000', red: '#000000' }[th]);
}

/** Our theme → Quest Game's names for the grid look ('day' for light). */
const screenTheme = () => ({ grey: 'grey', black: 'black', red: 'red' })[settings.theme] || 'day';
/** Grid settings in Settings, the same choices as Quest Game's map menu. */
function paintGridSettings() {
  const g = cleanGrid(settings.grid), look = gridStyle(g, screenTheme());
  const set = patch => { settings.grid = changeGrid(g, patch, screenTheme()); saveSettings(); gridLayer?.set(settings.grid.on); gridLayer?.redraw(); paintGridSettings(); };
  $('#chk-grid').checked = g.on;
  $('#chk-grid').onchange = e => set({ on: e.target.checked });
  const box = $('#grid-opts'); box.classList.toggle('hidden', !g.on); box.innerHTML = '';
  const row = (label, items) => { const d = document.createElement('div'); d.innerHTML = `<div class="small">${esc(label)}</div>`; const r = document.createElement('div'); r.className = 'row'; r.append(...items); d.append(r); box.append(d); };
  const btn = (text, on, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn small' + (on ? ' on' : ''); b.textContent = text; b.onclick = fn; return b; };
  const sw = (c, on, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'sw' + (on ? ' on' : ''); b.style.setProperty('--c', c); b.setAttribute('aria-label', c); b.onclick = fn; return b; };
  row(t('gridPreset'), GRID_PRESET_IDS.map(k => btn(t('gridPreset_' + k), g.preset === k, () => set({ preset: k }))));
  row(t('gridColour'), GRID_COLOURS.map(c => sw(c, look.colour === c, () => set({ colour: c }))));
  row(t('gridWidth'), GRID_WIDTHS.map(v => btn(String(v), look.width === v, () => set({ width: v }))));
  row(t('gridOpacity'), GRID_OPACITIES.map(v => btn(Math.round(v * 100) + ' %', look.opacity === v, () => set({ opacity: v }))));
  row(t('gridFont'), GRID_FONTS.map(v => btn(String(v), look.font === v, () => set({ font: v }))));
  row(t('gridLabel'), GRID_COLOURS.map(c => sw(c, look.label === c, () => set({ label: c }))));
}

// ---------- direction nose (owner 2026-12-20) ----------
let lastHd = null, hdRaf = 0;
/** Compass / GPS course changed: turn my own nose at once; tell the group when it turned enough. */
function onHeading() {
  if (hdRaf) return;
  hdRaf = requestAnimationFrame(() => {
    hdRaf = 0;
    const hd = heading.current();
    const el = markers[user?.uid]?.getElement()?.querySelector('.nose');
    if (el) { el.classList.toggle('hidden', hd == null); if (hd != null) el.style.transform = `rotate(${hd}deg)`; }
    const now = Date.now();
    if (group && lastSent && heading.shouldSendHeading(lastHd, hd, now)) { cloud.sendHeading(group.id, user.uid, hd); lastHd = { hd, t: now }; }
  });
}

// ---------- GPS ----------
function startGps() {
  if (!('geolocation' in navigator)) { gpsState = 'error'; renderStatus(); return; }
  gpsState = 'wait'; renderStatus();
  watchId = navigator.geolocation.watchPosition(pos => {
    const fix = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy, t: Date.now() };
    myFix = fix; gpsState = fix.acc > settings.maxAccM ? 'coarse' : 'ok';
    const send = !!group && shouldSend(lastSent, fix, { intervalMs: settings.intervalS * 1000, minMoveM: settings.moveM, maxAccM: settings.maxAccM });
    dlog('fix', { acc: Math.round(fix.acc), dt: lastFixT ? fix.t - lastFixT : null,
      move: lastSent ? Math.round(distance(lastSent, fix)) : null, sent: send,
      spd: pos.coords.speed == null ? null : Math.round(pos.coords.speed * 10) / 10 });
    lastFixT = fix.t;
    if (fix.acc <= settings.maxAccM) { routes.onFix(fix, pos.coords.altitude); offline.onFix(fix); }
    heading.onGps(pos.coords);
    if (send) { const hd = heading.current(); cloud.sendPosition(group.id, user.uid, fix, hd); lastSent = fix; if (hd != null) lastHd = { hd, t: fix.t }; }
    renderStatus();
    if (!fittedOnce) fitAll();
  }, err => {
    gpsState = err.code === 1 ? 'denied' : 'error'; renderStatus();
    dlog('gpsErr', { code: err.code, msg: String(err.message).slice(0, 200) });
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
}
function stopGps() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = null; gpsState = 'wait'; lastFixT = 0;
}

// ---------- panels & invite ----------
function togglePanel(id) {
  for (const p of ['#panel-members', '#panel-settings', '#panel-layers']) $(p).classList.toggle('hidden', p !== id || !$(p).classList.contains('hidden'));
}
function inviteLink() { return `${location.origin}/?g=${group.id}`; }

/** Map cards always fit between the top bar and the status line (owner 2026-12-24): Leaflet's own popup options —
 *  autoPan moves the map so the whole card is in view, maxHeight makes a taller card scroll inside. */
function fitPopupsToScreen() {
  const top = 115, bottom = 50;   // top bar with the group name line; the smaller status line
  L.Popup.mergeOptions({ autoPan: true, autoPanPaddingTopLeft: [10, top], autoPanPaddingBottomRight: [10, bottom],
    maxHeight: Math.max(200, window.innerHeight - top - bottom - 40) });
}

function setupMap() {
  fitPopupsToScreen();
  window.addEventListener('resize', fitPopupsToScreen);
  $('#btn-back').onclick = () => { history.replaceState(null, '', '/'); showHome(); };
  $('#btn-members').onclick = () => togglePanel('#panel-members');
  $('#cm-allread').onclick = () => {
    if (!confirm(t('cmAllReadAsk'))) return;
    const n = comments.markAllRead(); dlog('cmAllRead', { n });
    toast(`${t('cmAllReadDone')}: ${n}`);
  };
  $('#kick-dup').onclick = () => doKick(false);
  $('#kick-block').onclick = () => doKick(true);
  $('#btn-settings').onclick = () => { togglePanel('#panel-settings'); cmdots.paintSettings($('#cmdot-tiers'), { t, esc, settings, save: saveSettings }); };
  $('#btn-layers').onclick = () => { renderLayerList(); togglePanel('#panel-layers'); };
  $('#btn-custom').onclick = openCustom;
  $('#cs-test').onclick = testCustom;
  $('#cs-save').onclick = saveCustom;
  $('#cs-new').onclick = () => fillCustomForm(null);
  $$('[data-close]').forEach(b => b.onclick = () => b.closest('.panel, .modal').classList.add('hidden'));
  $('#btn-point').onclick = () => openPointDialog(null);
  $('#btn-pm').onclick = () => { togglePanel(null); pm.open(); };
  whatshere.init({ t, esc, dlog, distance, copyText, openPointDialog, lang: getLang, reverse: geocode.reverse, findNear: ll => poi.open(ll),
    osmNear: (la, ln) => osmdata.nearHtml(la, ln),
    myFix: () => (myFix && myFix.acc <= settings.maxAccM ? myFix : null) });
  poi.init({ get map() { return map; }, t, esc, toast, dlog, distance, openPointDialog, copyText, copyAddress, searchBox: geocode.searchBox, lang: getLang });
  alerts.init({ get map() { return map; }, get user() { return user; }, get group() { return group; }, t, esc, toast, errText, dlog, cloud, dateTime, distance,
    isOrganizer: () => group?.organizerUid === user.uid, myFix: () => (myFix && myFix.acc <= settings.maxAccM ? myFix : null),
    memberName: uid => members[uid]?.name || '', memberCount: () => Object.keys(members).length,
    myName: () => members[user.uid]?.name || displayName({ email: user.email, nick: localStorage.getItem('tg.nick') || '' }),
    startPick, openPointDialog, closeOverlays: () => { $('#pm').classList.add('hidden'); togglePanel(null); map?.closePopup(); } });
  comments.init({ get user() { return user; }, get group() { return group; }, t, esc, toast, errText, dlog, cloud, dateTime,
    isOrganizer: () => group?.organizerUid === user.uid,
    myName: () => members[user.uid]?.name || displayName({ email: user.email, nick: localStorage.getItem('tg.nick') || '' }),
    compressPhoto, showPhoto,
    onRead: () => { renderPoints(); pm.refresh(); } });
  pm.init({
    get points() { return points; }, get user() { return user; }, get group() { return group; }, get myFix() { return myFix?.acc <= settings.maxAccM ? myFix : null; },
    t, esc, toast, errText, dlog, cloud, PRESET, PALETTE, dateTime, canManage, openPointDialog, showPhoto,
    myName: () => members[user.uid]?.name || displayName({ email: user.email, nick: localStorage.getItem('tg.nick') || '' }),
    folders, comments, refreshMapObjects, isOrganizer: () => group?.organizerUid === user.uid,
    routes, shapes, // routes module (list, stats, focus, toggleHidden, isHidden, editMeta, startDraw, del)
    focusPoint: id => { const p = points[id]; if (!p) return; map.setView([p.lat, p.lng], Math.max(map.getZoom(), 16)); pointMarkers[id]?.openPopup(); },
  });
  $('#pt-gps').onclick = () => {
    if (!myFix || myFix.acc > settings.maxAccM) { $('#pt-msg').textContent = t('noFix'); return; }
    Object.assign(pointDraft, { lat: myFix.lat, lng: myFix.lng, src: 'gps' }); renderWhere(); $('#pt-msg').textContent = '';
  };
  $('#pt-pick').onclick = () => startPick(ll => { if (ll) Object.assign(pointDraft, { ...ll, src: 'map' }); reopenPointDialog(); });
  const applyCoords = quiet => {
    const v = $('#in-coords').value.trim();
    if (!v) return;
    try {
      const ll = parseCoordinateText(v);
      Object.assign(pointDraft, { ...ll, src: 'coords' }); renderWhere();
      $('#pt-msg').textContent = ''; $('#in-coords').classList.add('ok'); toast(`✓ ${t('coordsOk')}`);
      dlog('coords', { ok: true });
    } catch {
      $('#in-coords').classList.remove('ok');
      if (!quiet) { $('#pt-msg').textContent = t('coordsBad'); dlog('coords', { ok: false, len: v.length, link: /^https?:/i.test(v) }); }
    }
  };
  $('#pt-coords-ok').onclick = () => applyCoords(false);
  $('#in-coords').oninput = () => { $('#pt-msg').textContent = ''; $('#in-coords').classList.remove('ok'); applyCoords(true); };
  $('#pick-ok').onclick = () => endPick(true);
  $('#pick-cancel').onclick = () => endPick(false);
  const ep = $('#emoji-preset'); ep.innerHTML = '';
  for (const e of PRESET) {
    const b = document.createElement('button'); b.textContent = e;
    b.onclick = () => { pointDraft.emoji = e; $('#in-emoji').value = ''; paintEmoji(); };
    ep.append(b);
  }
  $('#in-emoji').oninput = paintEmoji;
  $('#btn-pt-save').onclick = savePoint;
  $('#btn-add-photo').onclick = () => $('#in-photo').click();
  $('#in-photo').onchange = async e => { await addDraftPhotos(e.target.files); e.target.value = ''; };
  $('#btn-me').onclick = () => { if (myFix) map.setView([myFix.lat, myFix.lng], Math.max(map.getZoom(), 16)); };
  $('#btn-fit').onclick = fitAll;
  // organizer renames the group from the members panel (owner 2026-12-23; moved there 2026-12-29)
  $('#btn-grp-rename').onclick = async () => {
    if (!group || group.organizerUid !== user.uid) return;
    const v = prompt(t('groupRename'), group.name);
    const name = (v ?? '').trim().slice(0, 40);
    if (!name || name === group.name) return;
    try { await cloud.renameGroup(group.id, name); dlog('groupRename'); toast(t('groupRenamed')); } catch (e) { toast(errText(e)); }
  };
  vlinks.init({ t, esc, dlog, toast });
  // touch lock for the pocket (owner 2026-12-21)
  lockScr.init({ settings, t, dlog, mapOpen: () => !!group && !$('#scr-map').classList.contains('hidden'),
    lastSentT: () => lastSent?.t || 0, onUnlock: () => { if (posPending) { posPending = false; renderAll(); } } });
  $('#btn-lock').title = t('lockOn');
  // ask first with a short explanation (owner 2026-12-21); auto-lock does not ask
  $('#btn-lock').onclick = () => { if (confirm(t('lockAsk').replace('{s}', String(lockScr.normCfg(settings.lock).hold / 1000)))) lockScr.lock(); };
  // Compass always on (owner 2026-12-21, no button): where the browser wants a user gesture for it (Safari and some
  // Chrome versions), the first touch anywhere asks once — the same way Quest Game does it.
  heading.init(onHeading);
  if (heading.needsPermission()) document.addEventListener('pointerdown', async () => { dlog('compass', { ok: await heading.enable() }); }, { once: true, capture: true });
  $('#btn-invite').onclick = () => {
    const link = inviteLink();
    $('#inv-code').textContent = group.id; $('#inv-link').textContent = link;
    try {
      const qr = qrcode(0, 'M'); qr.addData(link); qr.make();
      $('#qr').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2 });
    } catch { $('#qr').textContent = ''; }
    $('#btn-share').classList.toggle('hidden', !navigator.share);
    const org = group.organizerUid === user.uid;
    $('#inv-approval-row').classList.toggle('hidden', !org);
    $('#chk-approval').checked = !!group.approval;
    renderRequests();
    $('#dlg-invite').classList.remove('hidden');
  };
  $('#chk-approval').onchange = async e => {
    const on = e.target.checked;
    try { await cloud.setApproval(group.id, on); group.approval = on; dlog('approval', { on }); toast(t(on ? 'approvalOn' : 'approvalOff')); }
    catch (err) { e.target.checked = !on; toast(errText(err)); }
  };
  $('#btn-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(inviteLink()); toast(t('copied')); } catch { toast(inviteLink()); }
  };
  $('#btn-share').onclick = () => navigator.share?.({ title: `Trip Group: ${group.name}`, url: inviteLink() }).catch(() => {});
  $('#btn-leave').onclick = async () => {
    if (!confirm(t('leaveConfirm'))) return;
    const code = group.id;
    try { closeGroupKeepNothing(); dlog('leave'); await reporter?.stop('leave'); await cloud.leaveGroup(user, code); } catch (e) { toast(errText(e)); }
    history.replaceState(null, '', '/'); showHome();
  };
  // settings
  const tail = $('#sel-tail'); tail.value = String(settings.tailMs);
  tail.onchange = () => { settings.tailMs = Number(tail.value); saveSettings(); resubscribeTracks(); renderAll(); };
  const iv = $('#sel-interval'); iv.value = String(settings.intervalS);
  iv.onchange = () => { settings.intervalS = +iv.value; saveSettings(); };
  const mv = $('#sel-move'); mv.value = String(settings.moveM);
  mv.onchange = () => { settings.moveM = +mv.value; saveSettings(); };
  const st = $('#sel-stale'); st.value = String(settings.staleMin);
  st.onchange = () => { settings.staleMin = +st.value; saveSettings(); renderAll(); };
  // icon scale (this phone only)
  const rs = $('#rng-scale'); rs.value = String(settings.scale);
  rs.oninput = () => { settings.scale = +rs.value; applyScale(); };
  rs.onchange = () => { saveSettings(); dlog('scale', { v: settings.scale }); };
  // my profile (seen by the group)
  paintProfile();
  let emT = 0;
  $('#prof-emoji').oninput = () => { clearTimeout(emT); emT = setTimeout(() => $('#prof-emoji').onchange(), 700); };
  $('#prof-emoji').onchange = () => { clearTimeout(emT); const e = $('#prof-emoji').value.trim().slice(0, 8); setProfile({ emoji: e, ava: e ? '' : settings.prof.ava }); };
  $('#prof-tag').onchange = () => setProfile({ tag: $('#prof-tag').value.trim().slice(0, 30) });
  $('#prof-photo').onclick = () => $('#in-prof-photo').click();
  $('#in-prof-photo').onchange = async e => {
    const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
    try { setProfile({ ava: await compressAvatar(f), emoji: '' }); } catch (er) { toast(t('photoError')); dlog('photoErr', { where: 'ava', msg: String(er?.message || er).slice(0, 200) }); }
  };
  $('#prof-reset').onclick = () => setProfile({ ava: '', emoji: '', tag: '' });
  // track appearance
  const sw = $('#track-colors'); sw.innerHTML = '';
  const choices = [null, ...PALETTE];
  const paintSw = () => [...sw.children].forEach(b => b.classList.toggle('active', (b.dataset.c || null) === (settings.color || null)));
  for (const c of choices) {
    const b = document.createElement('button');
    b.className = 'sw' + (c ? '' : ' auto'); if (c) { b.style.background = c; b.dataset.c = c; } else b.textContent = '🎲';
    b.title = c || t('colorAuto');
    b.onclick = async () => {
      settings.color = c; saveSettings(); paintSw();
      if (group) {
        try { await cloud.setMemberColor(user, group.id, c); } catch (e) { toast(errText(e)); dlog('cloudErr', { where: 'color', code: e?.code || null }); }
      }
    };
    sw.append(b);
  }
  paintSw();
  const op = $('#sel-opacity'); op.value = String(settings.trackOpacity);
  op.onchange = () => { settings.trackOpacity = +op.value; saveSettings(); renderAll(); };
  const wd = $('#sel-width'); wd.value = String(settings.trackWidth);
  wd.onchange = () => { settings.trackWidth = +wd.value; saveSettings(); renderAll(); };
  // direction look (owner 2026-12-20, as in Quest Game): nose / beam / line, colour, size
  for (const [id, key] of [['#sel-nose-dir', 'dir'], ['#sel-nose-col', 'colour'], ['#sel-nose-size', 'size']]) {
    const el = $(id); el.value = heading.normLook(settings.nose)[key];
    el.onchange = () => { settings.nose = { ...heading.normLook(settings.nose), [key]: el.value }; saveSettings(); renderAll(); };
  }
  // night themes (owner 2026-12-22): light / grey / black / red — on this phone
  $('#sel-theme').value = ['light', 'grey', 'black', 'red'].includes(settings.theme) ? settings.theme : 'light';
  applyTheme();
  $('#sel-theme').onchange = e => { settings.theme = e.target.value; saveSettings(); applyTheme(); dlog('theme', { theme: settings.theme }); gridLayer?.redraw(); paintGridSettings(); };
  paintGridSettings();
  // touch lock settings (owner 2026-12-21): hold time to unlock, auto-lock after a pause, how dark the layer is
  const lk = () => lockScr.normCfg(settings.lock);
  $('#sel-lock-hold').value = String(lk().hold);
  $('#sel-lock-auto').value = String(lk().auto);
  $('#sel-lock-hold').onchange = e => { settings.lock = { ...lk(), hold: Number(e.target.value) }; saveSettings(); };
  $('#sel-lock-auto').onchange = e => { settings.lock = { ...lk(), auto: Number(e.target.value) }; saveSettings(); };
  const ld = $('#rng-lock-dim'); const showLd = () => { ld.value = lk().dim; $('#lockdim-val').textContent = lk().dim + ' %'; }; showLd();
  ld.oninput = () => { settings.lock = { ...lk(), dim: Number(ld.value) }; showLd(); };
  ld.onchange = () => saveSettings();
  $('#chk-lock-still').checked = lk().still;
  $('#chk-lock-still').onchange = e => { settings.lock = { ...lk(), still: e.target.checked }; saveSettings(); };
  $('#sel-lock-others').value = String(lk().others);
  $('#sel-lock-others').onchange = e => { settings.lock = { ...lk(), others: Number(e.target.value) }; saveSettings(); };
  // 💬 badge opacity (owner 2026-12-21): 0…100 %, default 50
  const cb = $('#rng-cmbdg');
  const applyCb = () => { const v = Number.isFinite(settings.cmBadgeOp) ? Math.min(100, Math.max(0, settings.cmBadgeOp)) : 50;
    cb.value = v; $('#cmbdg-val').textContent = v + ' %'; document.documentElement.style.setProperty('--cm-bdg-op', String(v / 100)); };
  applyCb();
  cb.oninput = () => { settings.cmBadgeOp = Number(cb.value); applyCb(); };
  cb.onchange = () => saveSettings();
  const ts = $('#sel-style'); ts.value = settings.trackStyle;
  ts.onchange = () => { settings.trackStyle = ts.value; saveSettings(); renderAll(); };
  const jg = $('#chk-gaps'); jg.checked = settings.joinGaps;
  jg.onchange = () => { settings.joinGaps = jg.checked; saveSettings(); renderAll(); };
  const fd = $('#chk-fade'); fd.checked = settings.trackFade;
  fd.onchange = () => { settings.trackFade = fd.checked; saveSettings(); renderAll(); };
  const al = $('#chk-alt'); al.checked = settings.recAlt;
  al.onchange = () => { settings.recAlt = al.checked; saveSettings(); };
  const wk = $('#chk-wake'); wk.checked = settings.wake;
  wk.onchange = () => { settings.wake = wk.checked; saveSettings(); if (settings.wake) requestWake(); else releaseWake(); renderStatus(); };
  const dg = $('#chk-diag'); dg.checked = settings.diag;
  dg.onchange = () => { settings.diag = dg.checked; saveSettings(); };
  // "Send report": marks the moment and uploads this session's report now; the short number goes to the developer in chat.
  $('#diag-send').onclick = async () => {
    const m = $('#diag-msg');
    if (!settings.diag) { m.textContent = t('diagEnableFirst'); return; }
    if (!reporter?.active()) { m.textContent = t('diagOpenGroup'); return; }
    dlog('userReport', { online: navigator.onLine, conn: connected, vis: document.visibilityState });
    m.textContent = t('working');
    await reporter.flush();
    const st = reporter.status();
    m.textContent = st.error ? `${t('diagSendFail')} (${st.error})` : `${t('diagSent')}: ${String(st.id).slice(0, 8)}`;
  };
  // "Download report": the journal of the last 24 h on this device (no coordinates) as a file — to pass on via a messenger.
  $('#diag-dl').onclick = async () => {
    const data = { schema: 'TRIPGROUP_DIAG_LOCAL_V1', build: VERSION, device: deviceInfo, exportedAt: new Date().toISOString(),
      session: reporter?.status?.().id?.slice(0, 8) || null, events: ringExport() };
    const name = `tripgroup-diag-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
    const file = new File([JSON.stringify(data)], name, { type: 'application/json' });
    dlog('diagExport', { n: data.events.length });
    try { if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; } } catch (e) { if (e?.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
}
function closeGroupKeepNothing() { stopGps(); }

// ---------- boot ----------
async function boot() {
  applyI18n(); show('scr-loading');
  setupLogin(); setupHome(); setupMap();
  try { await cloud.initCloud(); }
  catch (e) { $('#loading-text').textContent = errText(e); return; }
  deviceInfo = (await myDevice());
  reporter = createReporter({ backend: cloud.diagBackend, build: VERSION, enabled: () => settings.diag,
    onStatus: st => { $('#diag-status').textContent = `${t('diagStatus')}: ${st.sent}/${st.total}${st.error ? ' · ' + st.error : ''}`; } });
  cloud.setDiagSink((type, data) => dlog(type, data));
  setInterval(() => { if (!connected) renderStatus(); }, 30000);
  cloud.setErrorSink((where, e) => dlog('cloudErr', { where, code: e?.code || null, msg: String(e?.message || e).slice(0, 200) }));
  addEventListener('error', e => dlog('jsErr', { msg: String(e.message).slice(0, 300), src: String(e.filename || '').split('/').pop(), line: e.lineno }));
  addEventListener('unhandledrejection', e => dlog('jsErr', { msg: String(e.reason?.message || e.reason).slice(0, 300) }));
  addEventListener('online', () => { dlog('net', { online: true }); reporter.flush(); });
  addEventListener('offline', () => dlog('net', { online: false }));
  addEventListener('pagehide', () => { dlog('pagehide'); reporter.flush(); ringSave(); });
  document.addEventListener('visibilitychange', () => {
    dlog('vis', { hidden: document.hidden });
    if (document.hidden) reporter.flush(); else requestWake();
  });
  // link to an object (owner 2026-12-23): remembered before entering the group, focused once its data is here
  deeplink.init({ t, esc, dlog, toast, group: () => group, points: () => points, shapes, routes, anchorOf: cmdots.anchorOf,
    get map() { return map; }, openPoint: id => pointMarkers[id]?.openPopup() });
  const wanted = new URLSearchParams(location.search).get('g')?.toUpperCase();
  cloud.onUser(async u => {
    user = u;
    if (!u) { closeGroup(); show('scr-login'); return; }
    if (wanted && isCode(wanted) && !group) await enterGroup(wanted);
    else if (!group) await showHome();
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}
boot();
