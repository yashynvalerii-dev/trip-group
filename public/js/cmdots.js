// 💬 badges (objects with comments) and red dots (unread comments) on the map next to objects (points, routes, shapes) that have comments not read on this phone yet
// (owner 2026-12-20). Tap on a dot opens the comments; reading them removes the dot.
// Colour by the age of the newest unread comment (owner 2026-12-20): tiers day / week / month / season / year, each
// switched on by a checkbox with its own colour (only "day" by default); older than every enabled tier → the "older" colour.
const DAY = 24 * 3600 * 1000;
export const TIERS = [['d', 'cmDotDay', DAY], ['w', 'cmDotWeek', 7 * DAY], ['m', 'cmDotMonth', 30 * DAY],
  ['s', 'cmDotSeason', 91 * DAY], ['y', 'cmDotYear', 365 * DAY]];
export const DEFAULT_CFG = { d: { on: true, color: '#e53935' }, w: { on: false, color: '#fb8c00' }, m: { on: false, color: '#fdd835' },
  s: { on: false, color: '#43a047' }, y: { on: false, color: '#1e88e5' }, older: '#9e9e9e' };
const okColor = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
/** Settings merged over the defaults, bad values dropped. Pure. */
export function normCfg(x) {
  const o = { older: okColor(x?.older) ? x.older : DEFAULT_CFG.older };
  for (const [k] of TIERS) o[k] = { on: typeof x?.[k]?.on === 'boolean' ? x[k].on : DEFAULT_CFG[k].on, color: okColor(x?.[k]?.color) ? x[k].color : DEFAULT_CFG[k].color };
  return o;
}
/** Colour for the newest unread comment time. Pure, tested in check-cmdots.mjs. */
export function dotColor(t, cfg, now = Date.now()) {
  const c0 = normCfg(cfg), age = now - t;
  for (const [k, , ms] of TIERS) if (c0[k].on && age < ms) return c0[k].color;
  return c0.older;
}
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
    const n = c.comments.list(col, o.id).length; if (!n) return;
    const ll = anchorOf(col, o); if (!ll || !ll.every(Number.isFinite)) return;
    // 💬 badge with the count on every object that has comments, read or not (owner 2026-12-21)
    want['b:' + col + '/' + o.id] = { col, o, ll, cls: 'b' + n, n };
    const tu = c.comments.newestUnread(col, o.id);
    if (tu) want[col + '/' + o.id] = { col, o, ll, cls: dotColor(tu, c.settings.cmDots) };
  };
  for (const p of Object.values(c.points())) add('points', p, false);
  for (const r of c.routes.list()) add('routes', r, c.routes.isHidden(r.id));
  for (const s of c.shapes.list()) add('shapes', s, c.shapes.isHidden(s.id));
  for (const k of Object.keys(dots)) if (!want[k]) { dots[k].remove(); delete dots[k]; }
  for (const [k, { col, o, ll, cls, n }] of Object.entries(want)) {
    if (dots[k] && dots[k]._tgCls === cls) { dots[k].setLatLng(ll); continue; }
    dots[k]?.remove();
    let icon;
    if (n) {
      // badge: bottom-left of a point's emoji; under the anchor of other objects
      const w = n > 9 ? 38 : 30;
      icon = L.divIcon({ className: 'cm-dot-ic', iconSize: [w, 18], iconAnchor: col === 'points' ? [w + 4, -6] : [w / 2, -9],
        html: `<div class="cm-bdg">💬<b>${n > 99 ? '99+' : n}</b></div>` });
    } else {
      // Points: top-right corner of the 30 px emoji; other objects: on the anchor itself.
      icon = L.divIcon({ className: 'cm-dot-ic', iconSize: [14, 14], iconAnchor: col === 'points' ? [-6, 20] : [7, 7], html: `<div class="cm-dot" style="--dot:${cls}"></div>` });
    }
    const m = L.marker(ll, { pmIgnore: true, zIndexOffset: n ? 900 : 1000, keyboard: false, icon });
    m._tgCls = cls;
    m.on('click', () => c.comments.openFor(col, o.id, titleOf(col, o)));
    dots[k] = m.addTo(layer);
  }
}
export function clear() { for (const k of Object.keys(dots)) { dots[k].remove(); delete dots[k]; } }

/** Settings block: one row per tier (checkbox + colour), plus the colour for older comments. */
export function paintSettings(box, { t, esc, settings, save }) {
  const cfg = normCfg(settings.cmDots);
  box.innerHTML = '';
  const row = (k, label, on) => {
    const r = document.createElement('label'); r.className = 'check';
    r.innerHTML = (on === null ? '<input type="checkbox" checked disabled style="visibility:hidden">' : `<input type="checkbox" ${on ? 'checked' : ''}>`)
      + `<span class="grow">${esc(t(label))}</span><input type="color" class="cmdot-col" value="${k === 'older' ? cfg.older : cfg[k].color}">`;
    const [chk, col] = [r.querySelector('input[type=checkbox]'), r.querySelector('input[type=color]')];
    const apply = () => {
      if (k === 'older') cfg.older = col.value; else { cfg[k].on = chk.checked; cfg[k].color = col.value; }
      settings.cmDots = cfg; save(); render();
    };
    chk.onchange = apply; col.onchange = apply;
    box.append(r);
  };
  for (const [k, label] of TIERS) row(k, label, cfg[k].on);
  row('older', 'cmDotOlder', null);
}
