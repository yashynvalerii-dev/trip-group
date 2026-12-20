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
  compass = norm(h + screenAngle()); compassT = Date.now();
  onChange?.();
}
/** Current heading in degrees or null. */
export function current() {
  const now = Date.now();
  if (compass != null && now - compassT < COMPASS_FRESH_MS) return compass;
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
export function init(cb) { onChange = cb; if (!needsPermission()) listen(); }
