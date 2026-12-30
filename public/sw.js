// Trip Group service worker.
// - App shell: network-first for up to 3 s (no-cache revalidation), then the cached copy.
// - Libraries from CDNs (Leaflet, Firebase SDK, QR, JSZip): pinned versions → cache-first, so the app starts offline.
// - OSM tiles the user has already viewed: network-first with offline fallback (no pre-download — OSM policy).
// - Firebase reserved URLs (/__/*) are never touched (dev-hub guide).
const VERSION = '0.40.7';
const SHELL = 'tg-shell-' + VERSION, LIBS = 'tg-libs-1', TILES = 'tg-tiles-1';
const SHELL_FILES = ['/', '/index.html', '/styles.css?v=' + VERSION, '/js/app.js?v=' + VERSION, '/js/geo.js', '/js/i18n.js', '/js/cloud.js',
  '/js/diag.js', '/js/photo.js', '/js/coords.js', '/js/geofiles.js', '/js/points-manager.js', '/js/routes.js', '/js/layers.js', '/js/offline.js', '/js/shapes.js', '/js/images.js', '/js/kmz.js', '/js/wikimapia.js', '/js/folders.js', '/js/comments.js', '/js/cmdots.js', '/js/heading.js', '/js/lock.js', '/js/videolinks.js', '/js/deeplink.js', '/js/grid.js', '/vendor/latlon-geohash/latlon-geohash.js', '/js/alerts.js', '/js/geocode.js', '/js/poi.js', '/js/whatshere.js', '/js/wmfilter.js', '/js/osmobj.js', '/js/osmdata.js',
  '/manifest.json', '/icon.svg'];
const FB = 'https://www.gstatic.com/firebasejs/10.14.1/';
const LIB_FILES = ['https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://unpkg.com/@geoman-io/leaflet-geoman-free@2.20.8/dist/leaflet-geoman.css',
  'https://unpkg.com/leaflet-distortableimage@0.21.9/dist/vendor.css', 'https://unpkg.com/leaflet-distortableimage@0.21.9/dist/leaflet.distortableimage.css', 'https://unpkg.com/leaflet-distortableimage@0.21.9/dist/vendor.js', 'https://unpkg.com/leaflet-distortableimage@0.21.9/dist/leaflet.distortableimage.js', 'https://unpkg.com/leaflet-textpath@1.3.2/leaflet.textpath.js', 'https://unpkg.com/@geoman-io/leaflet-geoman-free@2.20.8/dist/leaflet-geoman.js',
  'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js', 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
  'https://unpkg.com/protomaps-leaflet@5.1.0/dist/protomaps-leaflet.js', 'https://unpkg.com/js-video-url-parser@0.5.1/dist/jsVideoUrlParser.min.js',
  FB + 'firebase-app.js', FB + 'firebase-auth.js', FB + 'firebase-firestore.js', FB + 'firebase-database.js'];
const LIB_PREFIXES = ['https://unpkg.com/js-video-url-parser@0.5.1/', 'https://unpkg.com/leaflet@1.9.4/', 'https://unpkg.com/@tmcw/togeojson@5.8.1/', 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/', 'https://unpkg.com/leaflet-distortableimage@0.21.9/', 'https://unpkg.com/leaflet-textpath@1.3.2/', 'https://unpkg.com/@geoman-io/leaflet-geoman-free@2.20.8/', 'https://unpkg.com/protomaps-leaflet@5.1.0/', 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/', 'https://unpkg.com/leaflet-control-geocoder@3.3.1/', 'https://unpkg.com/maplibre-gl@4.7.1/', 'https://unpkg.com/@maplibre/maplibre-gl-leaflet@0.1.3/', 'https://unpkg.com/@fragaria/address-formatter@7.2.0/',
  'https://cdn.jsdelivr.net/npm/jszip@3.10.1/', FB];
const TILE_HOSTS = ['tile.openstreetmap.org'];
const AREAS = 'https://yashynvalerii-dev.github.io/trip-group-maps/areas/';
const areaBlobs = new Map();   // url → Blob (slicing a Blob is cheap; avoids re-reading the cache per range)
const TILE_MAX = 5000;
const NETWORK_WAIT_MS = 3000;   // ≈ 100–150 MB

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
    // Network first, but no longer than NETWORK_WAIT_MS — then the cached copy (Workbox NetworkFirst with
    // networkTimeoutSeconds; same as Quest Game v0.99.27 after their field test): in a weak forest signal the app opens
    // from the cache instead of hanging, and the late network answer still refreshes the cache.
    e.respondWith((async () => {
      const network = fetch(req, { cache: 'no-cache' }).then(r => {
        if (r.ok) { const copy = r.clone(); caches.open(SHELL).then(c => c.put(req, copy)); }
        return r;
      });
      network.catch(() => {});   // a lost race is not an error
      const cached = (await caches.match(req, { ignoreSearch: false })) || (await caches.match(req, { ignoreSearch: true }))
        || (req.mode === 'navigate' ? await caches.match('/index.html') : null);
      if (!cached) return network;
      const late = new Promise(resolve => setTimeout(() => resolve(null), NETWORK_WAIT_MS));
      try { return (await Promise.race([network, late])) || cached; } catch { return cached; }
    })());
    return;
  }
  // Downloaded offline area maps: served from the device, including HTTP Range requests (PMTiles reads by ranges).
  if (req.url.startsWith(AREAS)) {
    e.respondWith((async () => {
      let blob = areaBlobs.get(req.url);
      if (!blob) {
        const hit = await (await caches.open('tg-areas')).match(req.url);
        if (!hit) return fetch(req);
        blob = await hit.blob();
        areaBlobs.set(req.url, blob); if (areaBlobs.size > 3) areaBlobs.delete(areaBlobs.keys().next().value);
      }
      const range = req.headers.get('range');
      if (!range) return new Response(blob, { headers: { 'Content-Type': 'application/octet-stream', 'Accept-Ranges': 'bytes' } });
      const m = /bytes=(\d+)-(\d*)/.exec(range);
      const start = m ? +m[1] : 0, end = m && m[2] ? Math.min(+m[2], blob.size - 1) : blob.size - 1;
      return new Response(blob.slice(start, end + 1), { status: 206, headers: {
        'Content-Type': 'application/octet-stream', 'Content-Range': `bytes ${start}-${end}/${blob.size}`,
        'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes' } });
    })());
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

// "Attention" notifications: tapping one brings the app to the front.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const w = cs.find(x => new URL(x.url).origin === location.origin);
    return w ? w.focus() : self.clients.openWindow(e.notification.data?.url || '/');
  }));
});
