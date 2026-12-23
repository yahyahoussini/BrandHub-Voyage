// BrandHub Voyage service worker. Hand-written and deliberately small.
// It keeps two things:
//  - the build's hashed files under /assets/ (scripts, styles, fonts), whose names change whenever their content
//    does, so a cached copy can never be stale;
//  - the last application page (index.html) the server sent, given only when the server cannot be reached, so the
//    installed application still opens without the connection. Online, the page always comes from the server.
//    Since each page is a file of its own, the open application also asks for all the build's files at once, in the
//    background (store-build): a page never opened before must open too when the connection is gone.
// And one thing it holds in its memory only, for a few seconds: the secret of the launch, between a page that is
// being reloaded and the page that takes its place (packages/ui/src/lib/launch.ts). It is never written anywhere.
// Everything else goes to the network untouched, above all /api: answers are per user and are never stored here
// (the application keeps its own sealed copy, per user, in core/offline).
const CACHE = 'bv-assets-v1';
const SHELL_CACHE = 'bv-shell-v1';
const SHELL_KEY = '/__app-shell';
const KEEP = [CACHE, SHELL_CACHE];
/** Files kept in all. Far above what one build holds, so storing a build never pushes out its own files. */
const MAX_ENTRIES = 800;
/** Files of earlier builds kept beside the current one, for a tab that still runs them. */
const MAX_OLD_ENTRIES = 200;
/** How long a secret waits for the page that reloads. */
const LAUNCH_KEPT_MS = 15_000;
const BUILD_LIST = '/build-files.json';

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

/** Every file of the current build, a few at a time so that the page being used comes first. */
async function storeBuild() {
  const answer = await fetch(BUILD_LIST, { cache: 'no-store' });
  if (!answer.ok || !(answer.headers.get('content-type') || '').includes('json')) return;
  const files = await answer.json();
  if (!Array.isArray(files)) return;
  const wanted = files.filter((file) => typeof file === 'string' && file.startsWith('/assets/'));
  const cache = await caches.open(CACHE);
  const missing = [];
  for (const file of wanted) if (!(await cache.match(file))) missing.push(file);
  const next = async () => {
    for (let file = missing.shift(); file; file = missing.shift()) {
      const response = await fetch(file);
      const type = response.headers.get('content-type') || '';
      if (response.ok && response.type === 'basic' && !type.startsWith('text/html')) await cache.put(file, response);
    }
  };
  await Promise.all([next(), next(), next()]);
  const current = new Set(wanted);
  const old = (await cache.keys()).filter((key) => !current.has(new URL(key.url).pathname));
  await Promise.all(old.slice(0, Math.max(0, old.length - MAX_OLD_ENTRIES)).map((key) => cache.delete(key)));
}

/** name → { secret, until }. Lost when the browser stops this worker, which is what it is for. */
const launches = new Map();

self.addEventListener('message', (event) => {
  const message = event.data;
  if (!message || typeof message !== 'object') return;
  if (message.type === 'store-build') {
    // Without the connection it is asked again at the next opening.
    event.waitUntil(storeBuild().catch(() => undefined));
  } else if (message.type === 'launch-keep') {
    launches.set(message.name, { secret: message.secret, until: Date.now() + LAUNCH_KEPT_MS });
    event.waitUntil(
      new Promise((resolve) => {
        setTimeout(() => {
          const kept = launches.get(message.name);
          if (kept && kept.until <= Date.now()) launches.delete(message.name);
          resolve();
        }, LAUNCH_KEPT_MS + 50);
      }),
    );
  } else if (message.type === 'launch-take' && event.ports[0]) {
    const kept = launches.get(message.name);
    launches.delete(message.name);
    event.ports[0].postMessage(kept && kept.until > Date.now() ? kept.secret : null);
  }
});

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
