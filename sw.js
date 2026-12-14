const CACHE = 'au-vol-shell-v2';
const SHELL = ['./','./index.html','./css/styles-v2.css','./js/app-v2.js','./js/core-v2.js','./js/store-v2.js','./js/sync-v2.js','./js/config-v2.js','./css/styles-v1.css','./js/app-v1.js','./js/core-v1.js','./js/store-v1.js','./js/sync-v1.js','./js/config-v1.js','./manifest.webmanifest','./assets/fonts/AtkinsonHyperlegible-Regular.ttf','./assets/fonts/AtkinsonHyperlegible-Bold.ttf','./assets/icons/icon.svg','./assets/icons/icon-192.png','./assets/icons/icon-512.png','./assets/icons/apple-touch-icon.png','./assets/icons/catch.svg','./assets/icons/library.svg','./assets/icons/study.svg','./assets/icons/settings.svg','./assets/icons/search.svg','./assets/icons/chevron.svg','./assets/icons/close.svg'];
self.addEventListener('install', event => {event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));});
self.addEventListener('activate', event => {event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('au-vol-shell-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate' || url.pathname.endsWith('/index.html')) {
    event.respondWith(fetch(event.request).then(response => {
      if (response.ok) {const copy=response.clone();caches.open(CACHE).then(cache=>cache.put('./index.html',copy));}
      return response;
    }).catch(() => caches.match('./index.html')));
    return;
  }
  event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request).then(response => {
    if (response.ok && SHELL.some(path => new URL(path,self.registration.scope).href === url.href)) {
      const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(event.request,copy));
    }
    return response;
  })));
});
