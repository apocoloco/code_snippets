// Keeps a full copy of the app on the device so it opens with no connection.
// Change VERSION whenever any file below changes, or phones keep the old copy.
const VERSION = 'rsvp-1';
const FILES = ['./', 'convert.js', 'lib/jszip.js', 'lib/pdf.js', 'lib/pdf.worker.js',
  'manifest.webmanifest', 'icons/180.png', 'icons/192.png', 'icons/512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  // Other projects can share this origin, so only touch our own caches.
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('rsvp-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(VERSION).then(c => c.match(key, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
});
