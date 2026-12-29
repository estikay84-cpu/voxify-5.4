const CACHE_NAME = 'voxify-polyglot-v5.4-offline';
const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon-180.png',
  './css/app.css',
  './js/core.js',
  './js/fsrs.js',
  './js/grammar.js',
  './js/online_learn.js',
  './js/audio.js',
  './js/native.js',
  './js/studio.js',
  './js/modes.js',
  './js/ui.js',
  './data/german_top5000_v3.json',
  './data/spanish_top5000_v3.json',
  './data/english_top5000_v3.json',
  './data/slang_memes_v2.json',
  './data/morph_de_en_es.json',
  './data/false_friends_dialects.json',
  './data/offline_stories_dialogues_v2.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      }).catch(() => caches.match('./index.html'));
    })
  );
});
