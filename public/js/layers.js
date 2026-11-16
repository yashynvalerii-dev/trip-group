// Base map layers (only sources whose terms allow use in a web app; nothing is pre-cached).
// OSM tiles are requested with CORS so the service worker can keep the tiles a user has viewed (offline fallback).
const OSM_ATTR = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const ESRI_ATTR = 'Tiles © <a href="https://www.esri.com">Esri</a> — Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community';
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';

/** cfg: { cartoKey? } from Firestore config/maps (owner-managed). */
export function layerDefs(cfg = {}) {
  const defs = [
    { id: 'osm', label: 'OpenStreetMap', make: () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: OSM_ATTR, crossOrigin: true }) },
    { id: 'topo', label: 'OpenTopoMap', make: () => L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
      { maxZoom: 17, subdomains: 'abc', attribution: `${OSM_ATTR}, SRTM | © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)` }) },
    { id: 'sat', label: 'Esri', make: () => L.tileLayer(`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 19, maxNativeZoom: 19, attribution: ESRI_ATTR }) },
    { id: 'hybrid', label: 'Esri', make: () => L.layerGroup([
      L.tileLayer(`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 19, attribution: ESRI_ATTR }),
      L.tileLayer(`${ESRI}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 19 }),
      L.tileLayer(`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 19 }),
    ]) },
  ];
  if (cfg.cartoKey && /^[A-Za-z0-9_-]{8,200}$/.test(cfg.cartoKey)) {
    defs.splice(1, 0, { id: 'carto', label: 'CARTO Voyager', make: () => L.tileLayer(
      `https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(cfg.cartoKey)}`,
      { maxZoom: 20, attribution: `${OSM_ATTR}, © <a href="https://carto.com/attributions">CARTO</a>` }) });
  }
  return defs;
}

// ---------- user-defined ("advanced") tile sources: per device, at the user's own risk ----------
/** Bing-style quadkey for {q}. */
export function quadkey(x, y, z) {
  let k = '';
  for (let i = z; i > 0; i--) { let d = 0; const m = 1 << (i - 1); if (x & m) d++; if (y & m) d += 2; k += d; }
  return k;
}
/** Validate a custom source; returns error code or null. */
export function checkCustom(c) {
  if (!c || typeof c.url !== 'string') return 'url';
  if (!/^https:\/\//i.test(c.url)) return 'https';
  if (!/\{z\}|\{q\}/.test(c.url) || !(/\{x\}/.test(c.url) && /\{-?y\}/.test(c.url) || /\{q\}/.test(c.url))) return 'placeholders';
  if (/\{s\}/.test(c.url) && !(c.subdomains || '').trim()) return 'subdomains';
  return null;
}
const subList = s => (s || '').includes(',') ? s.split(',').map(x => x.trim()).filter(Boolean) : (s || '').replace(/\s/g, '');
export function makeCustomLayer(c) {
  const Q = L.TileLayer.extend({
    getTileUrl(coords) {
      return L.TileLayer.prototype.getTileUrl.call(this, coords).replace('{q}', quadkey(coords.x, coords.y, this._getZoomForUrl()));
    },
  });
  const opts = { minZoom: +c.minZoom || 0, maxZoom: 20, maxNativeZoom: +c.maxZoom || 19, attribution: c.attribution || c.name,
    subdomains: subList(c.subdomains) || 'abc', tms: !!c.tms, opacity: c.overlay ? (+c.opacity || 1) : 1 };
  if (c.cache) opts.crossOrigin = true;     // CORS needed so the service worker may keep viewed tiles
  if (c.overlay) opts.zIndex = 5;
  return new Q(c.url, opts);
}
