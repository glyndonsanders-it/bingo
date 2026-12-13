// Minimal service worker: makes the app installable and keeps the static shell available on a flaky network.
// Game state is never cached: sockets, /api and /qr always go to the network.
const SHELL = 'shell-v1';
const ASSETS = ['/mafia/noir.css', '/mafia/play.css', '/mafia/common.js', '/mafia/play.js', '/mafia/icon.svg'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || /^\/(socket\.io|api|qr|photo)\//.test(u.pathname)) return;
  // Network first; fall back to the cached shell when offline.
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok && ASSETS.includes(u.pathname)) { const copy = r.clone(); caches.open(SHELL).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request)));
});
