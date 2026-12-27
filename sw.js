// Offline cache. Bump VERSION whenever files change: `node scripts/bump-version.mjs`.
const VERSION = 'fateroll-v51';
const FILES = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './js/main.js',
  './js/game.js',
  './js/games-menu.js',
  './js/ui.js',
  './js/storage.js',
  './js/version.js',
  './js/modes/scorecard.js',
  './js/modes/shutbox.js',
  './js/modes/blow.js',
  './js/dice3d.js',
  './js/roll-sim.js',
  './js/rules.js',
  './js/audio.js',
  './vendor/three.module.min.js',
  './vendor/RoundedBoxGeometry.js',
  './vendor/RoomEnvironment.js',
  './vendor/cannon-es.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Network-first for everything (so updates always arrive), falling back to cache offline.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (new URL(req.url).pathname.endsWith('/version.json')) return; // always straight from the server
  // Give up on a slow network after 4s and serve the cached copy instead.
  // 'no-cache' revalidates with the server instead of trusting the browser's 10-minute HTTP cache.
  const net = Promise.race([fetch(req, { cache: 'no-cache' }), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))]);
  e.respondWith(
    net
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req.mode === 'navigate' ? './index.html' : req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req.mode === 'navigate' ? './index.html' : req, { ignoreSearch: true }).then((hit) => hit || fetch(req))),
  );
});
