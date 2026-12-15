/* global self, caches, fetch, URL, Response */
/**
 * Fretboard Live service worker (Phase 12, §42). Generated at build time from
 * src/pwa/sw-template.js: the version and precache list are filled in by the Vite plugin
 * in vite.config.ts.
 *
 * - App shell + hashed assets + worklet + icons are precached on install: the app
 *   opens and analyses audio offline.
 * - Navigations get the cached app shell (query strings such as ?overlay=1 are handled
 *   by the app itself).
 * - The hand-tracking runtime/model (vision/, ~22 MB) is NOT precached; it is cached
 *   the first time camera tracking is used, then works offline too.
 * - A new version waits until the page asks it to take over (update prompt), so a
 *   running session is never swapped out underneath the player.
 * Nothing the player records is cached or sent: this only stores the app's own files.
 */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const SHELL = `fbl-shell-${VERSION}`;
const RUNTIME = 'fbl-runtime-v1';
const VISION = 'fbl-vision-v1';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await cache.addAll(PRECACHE.map((p) => new Request(p, { cache: 'reload' })));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('fbl-shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data && event.data.type === 'VERSION' && event.source) event.source.postMessage({ type: 'VERSION', version: VERSION });
});

const scopeUrl = new URL(self.registration.scope);
const rel = (url) => url.pathname.startsWith(scopeUrl.pathname) ? url.pathname.slice(scopeUrl.pathname.length) : null;

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const path = rel(url);
  if (path === null || path === 'sw.js' || path === 'health' || path.startsWith('ws')) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL);
      return (await cache.match('index.html')) || fetch(req);
    })());
    return;
  }
  if (path.startsWith('vision/')) {
    event.respondWith(cacheFirst(VISION, req, true));
    return;
  }
  event.respondWith((async () => {
    const hit = await caches.match(req, { cacheName: SHELL, ignoreSearch: true });
    if (hit) return hit;
    return networkThenCache(req);
  })());
});

async function cacheFirst(name, req, ignoreSearch) {
  const cache = await caches.open(name);
  const hit = await cache.match(req, { ignoreSearch });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.status === 200 && req.method === 'GET') cache.put(req, res.clone());
  return res;
}

async function networkThenCache(req) {
  const cache = await caches.open(RUNTIME);
  try {
    const res = await fetch(req);
    if (res.ok && res.status === 200) cache.put(req, res.clone());
    return res;
  } catch (e) {
    const hit = await cache.match(req);
    if (hit) return hit;
    throw e;
  }
}
