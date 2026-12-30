// Offline support. Network first for everything, so a new deploy or a new day's prices show up
// as soon as you are online; the cached copy is used only when the network fails.
// Personal data is in LocalStorage, not here, so clearing this cache never loses purchases.
const CACHE = 'sgpt-v2';
const SHELL = [
  './',
  'index.html',
  'css/style.css',
  'js/app.js',
  'js/util.js',
  'js/purchases.js',
  'js/products.js',
  'js/comparison.js',
  'js/market.js',
  'js/storage.js',
  'js/dashboard.js',
  'js/charts.js',
  'js/bill.js',
  'data/products.json',
  'data/apmc-prices.json',
  'data/retail-prices.json',
  'data/price-history.json',
  'data/egg-wholesale-prices.json',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request, { ignoreSearch: true }).then((hit) => hit ?? Promise.reject(new Error('offline')))),
  );
});
