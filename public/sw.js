const CACHE_NAME = 'rhythm-bubbles-v74';
const CORE_ASSETS = [
  './',
  './manifest.webmanifest',
  './src/styles.css',
  './src/main.js',
  './src/ui/AppUI.js',
  './src/game/core/enemies.js',
  './src/game/core/level.js',
  './src/game/core/GameSession.js',
  './src/game/core/GameController.js',
  './src/game/render/GameScene.js',
  './src/game/render/effects.js',
  './src/game/render/views.js',
  './src/game/audio/AudioEngine.js',
  './art/ui/board-frame.webp',
  './art/bubble-garden.webp',
  './art/loading-battle-key-art.webp',
  './art/game-title.webp',
  './art/bubble-normal.webp',
  './art/bubble-target.webp',
  './art/jelly-enemy.webp',
  './art/angler-enemy.webp',
  './art/hermit-enemy.webp',
  './art/manta-enemy.webp',
  './art/puffer-enemy.webp',
  './art/icon-192.png',
  './art/icon-512.png',
  './audio/bubble-garden-groove-v2.wav',
  './audio/tap.wav',
  './audio/correct-pop-1.wav',
  './audio/correct-pop-2.wav',
  './audio/correct-pop-3.wav',
  './audio/wrong-wobble.wav',
  './audio/level-up.wav',
  './audio/enemy-hit.wav',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(CORE_ASSETS.map((asset) => cache.add(asset).catch(() => undefined)))),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
      if (!response || response.status !== 200 || response.type !== 'basic') return response;
      const copy = response.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
      return response;
    })),
  );
});
