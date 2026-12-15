// "Find nearby" (owner decisions 2026-12-06): shops, pharmacies, stops… from OpenStreetMap via the Overpass API.
// Fair use: one request per tap on "Find", one at a time, answers kept on this phone for a day, a second public
// server when the first fails. Results are this phone's temporary markers until saved as a group point.
export const CATS = {
  supermarket: { emoji: '🛒', q: ['[shop=supermarket]'] },
  shop: { emoji: '🏪', q: ['[shop~"^(convenience|general|kiosk|bakery|butcher|department_store|greengrocer)$"]'] },
  pharmacy: { emoji: '💊', q: ['[amenity=pharmacy]'] },
  stop: { emoji: '🚏', q: ['[highway=bus_stop]', '[railway=tram_stop]', '[public_transport=platform][bus=yes]'] },
  station: { emoji: '🚉', q: ['[railway~"^(station|halt)$"]'] },
  fuel: { emoji: '⛽', q: ['[amenity=fuel]'] },
  food: { emoji: '🍽', q: ['[amenity~"^(cafe|restaurant|fast_food|biergarten|pub)$"]'] },
  toilets: { emoji: '🚻', q: ['[amenity=toilets]'] },
  water: { emoji: '💧', q: ['[amenity=drinking_water]', '[man_made=water_tap]', '[natural=spring]'] },
  atm: { emoji: '🏧', q: ['[amenity=atm]', '[amenity=bank][atm=yes]'] },
  health: { emoji: '🏥', q: ['[amenity~"^(hospital|clinic|doctors)$"]'] },
  parking: { emoji: '🅿️', q: ['[amenity=parking]'] },
  camping: { emoji: '⛺', q: ['[tourism~"^(camp_site|caravan_site)$"]'] },
  lodging: { emoji: '🏨', q: ['[tourism~"^(hotel|guest_house|hostel|motel|apartment|chalet|alpine_hut)$"]'] },
};
export const RADII = [0, 500, 1000, 2000, 5000, 10000];     // 0 = the settlement where the menu was opened
export const FALLBACK_RADIUS = 2000, LIMIT = 50;
// Public Overpass servers with browser access (CORS); they are often busy, so Nominatim is the last resort.
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.osm.jp/api/interpreter'];
// Nominatim "special phrases" (English works everywhere) for the same categories.
export const PHRASES = { supermarket: 'supermarket', shop: 'convenience', pharmacy: 'pharmacy', stop: 'bus stop', station: 'railway station', fuel: 'fuel',
  food: 'restaurant', toilets: 'toilets', water: 'drinking water', atm: 'atm', health: 'hospital', parking: 'parking', camping: 'camp site', lodging: 'hotel' };
/** Pure: [w, s, e, n] box of a radius around a point. */
export function boxAround(lat, lng, r) {
  const dLat = r / 111320, dLng = r / (111320 * Math.max(0.1, Math.cos(lat * Math.PI / 180)));
  return [lng - dLng, lat - dLat, lng + dLng, lat + dLat];
}
const KEY = 'tg.poi', TTL = 86400000, MAX_ENTRIES = 40;

/** Pure: Overpass QL for a category and / or a name, in an area (settlement) or around a point. */
export function buildQuery({ cat, name, lat, lng, radius }) {
  // plain words only: regex characters and quotes are dropped (an Overpass string would need its own escaping)
  const clean = String(name || '').replace(/[\\".*+?^${}()|[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const nm = clean ? `["name"~"${clean}",i]` : '';
  const filters = cat && CATS[cat] ? CATS[cat].q.map(f => f + nm) : nm ? [nm] : [];
  if (!filters.length) return '';
  const where = radius ? `(around:${Math.round(radius)},${lat.toFixed(6)},${lng.toFixed(6)})` : '(area.a)';
  const head = radius ? '' : `is_in(${lat.toFixed(6)},${lng.toFixed(6)})->.all;\narea.all["admin_level"~"^(8|9|10)$"]->.a;\n.a out tags;\n`;
  return `[out:json][timeout:25];\n${head}(\n${filters.map(f => `  nwr${f}${where};`).join('\n')}\n);\nout center tags 300;`;
}
/** Pure: Overpass answer → { area: name|null, hasArea, items: [{ id, lat, lng, name, tags }] } */
export function parseAnswer(j) {
  const els = Array.isArray(j?.elements) ? j.elements : [];
  const areas = els.filter(e => e.type === 'area');
  const best = areas.sort((a, b) => (+b.tags?.admin_level || 0) - (+a.tags?.admin_level || 0))[0];
  const items = els.filter(e => e.type !== 'area').map(e => ({ id: `${e.type}/${e.id}`, lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon, tags: e.tags || {} }))
    .filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lng));
  return { area: best?.tags?.name || null, hasArea: areas.length > 0, items };
}

let c = null, layer = null, state = { cat: 'supermarket', name: '', radius: 0, at: null };
let busy = false;
const $ = s => document.querySelector(s);

export function init(ctx) {
  c = ctx;
  const box = $('#poi-cats'); box.innerHTML = '';
  for (const [k, v] of Object.entries(CATS)) {
    const b = document.createElement('button'); b.className = 'btn small'; b.dataset.k = k; b.textContent = `${v.emoji} ${c.t('poi_' + k)}`;
    b.onclick = () => { state.cat = state.cat === k ? '' : k; paintCats(); };
    box.append(b);
  }
  $('#poi-radius').innerHTML = RADII.map(r => `<option value="${r}">${r ? (r < 1000 ? `${r} m` : `${r / 1000} km`) : c.t('poiTown')}</option>`).join('');
  $('#poi-radius').onchange = e => { state.radius = +e.target.value; };
  $('#poi-name').oninput = e => { state.name = e.target.value; };
  $('#poi-find').onclick = find;
  $('#poi-clear').onclick = clear;
}
function paintCats() { [...$('#poi-cats').children].forEach(b => b.classList.toggle('active', b.dataset.k === state.cat)); }

export function open(ll) {
  state.at = { lat: ll.lat, lng: ll.lng };
  $('#poi-name').value = state.name; $('#poi-radius').value = String(state.radius); $('#poi-msg').textContent = '';
  paintCats();
  $('#dlg-poi').classList.remove('hidden');
}

// ---------- network & cache ----------
/** Overpass answers errors (busy, rate limit, bad query) as an XML/HTML page, sometimes with status 200. */
export function overpassError(txt, status) {
  const m = /<strong[^>]*>\s*Error\s*<\/strong>\s*:?\s*([^<]+)/i.exec(txt) || /<p>\s*([^<]{8,200})<\/p>/i.exec(txt) || /<remark>\s*([^<]+)/i.exec(txt);
  return (m ? m[1] : `HTTP ${status}`).replace(/\s+/g, ' ').trim().slice(0, 160);
}
/** opts.emptyIsSuspicious: an empty answer is tried on the next server too (a public server with a broken or stale
 *  database answers "nothing" — seen 15.12 for whole town cells); if all are empty, the empty answer is returned.
 *  The answer carries _meta { server, errs, base } for diagnostics. */
export async function overpass(q, opts = {}) {
  const errs = []; let empty = null;
  for (const url of SERVERS) {
    const host = new URL(url).host, ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: q }), signal: ctl.signal });
      const txt = await r.text();
      if (r.ok && /^\s*\{/.test(txt)) {
        const j = JSON.parse(txt);
        if (j.remark && /error|timed out|out of memory/i.test(j.remark) && !j.elements?.length) throw new Error(j.remark.slice(0, 160));
        j._meta = { server: host, errs: [...errs], base: j.osm3s?.timestamp_osm_base || null };
        if (opts.emptyIsSuspicious && !j.elements?.length) { errs.push(`${host}: empty (${j._meta.base || 'no base'})`); empty = j; continue; }
        return j;
      }
      throw new Error(overpassError(txt, r.status));
    } catch (e) { errs.push(`${host}: ${e?.name === 'AbortError' ? 'timeout' : e?.message || e}`); }
    finally { clearTimeout(tm); }
  }
  if (empty) { empty._meta.errs = errs; return empty; }
  c?.dlog('overpassErr', { errs, q: q.slice(0, 400) });
  throw new Error(errs.join(' | '));
}
const ckey = s => `${s.cat}|${s.name.trim().toLowerCase()}|${s.radius}|${s.at.lat.toFixed(3)},${s.at.lng.toFixed(3)}`;
function cacheGet(k) { try { const o = JSON.parse(localStorage.getItem(KEY) || '{}'); const e = o[k]; return e && Date.now() - e.t < TTL ? e.v : null; } catch { return null; } }
function cachePut(k, v) {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) || '{}'); o[k] = { v, t: Date.now() };
    const ks = Object.keys(o).filter(x => Date.now() - o[x].t < TTL).sort((x, y) => o[y].t - o[x].t).slice(0, MAX_ENTRIES);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(ks.map(x => [x, o[x]]))));
  } catch {}
}

async function find() {
  if (busy) return;
  const t = c.t, msg = $('#poi-msg');
  state.name = $('#poi-name').value.trim();
  if (!state.cat && !state.name) { msg.textContent = t('poiPick'); return; }
  const k = ckey(state);
  let res = cacheGet(k);
  busy = true; $('#poi-find').disabled = true;
  try {
    if (!res) {
      msg.textContent = t('working');
      let used = state.radius;
      try {
        let a = parseAnswer(await overpass(buildQuery({ ...state.at, cat: state.cat, name: state.name, radius: used })));
        if (!used && !a.hasArea) { used = FALLBACK_RADIUS; a = parseAnswer(await overpass(buildQuery({ ...state.at, cat: state.cat, name: state.name, radius: used }))); }
        res = { area: a.area, radius: used, items: a.items, src: 'overpass' };
      } catch (e) {
        // Overpass servers busy or down → Nominatim inside a box (fewer details, ≤ 40 places).
        msg.textContent = t('poiFallback');
        used = used || FALLBACK_RADIUS;
        const q = [state.name, state.cat ? PHRASES[state.cat] : ''].filter(Boolean).join(' ');
        const items = await c.searchBox(q, boxAround(state.at.lat, state.at.lng, used), c.lang());
        res = { area: null, radius: used, items, src: 'nominatim', err: String(e?.message || e).slice(0, 200) };
      }
      cachePut(k, res);
    }
    show(res);
    c.dlog('poiFind', { cat: state.cat || null, named: !!state.name, radius: state.radius, n: res.items.length, src: res.src || 'cache', err: res.err || null });
  } catch (e) { msg.textContent = `${t('poiErr')}\n${String(e?.message || e).slice(0, 300)}`; c.dlog('poiErr', { msg: String(e?.message || e).slice(0, 80) }); }
  busy = false; $('#poi-find').disabled = false;
}

const km = m => m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
function label(it) { return it.tags.name || it.tags.brand || it.tags.operator || c.t('poi_' + catOf(it)); }
function catOf(it) {
  for (const [k, v] of Object.entries(CATS)) for (const f of v.q) {
    const ok = [...f.matchAll(/\[([\w:]+)(=|~)"?([^\]"]+)"?\]/g)].every(([, key, op, val]) => op === '=' ? it.tags[key] === val : new RegExp(val).test(it.tags[key] || ''));
    if (ok) return k;
  }
  return state.cat || 'shop';
}
function addrOf(tg) {
  const s = [tg['addr:street'], tg['addr:housenumber']].filter(Boolean).join(' '), p = [tg['addr:postcode'], tg['addr:city']].filter(Boolean).join(' ');
  return [s, p].filter(Boolean).join(', ');
}
function show(res) {
  const t = c.t, esc = c.esc, at = state.at;
  const items = res.items.map(it => ({ ...it, d: c.distance(at, it) })).sort((a, b) => a.d - b.d).slice(0, LIMIT);
  $('#poi-msg').textContent = `${items.length ? `${t('poiFound')}: ${items.length}` : t('poiNone')} · ${res.radius ? `${t('poiWithin')} ${km(res.radius)}` : res.area || t('poiTown')}`
    + (res.src === 'nominatim' ? `\n${t('poiViaNominatim')}` : '');
  clear(true);
  layer = L.layerGroup().addTo(c.map);
  if (!c.attributed) { c.map.attributionControl.addAttribution(`${t('poiBy')} © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> (Overpass)`); c.attributed = true; }
  const ul = $('#poi-list'); ul.innerHTML = '';
  for (const it of items) {
    const cat = catOf(it), em = CATS[cat]?.emoji || '📍';
    const m = L.marker([it.lat, it.lng], { pmIgnore: true, zIndexOffset: 1500,
      icon: L.divIcon({ className: '', iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -12], html: `<div class="poi-mk">${em}</div>` }) })
      .addTo(layer).bindPopup(() => popup(it, em));
    const li = document.createElement('li'); li.className = 'pm-item';
    li.innerHTML = `<span class="pm-em">${em}</span><div class="grow pm-body"><div class="pm-title ellipsis">${esc(label(it))}</div>`
      + `<div class="muted small">${km(it.d)}${it.tags.opening_hours ? ` · 🕑 ${esc(it.tags.opening_hours)}` : ''}</div></div>`;
    li.onclick = () => { $('#dlg-poi').classList.add('hidden'); c.map.setView([it.lat, it.lng], Math.max(c.map.getZoom(), 17)); m.openPopup(); };
    ul.append(li);
  }
  if (items.length) c.map.fitBounds(L.latLngBounds(items.map(i => [i.lat, i.lng]).concat([[at.lat, at.lng]])), { padding: [30, 30], maxZoom: 16 });
  $('#poi-clear').classList.toggle('hidden', !items.length);
}
function popup(it, em) {
  const t = c.t, esc = c.esc, tg = it.tags, a = addrOf(tg);
  const el = document.createElement('div'); el.className = 'pt-pop';
  el.innerHTML = `<div><strong>${em} ${esc(label(it))}</strong></div>`
    + (a ? `<div class="small">${esc(a)}</div>` : '')
    + (tg.opening_hours ? `<div class="small">🕑 ${esc(tg.opening_hours)}</div>` : '')
    + (tg.phone || tg['contact:phone'] ? `<div class="small">📞 ${esc(tg.phone || tg['contact:phone'])}</div>` : '')
    + `<div class="muted small">${km(c.distance(state.at, it))} · © OpenStreetMap</div>`;
  const row = document.createElement('div'); row.className = 'row wrap';
  const btn = (txt, fn, cls = 'btn small') => { const b = document.createElement('button'); b.className = cls; b.textContent = txt; b.onclick = fn; row.append(b); };
  btn(`📍 ${t('poiSave')}`, () => { c.map.closePopup(); c.openPointDialog({ lat: it.lat, lng: it.lng, src: 'map', emoji: em, name: label(it).slice(0, 40),
    text: [a, tg.opening_hours ? `🕑 ${tg.opening_hours}` : '', tg.phone ? `📞 ${tg.phone}` : ''].filter(Boolean).join('\n') }); }, 'btn small primary');
  btn(`🏠 ${t('address')}`, () => (a ? c.copyText(a) : c.copyAddress(it.lat, it.lng)));
  const g = document.createElement('a'); g.className = 'btn small'; g.target = '_blank'; g.rel = 'noopener'; g.textContent = '🗺 Google Maps';
  g.href = `https://www.google.com/maps/search/?api=1&query=${it.lat.toFixed(6)},${it.lng.toFixed(6)}`; row.append(g);
  btn('✕', () => { c.map.closePopup(); clear(); });
  el.append(row);
  return el;
}
export function clear(keepList) {
  layer?.remove(); layer = null;
  $('#poi-clear')?.classList.add('hidden');
  if (!keepList) { const ul = $('#poi-list'); if (ul) ul.innerHTML = ''; }
}
