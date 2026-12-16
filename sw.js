// Service worker : fonctionnement hors ligne (coquille de l'appli + carte)
const VERSION = 'bdm-v12';
const SHELL = ['./', 'index.html', 'css/style.css', 'css/themes.css', 'lib/phosphor/thin.css', 'lib/phosphor/Phosphor-Thin.woff2', 'js/app.js', 'js/db.js', 'js/logic.js', 'js/map.js', 'js/recognize.js', 'js/crop.js', 'js/cropui.js',
  'js/data.js', 'lib/d3.min.js', 'lib/topojson-client.min.js', 'data/world.json', 'manifest.webmanifest', 'icons/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => !k.startsWith(VERSION)).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.hostname === 'generativelanguage.googleapis.com') return;
  // réseau d'abord (mises à jour), cache en secours — le module OCR (lib/tesseract) est mis en cache à sa première utilisation
  const local = u.origin === location.origin;
  if (local) {
    e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(VERSION).then(ca => ca.put(e.request, c)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true })));
  }
});
