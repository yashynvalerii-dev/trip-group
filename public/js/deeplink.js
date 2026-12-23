// Links to an object on the map (owner 2026-12-23): ?g=<group code>&o=<col>:<id>. Shared with the phone's own share sheet
// (Web Share API), copied when it is missing. Opening the link: the usual invitation path into the group, then the map
// flies to the object, a ring pulses around it for a few seconds and its card opens.
const COLS = ['points', 'shapes', 'routes'];
const WAIT_MS = 10000;   // how long to wait for the group's data before saying "not found"

/** Link for an object. Pure. */
export function linkFor(origin, code, col, id) { return `${origin}/?g=${encodeURIComponent(code)}&o=${col}:${encodeURIComponent(id)}`; }
/** Object reference from a link's query string, or null. Pure. */
export function parseObj(search) {
  const o = new URLSearchParams(search).get('o') || '';
  const m = /^(points|shapes|routes):([\w-]{1,40})$/.exec(o);
  return m ? { col: m[1], id: m[2] } : null;
}

let c = null, pending = null, waitT = 0;
export function init(ctx) {
  c = ctx;
  pending = parseObj(location.search);
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-share]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const [col, id] = b.dataset.share.split(':'); share(col, id, b.dataset.title || '');
  }, true);   // capture: Leaflet popups stop click bubbling
}
export const button = (col, id, title = '') =>
  `<button class="btn small" data-share="${col}:${c.esc(id)}" data-title="${c.esc(title)}">🔗 ${c.t('share')}</button>`;

async function share(col, id, title) {
  const url = linkFor(location.origin, c.group().id, col, id);
  c.dlog('share', { col });
  const data = { title: 'Trip Group', text: title ? `${title}\n` : '', url };
  if (navigator.share) { try { await navigator.share(data); return; } catch (e) { if (e?.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); c.toast(c.t('linkCopied')); } catch { prompt(c.t('share'), url); }
}

/** Called whenever the group's data changes: focus the object from the link once it is there. */
export function tryFocus() {
  if (!pending || !c.group()) return;
  if (!waitT) { waitT = Date.now(); setTimeout(tryFocus, WAIT_MS + 500); }   // say "not found" even if nothing changes
  const { col, id } = pending;
  const found = col === 'points' ? c.points()[id] : col === 'shapes' ? c.shapes.list().find(s => s.id === id) : c.routes.get(id);
  if (!found) {
    if (Date.now() - waitT > WAIT_MS) { pending = null; c.toast(c.t('objNotFound')); c.dlog('deeplink', { ok: false }); }
    return;
  }
  pending = null;
  c.dlog('deeplink', { ok: true, col });
  history.replaceState(null, '', `/?g=${c.group().id}`);
  if (col === 'points') { c.map.setView([found.lat, found.lng], Math.max(c.map.getZoom(), 17)); c.openPoint(id); pulse([found.lat, found.lng]); }
  else if (col === 'shapes') { c.shapes.focus(id); pulse(c.anchorOf('shapes', found)); }
  else { c.routes.focus(id); pulse(c.anchorOf('routes', found)); c.openRoute?.(id); }
}
/** A ring that pulses around the object for a few seconds. */
function pulse(ll) {
  if (!ll) return;
  const m = L.marker(ll, { pmIgnore: true, interactive: false, keyboard: false, zIndexOffset: 2000,
    icon: L.divIcon({ className: 'dl-pulse-ic', iconSize: [80, 80], iconAnchor: [40, 40], html: '<div class="dl-pulse"></div><div class="dl-pulse d2"></div>' }) }).addTo(c.map);
  setTimeout(() => m.remove(), 4200);
}
export const COLLECTIONS = COLS;
