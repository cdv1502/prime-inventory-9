// Stock de Irvington: siempre pide la versión nueva de la página (sin esperar los 10 minutos de caché de GitHub).
// No guarda nada: sin red, el navegador muestra su error normal.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (e.request.mode === 'navigate' || /\.(html|js|webmanifest)$/.test(u.pathname)) e.respondWith(fetch(e.request, { cache: 'no-cache' }));
});
