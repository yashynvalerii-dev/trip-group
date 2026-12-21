// Direction "nose" on member avatars (owner 2026-12-20): compass first, GPS course while moving as the fallback.
// Compass reading follows the well-known pattern of leaflet-locatecontrol (MIT): 'deviceorientationabsolute' on
// Android/Chrome (heading = 360 − alpha), webkitCompassHeading on iPhone/Safari after a tap-granted permission.
export const SEND_STEP_DEG = 20, SEND_MIN_MS = 5000, SHOW_MAX_AGE_MS = 2 * 60 * 1000;
const COMPASS_FRESH_MS = 3000, MIN_SPEED = 0.7;   // m/s: below this the GPS course is noise

let compass = null, compassT = 0, gps = null, gpsT = 0, onChange = null, started = false;

/** Smallest angle between two headings, 0…180. Pure, tested in check-heading.mjs. */
export const angleDiff = (a, b) => { const d = Math.abs(((a - b) % 360 + 360) % 360); return d > 180 ? 360 - d : d; };
/** Should a new heading be sent? Pure. */
export function shouldSendHeading(last, hd, now) {
  if (hd == null) return false;
  if (!last) return true;
  return now - last.t >= SEND_MIN_MS && angleDiff(last.hd, hd) >= SEND_STEP_DEG;
}
/** Heading to draw for a member's position record, or null (none, too old, or the member is out of touch). Pure. */
export function shownHeading(p, now, stale) {
  if (stale || !p || !Number.isFinite(p.hd) || !Number.isFinite(p.hdT)) return null;
  return now - p.hdT <= SHOW_MAX_AGE_MS ? p.hd : null;
}

const screenAngle = () => (screen.orientation?.angle ?? window.orientation ?? 0) || 0;
const norm = x => Math.round(((x % 360) + 360) % 360) % 360;
function onOrientation(e) {
  let h = null;
  if (Number.isFinite(e.webkitCompassHeading)) h = e.webkitCompassHeading;          // iPhone: already from north
  else if ((e.absolute || e.type === 'deviceorientationabsolute') && Number.isFinite(e.alpha)) h = 360 - e.alpha;
  if (h == null) return;
  h = ((h + screenAngle()) % 360 + 360) % 360;
  // circular smoothing from Quest Game compass.js: a third of the way along the shorter arc (no shake, no spin at 0°)
  compass = compass == null || Date.now() - compassT > COMPASS_FRESH_MS ? h : ((compass + ((((h - compass) % 360) + 540) % 360 - 180) / 3) % 360 + 360) % 360;
  compassT = Date.now();
  onChange?.();
}
/** Current heading in degrees or null. */
export function current() {
  const now = Date.now();
  if (compass != null && now - compassT < COMPASS_FRESH_MS) return Math.round(compass) % 360;
  if (gps != null && now - gpsT < 10000) return gps;
  return null;
}
/** GPS course from watchPosition coords (used only while moving). */
export function onGps(coords) {
  if (Number.isFinite(coords?.heading) && Number.isFinite(coords?.speed) && coords.speed >= MIN_SPEED) { gps = norm(coords.heading); gpsT = Date.now(); onChange?.(); }
}
/** iPhone needs a tap to allow the compass. */
export const needsPermission = () => typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function';
function listen() {
  if (started) return; started = true;
  if ('ondeviceorientationabsolute' in window) window.addEventListener('deviceorientationabsolute', onOrientation);
  else window.addEventListener('deviceorientation', onOrientation);
}
/** Call from a tap on iPhone; elsewhere at start. → true when the compass is allowed. */
export async function enable() {
  if (needsPermission()) {
    try { if (await DeviceOrientationEvent.requestPermission() !== 'granted') return false; } catch { return false; }
  }
  listen(); return true;
}
export function init(cb) { onChange = cb; listen(); }   // where permission is needed, events start after enable()

// ---- look (owner 2026-12-20: "as in Quest Game, with settings"): taken from Quest Game player/map.js meIcon() ----
export const DIRS = ['nose', 'beam', 'line'];
export const COLOURS = { member: null, blue: '#1c7ed6', orange: '#e8590c', green: '#2f9e44', violet: '#7048e8' };
export const SIZES = { small: 0.85, normal: 1, large: 1.3 };
export const LOOK_DEFAULTS = { dir: 'nose', colour: 'member', size: 'normal' };
export function normLook(x) {
  return { dir: DIRS.includes(x?.dir) ? x.dir : 'nose', colour: Object.hasOwn(COLOURS, x?.colour) ? x.colour : 'member',
    size: Object.hasOwn(SIZES, x?.size) ? x.size : 'normal' };
}
/** SVG around an avatar of `pin` px: nose / beam / thin line, turned to `hd`. Box is 2.6 × the pin (× size). Pure. */
export function facingSvg(look, hd, memberColour, pin, uid) {
  const l = normLook(look), c = COLOURS[l.colour] || memberColour || '#2a7fff';
  const box = Math.round(pin * 2.6 * SIZES[l.size]), r = 50 * pin / box, off = Math.round((pin - box) / 2);
  const st = `left:${off}px;top:${off}px;width:${box}px;height:${box}px;transform:rotate(${Math.round(hd || 0)}deg)`;
  const gid = 'tgb-' + String(uid).replace(/[^A-Za-z0-9_-]/g, '');
  const body = l.dir === 'beam'
    ? `<defs><radialGradient id="${gid}" cx="0" cy="0" r="50" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${c}" stop-opacity=".55"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient></defs><path d="M0 0 L-22 -45 A50 50 0 0 1 22 -45 Z" fill="url(#${gid})"/>`
    : l.dir === 'line'
      ? `<line x1="0" y1="${(-r).toFixed(1)}" x2="0" y2="-48" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/>`
      : `<path d="M0 ${(-(r + 9)).toFixed(1)} L${(r * 0.55).toFixed(1)} ${(-(r * 0.75)).toFixed(1)} L${(-(r * 0.55)).toFixed(1)} ${(-(r * 0.75)).toFixed(1)} Z" fill="${c}" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>`;
  return `<svg class="nose${hd == null ? ' hidden' : ''}" viewBox="-50 -50 100 100" style="${st}">${body}</svg>`;
}
