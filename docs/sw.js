// Offline-Cache: liefert sofort aus dem Cache und holt im Hintergrund Updates.
// Ist der Server nicht erreichbar (oder weg), bleibt einfach der Cache.
const VERSION = 'mxt4wjbw';
const CACHE = `pwa-demo-${VERSION}`;
const DATEIEN = [
  './',
  './index.html',
  './lade.js',
  './data.bin',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(DATEIEN)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((namen) => Promise.all(namen.filter((n) => n.startsWith('pwa-demo-') && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const schluessel = req.mode === 'navigate' ? './index.html' : req;

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const alt = await cache.match(schluessel, { ignoreSearch: true });
    const neu = fetch(req, { cache: 'no-cache' })
      .then((r) => {
        if (r.ok && r.type === 'basic') cache.put(schluessel, r.clone());
        return r;
      })
      .catch(() => null);
    if (alt) { e.waitUntil(neu); return alt; }
    return (await neu) || new Response('Offline', { status: 503 });
  })());
});
