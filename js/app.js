// Finanza personale: avvio, accesso, sezioni, aggiornamenti e copia di sicurezza.
// I dati passano tutti da window.Dati (js/dati.js).
import { firebaseConfig } from './firebase-config.js';
import { inizia as iniziaBlocco } from './blocco.js'; // F9

const VERSIONE_APP = '0.9.0'; // uguale a VERSIONE in sw.js
const SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';
const GIORNI_PROMEMORIA_COPIA = 7;
const D = window.Dati;
const C = window.Calcoli;

const $ = (id) => document.getElementById(id);
const stato = { archivio: null, utente: null, fb: null, sezione: 'movimenti', inAttesa: 0 };

// ---------- Messaggi e conferme (niente alert/confirm) ----------

let timerAvviso = null;
function avvisa(testo, errore) {
  const el = $('avviso');
  el.textContent = testo;
  el.classList.toggle('errore', !!errore);
  el.hidden = false;
  clearTimeout(timerAvviso);
  timerAvviso = setTimeout(() => { el.hidden = true; }, errore ? 6000 : 3000);
}

function chiedi(titolo, testo, etichettaSi, etichettaNo) {
  return new Promise((risolvi) => {
    $('finestra-titolo').textContent = titolo;
    $('finestra-testo').textContent = testo;
    $('finestra-si').textContent = etichettaSi || 'Conferma';
    $('finestra-no').textContent = etichettaNo || 'Annulla';
    $('finestra').hidden = false;
    $('finestra-no').focus(); // il tasto già scelto è sempre «no»
    const chiudi = (valore) => {
      $('finestra').hidden = true;
      $('finestra-si').onclick = $('finestra-no').onclick = null;
      risolvi(valore);
    };
    $('finestra-si').onclick = () => chiudi(true);
    $('finestra-no').onclick = () => chiudi(false);
  });
}

function mostraSchermo(nome) {
  for (const s of ['avvio', 'accesso', 'app']) $('schermo-' + s).hidden = s !== nome;
}

// ---------- Aggiornamenti dell'app ----------

let aggiornamentoChiesto = false;
async function registraServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  let reg;
  try {
    reg = await navigator.serviceWorker.register('sw.js');
  } catch (e) {
    console.warn('Service worker non registrato', e);
    return;
  }
  const mostra = (sw) => {
    $('barra-aggiorna').hidden = false;
    $('btn-aggiorna').onclick = () => {
      aggiornamentoChiesto = true;
      sw.postMessage('aggiorna');
    };
  };
  if (reg.waiting && navigator.serviceWorker.controller) mostra(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const nuovo = reg.installing;
    if (!nuovo) return;
    nuovo.addEventListener('statechange', () => {
      if (nuovo.state === 'installed' && navigator.serviceWorker.controller) mostra(nuovo);
    });
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (aggiornamentoChiesto) location.reload();
  });
  const controlla = () => reg.update().catch(() => {});
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') controlla(); });
  window.addEventListener('focus', controlla);
  setInterval(controlla, 15 * 60 * 1000);
}

// ---------- Firebase ----------

function inLocale() {
  const h = location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost');
}

async function caricaFirebase() {
  const [app, auth, fs] = await Promise.all([
    import(SDK + 'firebase-app.js'),
    import(SDK + 'firebase-auth.js'),
    import(SDK + 'firebase-firestore.js'),
  ]);
  const fbApp = app.initializeApp(firebaseConfig);
  const db = fs.initializeFirestore(fbApp, {
    localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }),
  });
  return { auth, fs, db, a: auth.getAuth(fbApp) };
}

/** Motore per Firestore. Le scritture non aspettano il server: offline restano in coda. */
function motoreFirestore(fb) {
  const { fs, db } = fb;
  const conCache = async (dalServer, dallaCache) => {
    try { return await dalServer(); } catch (e) {
      if (e && e.code === 'unavailable') return dallaCache();
      throw e;
    }
  };
  return {
    scrivi(percorso, id, voce) {
      stato.inAttesa++;
      aggiornaStatoSync();
      fs.setDoc(fs.doc(db, percorso, id), voce)
        .catch((e) => avvisa('Salvataggio rifiutato dal server: ' + (e.code || e.message), true))
        .finally(() => { stato.inAttesa--; aggiornaStatoSync(); });
      return Promise.resolve();
    },
    async leggi(percorso, id) {
      const rif = fs.doc(db, percorso, id);
      try {
        const d = await conCache(() => fs.getDoc(rif), () => fs.getDocFromCache(rif));
        return d.exists() ? d.data() : null;
      } catch (e) {
        if (e && e.code === 'unavailable') return null; // non in cache e senza rete
        throw e;
      }
    },
    async leggiTutti(percorso) {
      const rif = fs.collection(db, percorso);
      const q = await conCache(() => fs.getDocs(rif), () => fs.getDocsFromCache(rif));
      return q.docs.map((d) => d.data());
    },
  };
}

function aggiornaStatoSync() {
  const el = $('stato-sync');
  if (!stato.fb) { el.textContent = 'Prova'; el.className = 'stato-sync'; return; }
  if (!navigator.onLine) {
    el.textContent = stato.inAttesa ? `Offline (${stato.inAttesa} in attesa)` : 'Offline';
    el.className = 'stato-sync attesa';
  } else if (stato.inAttesa) {
    el.textContent = `Invio… (${stato.inAttesa})`;
    el.className = 'stato-sync attesa';
  } else {
    el.textContent = 'Sincronizzato';
    el.className = 'stato-sync';
  }
}
window.addEventListener('online', aggiornaStatoSync);
window.addEventListener('offline', aggiornaStatoSync);

async function accedi() {
  const { auth, a } = stato.fb;
  const fornitore = new auth.GoogleAuthProvider();
  // F9: dopo l'uscita dallo schermo di blocco si chiede a Google di rifare l'accesso (max_age 0).
  fornitore.setCustomParameters(localStorage.getItem(CHIAVE_RIENTRO) ? { prompt: 'select_account', max_age: '0' } : { prompt: 'select_account' });
  try {
    await auth.signInWithPopup(a, fornitore);
  } catch (e) {
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') {
      await auth.signInWithRedirect(a, fornitore);
    } else if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') {
      $('accesso-messaggio').textContent = 'Accesso non riuscito: ' + (e.code || e.message);
    }
  }
}

/** L'email ammessa la conoscono solo le regole: si prova a leggere e si guarda la risposta. */
async function controllaAmmesso(utente) {
  const { fs, db } = stato.fb;
  const chiave = 'fp-ammesso:' + utente.uid;
  try {
    await fs.getDocFromServer(fs.doc(db, 'utenti', utente.uid, 'impostazioni', 'generali'));
    localStorage.setItem(chiave, '1');
    return 'si';
  } catch (e) {
    console.warn('Controllo accesso:', e.code, e.message, '| email verificata:', utente.emailVerified);
    if (e.code === 'permission-denied') { localStorage.removeItem(chiave); return 'no'; }
    if (localStorage.getItem(chiave) === '1') return 'si'; // offline, già verificato in passato
    return 'rete';
  }
}

async function avviaConFirebase() {
  try {
    stato.fb = await caricaFirebase();
  } catch (e) {
    mostraSchermo('accesso');
    $('btn-accedi').hidden = true;
    $('accesso-messaggio').textContent = 'Non riesco a caricare Firebase. Serve internet al primo avvio.';
    return;
  }
  const { auth, a } = stato.fb;
  $('btn-accedi').onclick = accedi;
  auth.getRedirectResult(a).catch((e) => {
    $('accesso-messaggio').textContent = 'Accesso non riuscito: ' + (e.code || e.message);
  });
  auth.onAuthStateChanged(a, async (utente) => {
    if (!utente) {
      stato.utente = null;
      mostraSchermo('accesso');
      return;
    }
    const esito = await controllaAmmesso(utente);
    if (esito === 'no') {
      await auth.signOut(a);
      mostraSchermo('accesso');
      $('accesso-messaggio').textContent = `L'account ${utente.email} non è ammesso. Accedi con l'account giusto.`;
      return;
    }
    if (esito === 'rete') {
      await auth.signOut(a);
      mostraSchermo('accesso');
      $('accesso-messaggio').textContent = 'Serve internet per il primo accesso. Riprova quando sei in linea.';
      return;
    }
    entra(utente, motoreFirestore(stato.fb));
  });
}

function avviaInProva() {
  $('barra-prova').hidden = false;
  entra({ uid: 'prova', email: 'prova (nessun account)' }, new D.MotoreLocale(localStorage, 'fp-prova:'));
}

function entra(utente, motore) {
  stato.utente = utente;
  stato.archivio = new D.Archivio(motore, { uid: utente.uid });
  $('account-email').textContent = 'Accesso come ' + utente.email;
  $('btn-esci').hidden = !stato.fb;
  localStorage.removeItem(CHIAVE_RIENTRO); // F9
  mostraSchermo('app');
  aggiornaStatoSync();
  aggiornaInfoCopia();
  disegnaProve();
  avviaSezioni();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}

// ---------- Sezioni ----------

const TITOLI = { movimenti: 'Movimenti', scadenze: 'Scadenze', riepilogo: 'Riepilogo', risparmi: 'Risparmi', coppia: 'Coppia', altro: 'Altro' };
function vaiA(sezione) {
  stato.sezione = sezione;
  document.querySelectorAll('.sezione').forEach((s) => { s.hidden = s.dataset.sezione !== sezione; });
  document.querySelectorAll('.schede-basso button').forEach((b) => b.classList.toggle('attiva', b.dataset.vai === sezione));
  $('titolo-sezione').textContent = TITOLI[sezione];
  window.scrollTo(0, 0);
}
document.querySelectorAll('.schede-basso button').forEach((b) => b.addEventListener('click', () => vaiA(b.dataset.vai)));

// ---------- Moduli delle sezioni (contratto in sessioni/dati.md, «Sezioni») ----------
// Ogni sezione è un file js/<sezione>.js con `export default { avvia(contesto) }`, registrato qui con una riga.

function avviaSezioni() {
  if (stato.sezioniAvviate) { segnalaCambio('tutto', 'app'); return; } // nuovo accesso: le sezioni ricaricano
  stato.sezioniAvviate = true;
  registra('movimenti'); // F1
  registra('scadenze'); // F2
  registra('riepilogo'); // F3
  registra('risparmi'); // F4
  registra('coppia'); // F5
  registra('detrazioni'); // F6 (riquadro dentro Altro)
  registra('importa'); // F7 (riquadro dentro Altro)
  registra('notifiche'); // F8 (riquadro dentro Altro)
  registra('blocco'); // F9 (riquadro dentro Altro)
}

function segnalaCambio(raccolta, daChi) {
  document.dispatchEvent(new CustomEvent('fp:cambio', { detail: { raccolta, daChi } }));
}

async function registra(nome) {
  const elemento = document.querySelector(`[data-sezione="${nome}"]`);
  const contesto = {
    nome,
    elemento,
    get archivio() { return stato.archivio; },
    get utente() { return { uid: stato.utente.uid, email: stato.utente.email }; },
    D,
    C,
    avvisa,
    chiedi,
    vaiA,
    segnalaCambio: (raccolta) => segnalaCambio(raccolta, nome),
    suCambio: (fn) => document.addEventListener('fp:cambio', (ev) => fn(ev.detail.raccolta, ev.detail.daChi)),
  };
  try {
    const modulo = await import(`./${nome}.js`);
    await modulo.default.avvia(contesto);
  } catch (e) {
    console.error('Sezione ' + nome, e);
    const div = document.createElement('div');
    div.className = 'vuoto';
    const p = document.createElement('p');
    p.className = 'errore';
    p.textContent = 'Questa sezione non si è avviata: ' + e.message;
    div.append(p);
    elemento.replaceChildren(div);
  }
}

// ---------- Copia di sicurezza ----------

const CHIAVE_ULTIMA_COPIA = 'fp-ultima-copia';
function aggiornaInfoCopia() {
  const ultima = Number(localStorage.getItem(CHIAVE_ULTIMA_COPIA)) || 0;
  $('copia-ultima').textContent = ultima
    ? 'Ultima copia scaricata: ' + new Date(ultima).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' })
    : 'Nessuna copia scaricata da questo dispositivo.';
  const vecchia = !ultima || Date.now() - ultima > GIORNI_PROMEMORIA_COPIA * 86400000;
  $('copia-promemoria').hidden = !(ultima && vecchia);
  $('pallino-altro').hidden = !(ultima && vecchia);
}

$('btn-scarica').addEventListener('click', async () => {
  try {
    const copia = await stato.archivio.esporta();
    const testo = JSON.stringify(copia, null, 1);
    const oggi = new Date().toISOString().slice(0, 10);
    const nome = `finanza-copia-${oggi}.json`;
    const blob = new Blob([testo], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    localStorage.setItem(CHIAVE_ULTIMA_COPIA, String(Date.now()));
    aggiornaInfoCopia();
    const n = Object.values(copia.raccolte).reduce((t, v) => t + v.length, 0);
    avvisa(`Copia scaricata: ${n} voci.`);
  } catch (e) {
    avvisa('Copia non riuscita: ' + e.message, true);
  }
});

$('btn-ripristina').addEventListener('click', () => $('file-ripristino').click());
$('file-ripristino').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  let copia;
  try {
    copia = JSON.parse(await file.text());
    if (!copia || copia.app !== 'finanza-personale' || typeof copia.raccolte !== 'object') throw new Error();
  } catch (e) {
    avvisa('Il file non è una copia di Finanza personale.', true);
    return;
  }
  const n = Object.values(copia.raccolte).reduce((t, v) => t + (Array.isArray(v) ? v.length : 0), 0);
  const quando = copia.esportato ? new Date(copia.esportato).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' }) : 'data sconosciuta';
  const ok = await chiedi(
    'Ripristinare la copia?',
    `La copia del ${quando} contiene ${n} voci. Le voci diverse prendono il valore della copia, e quello attuale resta nella loro storia. Niente viene cancellato.`,
    'Ripristina'
  );
  if (!ok) return;
  try {
    const e = await stato.archivio.ripristinaCopia(copia);
    segnalaCambio('tutto', 'app');
    avvisa(`Ripristino fatto: ${e.nuove} nuove, ${e.sostituite} sostituite, ${e.uguali} già uguali` + (e.scartate ? `, ${e.scartate} scartate` : '') + '.');
    disegnaProve();
  } catch (err) {
    avvisa('Ripristino non riuscito: ' + err.message, true);
  }
});

// ---------- Prova dell'archivio ----------

async function disegnaProve() {
  const ul = $('elenco-prove');
  let voci = [];
  try {
    voci = await stato.archivio.elenco('prove', { ancheAnnullati: true });
  } catch (e) {
    ul.innerHTML = '';
    return;
  }
  voci.sort((a, b) => b.creato - a.creato);
  ul.replaceChildren(...voci.slice(0, 10).map((v) => {
    const li = document.createElement('li');
    li.classList.toggle('annullata', v.annullato);
    const testo = document.createElement('span');
    testo.className = 'voce-testo';
    testo.textContent = D.scriviImporto(v.importo) + ' €';
    const det = document.createElement('small');
    const modifiche = (v.storia || []).length;
    det.textContent = new Date(v.creato).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' }) +
      (v.annullato ? ' · annullata' : '') + (modifiche ? ` · storia: ${modifiche}` : '');
    testo.appendChild(det);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pulsante piccolo';
    btn.textContent = v.annullato ? 'Ripristina' : 'Annulla';
    btn.onclick = async () => {
      try {
        await (v.annullato ? stato.archivio.ripristina('prove', v.id) : stato.archivio.annulla('prove', v.id));
        disegnaProve();
      } catch (e) { avvisa(e.message, true); }
    };
    li.append(testo, btn);
    return li;
  }));
}

$('form-prova').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const campo = $('prova-importo');
  const errore = $('prova-errore');
  let importo;
  try {
    importo = D.leggiImporto(campo.value);
  } catch (e) {
    errore.textContent = e.message;
    errore.hidden = false;
    return;
  }
  errore.hidden = true;
  try {
    await stato.archivio.crea('prove', { importo, nota: 'Voce di prova' });
    campo.value = '';
    avvisa(`Salvata: ${D.scriviImporto(importo)} €`);
    disegnaProve();
  } catch (e) {
    avvisa('Salvataggio non riuscito: ' + e.message, true);
  }
});

$('btn-esci').addEventListener('click', async () => {
  if (!stato.fb) return;
  const ok = await chiedi('Uscire?', 'Per rientrare servirà di nuovo l\'accesso con Google.', 'Esci');
  if (ok) await stato.fb.auth.signOut(stato.fb.a);
});

// ---------- Avvio ----------

// F9: il blocco parte per primo, prima che si veda qualsiasi dato. «Esci» dallo schermo di blocco esce dall'account.
const CHIAVE_RIENTRO = 'fp-blocco-rientro';
iniziaBlocco({
  esci: async () => {
    if (!stato.fb) return; // in prova il blocco si spegne e basta
    localStorage.setItem(CHIAVE_RIENTRO, '1');
    mostraSchermo('accesso');
    await stato.fb.auth.signOut(stato.fb.a);
  },
});
$('versione-app').textContent = VERSIONE_APP;
registraServiceWorker();
if (firebaseConfig) {
  avviaConFirebase();
} else if (inLocale()) {
  avviaInProva();
} else {
  mostraSchermo('accesso');
  $('btn-accedi').hidden = true;
  $('accesso-messaggio').textContent = 'Configurazione di Firebase mancante.';
}
