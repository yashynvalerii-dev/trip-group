// Pure helpers (no DOM, no Firebase) — covered by check-geo.mjs.

const R = 6371000;
const rad = d => d * Math.PI / 180;

/** Great-circle distance in metres. */
export function distance(a, b) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Decide whether a new GPS fix should be sent.
 * Moving: at most once per intervalMs. Standing: only after a real displacement,
 * threshold = max(minMoveM, accuracy) so GPS jitter does not draw a "hedgehog".
 */
export function shouldSend(last, fix, { intervalMs = 5000, minMoveM = 10, maxAccM = 50 } = {}) {
  // Coarse fixes (network/IP location, often kilometres off) are never sent.
  if (!Number.isFinite(fix.acc) || fix.acc > maxAccM) return false;
  if (!last) return true;
  if (fix.t - last.t < intervalMs) return false;
  const threshold = Math.max(minMoveM, fix.acc || 0);
  return distance(last, fix) >= threshold;
}

/** Group id / join code: 8 chars, no look-alike letters (0/O, 1/I/L). */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function makeCode(rand = Math.random) {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHABET[Math.floor(rand() * ALPHABET.length)];
  return s;
}
export function isCode(s) {
  return typeof s === 'string' && /^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{8}$/.test(s);
}

/**
 * Split a track (sorted by t) into drawable segments.
 * Each segment: {a, b, gap, opacity}. gap=true when the app was closed between points (dashed line).
 * Points older than tailMs are dropped (tailMs = Infinity keeps all).
 */
export function trackSegments(points, now, { tailMs = 30 * 60000, gapMs = 60000, minOpacity = 0.15, maxSpeed = 70, maxAccM = 50 } = {}) {
  const pts = points.filter(p => now - p.t <= tailMs && !(p.acc > maxAccM)).sort((x, y) => x.t - y.t);
  const segs = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    // Impossible jump (> maxSpeed m/s, ~250 km/h): a GPS glitch — do not connect the points.
    if (distance(a, b) / Math.max(1, (b.t - a.t) / 1000) > maxSpeed) continue;
    const age = now - b.t;
    const opacity = Number.isFinite(tailMs)
      ? Math.max(minOpacity, 1 - age / tailMs)
      : 1;
    segs.push({ a, b, gap: b.t - a.t > gapMs, opacity: Math.round(opacity * 100) / 100 });
  }
  return segs;
}

/** Stale = no position for more than staleMs (default 5 min). */
export function isStale(pos, now, staleMs = 5 * 60000) {
  return !pos || now - pos.t > staleMs;
}

/** "3 мин назад" style age in whole minutes. */
/** Presence of a member (owner decision 2026-11-19): 'live' (moved recently), 'still' (standing but the
 * app keeps sending "I'm here" every 2 min → hb), 'lost' (nothing for staleMs), 'none'. min = minutes for the label. */
export const HEARTBEAT_MS = 2 * 60000;
export function presence(pos, now, staleMs = 5 * 60000) {
  if (!pos) return { state: 'none', min: null };
  const seen = Math.max(pos.t, Number.isFinite(pos.hb) ? pos.hb : 0);
  if (now - pos.t <= staleMs) return { state: 'live', min: 0 };
  if (now - seen <= staleMs) return { state: 'still', min: Math.floor((now - pos.t) / 60000) };
  return { state: 'lost', min: Math.floor((now - seen) / 60000) };
}

/** Minutes → at most two units: "менее 1 мин", "45 мин", "16 ч 25 мин", "2 дн 23 ч", "3 мес 5 дн", "1 г 2 мес". u: unit names. */
export function fmtDuration(min, u) {
  min = Math.max(0, Math.floor(min || 0));
  const two = (a, ua, b, ub) => (b ? `${a} ${ua} ${b} ${ub}` : `${a} ${ua}`);
  if (min < 1) return u.lt1;
  if (min < 60) return `${min} ${u.min}`;
  if (min < 1440) return two(Math.floor(min / 60), u.h, min % 60, u.min);
  const d = Math.floor(min / 1440);
  if (d < 30) return two(d, u.d, Math.floor((min % 1440) / 60), u.h);
  if (d < 365) return two(Math.floor(d / 30), u.mo, d % 30, u.d);
  return two(Math.floor(d / 365), u.y, Math.floor((d % 365) / 30), u.mo);
}

export function ageMinutes(pos, now) {
  return pos ? Math.max(0, Math.floor((now - pos.t) / 60000)) : null;
}

/** Display name: Google → part of email before "@"; anonymous → nickname. */
export function displayName({ email, nick }) {
  if (nick && nick.trim()) return nick.trim().slice(0, 24);
  if (email && email.includes('@')) return email.split('@')[0].slice(0, 24);
  return '?';
}

/** Stable colour for a member without a photo. */
export function colorFor(uid) {
  let h = 0;
  for (const c of String(uid)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 65% 45%)`;
}

/** Short device label from a user-agent string (model when the browser gives it). */
export function deviceLabel(ua, model) {
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iOS/i.test(ua) ? 'iOS'
    : /Windows/i.test(ua) ? 'Windows' : /Mac OS/i.test(ua) ? 'macOS' : /Linux/i.test(ua) ? 'Linux' : '';
  const br = /EdgA?\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung'
    : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /CriOS|Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  return [model, os, br].filter(Boolean).join(' · ') || 'device';
}

/** Total length of a polyline in metres. */
export function pathLength(pts) {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += distance(pts[i - 1], pts[i]);
  return d;
}

/** Ascent / descent from points with `alt` (metres), ignoring jitter below `minStep`. */
export function climb(pts, minStep = 3) {
  let up = 0, down = 0, ref = null;
  for (const p of pts) {
    if (!Number.isFinite(p.alt)) continue;
    if (ref === null) { ref = p.alt; continue; }
    const d = p.alt - ref;
    if (Math.abs(d) >= minStep) { if (d > 0) up += d; else down -= d; ref = p.alt; }
  }
  return { up: Math.round(up), down: Math.round(down) };
}

/** Douglas–Peucker simplification (tolerance in metres), keeps first/last and extra fields. */
export function simplify(pts, tolM) {
  if (pts.length < 3) return pts.slice();
  const lat0 = pts[0].lat * Math.PI / 180, kx = 111320 * Math.cos(lat0), ky = 110540;
  const xy = pts.map(p => [p.lng * kx, p.lat * ky]);
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [x1, y1] = xy[a], [x2, y2] = xy[b];
    const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy || 1e-9;
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = xy[i];
      const tt = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len2));
      const d = Math.hypot(x - (x1 + tt * dx), y - (y1 + tt * dy));
      if (d > best) { best = d; bi = i; }
    }
    if (best > tolM) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Simplify until at most `max` points (raising the tolerance step by step). */
export function fitPoints(pts, max = 4000) {
  let out = pts, tol = 1;
  while (out.length > max && tol < 1000) { out = simplify(pts, tol); tol *= 2; }
  return out;
}

/** Recording step: add a fix when it moved at least max(minM, accuracy) from the last kept point. */
export function recordStep(last, fix, minM = 5) {
  if (!last) return true;
  return distance(last, fix) >= Math.max(minM, fix.acc || 0);
}
