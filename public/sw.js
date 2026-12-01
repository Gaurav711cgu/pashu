'use strict';

// Cache only the public Farmer app shell and static Google Fonts/Material Symbols.
// API responses and uploads stay on the network.
const shellCache = 'pashu-shell-v35';
const fontCache = 'pashu-fonts-v1';
const fontOrigins = new Set(['https://fonts.googleapis.com', 'https://fonts.gstatic.com']);
const shellFiles = new Set([
  '/', '/stitch', '/stitch/',
  ...['01', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28'].map(screen => '/stitch/' + screen + '.html'),
  ...['61705da8', '77a581d7', '83e856f2', '9a09b286', 'd8b42856'].map(hash => '/stitch/' + hash + '.css'),
  '/stitch/compat.css', '/stitch/common.js', '/stitch/entry.js', '/stitch/workflows.js', '/stitch/photo.js',
  ...['fe478fdc7948770c', '41659b479c59e941', 'bc549f18a142d206', 'fd12ce8cb4267007',
    'b23868444a9189d3', 'dcd204689f740bc9', '6fa3ac008c7babba', 'da6382f1a60981f3']
    .map(image => '/stitch/images/' + image + '.jpg'),
  '/manifest.webmanifest', '/css/style.css', '/css/farmer.css', '/css/vet.css',
  '/js/api.js', '/js/registration-location.js', '/js/photo-review.js', '/js/app.js', '/js/i18n.js', '/js/map.js', '/js/voice-accessibility.js',
  '/vendor/leaflet/leaflet.js', '/vendor/leaflet/leaflet.css',
  '/vendor/leaflet-markercluster/leaflet.markercluster.js',
  '/vendor/leaflet-markercluster/MarkerCluster.css', '/vendor/leaflet-markercluster/MarkerCluster.Default.css',
  '/assets/brand/pashu-mitra-logo-mono.svg', '/assets/brand/odisha-herd.webp',
  '/assets/icons/favicon.svg', '/assets/icons/icon-192.png', '/assets/icons/icon-512.png',
  ...['cow', 'buffalo', 'goat', 'sheep', 'pig', 'poultry'].map((animal) => `/assets/species/species-${animal}.svg`),
]);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(shellCache).then((cache) => cache.addAll([...shellFiles])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith('pashu-shell-') && name !== shellCache)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET') return;

  if (fontOrigins.has(url.origin)) {
    event.respondWith((async () => {
      const cache = await caches.open(fontCache);
      const cached = await cache.match(request);
      if (cached && url.origin === 'https://fonts.gstatic.com') return cached;
      try {
        const response = await fetch(request);
        if (response.ok || response.type === 'opaque') {
          await cache.put(request, response.clone()).catch(() => { });
        }
        return response;
      } catch {
        return cached || Response.error();
      }
    })());
    return;
  }

  if (url.origin !== self.location.origin || !shellFiles.has(url.pathname)) return;

  event.respondWith((async () => {
    const cache = await caches.open(shellCache);
    const cached = await cache.match(url.pathname);
    const networkFetch = fetch(request).then(async (response) => {
      if (response.ok) {
        await cache.put(url.pathname, response.clone()).catch(() => { });
      }
      return response;
    }).catch(() => null);
    if (cached) {
      event.waitUntil(networkFetch);
      return cached;
    }
    return (await networkFetch) || Response.error();
  })());
});
