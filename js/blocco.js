// Blocco all'apertura (F9): copre l'app finché non si sblocca con Face ID, Touch ID, Windows Hello
// o il codice del dispositivo (WebAuthn, senza server). È un blocco dello schermo, non una cifratura.
// Due parti: `inizia()` (chiamata da app.js prima di mostrare qualsiasi dato) e il riquadro in Altro
// (`export default { avvia }`, contratto in sessioni/dati.md «Sezioni»). Dati: sessioni/dati-blocco.md.
import './calcoli-blocco.js';

const B = window.CalcoliBlocco;
const CHIAVE = 'fp-blocco';
const ATTESA_FACE_ID = 60000;

const s = {
  stato: 'aperto', // aperto | coperto (in secondo piano) | bloccato
  nascostoDa: null,
  inVerifica: false,
  esci: null,
  ctx: null,
};
let schermo;

// ---------- Impostazioni di questo dispositivo ----------

const impostazioni = () => B.leggiImpostazioni(localStorage.getItem(CHIAVE));
function salva(cambi) {
  const i = impostazioni();
  localStorage.setItem(CHIAVE, JSON.stringify({ attivo: i.attivo, idPasskey: i.idPasskey, idUtente: i.idUtente, minuti: i.minuti, ...cambi }));
}

const casuale = (n) => crypto.getRandomValues(new Uint8Array(n));

/**
 * Controllo indicativo: su iPhone dalla Home può dire «no» anche quando Face ID funziona,
 * quindi non decide da solo. Torna true, oppure il motivo del «no» (da mostrare all'utente).
 */
async function disponibile() {
  if (!window.isSecureContext) return 'pagina non sicura (serve https)';
  if (!window.PublicKeyCredential) return 'PublicKeyCredential assente';
  try {
    return (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()) ? true : 'il controllo del browser risponde «no»';
  } catch (e) { return 'controllo non riuscito: ' + descriviErrore(e); }
}

/** Nome e messaggio di un errore, senza dati: da riportare se qualcosa non va. */
const descriviErrore = (e) => (e && (e.name || 'Errore') + (e.message ? ': ' + e.message : '')) || String(e);

// ---------- WebAuthn ----------

/** Crea la passkey di questo dispositivo. Lo stesso idUtente sostituisce quella vecchia invece di aggiungerne un'altra. */
async function creaPasskey() {
  const i = impostazioni();
  const idUtente = i.idUtente || B.aBase64url(casuale(16));
  s.inVerifica = true;
  try {
    const cred = await navigator.credentials.create({
      publicKey: {
        rp: { name: 'Finanza personale' },
        user: { id: B.daBase64url(idUtente), name: 'Blocco di Finanza personale', displayName: 'Finanza personale' },
        challenge: casuale(32),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
        attestation: 'none',
        timeout: ATTESA_FACE_ID,
      },
    });
    return { idPasskey: B.aBase64url(new Uint8Array(cred.rawId)), idUtente };
  } finally {
    s.inVerifica = false;
  }
}

/** Chiede Face ID o codice. true solo se il dispositivo ha verificato chi lo usa con la passkey giusta. */
async function verifica() {
  const i = impostazioni();
  if (!i.idPasskey) return false;
  s.inVerifica = true;
  try {
    const cred = await navigator.credentials.get({
      publicKey: {
        challenge: casuale(32),
        allowCredentials: [{ type: 'public-key', id: B.daBase64url(i.idPasskey), transports: ['internal'] }],
        userVerification: 'required',
        timeout: ATTESA_FACE_ID,
      },
    });
    return !!cred && B.aBase64url(new Uint8Array(cred.rawId)) === i.idPasskey &&
      B.utenteVerificato(new Uint8Array(cred.response.authenticatorData));
  } finally {
    s.inVerifica = false;
  }
}

// ---------- Schermo di blocco ----------

function el(tag, attributi, ...figli) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attributi || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const f of figli.flat()) if (f != null && f !== false) e.append(f.nodeType ? f : String(f));
  return e;
}

function creaSchermo() {
  const messaggio = el('p', { class: 'blocco-messaggio', 'aria-live': 'polite' });
  const conferma = el('div', { class: 'blocco-conferma', hidden: true },
    el('p', {}, 'Esci dall\'account? Il blocco si spegne su questo dispositivo. Per rientrare servirà l\'accesso con Google, poi potrai riaccendere il blocco da Altro.'),
    el('div', { class: 'riga-pulsanti centro' },
      el('button', { type: 'button', class: 'pulsante', onclick: () => mostraConferma(false) }, 'Annulla'),
      el('button', { type: 'button', class: 'pulsante pericolo', onclick: esciDalBlocco }, 'Esci')));
  const azioni = el('div', { class: 'blocco-azioni' },
    el('p', { class: 'tenue' }, 'App bloccata'),
    el('button', { type: 'button', class: 'pulsante primario grande', onclick: () => sblocca() }, 'Sblocca'),
    messaggio,
    el('button', { type: 'button', class: 'blocco-link', onclick: () => mostraConferma(true) },
      'Non riesci a sbloccare? Esci e rientra con Google'),
    conferma);
  schermo = el('div', { id: 'blocco', class: 'blocco', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'App bloccata' },
    el('div', { class: 'blocco-centro' },
      el('img', { src: 'icone/icona-192.png', alt: '', class: 'logo', width: '96', height: '96' }),
      el('h1', {}, 'Finanza personale'),
      azioni));
  schermo._messaggio = messaggio;
  schermo._conferma = conferma;
  schermo._azioni = azioni;
  document.body.append(schermo);
}

function mostraConferma(si) {
  schermo._conferma.hidden = !si;
  schermo._messaggio.textContent = '';
  if (si) schermo._conferma.querySelector('button').focus(); // il tasto già scelto è «Annulla»
}

/** Mette lo schermo nello stato voluto. Tutto il resto della pagina diventa inerte finché è coperto. */
function imposta(stato, messaggio) {
  s.stato = stato;
  const coperto = stato !== 'aperto';
  schermo.hidden = !coperto;
  schermo._azioni.hidden = stato !== 'bloccato';
  schermo._messaggio.textContent = messaggio || '';
  if (!coperto) schermo._conferma.hidden = true;
  document.documentElement.classList.toggle('fp-bloccato', coperto);
  for (const figlio of document.body.children) if (figlio !== schermo) figlio.inert = coperto;
}

let sbloccoInCorso = null;
/** Prova a sbloccare. `automatico`: senza tocco (all'apertura); se iOS lo rifiuta non si mostra errore. */
function sblocca(automatico) {
  if (sbloccoInCorso) return sbloccoInCorso;
  sbloccoInCorso = (async () => {
    try {
      if (await verifica()) {
        imposta('aperto');
        return true;
      }
      imposta('bloccato', 'Sblocco non riuscito. Riprova.');
    } catch (e) {
      console.warn('Sblocco:', e.name, e.message);
      if (s.stato !== 'bloccato') return false;
      imposta('bloccato', automatico ? '' : `Sblocco annullato (${descriviErrore(e)}). Riprova. Se il problema resta, esci e rientra con Google.`);
    } finally {
      sbloccoInCorso = null;
    }
    return false;
  })();
  return sbloccoInCorso;
}

function blocca() {
  if (!impostazioni().attivo) return;
  imposta('bloccato');
  sblocca(true);
}

async function esciDalBlocco() {
  salva({ attivo: false });
  disegnaRiquadro();
  try {
    if (s.esci) await s.esci();
  } catch (e) {
    console.warn('Uscita dal blocco:', e);
  }
  imposta('aperto');
}

// ---------- Secondo piano ----------

function nascosta() {
  if (s.inVerifica || !impostazioni().attivo) return;
  if (s.nascostoDa == null) s.nascostoDa = Date.now();
  if (s.stato === 'aperto') imposta('coperto');
}

function visibile() {
  if (s.inVerifica || document.visibilityState !== 'visible') return;
  const da = s.nascostoDa;
  s.nascostoDa = null;
  if (s.stato !== 'coperto') return;
  if (B.deveBloccare(impostazioni(), da, Date.now())) blocca();
  else imposta('aperto');
}

/**
 * Da chiamare all'avvio, prima che si veda qualsiasi dato.
 * `esci`: funzione che esce dall'account (con Firebase spento non serve: il blocco si spegne e basta).
 */
export function inizia({ esci } = {}) {
  s.esci = esci || null;
  creaSchermo();
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'hidden' ? nascosta() : visibile()));
  window.addEventListener('pagehide', nascosta);
  window.addEventListener('pageshow', visibile);
  if (B.bloccaAllApertura(impostazioni())) blocca();
}

// ---------- Riquadro in Altro ----------

const r = { supportato: null, lavoro: false, messaggio: '' };

async function attiva() {
  r.lavoro = true;
  r.messaggio = '';
  disegnaRiquadro();
  try {
    const nuova = await creaPasskey();
    salva({ ...nuova, attivo: true });
    s.ctx.avvisa('Blocco acceso: all\'apertura servirà Face ID o il codice.');
  } catch (e) {
    console.warn('Attivazione del blocco:', e.name, e.message);
    r.messaggio = (e.name === 'NotAllowedError' ? 'Attivazione annullata o non permessa' : 'Attivazione non riuscita') +
      ` (${descriviErrore(e)}).`;
  }
  r.lavoro = false;
  disegnaRiquadro();
}

async function disattiva() {
  r.lavoro = true;
  r.messaggio = '';
  disegnaRiquadro();
  let ok = false;
  let motivo = '';
  try { ok = await verifica(); } catch (e) {
    console.warn('Disattivazione del blocco:', e.name, e.message);
    motivo = ` (${descriviErrore(e)})`;
  }
  if (ok) {
    salva({ attivo: false });
    s.ctx.avvisa('Blocco spento su questo dispositivo.');
  } else {
    r.messaggio = `Per spegnere il blocco serve lo sblocco${motivo}. Riprova.`;
  }
  r.lavoro = false;
  disegnaRiquadro();
}

function disegnaRiquadro() {
  if (!s.ctx) return;
  const i = impostazioni();
  const scelta = el('select', {
    'aria-label': 'Blocca dopo',
    disabled: !i.attivo || r.lavoro,
    onchange: (ev) => { salva({ minuti: Number(ev.target.value) }); disegnaRiquadro(); },
  }, B.MINUTI.map((m) => {
    const o = el('option', { value: String(m) }, B.etichettaMinuti(m));
    o.selected = m === i.minuti;
    return o;
  }));
  let tasti;
  if (i.attivo) {
    tasti = el('div', { class: 'riga-pulsanti' },
      el('button', { type: 'button', class: 'pulsante', disabled: r.lavoro, onclick: blocca }, 'Blocca ora'),
      el('button', { type: 'button', class: 'pulsante', disabled: r.lavoro, onclick: disattiva }, 'Disattiva'));
  } else {
    tasti = el('div', { class: 'riga-pulsanti' },
      el('button', { type: 'button', class: 'pulsante primario', disabled: r.lavoro, onclick: attiva },
        'Attiva con Face ID o codice'));
  }
  const dubbio = typeof r.supportato === 'string';
  s.ctx.elemento.replaceChildren(el('div', { class: 'scheda blocco-riquadro' },
    el('h2', {}, 'Blocco'),
    el('p', { class: 'blocco-stato' },
      el('span', { class: 'blocco-pallino' + (i.attivo ? ' acceso' : '') }),
      i.attivo ? 'Acceso su questo dispositivo' : 'Spento'),
    el('div', { class: 'blocco-campo' },
      el('span', {}, 'Blocca dopo, in secondo piano'), scelta),
    tasti,
    dubbio && !i.attivo
      ? el('p', { class: 'avviso' }, `Il browser dice che Face ID, impronta o codice potrebbero non essere disponibili (${r.supportato}). Puoi provare lo stesso: se non va, qui comparirà il motivo.`)
      : null,
    r.messaggio ? el('p', { class: 'errore' }, r.messaggio) : null,
    el('p', { class: 'tenue' }, 'È un blocco dello schermo: copre l\'app, ma i dati non sono cifrati. Vale solo su questo dispositivo. Se lo sblocco non va, dallo schermo di blocco si esce e si rientra con Google.')));
}

export default {
  async avvia(contesto) {
    s.ctx = contesto;
    disegnaRiquadro();
    r.supportato = await disponibile();
    disegnaRiquadro();
  },
};
