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
