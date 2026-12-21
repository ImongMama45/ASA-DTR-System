// Bump the version whenever caching rules change: activate() deletes old caches.
// v2: stop faking API responses / caching the backend liveness ping (see below).
const CACHE_NAME = 'dtr-system-v2';
const OFFLINE_URL = '/index.html';

// Assets to pre-cache on install
const PRE_CACHE = [
  '/',
  '/index.html',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(PRE_CACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);

  // Let API calls and anything on another origin (the Render backend, its
  // "/" liveness ping, CDNs) go straight to the network, untouched.
  //  - Previously, offline API calls got a fake 200 `{offline:true}` reply,
  //    so the app treated failures as successes (e.g. scans, logins).
  //  - Cross-origin GETs were cached "cache-first", so the backend ping used
  //    for the Online/Offline badge could be answered from cache and the app
  //    would report Online while offline.
  // Real network errors now reach the app, which handles offline itself.
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return;
  }
  if (event.request.method !== 'GET') return;

  // Navigation — network first, keep the cached app shell up to date so the
  // app can still open offline (needed for offline scanning).
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then(response => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then(c => c.put(OFFLINE_URL, clone));
          }
          return response;
        })
        .catch(() => caches.match(OFFLINE_URL))
    );
    return;
  }

  // Same-origin assets (hashed filenames) — cache first, then network
  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) return cached;
      return fetch(event.request).then(response => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(c => c.put(event.request, clone));
        }
        return response;
      });
    }).catch(() => caches.match(OFFLINE_URL))
  );
});
