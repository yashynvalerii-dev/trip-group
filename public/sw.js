// Trip Group service worker.
// - App shell: network-first (no-cache revalidation), offline fallback from cache.
// - Libraries from CDNs (Leaflet, Firebase SDK, QR, JSZip): pinned versions → cache-first, so the app starts offline.
// - OSM tiles the user has already viewed: network-first with offline fallback (no pre-download — OSM policy).
// - Firebase reserved URLs (/__/*) are never touched (dev-hub guide).
const VERSION = '0.9.1';
const SHELL = 'tg-shell-' + VERSION, LIBS = 'tg-libs-1', TILES = 'tg-tiles-1';
const SHELL_FILES = ['/', '/index.html', '/styles.css?v=' + VERSION, '/js/app.js?v=' + VERSION, '/js/geo.js', '/js/i18n.js', '/js/cloud.js',
  '/js/diag.js', '/js/photo.js', '/js/coords.js', '/js/geofiles.js', '/js/points-manager.js', '/js/routes.js', '/js/layers.js',
  '/manifest.json', '/icon.svg'];
const FB = 'https://www.gstatic.com/firebasejs/10.14.1/';
const LIB_FILES = ['https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js', 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
  FB + 'firebase-app.js', FB + 'firebase-auth.js', FB + 'firebase-firestore.js', FB + 'firebase-database.js'];
const LIB_PREFIXES = ['https://unpkg.com/leaflet@1.9.4/', 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/',
  'https://cdn.jsdelivr.net/npm/jszip@3.10.1/', FB];
const TILE_HOSTS = ['tile.openstreetmap.org'];
const TILE_MAX = 5000;   // ≈ 100–150 MB

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const shell = await caches.open(SHELL); await shell.addAll(SHELL_FILES);
    const libs = await caches.open(LIBS);
    await Promise.all(LIB_FILES.map(async u => { if (!(await libs.match(u))) { try { await libs.add(u); } catch {} } }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('tg-shell-') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Hosts of user-defined sources the user allowed to keep (written by the page into the tg-config cache).
let customHosts = [], customHostsAt = 0;
async function refreshCustomHosts() {
  try { const r = await (await caches.open('tg-config')).match('/__tg/custom-hosts'); customHosts = r ? await r.json() : []; } catch { customHosts = []; }
  customHostsAt = Date.now();
}
let tilePuts = 0;
async function trimTiles() {
  const c = await caches.open(TILES); const keys = await c.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - TILE_MAX))) await c.delete(k);
}
const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    if (url.pathname.startsWith('/__/')) return;            // Firebase reserved URLs (auth handler, init.json)
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(SHELL).then(c => c.put(req, copy)); }
      return r;
    }).catch(() => caches.match(req, { ignoreSearch: false }).then(r => r || caches.match(req, { ignoreSearch: true }))
      .then(r => r || caches.match('/index.html'))));
    return;
  }
  if (req.mode === 'cors' && Date.now() - customHostsAt > 30000) refreshCustomHosts();
  if (LIB_PREFIXES.some(p => req.url.startsWith(p))) {
    e.respondWith(caches.open(LIBS).then(async c => {
      const hit = await c.match(req.url); if (hit) return hit;
      const r = await fetch(req.url, { mode: 'cors' }); if (r.ok) c.put(req.url, r.clone()); return r;
    }).catch(() => fetch(req)));
    return;
  }
  if (req.mode === 'cors' && (TILE_HOSTS.includes(url.hostname) || customHosts.includes(url.hostname))) {
    if (Date.now() - customHostsAt > 30000) refreshCustomHosts();
    e.respondWith((async () => {
      const c = await caches.open(TILES);
      try {
        const r = await timeout(fetch(req), 6000);
        if (r.ok) { c.put(req.url, r.clone()); if (++tilePuts % 200 === 0) trimTiles(); }
        return r;
      } catch {
        const hit = await c.match(req.url); if (hit) return hit;
        throw new Error('offline tile');
      }
    })());
  }
});
