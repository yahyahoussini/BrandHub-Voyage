// BrandHub Voyage service worker. Hand-written and deliberately small.
// It keeps one thing: the build's hashed files under /assets/ (scripts, styles, fonts), whose names change whenever
// their content does, so a cached copy can never be stale. Everything else goes to the network untouched:
// the page itself, the manifest, and above all /api (answers are per user and must never be stored).
const CACHE = 'bv-assets-v1';
const MAX_ENTRIES = 150;

self.addEventListener('install', () => {
  // Nothing is pre-cached, so a new worker has nothing to wait for.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name.startsWith('bv-') && name !== CACHE).map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

// Old builds leave their files behind: the oldest entries go once the cache grows past its limit.
async function trim(cache) {
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES)).map((key) => cache.delete(key)));
}

async function fromCacheOrNetwork(event) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(event.request);
  if (cached) return cached;
  const response = await fetch(event.request);
  // Only a real build file is kept: never an error, and never a page answered in place of a missing file.
  const type = response.headers.get('content-type') || '';
  if (response.ok && response.type === 'basic' && !type.startsWith('text/html')) {
    const copy = response.clone();
    event.waitUntil(cache.put(event.request, copy).then(() => trim(cache)));
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith('/assets/')) return;
  event.respondWith(fromCacheOrNetwork(event));
});
