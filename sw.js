/* ICV Control de Riego GPS v0.9.0.
 * Cachea solo el shell publico y Leaflet (biblioteca), NUNCA las credenciales,
 * los resultados JSONP, los puntos GPS ni la cartografia privada. Esta ultima
 * se guarda exclusivamente en IndexedDB luego de una descarga autorizada.
 */
'use strict';
const VERSION = 'icv-riego-shell-v0.9.0';
const PREFIX = 'icv-riego-shell-';
const LIB_CACHE = 'icv-riego-leaflet-v1';
const LIBS = [
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
];
const SHELL = [
  './', './index.html', './supervision.html', './manifest.json',
  './config-publica.js', './ortofoto09.js',
  './icons/icon-192.png', './icons/icon-512.png',
  './icons/apple-touch-icon.png', './icons/logo-icv.jpg'
];
const SHELL_URLS = new Set(SHELL.map(x => new URL(x, self.registration.scope).pathname));
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(SHELL))
    .then(async () => {
      // Las bibliotecas externas se precargan si hay internet; no se interrumpe
      // la instalacion de la PWA si el CDN esta temporalmente inaccesible.
      const cache = await caches.open(LIB_CACHE);
      await Promise.allSettled(LIBS.map(url => cache.add(new Request(url, {mode:'cors'}))));
    }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all([
    caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== VERSION).map(k => caches.delete(k)))),
    self.clients.claim()
  ]));
});
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (LIBS.includes(url.origin+url.pathname)) {
    event.respondWith(caches.open(LIB_CACHE).then(async cache => {
      const saved = await cache.match(req, {ignoreSearch:true});
      if (saved) return saved;
      try {
        const response = await fetch(req);
        if (response.ok) event.waitUntil(cache.put(req, response.clone()));
        return response;
      } catch (_) {return Response.error();}
    }));
    return;
  }
  // NO intercepta Apps Script ni Google Drive ni otros dominios externos.
  if (url.origin !== self.location.origin) return;
  if (!SHELL_URLS.has(url.pathname)) return;
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).then(response => {
      if (response.ok) {
        const c = response.clone();
        event.waitUntil(caches.open(VERSION).then(cache => cache.put(req, c)));
      }
      return response;
    }).catch(async () => {
      const cache = await caches.open(VERSION);
      return (await cache.match(req, {ignoreSearch:true})) ||
        (await cache.match('./index.html')) || Response.error();
    }));
    return;
  }
  event.respondWith(caches.open(VERSION).then(async cache => {
    const saved = await cache.match(req, {ignoreSearch:true});
    const network = fetch(req).then(response => {
      if (response.ok) event.waitUntil(cache.put(req, response.clone()));
      return response;
    }).catch(() => null);
    return saved || await network || Response.error();
  }));
});
