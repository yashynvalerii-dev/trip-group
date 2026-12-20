// Red dots on the map next to objects (points, routes, shapes) that have comments not read on this phone yet
// (owner 2026-12-20). Tap on a dot opens the comments; reading them removes the dot.
// Red: the newest unread comment is less than a day old; grey: older (owner 2026-12-20).
export const FRESH_MS = 24 * 3600 * 1000;
/** Dot colour class for the newest unread comment time. Pure, tested in check-cmdots.mjs. */
export const dotClass = (t, now = Date.now()) => now - t < FRESH_MS ? 'cm-dot' : 'cm-dot old';
let c = null, layer = null;
const dots = {};                     // "col/id" → marker

export function init(ctx) { c = ctx; setInterval(render, 10 * 60 * 1000); }   // red turns grey without other changes

/** Where the dot goes: [lat, lng]. Pure, tested in check-cmdots.mjs. */
export function anchorOf(col, o) {
  if (col === 'points') return [o.lat, o.lng];
  if (col === 'routes') { const p = o.pts?.[Math.floor((o.pts.length - 1) / 2)]; return p ? [p.lat, p.lng] : null; }
  if (Array.isArray(o.c)) return o.c;                       // circle, circle marker, icon, text
  try {
    const g = JSON.parse(o.geo), flat = [];
    const walk = a => typeof a[0] === 'number' ? flat.push([a[1], a[0]]) : a.forEach(walk);
    walk(g.coordinates);
    if (!flat.length) return null;
    if (g.type === 'LineString' || g.type === 'MultiLineString') return flat[Math.floor((flat.length - 1) / 2)];
    let s = 90, n = -90, w = 180, e = -180;                  // area: centre of its bounds
    for (const [la, lo] of flat) { s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo); }
    return [(s + n) / 2, (w + e) / 2];
  } catch { return null; }
}

function titleOf(col, o) {
  if (col === 'points') return o.name || o.emoji || '';
  if (col === 'routes') return o.name || '';
  return (o.kind === 'text' ? o.text : o.label?.text) || c.t('shape_' + o.kind);
}

export function render() {
  if (!c?.map) return;
  if (!layer) layer = L.layerGroup().addTo(c.map);
  const want = {};
  const add = (col, o, hidden) => {
    if (!o || hidden || c.folderHides(o)) return;
    const tu = c.comments.newestUnread(col, o.id); if (!tu) return;
    const ll = anchorOf(col, o); if (!ll || !ll.every(Number.isFinite)) return;
    want[col + '/' + o.id] = { col, o, ll, cls: dotClass(tu) };
  };
  for (const p of Object.values(c.points())) add('points', p, false);
  for (const r of c.routes.list()) add('routes', r, c.routes.isHidden(r.id));
  for (const s of c.shapes.list()) add('shapes', s, c.shapes.isHidden(s.id));
  for (const k of Object.keys(dots)) if (!want[k]) { dots[k].remove(); delete dots[k]; }
  for (const [k, { col, o, ll, cls }] of Object.entries(want)) {
    if (dots[k] && dots[k]._tgCls === cls) { dots[k].setLatLng(ll); continue; }
    dots[k]?.remove();
    // Points: top-right corner of the 30 px emoji; other objects: on the anchor itself.
    const off = col === 'points' ? [-6, 20] : [7, 7];
    const m = L.marker(ll, { pmIgnore: true, zIndexOffset: 1000, keyboard: false,
      icon: L.divIcon({ className: 'cm-dot-ic', iconSize: [14, 14], iconAnchor: off, html: `<div class="${cls}"></div>` }) });
    m._tgCls = cls;
    m.on('click', () => c.comments.openFor(col, o.id, titleOf(col, o)));
    dots[k] = m.addTo(layer);
  }
}
export function clear() { for (const k of Object.keys(dots)) { dots[k].remove(); delete dots[k]; } }
