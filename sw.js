// オフラインでも開けるように、アプリ本体をキャッシュする Service Worker。
// ファイルを更新したら CACHE_VERSION の数字を上げてください。
const CACHE_VERSION = 'tintory-v1';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './config.js',
  './store.js',
  './drive.js',
  './app.js',
  './manifest.webmanifest',
  './vendor/chart.umd.min.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_VERSION).then((c) => c.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Google の API や認証は常にネットワークへ（キャッシュしない）
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;

  // ネットワーク優先、失敗したらキャッシュ（更新がすぐ反映されるように）
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE_VERSION).then((c) => c.put(event.request, copy));
        return res;
      })
      .catch(() =>
        caches.match(event.request, { ignoreSearch: true }).then((r) => r || caches.match('./index.html'))
      )
  );
});
