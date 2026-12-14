// Service worker: prima la cache. Aumentare VERSIONE a ogni modifica (anche VERSIONE_APP in js/app.js).
const VERSIONE = 'finanza-0.5.1';
const CACHE_SDK = 'finanza-sdk-10.14.1';
const FILE = [
  './',
  'index.html',
  'css/stile.css',
  'js/dati.js',
  'js/calcoli.js',
  'js/movimenti.js',
  'js/app.js',
  'js/firebase-config.js',
  'js/scadenze.js',
  'js/calcoli-scadenze.js',
  'css/scadenze.css',
  'js/riepilogo.js',
  'js/calcoli-riepilogo.js',
  'css/riepilogo.css',
  'js/risparmi.js',
  'js/calcoli-risparmi.js',
  'css/risparmi.css',
  'js/coppia.js',
  'js/calcoli-coppia.js',
  'css/coppia.css',
  'js/detrazioni.js',
  'js/calcoli-detrazioni.js',
  'css/detrazioni.css',
  'css/importa.css',
  'js/importa.js',
  'js/calcoli-importa.js',
  'lib/pdfjs/pdf.min.js',
  'lib/pdfjs/pdf.worker.min.js',
  'manifest.json',
  'icone/icona-192.png',
  'icone/icona-512.png',
  'icone/icona-maskable-512.png',
  'icone/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' scavalca la cache HTTP (GitHub Pages manda max-age=600).
  e.waitUntil(caches.open(VERSIONE).then((c) => Promise.all(FILE.map((f) =>
    fetch(new Request(f, { cache: 'reload' })).then((r) => {
      if (!r.ok) throw new Error('File non scaricato: ' + f);
      return c.put(f, r);
    })
  ))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((nomi) => Promise.all(
    nomi.filter((n) => n.startsWith('finanza-') && n !== VERSIONE && n !== CACHE_SDK).map((n) => caches.delete(n))
  )));
});

// La nuova versione si attiva solo quando l'utente preme «Aggiorna».
self.addEventListener('message', (e) => {
  if (e.data === 'aggiorna') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    e.respondWith(caches.open(VERSIONE).then((c) =>
      (req.mode === 'navigate' ? c.match('index.html') : c.match(req, { ignoreSearch: true }))
    ).then((r) => r || fetch(req)));
    return;
  }

  // SDK di Firebase: si tiene in cache per aprire l'app anche offline.
  if (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/10.14.1/')) {
    e.respondWith(caches.open(CACHE_SDK).then((c) => c.match(req).then((r) => r || fetch(req).then((risp) => {
      if (risp.ok) c.put(req, risp.clone());
      return risp;
    }))));
  }
  // Tutto il resto (Firestore, login Google) va in rete senza passare dalla cache.
});
