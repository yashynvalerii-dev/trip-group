// Trip Group service worker: network-first for the app shell, offline fallback from cache.
const CACHE = 'tg-shell-0.8.0';
const SHELL = ['/', '/index.html', '/styles.css?v=0.8.0', '/js/app.js?v=0.8.0', '/js/geo.js', '/js/i18n.js', '/js/cloud.js', '/js/diag.js', '/js/photo.js', '/js/coords.js', '/js/geofiles.js', '/js/points-manager.js', '/js/routes.js', '/js/layers.js',
  '/manifest.json', '/icon.svg'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.pathname.startsWith('/__/')) return;            // Firebase reserved URLs (auth handler, init.json)
  if (url.origin !== location.origin || e.request.method !== 'GET') return; // tiles, SDK, APIs: browser default
  // cache: 'no-cache' → always revalidate with the server, never a stale HTTP-cache copy after an update.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then(r => r || caches.match('/index.html'))));
});
