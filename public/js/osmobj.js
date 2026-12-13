// "OSM objects" overlay (owner decisions 2026-12-13): OpenFreeMap vector tiles (OpenMapTiles schema, © OpenStreetMap)
// drawn by MapLibre GL inside Leaflet through the official @maplibre/maplibre-gl-leaflet binding — the way OpenFreeMap
// documents for Leaflet. Tap an object → it is highlighted and a card shows its name and kind; "More" opens What's here.
// Objects are found in the tiles already on the phone (MapLibre queryRenderedFeatures), no extra requests.
// Off by default, from zoom 15; invisible until tapped (or outlines with own style); categories chosen in settings.
import { kindName } from './whatshere.js';

const GL_JS = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js';
const GL_CSS = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css';
const BRIDGE_JS = 'https://unpkg.com/@maplibre/maplibre-gl-leaflet@0.1.3/leaflet-maplibre-gl.js';
const SOURCE = 'https://tiles.openfreemap.org/planet';
const KEY = 'tg.osmObj', MIN_ZOOM = 15;
const ATTR = '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

// Categories → OpenMapTiles source layers; order = which wins when several lie under the finger.
export const CATS = {
  poi: { emoji: '📍', layers: [{ src: 'poi', type: 'circle' }] },
  building: { emoji: '🏠', layers: [{ src: 'building', type: 'fill' }] },
  road: { emoji: '🛣', layers: [{ src: 'transportation', type: 'line' }] },
  water: { emoji: '💧', layers: [{ src: 'water', type: 'fill' }, { src: 'waterway', type: 'line' }] },
  landuse: { emoji: '🏘', layers: [{ src: 'landuse', type: 'fill' }, { src: 'park', type: 'fill' }] },
  landcover: { emoji: '🌲', layers: [{ src: 'landcover', type: 'fill' }] },
};
export const DEFAULTS = { on: false, cats: Object.keys(CATS), outlines: false, color: '#6a1b9a', width: 1.5, opacity: 0.6 };

// OpenMapTiles classes that the shared Nominatim names do not cover.
const OMT = {
  ru: { motorway: 'Автомагистраль', trunk: 'Магистраль', primary: 'Главная дорога', secondary: 'Дорога', tertiary: 'Дорога', minor: 'Улица',
    service: 'Проезд', track: 'Грунтовая дорога', path: 'Тропа', rail: 'Железная дорога', transit: 'Трамвай / метро', ferry: 'Паром',
    bridge: 'Мост', pier: 'Пирс', ocean: 'Море', river: 'Река', stream: 'Ручей', canal: 'Канал', ditch: 'Канава', drain: 'Сток',
    farmland: 'Поле', grass: 'Трава', wood: 'Лес', sand: 'Песок', rock: 'Скалы', ice: 'Лёд', retail: 'Торговая зона', commercial: 'Деловая зона',
    garages: 'Гаражи', railway: 'Железнодорожная зона', military: 'Военная зона', quarry: 'Карьер', allotments: 'Огороды', playground: 'Детская площадка',
    pitch: 'Спортплощадка', stadium: 'Стадион', zoo: 'Зоопарк', theme_park: 'Парк развлечений', protected_area: 'Охраняемая территория', national_park: 'Нацпарк' },
};

/** Pure: kind of an OpenMapTiles feature in words. */
export function kindOf(f, lang) {
  const p = f?.properties || {}, src = f?.sourceLayer || f?.['source-layer'] || '';
  if (src === 'building') return lang === 'ru' ? 'Здание' : 'Building';
  const key = p.subclass && p.subclass !== p.class ? p.subclass : p.class;
  return (OMT[lang] || {})[key] || (OMT[lang] || {})[p.class] || kindName({ type: key || src, cat: '' }, lang) || src;
}
/** Pure: of the features under the finger, the one of the first category in CATS order (the list is from MapLibre). */
export function pick(features, cats) {
  const order = Object.keys(CATS).filter(k => cats.includes(k));
  for (const k of order) {
    const srcs = CATS[k].layers.map(l => l.src);
    const f = features.find(x => srcs.includes(x.sourceLayer));
    if (f) return f;
  }
  return null;
}
/** Pure: MapLibre style for the chosen categories (invisible but tappable, or outlines). */
export function buildStyle(st) {
  const vis = st.outlines ? st.opacity : 0, w = st.width, col = st.color;
  const layers = [];
  for (const k of Object.keys(CATS)) {
    if (!st.cats.includes(k)) continue;
    for (const l of CATS[k].layers) {
      const id = `${k}-${l.src}`;
      if (l.type === 'fill') {
        layers.push({ id, type: 'fill', source: 'omt', 'source-layer': l.src, paint: { 'fill-color': col, 'fill-opacity': 0 } });   // tappable area
        layers.push({ id: `${id}-o`, type: 'line', source: 'omt', 'source-layer': l.src, paint: { 'line-color': col, 'line-width': w, 'line-opacity': vis } });
      } else if (l.type === 'line') layers.push({ id, type: 'line', source: 'omt', 'source-layer': l.src, paint: { 'line-color': col, 'line-width': Math.max(w, 1), 'line-opacity': vis } });
      else layers.push({ id, type: 'circle', source: 'omt', 'source-layer': l.src, paint: { 'circle-color': col, 'circle-radius': 4 + w, 'circle-opacity': vis, 'circle-stroke-width': 0 } });
    }
  }
  return { version: 8, sources: { omt: { type: 'vector', url: SOURCE, attribution: ATTR } }, layers };
}

let c = null, st = { ...DEFAULTS }, gl = null, loading = null, hl = null;
const $ = s => document.querySelector(s);
function load() { try { st = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { st = { ...DEFAULTS }; } }
function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} }
const script = src => new Promise((ok, bad) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => bad(new Error('load ' + src)); document.head.append(s); });
async function libs() {
  if (window.maplibregl && L.maplibreGL) return;
  loading ??= (async () => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = GL_CSS; document.head.append(css);
    if (!window.maplibregl) await script(GL_JS);
    if (!L.maplibreGL) await script(BRIDGE_JS);
  })();
  return loading;
}

export function init(ctx) {
  c = ctx; load();
  if (!c.map.getPane('osmObj')) { const p = c.map.createPane('osmObj'); p.style.zIndex = 350; }   // above the base map, under drawings and markers
  c.map.on('zoomend', apply);
  c.map.on('click', onClick);
  $('#oo-save').onclick = saveSettings;
  apply();
}
export const isOn = () => st.on;
export function setOn(on) { st.on = on; save(); apply(); c.dlog('osmObj', { on }); }

async function apply() {
  if (!c?.map) return;
  const want = st.on && c.map.getZoom() >= MIN_ZOOM;
  if (!want) { if (gl && c.map.hasLayer(gl)) gl.remove(); clearHl(); return; }
  try { await libs(); } catch (e) { c.toast(c.t('ooLoadErr')); c.dlog('osmObjErr', { msg: String(e?.message || e).slice(0, 120) }); return; }
  if (!gl) gl = L.maplibreGL({ style: buildStyle(st), pane: 'osmObj', interactive: false, attribution: ATTR });
  // the binding builds a fresh MapLibre map from options.style each time the layer is added (e.g. after zooming out
  // below 15 and back), so the current style must be there, not the one from the first start
  if (!c.map.hasLayer(gl) && st.on && c.map.getZoom() >= MIN_ZOOM) { gl.options.style = buildStyle(st); gl.addTo(c.map); }
}
function restyle() { if (!gl) return; gl.options.style = buildStyle(st); if (c.map.hasLayer(gl)) { try { gl.getMaplibreMap().setStyle(gl.options.style); } catch {} } }

function clearHl() { hl?.remove(); hl = null; }
function onClick(e) {
  if (!gl || !c.map.hasLayer(gl) || c.isBusy?.()) return;
  if (e.originalEvent?.target?.closest?.('.leaflet-interactive, .leaflet-marker-icon')) return;   // a tap on our own points / shapes
  const m = gl.getMaplibreMap?.(); if (!m) return;
  const p = m.project([e.latlng.lng, e.latlng.lat]), r = 10;   // a finger is wider than a line
  const ids = m.getStyle().layers.map(l => l.id).filter(id => !id.endsWith('-o'));
  let feats = [];
  try { feats = m.queryRenderedFeatures([[p.x - r, p.y - r], [p.x + r, p.y + r]], { layers: ids }); } catch {}
  const f = pick(feats, st.cats);
  clearHl();
  if (!f) return;
  const lang = c.lang() === 'ru' ? 'ru' : 'en', name = f.properties?.name || '', kind = kindOf(f, lang);
  hl = L.geoJSON({ type: 'Feature', geometry: f.geometry, properties: {} }, { pane: 'osmObj', interactive: false,
    style: { color: '#ff6d00', weight: 4, opacity: 0.95, fillColor: '#ff6d00', fillOpacity: 0.15 },
    pointToLayer: (_, ll) => L.circleMarker(ll, { radius: 10, color: '#ff6d00', weight: 3, fillOpacity: 0.2 }) }).addTo(c.map);
  const extra = [];
  if (f.properties?.render_height) extra.push(`${c.t('ooHeight')} ≈ ${Math.round(f.properties.render_height)} m`);
  if (f.properties?.ele) extra.push(`⛰ ${Math.round(f.properties.ele)} m`);
  const el = document.createElement('div'); el.className = 'pt-pop';
  el.innerHTML = `<div><strong>${c.esc(name || kind)}</strong>${name ? ` <span class="muted small">· ${c.esc(kind)}</span>` : ''}</div>`
    + (extra.length ? `<div class="small">${c.esc(extra.join(' · '))}</div>` : '') + `<div class="muted small">© OpenStreetMap</div>`;
  const row = document.createElement('div'); row.className = 'row wrap';
  const btn = (txt, fn, cls = 'btn small') => { const b = document.createElement('button'); b.className = cls; b.textContent = txt; b.onclick = () => { c.map.closePopup(); fn(); }; row.append(b); };
  btn(`ℹ️ ${c.t('ooMore')}`, () => c.whatsHere(e.latlng));
  btn(`📍 ${c.t('ctxPoint')}`, () => c.openPointDialog({ lat: e.latlng.lat, lng: e.latlng.lng, src: 'map', name: name.slice(0, 40), text: kind }), 'btn small primary');
  btn(`🏠 ${c.t('address')}`, () => c.copyAddress(e.latlng.lat, e.latlng.lng));
  el.append(row);
  L.popup({ autoPanPadding: [20, 60] }).setLatLng(e.latlng).setContent(el).openOn(c.map).on('remove', clearHl);
  c.dlog('osmObjTap', { cat: Object.keys(CATS).find(k => CATS[k].layers.some(l => l.src === f.sourceLayer)) || null, named: !!name });
}

// ---------- settings ----------
export function openSettings() {
  const box = $('#oo-cats'); box.innerHTML = '';
  for (const [k, v] of Object.entries(CATS)) {
    const l = document.createElement('label'); l.className = 'check';
    l.innerHTML = `<input type="checkbox" value="${k}" ${st.cats.includes(k) ? 'checked' : ''}> <span>${v.emoji} ${c.t('oo_' + k)}</span>`;
    box.append(l);
  }
  $('#oo-outlines').checked = st.outlines; $('#oo-color').value = st.color; $('#oo-width').value = String(st.width); $('#oo-opacity').value = String(st.opacity);
  $('#dlg-oo').classList.remove('hidden');
}
function saveSettings() {
  st.cats = [...document.querySelectorAll('#oo-cats input:checked')].map(i => i.value);
  st.outlines = $('#oo-outlines').checked; st.color = $('#oo-color').value || DEFAULTS.color;
  st.width = +$('#oo-width').value || DEFAULTS.width; st.opacity = +$('#oo-opacity').value || DEFAULTS.opacity;
  save(); restyle(); clearHl();
  $('#dlg-oo').classList.add('hidden');
  c.dlog('osmObjSettings', { cats: st.cats.length, outlines: st.outlines });
}
