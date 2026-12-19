// Yamix AI — Offline-First Service Worker (UI v2.0.0)
// Guarantees a coherent app shell:
//   1. Precache is fetched with cache: 'reload' — never from the HTTP cache,
//      so an old CSS/JS pair can never leak into a new version.
//   2. Redirected URLs (like /index.html -> / on Cloudflare Pages) are never
//      stored or served by the SW — prevents Safari/mobile navigation stalls.
//   3. /sw.js and /api/* always bypass the SW fetch handler.
//   4. Old 'yamix-*' caches are removed on activate.

const CACHE_NAME = 'yamix-ui-v1.87';

const APP_SHELL = [
  '/',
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
  '/js/models.js',
  '/js/usage-tracker.js',
  '/js/local-engine.js',
  '/js/chat-api.js',
  '/js/tools-sandbox.js',
  '/js/store.js',
  '/js/voice.js',
  '/js/utils/dom.js',
  '/js/utils/profile.js',
  '/js/utils/personality.js',
  '/js/utils/i18n.js',
  '/js/utils/markdown.js',
  '/js/utils/media.js',
  '/js/ui/composer.js',
  '/js/ui/thread.js',
  '/js/ui/search.js',
  '/js/ui/sidebar.js',
  '/js/utils/dialog.js',
  '/js/ui/settings.js',
  '/js/ui/avatar-cropper.js',
  '/js/ui/lightbox.js',
  '/js/ui/text-actions.js',
  '/js/ui/model-picker.js',
];

const CORE_SHELL = new Set(['/', '/styles.css', '/js/boot-guard.js', '/js/app.js']);

function isCacheable(res) {
  return Boolean(res && res.ok && !res.redirected && res.type === 'basic');
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          APP_SHELL.map(async (url) => {
            try {
              const res = await fetch(new Request(url, { cache: 'reload' }));
              if (isCacheable(res)) {
                await cache.put(url, res);
                return true;
              }
              if (CORE_SHELL.has(url)) {
                throw new Error(`Uncacheable core asset: ${url} (${res?.status || 'none'})`);
              }
              return false;
            } catch (err) {
              if (CORE_SHELL.has(url)) throw err;
              return false;
            }
          })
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
  // Never intercept API calls or the Service Worker script itself.
  if (url.pathname.startsWith('/api/') || url.pathname === '/sw.js') return;

  // Navigation requests: always bypass HTTP cache when online; fall back to '/'.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((res) => {
          if (isCacheable(res)) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('/', copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('/'))
    );
    return;
  }

  // Static assets: network-first (always fresh when online), cache fallback offline.
  event.respondWith(
    fetch(request, { cache: 'no-cache' })
      .then((res) => {
        if (isCacheable(res)) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(request, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(request))
  );
});
