// Touch lock for the pocket (owner 2026-12-21): a see-through layer over the app that swallows every touch while the
// map and positions keep living; the screen stays on (Screen Wake Lock). Unlock: hold the 🔓 spot for a set time —
// the usual "slide/hold to unlock" of hiking navigators. System buttons and gestures cannot be blocked by a web page.
export const HOLDS = [1000, 2000, 3000];
export const AUTOS = [0, 30, 60, 120, 300];          // auto-lock after so many seconds without touches (0 = off)
export const OTHERS = [0, 30, 60];                  // refresh others' positions while locked: 0 = at once, else every N s
export const DEFAULTS = { hold: 2000, dim: 100, auto: 0, still: true, others: 0 };
export function normCfg(x) {
  return { hold: HOLDS.includes(x?.hold) ? x.hold : DEFAULTS.hold,
    dim: Number.isFinite(x?.dim) ? Math.min(100, Math.max(0, Math.round(x.dim))) : DEFAULTS.dim,
    auto: AUTOS.includes(x?.auto) ? x.auto : DEFAULTS.auto,
    still: typeof x?.still === 'boolean' ? x.still : DEFAULTS.still,
    others: OTHERS.includes(x?.others) ? x.others : DEFAULTS.others };
}

let c = null, el = null, locked = false, wake = null, holdTimer = 0, holdStart = 0, raf = 0, idleT = Date.now(), hintT = 0, ready = false;

export const isLocked = () => locked;
let statusTimer = 0;
/** Small line on the layer: when my position was last sent (so a dark screen still shows the app is alive). */
function paintStatus() {
  const t = c.lastSentT?.(), s = el.querySelector('.lk-status');
  s.textContent = t ? c.t('lockStatus').replace('{s}', String(Math.max(0, Math.round((Date.now() - t) / 1000)))) : c.t('lockNoPos');
}
/** How often others' positions are redrawn now (0 = at once). */
export const othersEveryMs = () => locked ? normCfg(c.settings.lock).others * 1000 : 0;

async function keepAwake() {
  try { if ('wakeLock' in navigator && (!wake || wake.released)) wake = await navigator.wakeLock.request('screen'); } catch {}
}
function stopHold() {
  clearTimeout(holdTimer); holdTimer = 0; cancelAnimationFrame(raf); ready = false;
  el?.querySelector('.lk-ring')?.style.setProperty('--p', '0');
  el?.querySelector('.lk-spot')?.classList.remove('ready');
}
/** The finger leaves the spot: unlock only if it was held long enough. The tap that follows a release must not
 *  reach the map (it opened a point's popup under the 🔓 spot): swallow the next click for a moment. */
function release() {
  if (!ready) { stopHold(); return; }
  stopHold(); unlock();
  const eat = e => { e.preventDefault(); e.stopPropagation(); };
  document.addEventListener('click', eat, { capture: true, once: true });
  setTimeout(() => document.removeEventListener('click', eat, { capture: true }), 600);
}
function swallow(e) {
  if (e.target.closest?.('.lk-spot')) return;
  e.preventDefault(); e.stopPropagation();
  // a short hint so that a person who touches the screen knows how to unlock
  const h = el.querySelector('.lk-hint'); h.classList.add('show'); clearTimeout(hintT); hintT = setTimeout(() => h.classList.remove('show'), 1500);
}

export function lock() {
  if (locked || !el) return;
  locked = true;
  const cfg = normCfg(c.settings.lock);
  el.style.setProperty('--lk-dim', String(cfg.dim / 100));
  el.querySelector('.lk-hint').textContent = c.t('lockHint').replace('{s}', String(cfg.hold / 1000));
  el.classList.remove('hidden');
  // power saving (owner 2026-12-21): stop animations under the layer; a dark layer saves most on OLED screens
  document.body.classList.toggle('tg-still', cfg.still);
  paintStatus(); statusTimer = setInterval(paintStatus, 5000);
  document.activeElement?.blur?.();
  keepAwake();
  c.dlog('lock', { on: true });
}
export function unlock() {
  if (!locked) return;
  locked = false; stopHold();
  el.classList.add('hidden');
  document.body.classList.remove('tg-still');
  clearInterval(statusTimer); statusTimer = 0;
  try { wake?.release(); } catch {} wake = null;
  c.onUnlock?.();
  idleT = Date.now();
  c.dlog('lock', { on: false });
}

export function init(ctx) {
  c = ctx;
  el = document.getElementById('lock');
  for (const ev of ['pointerdown', 'pointerup', 'click', 'touchstart', 'touchmove', 'touchend', 'wheel', 'contextmenu', 'dblclick'])
    el.addEventListener(ev, swallow, { passive: false, capture: true });
  const spot = el.querySelector('.lk-spot');
  spot.addEventListener('contextmenu', e => e.preventDefault());
  spot.addEventListener('pointerdown', e => {
    e.preventDefault(); spot.setPointerCapture?.(e.pointerId);
    const ms = normCfg(c.settings.lock).hold;
    holdStart = Date.now();
    const ring = el.querySelector('.lk-ring');
    const tick = () => { ring.style.setProperty('--p', String(Math.min(1, (Date.now() - holdStart) / ms))); raf = requestAnimationFrame(tick); };
    tick();
    // held long enough: the ring is full and the spot turns green; unlocking happens when the finger is lifted
    holdTimer = setTimeout(() => { ready = true; cancelAnimationFrame(raf); el.querySelector('.lk-ring').style.setProperty('--p', '1'); spot.classList.add('ready'); navigator.vibrate?.(30); }, ms);
  });
  spot.addEventListener('pointerup', release);
  for (const ev of ['pointercancel', 'pointerleave']) spot.addEventListener(ev, () => { if (!ready) stopHold(); else release(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && locked) keepAwake(); });
  // auto-lock after a pause without touches, only while the map is open
  for (const ev of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(ev, () => { if (!locked) idleT = Date.now(); }, { capture: true, passive: true });
  setInterval(() => {
    const a = normCfg(c.settings.lock).auto;
    if (a && !locked && c.mapOpen() && !document.hidden && Date.now() - idleT >= a * 1000) lock();
  }, 5000);
}
