// Bump the version whenever caching rules change: activate() deletes old caches.
// v2: stop faking API responses / caching the backend liveness ping (see below).
// v3: pre-cache the built CSS/JS so the app is styled offline.
const CACHE_NAME = 'dtr-system-v3';
const OFFLINE_URL = '/index.html';

/**
 * Cache index.html AND every same-origin file it references (the hashed
 * /assets/*.js and *.css bundles, icon, manifest).
 *
 * Why: the SW registers on window 'load', so on the first visit the bundles
 * were already downloaded before the SW could see them and never got cached.
 * Offline, the cached index.html then asked for a CSS file that wasn't in the
 * cache and the app showed up as plain, unstyled HTML.
 *
 * Also removes bundles from previous deploys so the cache doesn't grow forever.
 */
async function cacheAppShell(htmlResponse) {
  const cache = await caches.open(CACHE_NAME);
  const res = htmlResponse || await fetch(OFFLINE_URL, { cache: 'reload' });
  if (!res.ok) return;
  const html = await res.clone().text();
  const urls = [...html.matchAll(/(?:src|href)="(\/[^"\/][^"]*)"/g)].map(m => m[1]);
  // Fetch the assets first; only switch the cached index.html over once its
  // files are cached, so the offline copy never points at missing files.
  const results = await Promise.allSettled(urls.map(u => cache.add(new Request(u, { cache: 'reload' }))));
  if (results.some(r => r.status === 'rejected')) return;
  await cache.put(OFFLINE_URL, res);
  const keep = new Set(urls.map(u => new URL(u, self.location.origin).href));
  for (const req of await cache.keys()) {
    const p = new URL(req.url).pathname;
    if (p.startsWith('/assets/') && !keep.has(req.url)) await cache.delete(req);
  }
}

self.addEventListener('install', event => {
  event.waitUntil(
    cacheAppShell()
      .catch(err => console.warn('[sw] app shell pre-cache failed:', err))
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
          if (response.ok && (response.headers.get('content-type') || '').includes('text/html')) {
            // A new deploy may reference new bundles: cache them alongside.
            event.waitUntil(cacheAppShell(response.clone()).catch(() => {}));
          }
          return response;
        })
        .catch(() => caches.match(OFFLINE_URL, { ignoreVary: true }))
    );
    return;
  }

  // Same-origin assets (hashed filenames) — cache first, then network
  event.respondWith(
    // ignoreVary: servers may send `Vary: Origin`; the page's module/CSS requests
    // carry an Origin header the pre-cached copies don't, so without this the
    // lookup misses and the app loads unstyled offline. Asset names are hashed.
    caches.match(event.request, { ignoreVary: true }).then(cached => {
      if (cached) return cached;
      return fetch(event.request).then(response => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(c => c.put(event.request, clone));
        }
        return response;
      });
    }).catch(() => new Response('', { status: 504, statusText: 'Offline and not cached' }))
  );
});
