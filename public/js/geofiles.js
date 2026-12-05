// KML / KMZ / GPX export and import for points. Pure string functions (tested in check-geofiles.mjs);
// KMZ zip work uses JSZip, loaded on demand from a CDN.
export const IMPORT_LIMIT = 300;

const xmlEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const iso = ms => new Date(ms).toISOString();
const fmt = ms => { const d = new Date(ms); const p = n => String(n).padStart(2, '0'); return `${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`; };

/** Name of a point: its own name, or "nick · 16.11 13:51" when it has none (owner decision 2026-11-17). */
export function pointLabel(p) { return p.name || `${p.authorName} · ${fmt(p.t)}`; }
export function pointTitle(p) { return `${p.emoji} ${pointLabel(p)}`; }

/** photoHref(mediaId) → path inside KMZ, or null for plain KML. */
export function pointMark(p, photoHref = null) {
  {
    let desc = xmlEsc(p.text || '');
    if (photoHref && p.media?.length) {
      const imgs = p.media.map(m => `<img src="${photoHref(m.id)}" width="400"/>`).join('<br/>');
      const html = xmlEsc(p.text || '').replace(/\n/g, '<br/>');
      desc = `<![CDATA[${html}${p.text ? '<br/>' : ''}${imgs}]]>`;
    }
    return `<Placemark><name>${xmlEsc(pointTitle(p))}</name><description>${desc}</description>`
      + `<TimeStamp><when>${iso(p.t)}</when></TimeStamp><Point><coordinates>${p.lng},${p.lat},0</coordinates></Point></Placemark>`;
  }
}
export function toKml(points, { name = 'Trip Group', photoHref = null } = {}) {
  const marks = points.map(p => pointMark(p, photoHref)).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xmlEsc(name)}</name>\n${marks}\n</Document></kml>\n`;
}

export function toGpx(points, { name = 'Trip Group' } = {}) {
  const wpts = points.map(p => `<wpt lat="${p.lat}" lon="${p.lng}"><time>${iso(p.t)}</time><name>${xmlEsc(pointTitle(p))}</name>`
    + (p.text ? `<desc>${xmlEsc(p.text)}</desc>` : '') + `</wpt>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Trip Group" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>${xmlEsc(name)}</name></metadata>\n${wpts}\n</gpx>\n`;
}

// ---------- import ----------
const unXml = s => String(s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
const tag = (block, name) => { const m = block.match(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'i')); return m ? unXml(m[1]).trim() : ''; };
// Only well-known HTML tags are removed, so plain text like "<у реки>" survives.
const stripHtml = s => s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?(?:p|div)\b[^>]*>/gi, '\n').replace(/<img\b[^>]*>/gi, '')
  .replace(/<\/?(?:a|b|i|u|em|strong|span|font|small|h[1-6]|ul|ol|li|table|tr|td|th|tbody)\b[^>]*>/gi, '')
  .replace(/&nbsp;/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const imgSrcs = s => [...s.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map(m => m[1]);
const time = s => { const t = Date.parse(s); return Number.isFinite(t) ? t : null; };
const okLatLng = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/** → [{ lat, lng, name, desc, t|null, images: [src…] }] — only point placemarks / waypoints. */
export function parseKml(text) {
  const out = [], paths = folderPaths(text);
  for (const m of text.matchAll(/<(?:\w+:)?Placemark\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Placemark>/gi)) {
    const b = m[1];
    const pt = b.match(/<(?:\w+:)?Point\b[^>]*>[\s\S]*?<(?:\w+:)?coordinates>\s*([^<]+?)\s*<\/(?:\w+:)?coordinates>/i);
    if (!pt) continue;
    const [lng, lat] = pt[1].trim().split(/[\s,]+/).map(Number);
    if (!okLatLng(lat, lng)) continue;
    const rawDesc = tag(b, 'description');
    out.push({ lat, lng, name: tag(b, 'name'), desc: stripHtml(rawDesc), images: imgSrcs(rawDesc), t: time(tag(b, 'when')), path: paths.get(m.index) || [] });
  }
  return out;
}
export function parseGpx(text) {
  const out = [];
  for (const m of text.matchAll(/<(?:\w+:)?wpt\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?wpt>/gi)) {
    const lat = Number((m[1].match(/\blat\s*=\s*["']([^"']+)/) || [])[1]);
    const lng = Number((m[1].match(/\blon\s*=\s*["']([^"']+)/) || [])[1]);
    if (!okLatLng(lat, lng)) continue;
    out.push({ lat, lng, name: tag(m[2], 'name'), desc: stripHtml(tag(m[2], 'desc') || tag(m[2], 'cmt')), images: [], t: time(tag(m[2], 'time')) });
  }
  return out;
}

/** Imported point → { name, text }: a name up to 40 chars becomes the point's name; a longer one stays in the text. */
export function importFields(item) {
  const n = (item.name || '').trim();
  if (n && n.length <= 40) return { name: n, text: (item.desc || '').slice(0, 500) };
  return { name: '', text: [n, item.desc].filter(Boolean).join('\n').slice(0, 500) };
}

// ---------- KMZ (zip) ----------
let jszip = null;
export function loadJSZip() {
  if (globalThis.JSZip) return Promise.resolve(globalThis.JSZip);
  if (!jszip) jszip = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';
    s.onload = () => res(globalThis.JSZip); s.onerror = () => { jszip = null; rej(new Error('JSZip load failed')); };
    document.head.append(s);
  });
  return jszip;
}
/** files: { 'doc.kml': string, 'files/x.jpg': Uint8Array } → Blob */
export async function makeZip(files) {
  const Z = await loadJSZip(); const z = new Z();
  for (const [n, d] of Object.entries(files)) z.file(n, d);
  return z.generateAsync({ type: 'blob', mimeType: 'application/vnd.google-earth.kmz' });
}
/** → { kml: string, file(path) → Promise<Blob|null> } */
export async function readKmz(blob) {
  const Z = await loadJSZip(); const z = await Z.loadAsync(blob);
  const kmlName = Object.keys(z.files).find(n => /(^|\/)doc\.kml$/i.test(n)) || Object.keys(z.files).find(n => /\.kml$/i.test(n));
  if (!kmlName) throw new Error('no KML in KMZ');
  const base = kmlName.includes('/') ? kmlName.slice(0, kmlName.lastIndexOf('/') + 1) : '';
  return {
    kml: await z.file(kmlName).async('string'),
    async file(src) {
      const clean = decodeURIComponent(src.replace(/^\.\//, ''));
      const f = z.file(base + clean) || z.file(clean);
      return f ? f.async('blob') : null;
    },
  };
}

// ---------- routes (drawn) and recorded tracks ----------
// ---------- shapes → KML ----------
const kmlColor = (hex, a = 1) => { const h = /^#[0-9a-f]{6}$/i.test(hex || '') ? hex.slice(1) : 'e53935';
  return Math.round(a * 255).toString(16).padStart(2, '0') + h.slice(4, 6) + h.slice(2, 4) + h.slice(0, 2); };
const kc = c => c.map(([lng, lat]) => `${lng},${lat}`).join(' ');
const kmlPoly = rings => `<Polygon><outerBoundaryIs><LinearRing><coordinates>${kc(rings[0])}</coordinates></LinearRing></outerBoundaryIs>`
  + rings.slice(1).map(r => `<innerBoundaryIs><LinearRing><coordinates>${kc(r)}</coordinates></LinearRing></innerBoundaryIs>`).join('') + `</Polygon>`;
/** Circle as a 64-gon ([lng, lat] ring). */
export function circleRing(lat, lng, r, n = 64) {
  const R = 6371008.8, d = r / R, φ1 = lat * Math.PI / 180, λ1 = lng * Math.PI / 180, out = [];
  for (let i = 0; i <= n; i++) {
    const b = 2 * Math.PI * i / n;
    const φ2 = Math.asin(Math.sin(φ1) * Math.cos(d) + Math.cos(φ1) * Math.sin(d) * Math.cos(b));
    const λ2 = λ1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(φ1), Math.cos(d) - Math.sin(φ1) * Math.sin(φ2));
    out.push([Math.round(λ2 * 180 / Math.PI * 1e6) / 1e6, Math.round(φ2 * 180 / Math.PI * 1e6) / 1e6]);
  }
  return out;
}
function shapeGeom(s) {
  if (s.c && ['text', 'marker', 'cmarker'].includes(s.kind)) return `<Point><coordinates>${s.c[1]},${s.c[0]}</coordinates></Point>`;
  if (s.kind === 'circle') return kmlPoly([circleRing(s.c[0], s.c[1], s.r)]);
  const g = JSON.parse(s.geo);
  if (g.type === 'LineString') return `<LineString><tessellate>1</tessellate><coordinates>${kc(g.coordinates)}</coordinates></LineString>`;
  if (g.type === 'MultiLineString') return `<MultiGeometry>${g.coordinates.map(l => `<LineString><tessellate>1</tessellate><coordinates>${kc(l)}</coordinates></LineString>`).join('')}</MultiGeometry>`;
  if (g.type === 'Polygon') return kmlPoly(g.coordinates);
  if (g.type === 'MultiPolygon') return `<MultiGeometry>${g.coordinates.map(kmlPoly).join('')}</MultiGeometry>`;
  return '';
}
/** names(s) → { name, desc } supplied by the caller (labels, sizes, author/time are app-side). */
export function shapeMark(s, names = x => ({ name: x.kind, desc: '' })) {
  {
    let geom; try { geom = shapeGeom(s); } catch { geom = ''; }
    if (!geom) return '';
    const st = s.style || {}, n = names(s);
    const style = `<Style><LineStyle><color>${kmlColor(st.color)}</color><width>${st.weight || 4}</width></LineStyle>`
      + `<PolyStyle><color>${kmlColor(st.color, st.fill ?? 0.2)}</color>${(st.fill ?? 0.2) ? '' : '<fill>0</fill>'}</PolyStyle></Style>`;
    return `<Placemark><name>${xmlEsc(n.name)}</name><description>${xmlEsc(n.desc)}</description>${style}${geom}</Placemark>`;
  }
}
export function shapesToKml(shapes, { name = 'Trip Group', names = s => ({ name: s.kind, desc: '' }) } = {}) {
  const marks = shapes.map(s => shapeMark(s, names)).filter(Boolean).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xmlEsc(name)}</name>\n${marks}\n</Document></kml>\n`;
}

const routeName = r => r.name || (r.kind === 'rec' ? 'Track' : 'Route');

const lineColor = c => { const m = /^#?([0-9a-f]{6})$/i.exec(c || ''); if (!m) return 'ff1e88e5'; const h = m[1]; return `ff${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`; };
export const routeMark = r => `<Placemark><name>${xmlEsc(routeName(r))}</name><description>${xmlEsc(`${r.authorName} · ${fmt(r.t)}${r.note ? `\n${r.note}` : ''}`)}</description>`
    + `<Style><LineStyle><color>${lineColor(r.color)}</color><width>4</width></LineStyle></Style>`
    + `<LineString><tessellate>1</tessellate><coordinates>${r.pts.map(p => `${p.lng},${p.lat},${Number.isFinite(p.alt) ? p.alt : 0}`).join(' ')}</coordinates></LineString></Placemark>`;
export function routesToKml(routes, { name = 'Trip Group' } = {}) {
  const marks = routes.map(routeMark).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xmlEsc(name)}</name>\n${marks}\n</Document></kml>\n`;
}

/** A folder tree → one KML: node { name, points, routes, shapes, children: [node…] } (opts as in toKml / shapesToKml). */
export function treeToKml(node, { photoHref = null, names } = {}) {
  const body = n => [...(n.points || []).map(p => pointMark(p, photoHref)), ...(n.routes || []).map(routeMark),
    ...(n.shapes || []).map(s => shapeMark(s, names)).filter(Boolean),
    ...(n.children || []).map(ch => `<Folder><name>${xmlEsc(ch.name)}</name>\n${body(ch)}\n</Folder>`)].join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xmlEsc(node.name)}</name>\n${body(node)}\n</Document></kml>\n`;
}
/** Points and routes in one GPX (GPX has no folders and no areas). */
export function pointsRoutesGpx(points, routes, { name = 'Trip Group' } = {}) {
  const a = toGpx(points, { name }), b = routesToGpx(routes, { name });
  const inner = x => x.replace(/^[\s\S]*?<\/metadata>\n?/, '').replace(/\n?<\/gpx>\s*$/, '');
  return a.replace(/\n?<\/gpx>\s*$/, '') + '\n' + inner(b) + '\n</gpx>\n';
}

/** Folder path (names of the enclosing <Folder>s, outermost first) of every <Placemark>, keyed by its index in the text. */
export function folderPaths(text) {
  const out = new Map(), stack = [];
  const re = /<(\/?)(?:\w+:)?(Folder|Placemark)\b[^>]*>/gi;
  let m;
  while ((m = re.exec(text))) {
    if (m[2].toLowerCase() === 'placemark') { if (!m[1]) out.set(m.index, stack.filter(Boolean)); continue; }
    if (m[1]) { stack.pop(); continue; }
    // the folder's own <name> comes before its first child folder or placemark
    const rest = text.slice(re.lastIndex, re.lastIndex + 4000);
    const stop = rest.search(/<(?:\w+:)?(?:Folder|Placemark)\b/i);
    const nm = (stop < 0 ? rest : rest.slice(0, stop)).match(/<(?:\w+:)?name\b[^>]*>([\s\S]*?)<\/(?:\w+:)?name>/i);
    stack.push(nm ? unXml(nm[1]).trim() : '');
  }
  return out;
}

export function routesToGpx(routes, { name = 'Trip Group' } = {}) {
  const pt = (tagName, p) => `<${tagName} lat="${p.lat}" lon="${p.lng}">${Number.isFinite(p.alt) ? `<ele>${p.alt}</ele>` : ''}${p.t ? `<time>${iso(p.t)}</time>` : ''}</${tagName}>`;
  const body = routes.map(r => r.kind === 'rec'
    ? `<trk><name>${xmlEsc(routeName(r))}</name><trkseg>${r.pts.map(p => pt('trkpt', p)).join('')}</trkseg></trk>`
    : `<rte><name>${xmlEsc(routeName(r))}</name>${r.pts.map(p => pt('rtept', p)).join('')}</rte>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Trip Group" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>${xmlEsc(name)}</name></metadata>\n${body}\n</gpx>\n`;
}

const attrNum = (attrs, n) => Number((attrs.match(new RegExp(`\\b${n}\\s*=\\s*["']([^"']+)`)) || [])[1]);

/** Lines from KML (LineString) or GPX (trk, rte) → [{ name, kind: 'rec'|'drawn', pts: [{lat,lng,alt?,t?}] }] */
export function parseLines(text) {
  const out = [];
  if (/<(?:\w+:)?gpx\b/i.test(text)) {
    for (const m of text.matchAll(/<(?:\w+:)?trk\b[^>]*>([\s\S]*?)<\/(?:\w+:)?trk>/gi)) {
      const pts = [...m[1].matchAll(/<(?:\w+:)?trkpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?trkpt>)/gi)].map(x => {
        const p = { lat: attrNum(x[1], 'lat'), lng: attrNum(x[1], 'lon') };
        const ele = Number(tag(x[2] || '', 'ele')); if (x[2] && Number.isFinite(ele) && tag(x[2], 'ele') !== '') p.alt = ele;
        const tm = time(tag(x[2] || '', 'time')); if (tm) p.t = tm;
        return p;
      }).filter(p => okLatLng(p.lat, p.lng));
      if (pts.length >= 2) out.push({ name: tag(m[1].replace(/<(?:\w+:)?trkseg[\s\S]*$/i, ''), 'name'), kind: 'rec', pts });
    }
    for (const m of text.matchAll(/<(?:\w+:)?rte\b[^>]*>([\s\S]*?)<\/(?:\w+:)?rte>/gi)) {
      const pts = [...m[1].matchAll(/<(?:\w+:)?rtept\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?rtept>)/gi)]
        .map(x => ({ lat: attrNum(x[1], 'lat'), lng: attrNum(x[1], 'lon') })).filter(p => okLatLng(p.lat, p.lng));
      if (pts.length >= 2) out.push({ name: tag(m[1].replace(/<(?:\w+:)?rtept[\s\S]*$/i, ''), 'name'), kind: 'drawn', pts });
    }
  } else {
    const paths = folderPaths(text);
    for (const m of text.matchAll(/<(?:\w+:)?Placemark\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Placemark>/gi)) {
      const ls = m[1].match(/<(?:\w+:)?LineString\b[^>]*>[\s\S]*?<(?:\w+:)?coordinates>\s*([\s\S]+?)\s*<\/(?:\w+:)?coordinates>/i);
      if (!ls) continue;
      const pts = ls[1].trim().split(/\s+/).map(tok => { const [lng, lat, alt] = tok.split(',').map(Number); const p = { lat, lng }; if (Number.isFinite(alt) && alt !== 0) p.alt = alt; return p; })
        .filter(p => okLatLng(p.lat, p.lng));
      if (pts.length >= 2) out.push({ name: tag(m[1], 'name'), kind: pts.length <= 100 ? 'drawn' : 'rec', pts, path: paths.get(m.index) || [] });
    }
  }
  return out;
}
