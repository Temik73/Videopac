// Offline support, cache first: the app starts straight from the cache, even on a weak or missing connection.
// Each release changes CACHE; the browser then installs the new files in the background and the page offers
// a reload once they are ready. Nothing is fetched from the network while you play.
const CACHE = 'videopac-v14';
const FONTS = ['chakra-petch-latin-500', 'chakra-petch-latin-600', 'chakra-petch-latin-700', 'ibm-plex-sans-latin-400',
  'ibm-plex-sans-latin-500', 'ibm-plex-sans-latin-600', 'ibm-plex-mono-latin-400', 'ibm-plex-mono-latin-500'].map(f => 'fonts/' + f + '-normal.woff2');
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', ...FONTS];
self.addEventListener('install', e => {
  // cache: 'reload' skips the browser's HTTP cache, so a new release never installs stale copies
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(f => fetch(f, { cache: 'reload' }).then(r => { if (!r.ok) throw new Error(f); return c.put(f, r); }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => {
    if (hit) return hit;
    if (e.request.mode === 'navigate') return caches.match('index.html').then(r => r || fetch(e.request));
    return fetch(e.request);
  }));
});
