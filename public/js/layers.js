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
