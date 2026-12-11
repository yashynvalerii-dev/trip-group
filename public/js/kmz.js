// KMZ / KML layers (step 3 of picture maps, owner decision 2026-12-01): GroundOverlay pictures (one picture,
// tiles, LatLonBox with rotation or gx:LatLonQuad), local super-overlays (NetworkLink + Region/Lod, as GDAL
// KMLSUPEROVERLAY / QGIS write them) and vector Placemarks (via @tmcw/togeojson, BSD-2). Everything is read on the
// phone and kept in the device cache, so the layer works offline. Remote (http) links are not followed.

const TOGEOJSON = 'https://unpkg.com/@tmcw/togeojson@5.8.1/dist/togeojson.es.mjs';
export const LIMITS = { rasters: 3000, depth: 25 };

// ---------- pure helpers (tested in check-kmz.mjs) ----------
/** LatLonBox (+ rotation, degrees counter-clockwise) → corners NW, NE, SW, SE as [lat, lng]. */
export function latLonBoxCorners(n, s, e, w, rot = 0) {
  const r6 = x => Math.round(x * 1e6) / 1e6;
  if (!rot) return [[n, w], [n, e], [s, w], [s, e]].map(p => p.map(r6));
  const cy = (n + s) / 2, cx = (e + w) / 2, k = Math.cos(cy * Math.PI / 180);
  const hw = (e - w) / 2 * k, hh = (n - s) / 2, a = rot * Math.PI / 180;
  const at = (dx, dy) => [r6(cy + dx * Math.sin(a) + dy * Math.cos(a)), r6(cx + (dx * Math.cos(a) - dy * Math.sin(a)) / k)];
  return [at(-hw, hh), at(hw, hh), at(-hw, -hh), at(hw, -hh)];
}
/** gx:LatLonQuad "lng,lat lng,lat …" (LL, LR, UR, UL) → corners NW, NE, SW, SE. */
export function quadCorners(text) {
  const p = text.trim().split(/\s+/).map(t => t.split(',').map(Number)).filter(a => a.length >= 2 && a.every(Number.isFinite));
  if (p.length !== 4) return null;
  const [ll, lr, ur, ul] = p.map(([lng, lat]) => [lat, lng]);
  return [ul, ur, ll, lr];
}
export const isAxisAligned = c => c[0][0] === c[1][0] && c[2][0] === c[3][0] && c[0][1] === c[2][1] && c[1][1] === c[3][1];
/** Region Lod: active when the region's size on screen (√(w·h) px) is within [min, max] (max −1 = no limit). */
export const lodActive = (px, lod) => px >= (lod.min ?? 0) && (lod.max == null || lod.max < 0 || px <= lod.max);
/** Path inside the archive: dir + relative href (handles ./ and ../); null for remote links. */
export function resolvePath(dir, href) {
  href = (href || '').trim();
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return null;
  const parts = (href.startsWith('/') ? [] : dir.split('/').filter(Boolean));
  for (const seg of href.split(/[?#]/)[0].split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop(); else parts.push(decodeURIComponent(seg));
  }
  return parts.join('/');
}
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
export const mimeOf = p => MIME[(p.split('.').pop() || '').toLowerCase()] || null;

// ---------- reading a package ----------
const kids = (el, name) => [...el.children].filter(x => x.localName === name);
const kid = (el, name) => kids(el, name)[0] || null;
const txt = (el, name) => kid(el, name)?.textContent.trim() ?? '';
const num = (el, name) => { const v = parseFloat(txt(el, name)); return Number.isFinite(v) ? v : null; };
function regionOf(el) {
  const r = kid(el, 'Region'); if (!r) return null;
  const box = kid(r, 'LatLonAltBox'), lod = kid(r, 'Lod');
  if (!box) return null;
  return { n: num(box, 'north'), s: num(box, 'south'), e: num(box, 'east'), w: num(box, 'west'),
    min: lod ? num(lod, 'minLodPixels') ?? 0 : 0, max: lod ? num(lod, 'maxLodPixels') ?? -1 : -1 };
}
let tj = null;
async function togeojson() { tj ??= import(TOGEOJSON); return tj; }

/**
 * file: File/Blob of .kmz or .kml → { rasters: [{ blob, mime, corners, lods }], features: [GeoJSON], name, skipped }
 * loadZip: async (blob) → JSZip instance (from geofiles.js).
 */
export async function readPackage(file, loadZip) {
  const isZip = /\.kmz$/i.test(file.name || '') || (await file.slice(0, 2).text()) === 'PK';
  let zip = null, rootPath = 'doc.kml', rootText = null;
  if (isZip) {
    zip = await loadZip(file);
    const kmls = Object.keys(zip.files).filter(p => /\.kml$/i.test(p) && !zip.files[p].dir);
    if (!kmls.length) throw new Error('no KML inside the KMZ');
    rootPath = kmls.includes('doc.kml') ? 'doc.kml' : kmls.sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length)[0];
  } else rootText = await file.text();
  const read = async p => (p === rootPath && rootText != null) ? rootText : (zip?.file(p) ? zip.file(p).async('string') : null);
  const out = { rasters: [], features: [], name: '', skipped: 0, remote: 0, icons: new Map() };
  const seen = new Set();
  const { kml } = await togeojson();
  async function walk(path, lods, depth) {
    if (seen.has(path) || depth > LIMITS.depth) return;
    seen.add(path);
    const text = await read(path); if (text == null) { out.skipped++; return; }
    const dom = new DOMParser().parseFromString(text, 'text/xml');
    if (dom.getElementsByTagName('parsererror').length) { out.skipped++; return; }
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    if (!out.name) out.name = dom.querySelector('Document > name, Folder > name')?.textContent.trim() || '';
    for (const go of [...dom.getElementsByTagName('GroundOverlay')]) {
      if (out.rasters.length >= LIMITS.rasters) { out.skipped++; continue; }
      const href = go.getElementsByTagName('Icon')[0]?.getElementsByTagName('href')[0]?.textContent || '';
      const p = resolvePath(dir, href);
      const box = go.getElementsByTagName('LatLonBox')[0];
      const quad = [...go.getElementsByTagName('*')].find(x => x.localName === 'LatLonQuad');
      let corners = null;
      if (box) corners = latLonBoxCorners(num(box, 'north'), num(box, 'south'), num(box, 'east'), num(box, 'west'), num(box, 'rotation') || 0);
      else if (quad) corners = quadCorners(quad.getElementsByTagName('coordinates')[0]?.textContent || '');
      const file = p && zip?.file(p);
      if (!corners || corners.flat().some(v => !Number.isFinite(v)) || !file || !mimeOf(p)) { out.skipped++; continue; }
      const own = regionOf(go);
      out.rasters.push({ path: p, mime: mimeOf(p), corners, lods: own ? [...lods, own] : lods });
    }
    for (const nl of [...dom.getElementsByTagName('NetworkLink')]) {
      const link = kid(nl, 'Link') || kid(nl, 'Url');
      const p = resolvePath(dir, link ? txt(link, 'href') : '');
      if (!p) { out.skipped++; out.remote++; continue; }
      const own = regionOf(nl);
      await walk(p, own ? [...lods, own] : lods, depth + 1);
    }
    // vectors: everything except overlays and links
    for (const x of [...dom.querySelectorAll('GroundOverlay, NetworkLink, ScreenOverlay, PhotoOverlay')]) x.remove();
    try {
      for (const f of kml(dom).features || []) {
        if (!f.geometry) continue;
        // point icons packed in the KMZ (Google My Maps: images/icon-N.png)
        const ip = f.properties?.icon ? resolvePath(dir, f.properties.icon) : null;
        if (ip && zip?.file(ip) && mimeOf(ip)) { f.properties._iconPath = ip; out.icons.set(ip, null); }
        out.features.push(f);
      }
    } catch { out.skipped++; }
  }
  await walk(rootPath, [], 0);
  for (const r of out.rasters) r.blob = await zip.file(r.path).async('blob').then(b => b.slice(0, b.size, r.mime));
  for (const p of out.icons.keys()) out.icons.set(p, await zip.file(p).async('blob').then(b => b.slice(0, b.size, mimeOf(p))));
  return out;
}
export function boundsOf(pkg) {
  const pts = [...pkg.rasters.flatMap(r => r.corners)];
  const walkC = c => (typeof c[0] === 'number' ? pts.push([c[1], c[0]]) : c.forEach(walkC));
  for (const f of pkg.features) { const g = f.geometry; if (g.type === 'GeometryCollection') g.geometries.forEach(x => walkC(x.coordinates)); else walkC(g.coordinates); }
  if (!pts.length) return null;
  const lats = pts.map(p => p[0]), lngs = pts.map(p => p[1]);
  return [[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]];
}

// ---------- display ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
/** togeojson gives a description either as text or as { "@type": "html", value }. */
export const descText = d => (d && typeof d === 'object' ? String(d.value ?? '') : String(d ?? ''));
const URL_RE = /(https?:\/\/[^\s<>"')\]]+)/g;
/** Safe HTML of a KML description: only a few tags, https links / pictures, bare URLs become links. */
export function safeHtml(html) {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const KEEP = new Set(['BR', 'P', 'B', 'STRONG', 'I', 'EM', 'U', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'DIV', 'SPAN', 'A', 'IMG']);
  const out = document.createElement('div');
  const walk = (src, dst) => {
    for (const n of [...src.childNodes]) {
      if (n.nodeType === 3) {   // text: link bare URLs
        let last = 0, t = n.textContent;
        for (const m of t.matchAll(URL_RE)) {
          dst.append(t.slice(last, m.index));
          const a = document.createElement('a'); a.href = m[0]; a.textContent = m[0]; a.target = '_blank'; a.rel = 'noopener noreferrer'; dst.append(a);
          last = m.index + m[0].length;
        }
        dst.append(t.slice(last));
      } else if (n.nodeType === 1) {
        const tag = n.tagName;
        if (!KEEP.has(tag)) { if (!['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT'].includes(tag)) walk(n, dst); continue; }
        if (tag === 'IMG') {
          const src = n.getAttribute('src') || '';
          if (/^https:\/\//i.test(src)) { const im = document.createElement('img'); im.src = src; im.loading = 'lazy'; im.referrerPolicy = 'no-referrer'; im.alt = ''; dst.append(im); }
          continue;
        }
        const el = document.createElement(tag);
        if (tag === 'A') { const h = n.getAttribute('href') || ''; if (/^https?:\/\//i.test(h)) { el.href = h; el.target = '_blank'; el.rel = 'noopener noreferrer'; } }
        walk(n, el); dst.append(el);
      }
    }
  };
  walk(doc.body.firstChild, out);
  return out.innerHTML;
}
function popup(f) {
  const p = f.properties || {}, skip = new Set(['name', 'description', 'styleUrl', 'styleHash', 'styleMapHash', 'stroke', 'stroke-opacity', 'stroke-width',
    'fill', 'fill-opacity', 'icon', 'icon-color', 'icon-opacity', 'icon-scale', 'icon-offset', 'icon-offset-units', 'label-color', 'label-scale',
    'visibility', 'timespan', 'timestamp', 'gx_media_links', '_iconPath']);
  const desc = descText(p.description);
  // My Maps photos: gx_media_links (space-separated URLs), unless the description already shows them
  const media = String(p.gx_media_links || '').split(/\s+/).filter(u => /^https:\/\//i.test(u) && !desc.includes(u));
  const extra = Object.entries(p).filter(([k, v]) => !skip.has(k) && v != null && typeof v !== 'object').slice(0, 20)
    .map(([k, v]) => `<div class="small"><b>${esc(k)}</b>: ${safeHtml(esc(v))}</div>`).join('');
  return `<div class="pt-pop kmz-pop">${p.name ? `<div><strong>${esc(p.name)}</strong></div>` : ''}`
    + media.map(u => `<img src="${esc(u)}" loading="lazy" referrerpolicy="no-referrer" alt="">`).join('')
    + (desc ? `<div class="kmz-desc">${safeHtml(desc)}</div>` : '') + extra + `</div>`;
}
/**
 * A Leaflet layer for one KMZ item. tileUrl(i) → Promise<objectURL> of raster i; vectors: GeoJSON features.
 * Rasters are added only while they intersect the view and their Region/Lod is active (super-overlays).
 */
export function makeLayer(item, { tileUrl, features, icons = {}, opacity = 1, pane = 'imgOver' }) {
  const g = L.layerGroup();
  const shown = new Map();
  let map = null;
  const vec = features?.length ? L.geoJSON({ type: 'FeatureCollection', features }, {
    pmIgnore: true,
    style: f => { const p = f.properties || {}; return { color: p.stroke || '#e53935', weight: p['stroke-width'] ?? 3, opacity: (p['stroke-opacity'] ?? 1) * opacity,
      fillColor: p.fill || p.stroke || '#e53935', fillOpacity: (p['fill-opacity'] ?? 0.25) * opacity }; },
    pointToLayer: (f, ll) => {
      const u = icons[f.properties?._iconPath];
      // The picture sits inside a wrapper: Leaflet positions the wrapper with a CSS transform, and the size slider
      // scales only the picture (scaling the wrapper scaled its position too — icons drifted away, v0.21.1–v0.29.2).
      if (u) return L.marker(ll, { pmIgnore: true, opacity, icon: L.divIcon({ className: 'kmz-ic', iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -12],
        html: `<img class="kmz-img" src="${esc(u)}" alt="">` }) });
      return L.circleMarker(ll, { pmIgnore: true, radius: 6, color: '#fff', weight: 2, fillColor: f.properties?.['icon-color'] || f.properties?.stroke || '#1e88e5', fillOpacity: opacity });
    },
    onEachFeature: (f, l) => l.bindPopup(() => popup(f), { maxWidth: Math.min(360, Math.round(window.innerWidth * 0.8)), minWidth: 180 }),
  }) : null;
  const pxSize = lod => {
    const a = map.latLngToContainerPoint([lod.n, lod.w]), b = map.latLngToContainerPoint([lod.s, lod.e]);
    return Math.sqrt(Math.abs(b.x - a.x) * Math.abs(b.y - a.y));
  };
  async function update() {
    if (!map) return;
    const view = map.getBounds().pad(0.3);
    const want = new Set();
    item.rasters.forEach((r, i) => {
      const b = L.latLngBounds(r.corners);
      if (!view.intersects(b)) return;
      if (r.lods?.length && !r.lods.every(l => lodActive(pxSize(l), l))) return;
      want.add(i);
    });
    for (const [i, l] of shown) if (!want.has(i)) { l.remove(); shown.delete(i); }
    for (const i of want) {
      if (shown.has(i) || shown.size > 400) continue;
      shown.set(i, null);
      const url = await tileUrl(i); if (!url || !shown.has(i) || !map) { shown.delete(i); continue; }
      const r = item.rasters[i];
      const l = isAxisAligned(r.corners)
        ? L.imageOverlay(url, [r.corners[2], r.corners[1]], { opacity, pane, interactive: false, pmIgnore: true })
        : L.distortableImageOverlay(url, { corners: r.corners.map(p => L.latLng(p[0], p[1])), editable: false, suppressToolbar: true, interactive: false, opacity, pane });
      l.addTo(g); shown.set(i, l);
      if (l.getElement && !isAxisAligned(r.corners)) setTimeout(() => l.getElement()?.style.setProperty('opacity', String(opacity), 'important'), 300);
    }
  }
  g.onAdd = function (m) { L.LayerGroup.prototype.onAdd.call(this, m); map = m; vec?.addTo(this); m.on('moveend zoomend', update); update(); };
  g.onRemove = function (m) { m.off('moveend zoomend', update); L.LayerGroup.prototype.onRemove.call(this, m); this.clearLayers(); shown.clear(); map = null; };
  return g;
}
