// Guarda la app en el equipo para abrirla sin red. Los datos van aparte (IndexedDB).
const CACHE = 'pi9-9.0.0-lab.36';
const FILES = ['./', 'index.html', 'app.js', 'api.js', 'store.js', 'logic.js', 'config.js', 'xlsx.js',
  'style.css', 'logo.svg', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && !k.startsWith('pi9-modelo')).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// Primero la red (siempre la versión nueva); si no hay red, la copia guardada.
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // Audit y Pallet son apps aparte: este guardado no las toca.
  if (/\/(audit|pallet)\//.test(u.pathname)) return;
  // El modelo de fondo blanco (44 MB) lo guarda bg.js aparte; no pasa por aquí.
  if (u.pathname.includes('/models/')) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
