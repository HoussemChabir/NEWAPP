// Network first, so an update shows up at once. The cache is only for being offline.
const FILES = [
  './', 'index.html', 'style.css', 'app.js', 'timeline.js', 'store.js', 'i18n.js', 'manifest.webmanifest',
  'fonts/atkinson-latin.woff2', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

addEventListener('install', event => {
  skipWaiting();
  event.waitUntil(caches.open('cue').then(cache => cache.addAll(FILES)));
});
addEventListener('activate', event => event.waitUntil(clients.claim()));

addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith(
    fetch(request.url, { cache: 'no-cache' })
      .then(response => {
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open('cue').then(cache => cache.put(request.url, copy)));
        }
        return response;
      })
      .catch(async () => (await caches.match(request.url, { ignoreSearch: true })) ?? Response.error()),
  );
});
