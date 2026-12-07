// "What's here?" (owner decisions 2026-12-07): address and what OSM has at the spot (Nominatim, one request),
// coordinates in two forms, elevation (Open-Meteo), distance and direction from me, Wikipedia articles within 1 km
// (interface language first, then the country's language) and — only when that layer is on — the nearest Wikimapia object.
// Loaded only on a tap; answers kept on this phone for 30 days.
const ELEV = 'https://api.open-meteo.com/v1/elevation';
const KEY = 'tg.whatshere', TTL = 30 * 86400000, MAX_ENTRIES = 200;
const COUNTRY_LANG = { de: 'de', at: 'de', ch: 'de', li: 'de', fr: 'fr', be: 'fr', lu: 'fr', nl: 'nl', pl: 'pl', cz: 'cs', sk: 'sk', dk: 'da', it: 'it',
  es: 'es', pt: 'pt', ru: 'ru', ua: 'uk', by: 'be', hu: 'hu', se: 'sv', no: 'no', fi: 'fi', ee: 'et', lv: 'lv', lt: 'lt', si: 'sl', hr: 'hr', gr: 'el', gb: 'en', ie: 'en', us: 'en' };
// Readable names for the most common OSM kinds; others show the raw kind ("camp_site" → "camp site").
const KINDS = {
  ru: { building: 'Здание', house: 'Жилой дом', residential: 'Жилой район', apartments: 'Многоквартирный дом', wood: 'Лес', forest: 'Лес', scrub: 'Кустарник',
    meadow: 'Луг', farmland: 'Поле', grass: 'Трава', water: 'Водоём', river: 'Река', stream: 'Ручей', lake: 'Озеро', pond: 'Пруд', wetland: 'Болото',
    station: 'Вокзал / станция', halt: 'Платформа', bus_stop: 'Остановка', parking: 'Парковка', supermarket: 'Супермаркет', church: 'Церковь',
    place_of_worship: 'Храм', ruins: 'Руины', castle: 'Замок', memorial: 'Мемориал', monument: 'Памятник', military: 'Военный объект', barracks: 'Казармы',
    bunker: 'Бункер', industrial: 'Промзона', railway: 'Железная дорога', track: 'Грунтовая дорога', path: 'Тропа', footway: 'Пешеходная дорожка',
    residential_road: 'Улица', nature_reserve: 'Заказник', park: 'Парк', cemetery: 'Кладбище', school: 'Школа', hospital: 'Больница', village: 'Деревня',
    town: 'Город', city: 'Город', hamlet: 'Хутор', camp_site: 'Кемпинг', hotel: 'Гостиница', restaurant: 'Ресторан', cafe: 'Кафе', abandoned: 'Заброшено' },
};
const DIRS = { ru: ['север', 'северо-восток', 'восток', 'юго-восток', 'юг', 'юго-запад', 'запад', 'северо-запад'],
  en: ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] };

/** Pure helpers (check-whatshere.mjs). */
export function dms(v, pos, neg) {
  const a = Math.abs(v), d = Math.floor(a), m = Math.floor((a - d) * 60), s = ((a - d) * 60 - m) * 60;
  return `${d}°${String(m).padStart(2, '0')}′${s.toFixed(1).padStart(4, '0')}″${v >= 0 ? pos : neg}`;
}
export function bearing(a, b) {
  const r = Math.PI / 180, y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}
export const dirName = (deg, lang) => (DIRS[lang] || DIRS.en)[Math.round(deg / 45) % 8];
export function kindName(what, lang) {
  if (!what) return '';
  const d = KINDS[lang] || {}, t = what.type, cat = what.cat;
  const base = d[t] || (cat === 'building' && (t === 'yes' || !t) ? d.building || 'Building' : pretty(t));
  return what.extra?.abandoned === 'yes' || what.extra?.['abandoned:building'] ? `${base} · ${d.abandoned || 'abandoned'}` : base;
}
const pretty = s => String(s || '').replace(/_/g, ' ');
export const wikiLangs = (ui, cc) => [...new Set([ui, COUNTRY_LANG[cc] || 'en'])];

let c = null, cur = null;
const $ = s => document.querySelector(s);
function cacheGet(k) { try { const o = JSON.parse(localStorage.getItem(KEY) || '{}'); const e = o[k]; return e && Date.now() - e.t < TTL ? e.v : null; } catch { return null; } }
function cachePut(k, v) {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) || '{}'); o[k] = { v, t: Date.now() };
    const ks = Object.keys(o).sort((x, y) => o[y].t - o[x].t).slice(0, MAX_ENTRIES);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(ks.map(x => [x, o[x]]))));
  } catch {}
}
async function getJson(url, ms = 10000) {
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json(); } finally { clearTimeout(tm); }
}
async function elevation(lat, lng) {
  const k = `e:${lat.toFixed(4)},${lng.toFixed(4)}`, hit = cacheGet(k); if (hit != null) return hit;
  try { const j = await getJson(`${ELEV}?latitude=${lat.toFixed(5)}&longitude=${lng.toFixed(5)}`); const v = Number(j?.elevation?.[0]); if (Number.isFinite(v)) { cachePut(k, v); return v; } } catch {}
  return null;
}
async function wiki(lat, lng, langs) {
  const k = `w:${langs.join('+')}:${lat.toFixed(3)},${lng.toFixed(3)}`, hit = cacheGet(k); if (hit) return hit;
  for (const lg of langs) {
    try {
      const j = await getJson(`https://${lg}.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${lat.toFixed(5)}|${lng.toFixed(5)}&gsradius=1000&gslimit=5&format=json&origin=*`);
      const out = (j?.query?.geosearch || []).map(x => ({ title: x.title, dist: Math.round(x.dist), url: `https://${lg}.wikipedia.org/wiki/${encodeURIComponent(x.title.replace(/ /g, '_'))}`, lang: lg }));
      if (out.length) { cachePut(k, out); return out; }
    } catch {}
  }
  cachePut(k, []);
  return [];
}

export function init(ctx) { c = ctx; }

export async function open(ll) {
  const t = c.t, esc = c.esc, lang = c.lang() === 'ru' ? 'ru' : 'en';
  cur = { lat: ll.lat, lng: ll.lng };
  const { lat, lng } = cur, dec = `${lat.toFixed(6)}, ${lng.toFixed(6)}`, d = `${dms(lat, 'N', 'S')} ${dms(lng, 'E', 'W')}`;
  const body = $('#wh-body');
  const me = c.myFix();
  const rel = me ? `${km(c.distance(me, cur))} · ${dirName(bearing(me, cur), lang)}` : t('noFix');
  body.innerHTML = `<div id="wh-what" class="wh-what">${t('working')}</div>
    <div class="wh-row"><span>🏠</span><span id="wh-addr" class="grow">…</span><button class="btn small" id="wh-addr-copy">📋</button></div>
    <div class="wh-row"><span>🌐</span><span class="grow">${dec}<br><span class="small muted">${d}</span></span><button class="btn small" data-c="${dec}">📋</button><button class="btn small" data-c="${d}">°′″</button></div>
    <div class="wh-row"><span>⛰</span><span id="wh-elev" class="grow">…</span></div>
    <div class="wh-row"><span>🧭</span><span class="grow">${t('whFromMe')}: ${esc(rel)}</span></div>
    <div id="wh-wiki"></div><div id="wh-wm"></div>
    <div class="row wrap"><button id="wh-point" class="btn small primary">📍 ${t('ctxPoint')}</button><button id="wh-find" class="btn small">🔎 ${t('ctxFind')}</button>
      <a class="btn small" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}">🗺 Google Maps</a></div>
    <p class="muted small">${t('whSources')}</p>`;
  body.querySelectorAll('[data-c]').forEach(b => b.onclick = () => c.copyText(b.dataset.c));
  $('#dlg-wh').classList.remove('hidden');
  c.dlog('whatsHere');
  let addr = { text: '', name: '', what: null };
  $('#wh-addr-copy').onclick = () => (addr.text ? c.copyText(addr.text) : c.copyText(dec));
  $('#wh-point').onclick = () => { $('#dlg-wh').classList.add('hidden');
    c.openPointDialog({ lat, lng, src: 'map', name: (addr.what?.name || addr.name || '').slice(0, 40), text: [addr.text, kindName(addr.what, lang)].filter(Boolean).join('\n') }); };
  $('#wh-find').onclick = () => { $('#dlg-wh').classList.add('hidden'); c.findNear({ lat, lng }); };

  const [a, el] = await Promise.all([c.reverse(lat, lng).catch(() => null), elevation(lat, lng)]);
  if (!cur || cur.lat !== lat || cur.lng !== lng) return;          // another place was opened meanwhile
  addr = a || addr;
  const w = addr.what, ex = w?.extra || {};
  $('#wh-what').innerHTML = w ? `<strong>${esc(w.name || kindName(w, lang))}</strong>${w.name ? ` <span class="muted small">· ${esc(kindName(w, lang))}</span>` : ''}`
    + (ex.opening_hours ? `<div class="small">🕑 ${esc(ex.opening_hours)}</div>` : '')
    + (ex.website || ex['contact:website'] ? `<div class="small">🔗 <a href="${esc(ex.website || ex['contact:website'])}" target="_blank" rel="noopener">${esc((ex.website || ex['contact:website']).replace(/^https?:\/\//, '').slice(0, 40))}</a></div>` : '')
    + (w.osm ? `<div class="small"><a href="${esc(w.osm)}" target="_blank" rel="noopener">OpenStreetMap</a></div>` : '')
    : `<span class="muted">${t('whNothing')}</span>`;
  $('#wh-addr').textContent = addr.text || t('addrNoneShort');
  $('#wh-elev').textContent = el == null ? '—' : `${Math.round(el)} m ${t('whAsl')}`;

  const langs = wikiLangs(c.lang(), w?.cc || '');
  const [wk, wm] = await Promise.all([wiki(lat, lng, langs), c.wmNearest(lat, lng).catch(() => null)]);
  if (!cur || cur.lat !== lat || cur.lng !== lng) return;
  $('#wh-wiki').innerHTML = wk.length ? `<div class="small"><b>📖 ${t('whWiki')}</b></div>` + wk.map(x => `<div class="small">· <a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a> <span class="muted">${km(x.dist)}${x.lang !== c.lang() ? ` · ${x.lang}` : ''}</span></div>`).join('') : '';
  $('#wh-wm').innerHTML = wm ? `<div class="small"><b>🗺 Wikimapia:</b> <a href="${esc(wm.url)}" target="_blank" rel="noopener">${esc(wm.title)}</a>${wm.dist != null ? ` <span class="muted">${km(wm.dist)}</span>` : ''}</div>` : '';
}
const km = m => m == null ? '' : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
