// "OSM data (all tags)" (owner decisions 2026-12-14): raw OpenStreetMap objects with every tag, like the "Map Data" layer
// of openstreetmap.org — but read through the Overpass API, because the OSM editing API is not for read-only apps
// (https://operations.osmfoundation.org/policies/api/). Two parts, both switched in the layer's settings:
//  a) a layer from zoom 17, loaded only by the button for the cells on screen (~600 m, cached a day on the phone);
//  b) in "What's here?" a block with OSM objects within 15 m (one small query per tap).
// Tags are shown as they are (key = value) plus Russian captions for frequent ones.
import { overpass } from './poi.js';

const KEY = 'tg.osmData', CACHE = 'tg-osmdata', TTL = 86400000, MIN_ZOOM = 17, CELL_Z = 16, MAX_CELLS = 6;
export const DEFAULTS = { on: false, near: true, color: '#2962ff', width: 2, opacity: 0.9, radius: 5 };

// Russian captions: frequent keys, and values for the keys that name what a thing is.
const KEYS = {
  name: 'Название', amenity: 'Объект', shop: 'Магазин', building: 'Здание', highway: 'Дорога', man_made: 'Сооружение', natural: 'Природа',
  landuse: 'Землепользование', leisure: 'Отдых', tourism: 'Туризм', historic: 'История', military: 'Военное', barrier: 'Ограждение',
  railway: 'Железная дорога', waterway: 'Водоток', power: 'Энергетика', office: 'Офис', craft: 'Ремесло', emergency: 'Экстренное', sport: 'Спорт',
  surveillance: 'Наблюдение', 'surveillance:type': 'Тип наблюдения', 'camera:mount': 'Крепление камеры', 'camera:type': 'Тип камеры',
  opening_hours: 'Часы работы', phone: 'Телефон', website: 'Сайт', email: 'Почта', operator: 'Оператор', brand: 'Бренд', access: 'Доступ',
  surface: 'Покрытие', height: 'Высота, м', ele: 'Высота над морем, м', 'building:levels': 'Этажей', start_date: 'Дата постройки',
  description: 'Описание', note: 'Заметка', wikipedia: 'Википедия', wikidata: 'Викиданные', ruins: 'Руины', abandoned: 'Заброшено',
  disused: 'Не используется', 'addr:street': 'Улица', 'addr:housenumber': 'Дом', 'addr:postcode': 'Индекс', 'addr:city': 'Город',
  maxspeed: 'Ограничение скорости', lanes: 'Полос', oneway: 'Одностороннее', lit: 'Освещение', fee: 'Платно', wheelchair: 'Доступно на коляске',
  denomination: 'Конфессия', religion: 'Религия', cuisine: 'Кухня', fence_type: 'Тип забора', material: 'Материал', layer: 'Уровень',
};
const VALUES = {
  surveillance: 'Камера наблюдения', camera: 'Камера', tree: 'На дереве', pole: 'На столбе', wall: 'На стене', outdoor: 'Снаружи', indoor: 'Внутри',
  public: 'Общественное', yes: 'Да', no: 'Нет', house: 'Жилой дом', residential: 'Жилая', apartments: 'Многоквартирный дом', garage: 'Гараж',
  garages: 'Гаражи', industrial: 'Промышленное', military: 'Военное', barracks: 'Казармы', bunker: 'Бункер', ruins: 'Руины', church: 'Церковь',
  school: 'Школа', parking: 'Парковка', bench: 'Скамейка', waste_basket: 'Урна', fence: 'Забор', gate: 'Ворота', wall_: 'Стена',
  footway: 'Пешеходная дорожка', path: 'Тропа', track: 'Грунтовая дорога', service: 'Проезд', tower: 'Башня', water_tower: 'Водонапорная башня',
  wood: 'Лес', tree_row: 'Ряд деревьев', water: 'Вода', memorial: 'Мемориал', monument: 'Памятник', supermarket: 'Супермаркет',
  bus_stop: 'Остановка', street_lamp: 'Фонарь', hydrant: 'Гидрант', fire_hydrant: 'Пожарный гидрант', asphalt: 'Асфальт', gravel: 'Гравий',
  unpaved: 'Без покрытия', paved: 'С покрытием', private: 'Частный', permissive: 'Разрешён', destination: 'Только к месту',
};
/** Pure: Russian caption of a key and of its value, if known ('' when not). */
export function caption(k, v) {
  const key = KEYS[k] || '';
  const val = String(v).split(';').map(x => VALUES[x.trim()] || '').filter(Boolean).join('; ');
  return { key, val };
}
/** Pure: a short title for an object — its name, else its kind in Russian, else the first tag. */
export function titleOf(tags) {
  if (tags.name) return tags.name;
  for (const k of ['amenity', 'shop', 'man_made', 'building', 'highway', 'natural', 'landuse', 'leisure', 'tourism', 'historic', 'military', 'barrier', 'railway', 'power']) {
    if (tags[k]) return VALUES[tags[k]] || `${k}=${tags[k]}`;
  }
  const [k, v] = Object.entries(tags)[0] || []; return k ? `${k}=${v}` : '';
}
/** Pure: Overpass QL for everything tagged in a box [s, w, n, e] (nodes with tags, all ways with geometry). */
export function boxQuery([s, w, n, e]) {
  const b = [s, w, n, e].map(v => v.toFixed(6)).join(',');
  return `[out:json][timeout:25];\n(node(${b})(if:count_tags() > 0);way(${b}););\nout tags geom 4000;`;
}
/** Pure: Overpass QL for tagged objects within r metres of a point. */
export function nearQuery(lat, lng, r = 15) {
  return `[out:json][timeout:15];\nnwr(around:${r},${lat.toFixed(6)},${lng.toFixed(6)})(if:count_tags() > 0);\nout tags center 20;`;
}
const tileXY = (lat, lng, z) => { const n = 2 ** z, r = lat * Math.PI / 180; return [Math.floor((lng + 180) / 360 * n), Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n)]; };
const tileLat = (y, z) => { const n = Math.PI - 2 * Math.PI * y / 2 ** z; return 180 / Math.PI * Math.atan(Math.sinh(n)); };
/** Pure: z16 cells covering a box → [{ x, y, bbox: [s, w, n, e] }] or null when too many. */
export function cellsFor(s, w, n, e, max = MAX_CELLS) {
  const [x0, y0] = tileXY(n, w, CELL_Z), [x1, y1] = tileXY(s, e, CELL_Z), out = [];
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > max) return null;
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++)
    out.push({ x, y, bbox: [tileLat(y + 1, CELL_Z), x / 2 ** CELL_Z * 360 - 180, tileLat(y, CELL_Z), (x + 1) / 2 ** CELL_Z * 360 - 180] });
  return out;
}

let c = null, st = { ...DEFAULTS }, group = null, zoomCtl = null, busy = false;
const drawn = new Set();
const $ = s => document.querySelector(s);
function load() { try { st = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { st = { ...DEFAULTS }; } }
function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} }

export function init(ctx) {
  c = ctx; load();
  if (!c.map.getPane('osmData')) { const p = c.map.createPane('osmData'); p.style.zIndex = 380; }
  group = L.layerGroup();
  // zoom level in the corner (owner 2026-12-14)
  const Z = L.Control.extend({ onAdd() { const d = L.DomUtil.create('div', 'zoom-badge'); d.title = 'zoom'; return d; } });
  zoomCtl = new Z({ position: 'bottomright' }).addTo(c.map);
  const paintZ = () => { zoomCtl.getContainer().textContent = `z ${Math.round(c.map.getZoom() * 10) / 10}`; };
  c.map.on('zoomend', () => { paintZ(); apply(); }); c.map.on('moveend', paintButton); paintZ();
  $('#od-load').onclick = loadHere;
  $('#od-save').onclick = saveSettings;
  apply();
}
export const isOn = () => st.on;
export const nearOn = () => st.near;
export function setOn(on) { st.on = on; save(); apply(); c.dlog('osmData', { on }); }
function apply() {
  const want = st.on && c.map.getZoom() >= MIN_ZOOM;
  if (want && !c.map.hasLayer(group)) group.addTo(c.map);
  if (!want && c.map.hasLayer(group)) group.remove();
  if (!st.on) { group.clearLayers(); drawn.clear(); }
  paintButton();
}
async function cached(cell) {
  const cache = await caches.open(CACHE), hit = await cache.match(`/__osmd/${CELL_Z}/${cell.x}/${cell.y}`);
  if (!hit) return null; const j = await hit.json();
  return Date.now() - j.t < TTL && j.els?.length ? j.els : null;   // an empty cell (old v0.31.0 entries) counts as not loaded
}
function viewCells() { const b = c.map.getBounds(); return cellsFor(b.getSouth(), b.getWest(), b.getNorth(), b.getEast()); }
async function paintButton() {
  const btn = $('#od-load'); if (!btn) return;
  if (!st.on || c.map.getZoom() < MIN_ZOOM) { btn.classList.add('hidden'); return; }
  const cells = viewCells() || [];
  let missing = 0;
  for (const cell of cells) {
    const k = `${cell.x}/${cell.y}`; if (drawn.has(k)) continue;
    const els = await cached(cell);
    if (els) { draw(k, els); } else missing++;
  }
  btn.textContent = `🧩 ${c.t('odLoadHere')}${missing > 1 ? ` (${missing})` : ''}`;
  btn.classList.toggle('hidden', !missing || busy);
}
async function loadHere() {
  if (busy) return;
  const cells = viewCells(); if (!cells) { c.toast(c.t('odZoomIn')); return; }
  busy = true; $('#od-load').classList.add('hidden');
  const cache = await caches.open(CACHE); let n = 0, done = 0; const meta = [];
  try {
    for (const cell of cells) {
      const k = `${cell.x}/${cell.y}`; if (drawn.has(k)) continue;
      c.toast(`${c.t('working')} ${++done}/${cells.length}`);
      const j = await overpass(boxQuery(cell.bbox), { emptyIsSuspicious: true });
      const els = j.elements || [];
      meta.push({ server: j._meta?.server, base: j._meta?.base, errs: j._meta?.errs, n: els.length });
      if (!els.length) continue;   // an empty answer is not kept: the next press asks again
      await cache.put(`/__osmd/${CELL_Z}/${cell.x}/${cell.y}`, new Response(JSON.stringify({ t: Date.now(), els })));
      draw(k, els); n += els.length;
    }
    c.dlog('osmDataLoad', { cells: done, n, meta: meta.slice(0, 6) });
    c.toast(n ? c.t('odLoaded').replace('{n}', n) : `${c.t('odEmpty')} (${[...new Set(meta.map(m => m.server))].join(', ')})`);
  } catch (e) { c.toast(c.t('odBusy')); c.dlog('osmDataErr', { msg: String(e?.message || e).slice(0, 200) }); }
  busy = false; paintButton();
}
function draw(k, els) {
  drawn.add(k);
  const style = { pane: 'osmData', color: st.color, weight: st.width, opacity: st.opacity, fillOpacity: 0.05, fillColor: st.color };
  for (const e of els) {
    const tags = e.tags || {};
    let l = null;
    if (e.type === 'node') l = L.circleMarker([e.lat, e.lon], { ...style, radius: st.radius, fillOpacity: 0.3 });
    else if (e.type === 'way' && e.geometry?.length > 1) {
      const pts = e.geometry.map(p => [p.lat, p.lon]);
      const closed = pts.length > 3 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1] && !tags.highway && !tags.barrier;
      l = closed ? L.polygon(pts, style) : L.polyline(pts, style);
    }
    if (!l) continue;
    if (!Object.keys(tags).length) { l.options.interactive = false; }
    else l.bindPopup(() => card(e.type, e.id, tags, l.getBounds ? l.getBounds().getCenter() : l.getLatLng()));
    l.addTo(group);
  }
}
/** Card with every tag (as is + Russian captions) — shared by the layer and "What's here?". */
export function tagsTable(tags) {
  const esc = c.esc;
  return `<table class="od-tags">${Object.entries(tags).map(([k, v]) => { const cap = caption(k, v);
    return `<tr><td><span class="od-k">${esc(k)}</span>${cap.key ? `<br><span class="muted small">${esc(cap.key)}</span>` : ''}</td>`
      + `<td>${/^https?:\/\//.test(v) ? `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(v)}</a>` : esc(v)}${cap.val ? `<br><span class="muted small">${esc(cap.val)}</span>` : ''}</td></tr>`; }).join('')}</table>`;
}
function card(type, id, tags, ll) {
  const t = c.t, el = document.createElement('div'); el.className = 'pt-pop od-pop';
  el.innerHTML = `<div><strong>${c.esc(titleOf(tags))}</strong> <span class="muted small">${type} ${id}</span></div>${tagsTable(tags)}`;
  const row = document.createElement('div'); row.className = 'row wrap';
  const a = document.createElement('a'); a.className = 'btn small'; a.target = '_blank'; a.rel = 'noopener'; a.href = `https://www.openstreetmap.org/${type}/${id}`; a.textContent = '🗺 openstreetmap.org'; row.append(a);
  const btn = (txt, fn) => { const b = document.createElement('button'); b.className = 'btn small'; b.textContent = txt; b.onclick = () => { c.map.closePopup(); fn(); }; row.append(b); };
  btn(`ℹ️ ${t('ctxWhat')}`, () => c.whatsHere(ll));
  btn(`📍 ${t('ctxPoint')}`, () => c.openPointDialog({ lat: ll.lat, lng: ll.lng, src: 'map', name: titleOf(tags).slice(0, 40), text: Object.entries(tags).map(([k, v]) => `${k}=${v}`).join('\n').slice(0, 900) }));
  el.append(row);
  c.dlog('osmDataTap', { type, n: Object.keys(tags).length });
  return el;
}
/** b) For "What's here?": tagged OSM objects within 15 m → HTML ('' when none / switched off). */
export async function nearHtml(lat, lng) {
  if (!st.near) return '';
  const k = `/__osmd/near/${lat.toFixed(5)},${lng.toFixed(5)}`, cache = await caches.open(CACHE);
  let els = null; const hit = await cache.match(k);
  if (hit) { const j = await hit.json(); if (Date.now() - j.t < TTL) els = j.els; }
  if (!els) { els = (await overpass(nearQuery(lat, lng))).elements || []; await cache.put(k, new Response(JSON.stringify({ t: Date.now(), els }))); }
  if (!els.length) return '';
  return `<div class="small"><b>🧩 ${c.t('odNear')}</b></div>` + els.map(e => `<details class="od-near"><summary>${c.esc(titleOf(e.tags || {}))} <span class="muted small">${e.type}</span>`
    + ` <a href="https://www.openstreetmap.org/${e.type}/${e.id}" target="_blank" rel="noopener">↗</a></summary>${tagsTable(e.tags || {})}</details>`).join('');
}

// ---------- settings ----------
export function openSettings() {
  $('#od-on').checked = st.on; $('#od-near').checked = st.near; $('#od-color').value = st.color;
  $('#od-width').value = String(st.width); $('#od-opacity').value = String(st.opacity); $('#od-radius').value = String(st.radius);
  $('#dlg-od').classList.remove('hidden');
}
function saveSettings() {
  st.on = $('#od-on').checked; st.near = $('#od-near').checked; st.color = $('#od-color').value || DEFAULTS.color;
  st.width = +$('#od-width').value || DEFAULTS.width; st.opacity = +$('#od-opacity').value || DEFAULTS.opacity; st.radius = +$('#od-radius').value || DEFAULTS.radius;
  save(); group.clearLayers(); drawn.clear(); apply();
  $('#dlg-od').classList.add('hidden'); c.renderLayers?.();
  c.dlog('osmDataSettings', { on: st.on, near: st.near });
}
