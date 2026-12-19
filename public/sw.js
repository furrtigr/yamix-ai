// Yamix AI — Offline-First Service Worker (UI v1.0.21)
// Guarantees a coherent app shell:
//   1. Precache is fetched with cache: 'reload' — never from the HTTP cache,
//      so an old CSS/JS pair can never leak into a new version.
//   2. Every static asset is network-first (with cache fallback for offline),
//      so a deploy is picked up on the very next request.
//   3. Old 'yamix-*' caches are removed on activate.
// Never caches /api/*.

const CACHE_NAME = 'yamix-ui-v1.0.21';

const APP_SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/manifest.webmanifest',
  '/assets/yamix-logo.webp',
  '/icons/favicon-32.png',
  '/icons/favicon-64.png',
  '/icons/apple-touch-icon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/js/boot-guard.js',
  '/js/app.js',
  '/js/local-engine.js',
  '/js/chat-api.js',
  '/js/store.js',
  '/js/voice.js',
  '/js/utils/dom.js',
  '/js/utils/markdown.js',
  '/js/utils/media.js',
  '/js/ui/composer.js',
  '/js/ui/thread.js',
  '/js/ui/search.js',
  '/js/ui/sidebar.js',
  '/js/utils/dialog.js',
  '/js/ui/settings.js',
  '/js/ui/lightbox.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          APP_SHELL.map((url) =>
            fetch(new Request(url, { cache: 'reload' }))
              .then((res) => {
                if (res && res.ok) return cache.put(url, res);
                return null;
              })
              .catch(() => null)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('yamix-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
      .then(() => self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
      .then((clients) => {
        for (const client of clients) {
          client.postMessage({ type: 'yamix:sw-activated', cache: CACHE_NAME });
        }
      })
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Navigation requests: network-first, cached shell as instant offline fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      // Bypass the browser HTTP cache for navigations: a stale document can otherwise
      // keep an outdated static version badge even after the Worker itself updates.
      fetch(request, { cache: 'no-store' })
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('/index.html', copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('/index.html').then((r) => r || caches.match('/')))
    );
    return;
  }

  // Static assets: network-first (always fresh when online), cache fallback offline
  event.respondWith(
    fetch(request, { cache: 'no-cache' })
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(request, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(request))
  );
});
