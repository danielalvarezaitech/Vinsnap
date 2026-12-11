/* VIN Snap offline helper (service worker)
   - Saves the app itself and the scanning libraries the first time they load.
   - App page: tries the network first (so updates arrive), falls back to the saved copy when offline.
   - Libraries (jsDelivr / unpkg / tessdata): saved copy first; they are versioned and never change.
   - Vehicle details (NHTSA) and the cloud plate reader always go to the network. */
const VERSION = 'vinsnap-v3';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png', './icon-maskable-512.png'];
const LIB_HOSTS = /^https:\/\/(cdn\.jsdelivr\.net|unpkg\.com|tessdata\.projectnaptha\.com)\//;
// served from our own site so the text reader runs as a same-site worker (needed for it to work offline)
const VENDOR = { 'tesseract-worker.min.js': 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js' };

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await Promise.all(SHELL.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => {})));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('vinsnap-') && k !== VERSION) {
      // carry the big library files over to the new version instead of downloading them again
      const old = await caches.open(k), neu = await caches.open(VERSION);
      for (const r of await old.keys()) if (LIB_HOSTS.test(r.url) || r.url.includes('/vendor/')) { const res = await old.match(r); if (res) await neu.put(r, res); }
      await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

async function cacheFirst(req, fetchUrl, asScript) {
  const c = await caches.open(VERSION);
  const hit = await c.match(req, { ignoreVary: true });
  if (hit) return hit;
  let res = await fetch(fetchUrl || req, fetchUrl ? { mode: 'cors', credentials: 'omit' } : undefined);
  if (asScript && res.ok) res = new Response(await res.blob(), { status: 200, headers: { 'Content-Type': 'application/javascript' } });
  if (res.ok || res.type === 'opaque') c.put(req, res.clone()).catch(() => {});
  return res;
}
async function networkFirst(req) {
  const c = await caches.open(VERSION);
  try {
    const res = await Promise.race([fetch(req), new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 4000))]);
    if (res.ok) c.put(req.mode === 'navigate' ? './index.html' : req, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    return (await c.match(req, { ignoreSearch: true })) || (await c.match('./index.html')) || (await c.match('./')) || Response.error();
  }
}

self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    const name = url.pathname.split('/').pop();
    if (url.pathname.includes('/vendor/') && VENDOR[name]) return e.respondWith(cacheFirst(req, VENDOR[name], true));
    if (req.mode === 'navigate' || name === '' || name === 'index.html') return e.respondWith(networkFirst(req));
    if (name === 'sw.js') return;
    return e.respondWith(networkFirst(req));
  }
  if (LIB_HOSTS.test(req.url)) return e.respondWith(cacheFirst(req));
  // everything else (NHTSA, Plate Recognizer, lookup sites): straight to the network
});
