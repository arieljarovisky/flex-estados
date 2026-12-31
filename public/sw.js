// Guarda solo la app, nunca los pedidos: tienen datos de compradores.
const CAJA = 'app';
const APP = ['/', '/app.js', '/logica.js', '/estilo.css', '/archivo.woff2', '/manifest.webmanifest', '/icono-192.png'];

self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CAJA).then((c) => c.addAll(APP))); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !APP.includes(u.pathname)) return;
  const red = fetch(e.request).then(async (r) => {
    if (r.ok) await (await caches.open(CAJA)).put(u.pathname, r.clone());
    return r;
  });
  e.waitUntil(red.catch(() => {}));
  // Primero internet, así siempre se usa la última versión. Con mala señal, a los 3 segundos abre la guardada.
  e.respondWith((async () => {
    const guardada = await caches.match(u.pathname);
    if (!guardada) return red;
    return Promise.race([red.catch(() => guardada), new Promise((r) => setTimeout(() => r(guardada), 3000))]);
  })());
});
