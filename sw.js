/* TaxNeo v1.0.0 — Service Worker Offline Cache-First */
const CACHE_NAME = 'taxneo-pwa-v1.0.0-r5';
const CORE_ASSETS = [
  '/',
  '/index.html',
  '/privacy.html',
  '/styles.css',
  '/tax-engine.js',
  '/parser.js',
  '/license.js',
  '/app.js',
  '/manifest.json',
  '/favicon.svg',
  '/vietqr-mb.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/og-banner.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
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
            .filter((k) => k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Chỉ cache cùng origin — không chặn/chạm request bên ngoài
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/health') return;

  // Trang HTML: ưu tiên mạng để nhận bản cập nhật mới, mất mạng dùng cache
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.html')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match('/index.html')))
    );
    return;
  }

  // Tài nguyên tĩnh: Cache-First + cập nhật nền
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) {
        fetch(req)
          .then((res) => {
            if (res && res.status === 200 && res.type === 'basic') {
              caches.open(CACHE_NAME).then((cache) => cache.put(req, res));
            }
          })
          .catch(() => {});
        return cached;
      }
      return fetch(req).then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      });
    })
  );
});
