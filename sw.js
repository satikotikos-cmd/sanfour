// Keeps the app opening without a connection. Online, it always prefers the newest files.
const CACHE = 'sanfour-v1.1.0';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'core.js', 'data.js', 'briefs.js', 'manifest.webmanifest', 'archivo.woff2', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k.startsWith('sanfour-')).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // prices, news and briefs are never cached here
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request, { cache: 'no-cache' }).then((r) => { if (r.ok) cache.put(e.request, r.clone()); return r; });
    if (!saved) return fresh;
    fresh.catch(() => {});
    const slow = new Promise((ok) => setTimeout(() => ok(saved), 3000));
    return Promise.race([fresh.then((r) => (r.ok ? r : saved)).catch(() => saved), slow]);
  })());
});
