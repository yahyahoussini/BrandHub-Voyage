// BrandHub Voyage service worker. Hand-written and deliberately small.
// It keeps two things:
//  - the build's hashed files under /assets/ (scripts, styles, fonts), whose names change whenever their content
//    does, so a cached copy can never be stale;
//  - the last application page (index.html) the server sent, given only when the server cannot be reached, so the
//    installed application still opens without the connection. Online, the page always comes from the server.
// Everything else goes to the network untouched, above all /api: answers are per user and are never stored here
// (the application keeps its own sealed copy, per user, in core/offline).
const CACHE = 'bv-assets-v1';
const SHELL_CACHE = 'bv-shell-v1';
const SHELL_KEY = '/__app-shell';
const KEEP = [CACHE, SHELL_CACHE];
const MAX_ENTRIES = 150;

self.addEventListener('install', () => {
  // Nothing is pre-cached, so a new worker has nothing to wait for.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name.startsWith('bv-') && !KEEP.includes(name)).map((name) => caches.delete(name)));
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

/** The application page: from the server whenever it answers; the last one it sent when it cannot be reached. */
async function pageFromNetworkOrShell(event) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(event.request);
    const type = response.headers.get('content-type') || '';
    if (response.ok && response.type === 'basic' && type.startsWith('text/html')) {
      const copy = response.clone();
      event.waitUntil(cache.put(SHELL_KEY, copy));
    }
    return response;
  } catch (error) {
    const shell = await cache.match(SHELL_KEY);
    if (shell) return shell;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && !url.pathname.startsWith('/api/')) {
    event.respondWith(pageFromNetworkOrShell(event));
    return;
  }
  if (!url.pathname.startsWith('/assets/')) return;
  event.respondWith(fromCacheOrNetwork(event));
});
