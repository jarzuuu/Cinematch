// Przy każdej nowej wersji podbij numer.
const PREFIX = 'cinematch-';
const VERSION = PREFIX + 'v0.3.0';
const SHELL = ['./', 'index.html', 'manifest.json', 'js/app.js', 'js/config.js', 'js/db.js', 'js/tmdb.js',
  'js/pick.js', 'js/draw.js', 'js/import.js', 'js/shake.js', 'js/icons.js', 'styles.css', 'fonts/bebas.woff2', 'icons/logo.png', 'icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
// Kasujemy tylko własne stare cache — Chef na tej samej domenie ma swoje
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Najpierw sieć (świeża wersja), bez sieci — cache
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // no-cache: GitHub Pages każe przeglądarce trzymać pliki 10 minut, a my chcemy zawsze pytać o nowsze
  e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.open(VERSION).then((c) => c.match(e.request, { ignoreSearch: true }))));
});
