// Addresses from OpenStreetMap (owner decisions 2026-12-06): Nominatim (nominatim.openstreetmap.org) with Photon as a fallback.
// Nominatim usage policy: ≤ 1 request/s for the whole app, identified (the browser sends our site as Referer),
// OSM attribution, cache results, no bulk use and no search-as-you-type. So: requests only on a user's tap,
// one at a time with ≥ 1.1 s between them on this phone, answers kept here for 30 days.
const NOMINATIM = 'https://nominatim.openstreetmap.org';
const PHOTON = 'https://photon.komoot.io';
const FORMATTER = 'https://unpkg.com/@fragaria/address-formatter@7.2.0/dist/umd/address-formatter.js';   // OpenCage address-formatting templates, MIT
const KEY = 'tg.geocode', TTL = 30 * 86400000, MAX_ENTRIES = 500, GAP = 1100;
let chain = Promise.resolve(), last = 0;

/** One request at a time, spaced (the policy is per application; this keeps one phone far below it). */
function slot(fn) {
  const run = chain.then(async () => { const wait = last + GAP - Date.now(); if (wait > 0) await new Promise(r => setTimeout(r, wait)); last = Date.now(); return fn(); });
  chain = run.catch(() => {});
  return run;
}
async function getJson(url, ms = 8000) {
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal, referrerPolicy: 'strict-origin-when-cross-origin' }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json(); }
  finally { clearTimeout(tm); }
}

// ---------- cache (this phone) ----------
const ckey = (lang, lat, lng) => `${lang}:${lat.toFixed(4)},${lng.toFixed(4)}`;      // ≈ 10 m
function cacheGet(k) {
  try { const o = JSON.parse(localStorage.getItem(KEY) || '{}'); const e = o[k]; return e && Date.now() - e.t < TTL ? e : null; } catch { return null; }
}
function cachePut(k, a) {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) || '{}'); o[k] = { a, t: Date.now() };
    const ks = Object.keys(o).filter(x => Date.now() - o[x].t < TTL).sort((x, y) => o[y].t - o[x].t).slice(0, MAX_ENTRIES);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(ks.map(x => [x, o[x]]))));
  } catch {}
}

/** Parts of a Nominatim `address` for copying: street, house, postcode, place — no venue names, no country. */
export function parts(a) {
  if (!a) return null;
  const road = a.road || a.pedestrian || a.footway || a.path || a.track || a.square || '';
  const city = a.city || a.town || a.village || a.hamlet || a.municipality || a.isolated_dwelling || '';
  if (!road && !city) return null;
  return { road, houseNumber: road ? a.house_number || '' : '', postcode: a.postcode || '', city, state: a.state || '', countryCode: (a.country_code || '').toUpperCase() };
}
/** Plain one-line copy text in the country's postal order, e.g. "Hauptstraße 5, 15848 Lindenberg".
 *  Uses the OpenCage templates when loaded, otherwise the common European order. */
export function lineOf(p, fmt = null) {
  if (!p) return '';
  if (fmt) {
    try {
      const comp = Object.fromEntries(Object.entries(p).filter(([, v]) => v));
      const lines = fmt.format(comp, { output: 'array', fallbackCountryCode: 'DE' }).map(s => String(s).trim()).filter(Boolean);
      if (lines.length) return lines.join(', ');
    } catch {}
  }
  return [[p.road, p.houseNumber].filter(Boolean).join(' '), [p.postcode, p.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
}
let fmtLib = null;
async function formatter() {
  if (window.addressFormatter) return window.addressFormatter;
  fmtLib ??= new Promise(ok => { const s = document.createElement('script'); s.src = FORMATTER; s.onload = () => ok(window.addressFormatter || null); s.onerror = () => ok(null); document.head.append(s); });
  return fmtLib;
}

/** Short one-line address from Nominatim's `address` object; '' when there is nothing below country level. */
export function shortAddress(a, name = '') {
  if (!a) return '';
  const street = [a.road || a.pedestrian || a.footway || a.path || a.track || a.square, a.house_number].filter(Boolean).join(' ');
  const place = a.city || a.town || a.village || a.hamlet || a.municipality || a.suburb || a.locality || a.isolated_dwelling || '';
  const first = street || name || a.amenity || a.building || a.leisure || a.natural || '';
  const parts = [first, [a.postcode, place].filter(Boolean).join(' '), a.state && !place ? a.state : '', a.country].filter(Boolean);
  const uniq = parts.filter((x, i) => parts.indexOf(x) === i);
  return first || place ? uniq.join(', ') : '';
}
/** Same for a Photon GeoJSON feature. */
export function photonAddress(p) {
  if (!p) return '';
  return shortAddress({ road: p.street, house_number: p.housenumber, city: p.city, town: p.district, village: p.locality, postcode: p.postcode, state: p.state, country: p.country }, p.name || '');
}

/** Address of a place for pasting into transport / navigation apps: local names, postal order, no venue, no country.
 *  → { text, name } (text '' when OSM has nothing there, or there is no connection). */
export async function reverse(lat, lng) {
  const k = ckey('local2', lat, lng), hit = cacheGet(k);
  if (hit) return hit.a;
  let p = null, name = '', what = null;
  try {
    // "xx" matches no translation, so Nominatim answers with the names on the signs (the plain `name` tags).
    const j = await slot(() => getJson(`${NOMINATIM}/reverse?format=jsonv2&addressdetails=1&extratags=1&zoom=18&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}&accept-language=xx`));
    p = parts(j?.address); name = j?.name && j.name !== p?.road ? j.name : '';
    if (j && !j.error) what = { cat: j.category || '', type: j.type || '', name: j.name || '', extra: j.extratags || {}, cc: j.address?.country_code || '',
      osm: j.osm_type && j.osm_id ? `https://www.openstreetmap.org/${j.osm_type}/${j.osm_id}` : '' };
  } catch {
    try {
      const j = await slot(() => getJson(`${PHOTON}/reverse?lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}`));
      const q = j?.features?.[0]?.properties;
      p = q ? parts({ road: q.street, house_number: q.housenumber, city: q.city || q.locality || q.district, postcode: q.postcode, state: q.state, country_code: q.countrycode }) : null;
      name = q?.name && q.name !== q.street ? q.name : '';
    } catch { return { text: '', name: '' }; }           // offline: not cached, try again later
  }
  const a = { text: lineOf(p, p ? await formatter() : null), name, what };
  cachePut(k, a);
  return a;
}

/** Places of a kind inside a box (fallback of "Find nearby" when Overpass is down). bbox [w, s, e, n]. Max 40 by policy. */
export async function searchBox(q, bbox, lang = 'ru') {
  const vb = bbox.map(v => v.toFixed(5)).join(',');
  const j = await slot(() => getJson(`${NOMINATIM}/search?format=jsonv2&limit=40&bounded=1&extratags=1&addressdetails=1&viewbox=${vb}&q=${encodeURIComponent(q)}&accept-language=${lang}`, 15000));
  return (Array.isArray(j) ? j : []).map(x => {
    const a = x.address || {};
    return { id: `${x.osm_type}/${x.osm_id}`, lat: +x.lat, lng: +x.lon, tags: { name: x.name || '', ...(x.extratags || {}),
      ...(a.road ? { 'addr:street': a.road } : {}), ...(a.house_number ? { 'addr:housenumber': a.house_number } : {}),
      ...(a.postcode ? { 'addr:postcode': a.postcode } : {}), ...((a.city || a.town || a.village) ? { 'addr:city': a.city || a.town || a.village } : {}),
      [x.category]: x.type } };
  }).filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lng));
}

/** Search by text (on the "find" button only — no search-as-you-type). → [{ name, lat, lng, bbox: [s, w, n, e] }] */
export async function search(q, lang = 'ru') {
  q = String(q || '').trim().slice(0, 200); if (!q) return [];
  const k = `${lang}:q:${q.toLowerCase()}`, hit = cacheGet(k);
  if (hit) return hit.a;
  const j = await slot(() => getJson(`${NOMINATIM}/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}&accept-language=${lang}`));
  const out = (Array.isArray(j) ? j : []).map(x => ({ name: x.display_name, lat: +x.lat, lng: +x.lon,
    bbox: Array.isArray(x.boundingbox) ? x.boundingbox.map(Number) : null })).filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lng));
  cachePut(k, out);
  return out;
}
