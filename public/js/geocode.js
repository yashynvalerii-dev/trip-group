// Addresses from OpenStreetMap (owner decisions 2026-12-06): Nominatim (nominatim.openstreetmap.org) with Photon as a fallback.
// Nominatim usage policy: ≤ 1 request/s for the whole app, identified (the browser sends our site as Referer),
// OSM attribution, cache results, no bulk use and no search-as-you-type. So: requests only on a user's tap,
// one at a time with ≥ 1.1 s between them on this phone, answers kept here for 30 days.
const NOMINATIM = 'https://nominatim.openstreetmap.org';
const PHOTON = 'https://photon.komoot.io';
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

/** Address of a place, or '' when OSM has none there (or there is no connection). */
export async function reverse(lat, lng, lang = 'ru') {
  const k = ckey(lang, lat, lng), hit = cacheGet(k);
  if (hit) return hit.a;
  let a = '';
  try {
    const j = await slot(() => getJson(`${NOMINATIM}/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}&accept-language=${lang}`));
    a = shortAddress(j?.address, j?.name);
  } catch {
    try {
      const j = await slot(() => getJson(`${PHOTON}/reverse?lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}${['en', 'de', 'fr'].includes(lang) ? `&lang=${lang}` : ''}`));
      a = photonAddress(j?.features?.[0]?.properties);
    } catch { return ''; }           // offline: not cached, try again later
  }
  cachePut(k, a);
  return a;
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
