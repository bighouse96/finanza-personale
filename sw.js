// Service worker: prima la cache. Aumentare VERSIONE a ogni modifica (anche VERSIONE_APP in js/app.js).
const VERSIONE = 'finanza-0.9.1';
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
  'css/notifiche.css',
  'js/notifiche.js',
  'js/calcoli-notifiche.js',
  'js/importa.js',
  'js/calcoli-importa.js',
  'js/calcoli-ricarica.js',
  'js/blocco.js',
  'js/calcoli-blocco.js',
  'css/blocco.css',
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

// ---------- Notifiche delle scadenze (F8) ----------
// Il Worker manda { titolo, testo, vai, tag } cifrato. iOS vuole sempre una notifica visibile per ogni push.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = {}; }
  e.waitUntil(self.registration.showNotification(d.titolo || 'Finanza', {
    body: d.testo || 'Scadenze in arrivo',
    tag: d.tag || 'finanza',
    icon: 'icone/icona-192.png',
    data: { vai: d.vai === 'altro' ? 'altro' : 'scadenze' },
  }));
});

// Tocco sulla notifica: si apre l'app (o si porta davanti) sulla sezione giusta.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const sezione = (e.notification.data && e.notification.data.vai) || 'scadenze';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((finestre) => {
    const aperta = finestre.find((f) => f.url.startsWith(self.registration.scope));
    if (aperta) {
      aperta.postMessage({ tipo: 'fp-vai', sezione });
      return aperta.focus();
    }
    return self.clients.openWindow(new URL('./?vai=' + sezione, self.registration.scope).href);
  }));
});
