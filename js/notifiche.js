// Notifiche delle scadenze (F8), un riquadro dentro Altro.
// L'app calcola gli avvisi dei prossimi 60 giorni e manda al Worker solo { giorno, quante, prepagata? } con l'iscrizione push
// di questo dispositivo; il Worker li manda all'ora scelta. Riserva: file .ics per il Calendario.
// Contratto: sessioni/dati.md («Sezioni»). Dati e regole: sessioni/dati-notifiche.md.
import './calcoli-scadenze.js';
import './calcoli-notifiche.js';

const N = window.CalcoliNotifiche;
const S = window.CalcoliScadenze;
const SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';
// Indirizzo del Worker pubblicato (worker-notifiche/LEGGIMI.md). Non è un segreto: accetta solo il sito e l'email ammessa.
const WORKER = 'https://finanza-notifiche.djbighouse96.workers.dev';
const CHIAVE_LOCALE = 'fp-notifiche';
const ORE = Array.from({ length: 16 }, (_, i) => i + 7); // 7-22
const ATTESA_INVIO = 2000;
const RINNOVO_GIORNI = 7;

let ctx;
const s = { ricorrenze: [], movimenti: [], conti: [], elenco: [], memoria: {}, firebase: false, lavoro: false, messaggio: null, errore: false, iscrizione: null, allarme: '' };

function el(tag, attributi, ...figli) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attributi || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'selected') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const f of figli.flat(Infinity)) if (f != null && f !== false) e.append(f.nodeType ? f : String(f));
  return e;
}

// ---------- Stato di questo dispositivo ----------

function locale() {
  try { return { attive: false, ora: 9, ...JSON.parse(localStorage.getItem(CHIAVE_LOCALE) || '{}') }; } catch (e) { return { attive: false, ora: 9 }; }
}
function salvaLocale(cambi) { localStorage.setItem(CHIAVE_LOCALE, JSON.stringify({ ...locale(), ...cambi })); }

const supportate = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const suIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const inHome = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// ---------- Dati ----------

const oggi = () => S.oggi();
/** Elenco per il Worker: scadenze e giorni in cui la prepagata non basta (solo un sì, mai il saldo). */
function calcola() {
  const g = oggi();
  const loc = locale();
  const scoperte = S.prepagateScoperte(s.conti, ctx.C.saldi(s.conti, s.movimenti), s.ricorrenze, s.movimenti, g, N.GIORNI + S.PREAVVISO);
  const p = N.avvisiPrepagata(scoperte, g, new Date().getHours(), loc.ora, loc.prepagata);
  s.memoria = p.memoria;
  s.elenco = N.perGiorno(N.avvisi(s.ricorrenze, s.movimenti, g), p.giorni);
}

async function ricarica() {
  const a = ctx.archivio;
  const [ricorrenze, movimenti, conti] = await Promise.all([a.elenco('ricorrenze', { ancheAnnullati: true }), a.elenco('movimenti'), a.elenco('conti')]);
  Object.assign(s, { ricorrenze, movimenti, conti });
  calcola();
}

// ---------- Worker ----------

async function token() {
  const auth = await import(SDK + 'firebase-auth.js');
  const u = auth.getAuth().currentUser;
  if (!u) throw new Error('Accesso scaduto: esci e rientra.');
  return u.getIdToken();
}

const ERRORI = {
  accesso: 'Accesso non riconosciuto: esci e rientra.',
  email: 'Questo account non è ammesso alle notifiche.',
  origine: 'Le notifiche funzionano solo dal sito pubblicato.',
  troppi: 'Ci sono già 5 dispositivi iscritti: disattivane uno.',
  sconosciuto: 'Il Worker non conosce questo dispositivo: disattiva e riattiva.',
};

async function chiama(percorso, corpo) {
  let r;
  try {
    r = await fetch(WORKER.replace(/\/+$/, '') + percorso, {
      method: corpo ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + await token(), ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
  } catch (e) {
    throw new Error(e.message.startsWith('Accesso') ? e.message : 'Serve internet per parlare col servizio delle notifiche.');
  }
  let dati = {};
  try { dati = await r.json(); } catch (e) { /* risposta vuota */ }
  if (!r.ok) throw new Error(ERRORI[dati.errore] || 'Il servizio delle notifiche ha risposto con un errore (' + r.status + ').');
  return dati;
}

async function iscrizioneAttuale() {
  if (!supportate()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

function daB64(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

/** Manda al Worker iscrizione, ora ed elenco. Con forza=false solo se qualcosa è cambiato o è passata una settimana. */
async function invia(forza) {
  const loc = locale();
  if (!loc.attive || !WORKER) return;
  const sub = await iscrizioneAttuale();
  if (!sub) { salvaLocale({ attive: false }); s.iscrizione = null; disegna(); return; }
  calcola();
  const { elenco, memoria } = s;
  const impronta = N.impronta(elenco, loc.ora) + ':' + sub.endpoint.slice(-12);
  const vecchio = !loc.inviato || S.giorniTra(loc.inviato, oggi()) >= RINNOVO_GIORNI;
  if (!forza && impronta === loc.impronta && !vecchio) { salvaLocale({ prepagata: memoria }); return; }
  await chiama('/iscrivi', { iscrizione: sub.toJSON(), ora: loc.ora, avvisi: elenco });
  salvaLocale({ impronta, inviato: oggi(), prepagata: memoria });
}

let timer = null;
function inviaPoi() {
  clearTimeout(timer);
  timer = setTimeout(() => invia(false).catch((e) => console.warn('Notifiche', e.message)), ATTESA_INVIO);
}

// ---------- Azioni ----------

async function lavora(fn) {
  if (s.lavoro) return;
  s.lavoro = true;
  s.messaggio = null;
  disegna();
  try { await fn(); } catch (e) { s.messaggio = e.message; s.errore = true; }
  s.lavoro = false;
  disegna();
}

function attiva() {
  // Il permesso va chiesto subito nel tocco: iOS non lo concede dopo altre attese.
  const permesso = Notification.requestPermission();
  lavora(async () => {
    if (await permesso !== 'granted') {
      throw new Error(suIos() ? 'Permesso negato. Per cambiarlo: Impostazioni dell\'iPhone → Notifiche → Finanza.' : 'Permesso negato dal browser.');
    }
    const { chiave } = await chiama('/chiave');
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: daB64(chiave) });
    s.iscrizione = sub;
    salvaLocale({ attive: true, impronta: null, prepagata: {} });
    await invia(true);
    s.messaggio = 'Notifiche attive. Prova con «Manda una prova».';
    s.errore = false;
  });
}

function disattiva() {
  lavora(async () => {
    const sub = await iscrizioneAttuale();
    salvaLocale({ attive: false, impronta: null, prepagata: {} });
    s.iscrizione = null;
    if (sub) {
      try { await chiama('/disattiva', { endpoint: sub.endpoint }); } finally { await sub.unsubscribe(); }
    }
    s.messaggio = 'Notifiche disattivate su questo dispositivo.';
    s.errore = false;
  });
}

function prova() {
  lavora(async () => {
    const sub = await iscrizioneAttuale();
    if (!sub) throw new Error('Questo dispositivo non è iscritto: tocca «Attiva».');
    await chiama('/prova', { endpoint: sub.endpoint });
    s.messaggio = 'Prova mandata: la notifica arriva entro pochi secondi.';
    s.errore = false;
  });
}

function cambiaOra(ev) {
  const loc = locale();
  salvaLocale({ ora: Number(ev.target.value), prepagata: N.memoriaDopoCambioOra(loc.prepagata, oggi(), new Date().getHours(), loc.ora) });
  lavora(async () => {
    await invia(true);
    s.messaggio = 'Ora dell\'avviso salvata.';
    s.errore = false;
  });
}

function scaricaCalendario() {
  const giorni = s.allarme === '' ? null : Number(s.allarme);
  const { testo, quanti } = N.ics(s.ricorrenze, s.movimenti, oggi(), giorni, Date.now());
  if (!quanti) { ctx.avvisa('Nessuna scadenza nei prossimi 12 mesi.', true); return; }
  const url = URL.createObjectURL(new Blob([testo], { type: 'text/calendar;charset=utf-8' }));
  const a = el('a', { href: url, download: 'scadenze-' + oggi() + '.ics' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  ctx.avvisa(quanti === 1 ? '1 scadenza nel file.' : quanti + ' scadenze nel file.');
}

// ---------- Disegno ----------

function dataLunga(d) {
  const t = new Date(d + 'T12:00:00');
  return t.toLocaleDateString('it-IT', { weekday: 'short', day: '2-digit', month: '2-digit' });
}

function rigaProssimo() {
  const g = s.elenco[0];
  if (!g) return el('p', { class: 'tenue' }, 'Nessun avviso nei prossimi 60 giorni.');
  return el('p', {}, 'Prossimo avviso: ', el('strong', {}, dataLunga(g.giorno)), ' · ',
    [g.quante ? (g.quante === 1 ? '1 scadenza' : g.quante + ' scadenze') : null, g.prepagata ? 'ricarica della prepagata' : null].filter(Boolean).join(' e '));
}

function parteNotifiche() {
  const loc = locale();
  const parti = [el('p', { class: 'tenue' }, 'Avvisi delle scadenze anche ad app chiusa, qualche giorno prima (il preavviso di ogni scadenza). Il testo dice solo quante sono: nomi e importi restano sul telefono.'),
    el('p', { class: 'tenue' }, 'Se la prepagata potrebbe non bastare, l\'avviso arriva 3 giorni prima. Usa il saldo dell\'ultima volta che hai aperto l\'app: segna le spese e le ricariche.')];
  let blocco = null;
  if (!s.firebase) blocco = 'Nel server di prova le notifiche sono spente. Il calendario qui sotto funziona.';
  else if (!WORKER) blocco = 'Il servizio delle notifiche non è ancora pubblicato.';
  else if (suIos() && !inHome()) blocco = 'Aggiungi prima l\'app alla Home: in Safari tocca Condividi → Aggiungi alla schermata Home, poi apri l\'app da lì.';
  else if (!supportate()) blocco = 'Questo dispositivo non riceve notifiche dal sito (sull\'iPhone serve iOS 16.4 o successivo). Usa il calendario qui sotto.';
  else if (Notification.permission === 'denied') blocco = suIos() ? 'Le notifiche sono bloccate. Per sbloccarle: Impostazioni dell\'iPhone → Notifiche → Finanza.' : 'Le notifiche sono bloccate: sbloccale nelle impostazioni del sito nel browser.';

  if (blocco) {
    parti.push(el('p', { class: 'avviso' }, blocco));
    return parti;
  }
  const attive = loc.attive && s.iscrizione;
  parti.push(el('p', { class: 'not-stato' }, 'Stato: ', el('span', { class: 'not-pallino' + (attive ? ' acceso' : '') }), attive ? 'attive su questo dispositivo' : 'spente'));
  if (attive) {
    parti.push(el('label', { class: 'not-campo' }, 'Ora dell\'avviso',
      el('select', { onchange: cambiaOra, disabled: s.lavoro }, ORE.map((h) => el('option', { value: String(h), selected: h === loc.ora }, String(h).padStart(2, '0') + ':00')))));
    parti.push(rigaProssimo());
    parti.push(el('div', { class: 'riga-pulsanti' },
      el('button', { type: 'button', class: 'pulsante', onclick: prova, disabled: s.lavoro }, 'Manda una prova'),
      el('button', { type: 'button', class: 'pulsante', onclick: disattiva, disabled: s.lavoro }, 'Disattiva')));
  } else {
    parti.push(el('div', { class: 'riga-pulsanti' },
      el('button', { type: 'button', class: 'pulsante primario', onclick: attiva, disabled: s.lavoro }, s.lavoro ? 'Attendi…' : 'Attiva')));
  }
  return parti;
}

function parteCalendario() {
  const scelte = [['', 'il preavviso di ogni scadenza'], ['0', 'il giorno stesso'], ['1', '1 giorno prima'], ['2', '2 giorni prima'], ['3', '3 giorni prima'], ['5', '5 giorni prima'], ['7', '7 giorni prima']];
  return [
    el('h3', {}, 'Riserva: Calendario'),
    el('p', { class: 'tenue' }, 'Scarica le scadenze dei prossimi 12 mesi e aprilo nel Calendario, con un allarme alle 9. Qui ci sono nomi e importi. Se cambi le scadenze, scarica di nuovo il file.'),
    el('label', { class: 'not-campo' }, 'Allarme',
      el('select', { onchange: (e) => { s.allarme = e.target.value; } }, scelte.map(([v, t]) => el('option', { value: v, selected: v === s.allarme }, t)))),
    el('div', { class: 'riga-pulsanti' }, el('button', { type: 'button', class: 'pulsante', onclick: scaricaCalendario }, 'Aggiungi al calendario (.ics)')),
  ];
}

function disegna() {
  ctx.elemento.replaceChildren(el('div', { class: 'scheda notifiche' },
    el('h2', {}, 'Notifiche'),
    parteNotifiche(),
    s.messaggio ? el('p', { class: s.errore ? 'errore' : 'not-ok', role: 'status' }, s.messaggio) : null,
    el('hr', { class: 'not-divisore' }),
    parteCalendario()));
}

// ---------- Tocco sulla notifica: si apre la sezione giusta ----------

function vaiDaNotifica(sezione) {
  if (['scadenze', 'altro'].includes(sezione)) ctx.vaiA(sezione);
}

async function aggiornaIscrizione() {
  try { s.iscrizione = await iscrizioneAttuale(); } catch (e) { s.iscrizione = null; }
}

export default {
  async avvia(contesto) {
    ctx = contesto;
    try { s.firebase = !!(await import('./firebase-config.js')).firebaseConfig; } catch (e) { s.firebase = false; }
    const qui = new URL(location.href);
    const vai = qui.searchParams.get('vai');
    if (vai) {
      qui.searchParams.delete('vai');
      history.replaceState(null, '', qui.pathname + qui.search + qui.hash);
      vaiDaNotifica(vai);
    }
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', (ev) => {
        if (ev.data && ev.data.tipo === 'fp-vai') vaiDaNotifica(ev.data.sezione);
      });
    }
    await ricarica();
    await aggiornaIscrizione();
    disegna();
    inviaPoi();
    contesto.suCambio(async (raccolta) => {
      if (!['ricorrenze', 'movimenti', 'conti', 'tutto'].includes(raccolta)) return;
      try { await ricarica(); } catch (e) { return; }
      if (!s.lavoro) disegna();
      inviaPoi();
    });
    // L'app resta aperta per giorni sull'iPhone: al ritorno si ricalcola con la data nuova.
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState !== 'visible') return;
      calcola();
      await aggiornaIscrizione();
      if (!s.lavoro) disegna();
      inviaPoi();
    });
  },
};
