// Sezione Movimenti (F1): primo avvio, saldi e disponibile, inserimento veloce, giroconti,
// elenco per giorno, ricerca, dettaglio con storia, annulla e ripristina.
// Contratto delle sezioni: sessioni/dati.md («Sezioni»). Calcoli in js/calcoli.js, dati in js/dati.js.
// Casella «Detraibile 730» (F6): regole in js/calcoli-detrazioni.js, dati in sessioni/dati-detrazioni.md.
import './calcoli-detrazioni.js';
import './calcoli-risparmi.js'; // collegamento con il versamento al fondo (F10)
import './calcoli-ricarica.js'; // commissione della ricarica prepagata (F13)
const CD = window.CalcoliDetrazioni;
const RF = window.CalcoliRisparmi;
const RI = window.CalcoliRicarica;

const CHIAVE_BOZZA = 'fp-bozza-movimento';
const MAX_RIGHE = 300;

const SCORCIATOIE = [
  { nome: 'Ricarica', titolo: 'Ricarica prepagata', da: 'banca', a: 'prepagata', nota: 'ricarica' },
  { nome: 'Prelievo', titolo: 'Prelievo', da: 'banca', a: 'contanti', nota: 'prelievo' },
  { nome: 'Da parte', titolo: 'Metti da parte', da: 'contanti', a: 'daparte', nota: 'messi da parte' },
];

let ctx, D, C;
const s = { conti: [], categorie: [], movimenti: [], cerca: '', soloConto: null, annullati: false, righe: MAX_RIGHE };
let viste = null; // elementi della vista elenco, creati una volta sola

// ---------- Aiuti ----------

function el(tag, attributi, ...figli) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attributi || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const f of figli.flat(Infinity)) if (f != null && f !== false) e.append(f.nodeType ? f : String(f));
  return e;
}
const euro = (c) => D.scriviImporto(c) + ' €';
const perOrdine = (a, b) => (a.ordine || 0) - (b.ordine || 0) || (a.nome < b.nome ? -1 : 1);
const contiVivi = () => s.conti.filter((c) => !c.annullato).sort(perOrdine);
const conto = (id) => s.conti.find((c) => c.id === id);
const categoria = (id) => s.categorie.find((c) => c.id === id);
const nomeConto = (id) => (conto(id) || {}).nome || 'conto sconosciuto';
/** Movimenti su cui basare le proposte: le commissioni nascono da sole e non dicono niente sulle abitudini. */
const scelti = () => s.movimenti.filter((m) => !m.ricarica);
function nomi() {
  const n = { conti: {}, categorie: {} };
  s.conti.forEach((c) => { n.conti[c.id] = c.nome; });
  s.categorie.forEach((c) => { n.categorie[c.id] = c.nome; });
  return n;
}
function giornoLeggibile(data) {
  const oggi = C.dataLocale();
  const [a, m, g] = data.split('-').map(Number);
  const d = new Date(a, m - 1, g);
  const testo = d.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', year: a === new Date().getFullYear() ? undefined : 'numeric' });
  if (data === oggi) return 'Oggi, ' + testo;
  if (data === C.spostaData(oggi, -1)) return 'Ieri, ' + testo;
  return testo.charAt(0).toUpperCase() + testo.slice(1);
}
function quandoLeggibile(ms) {
  return new Date(ms).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}
/** Frase breve di un movimento: titolo e dettaglio. */
function frase(m) {
  if (m.tipo === 'giroconto') {
    return { titolo: nomeConto(m.conto) + ' → ' + nomeConto(m.contoA), dettaglio: [m.nota].filter(Boolean).join(' · ') };
  }
  const k = categoria(m.categoria);
  return {
    titolo: m.versamentoFondo && m.tipo === 'uscita' ? 'Versamento al fondo' : k ? k.nome : 'Senza categoria',
    dettaglio: [nomeConto(m.conto), m.tramite === 'paypal' ? 'PayPal' : m.tramite, m.nota ? '«' + m.nota + '»' : ''].filter(Boolean).join(' · '),
  };
}
const segno = (m) => (m.tipo === 'uscita' ? '− ' : m.tipo === 'entrata' ? '+ ' : '↔ ');

// ---------- Caricamento ----------

async function ricarica() {
  try {
    const a = ctx.archivio;
    const [conti, categorie, movimenti] = await Promise.all([
      a.elenco('conti', { ancheAnnullati: true }),
      a.elenco('categorie', { ancheAnnullati: true }),
      a.elenco('movimenti', { ancheAnnullati: true }),
    ]);
    Object.assign(s, { conti, categorie, movimenti });
  } catch (e) {
    ctx.elemento.replaceChildren(el('div', { class: 'vuoto' }, el('p', { class: 'errore' }, 'Non riesco a leggere i dati: ' + e.message)));
    viste = null;
    return;
  }
  disegna();
}

function disegna() {
  if (!contiVivi().length) { viste = null; disegnaPrimoAvvio(); return; }
  if (!viste) costruisciElenco();
  aggiornaSaldi();
  aggiornaElenco();
}

/** Sostituisce o aggiunge una voce nella copia in memoria. */
function metti(lista, voce) {
  const i = lista.findIndex((x) => x.id === voce.id);
  if (i === -1) lista.push(voce); else lista[i] = voce;
}

// ---------- Primo avvio ----------

function disegnaPrimoAvvio() {
  const campi = {};
  const errori = {};
  const righe = D.CONTI_DI_PARTENZA.map((c) => {
    campi[c.id] = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': 'Saldo di ' + c.nome, class: 'campo-importo-piccolo' });
    errori[c.id] = el('p', { class: 'errore piccolo', hidden: true });
    return el('div', { class: 'riga-saldo' },
      el('label', {}, c.nome, c.daParte ? el('small', { class: 'tenue' }, 'fuori dal disponibile') : null),
      campi[c.id], errori[c.id]);
  });
  const data = el('input', { type: 'date', value: C.dataLocale(), 'aria-label': 'Data dei saldi' });
  const esito = el('p', { class: 'errore', hidden: true });
  const tasto = el('button', { type: 'submit', class: 'pulsante primario grande largo' }, 'Inizia');
  const form = el('form', { class: 'scheda', autocomplete: 'off', onsubmit: async (ev) => {
    ev.preventDefault();
    const saldi = {};
    let ok = true;
    for (const c of D.CONTI_DI_PARTENZA) {
      errori[c.id].hidden = true;
      try {
        if (campi[c.id].value.trim() === '') throw new Error('Scrivi il saldo (anche 0).');
        saldi[c.id] = D.leggiImporto(campi[c.id].value);
      } catch (e) {
        errori[c.id].textContent = e.message;
        errori[c.id].hidden = false;
        ok = false;
      }
    }
    if (!ok) return;
    tasto.disabled = true;
    try {
      await ctx.archivio.creaPartenza(saldi, data.value);
      ctx.avvisa('Conti e categorie creati.');
      ctx.segnalaCambio('conti');
      await ricarica();
    } catch (e) {
      esito.textContent = 'Non riuscito: ' + e.message;
      esito.hidden = false;
      tasto.disabled = false;
    }
  } },
  el('h2', {}, 'Benvenuto! Quanto c\'è oggi su ogni conto?'),
  el('p', { class: 'tenue' }, 'Scrivi all\'italiana, ad esempio 1.200,50. Se un conto è vuoto scrivi 0.'),
  righe,
  el('div', { class: 'riga-saldo' }, el('label', {}, 'Saldi al'), data),
  esito, tasto);
  ctx.elemento.replaceChildren(form);
}

// ---------- Elenco con saldi ----------

function costruisciElenco() {
  const cerca = el('input', { type: 'search', placeholder: 'Cerca: nota, categoria, importo…', 'aria-label': 'Cerca', value: s.cerca, enterkeyhint: 'search',
    oninput: () => { s.cerca = cerca.value; s.righe = MAX_RIGHE; aggiornaElenco(); } });
  const annullati = el('input', { type: 'checkbox', checked: s.annullati, onchange: () => { s.annullati = annullati.checked; aggiornaElenco(); } });
  viste = {
    disponibile: el('strong', { class: 'importo-grande' }),
    conti: el('div', { class: 'conti-griglia' }),
    scorciatoie: el('div', { class: 'scorciatoie' }),
    filtro: el('div', { class: 'filtro' }),
    elenco: el('div', { class: 'elenco-giorni' }),
  };
  ctx.elemento.replaceChildren(
    el('div', { class: 'scheda saldi' },
      el('div', { class: 'riga-disponibile' }, el('span', {}, 'Disponibile'), viste.disponibile),
      viste.conti, viste.scorciatoie),
    el('div', { class: 'barra-cerca' }, cerca, el('label', { class: 'spunta' }, annullati, 'annullati')),
    viste.filtro,
    viste.elenco,
    el('button', { type: 'button', class: 'tasto-nuovo', 'aria-label': 'Nuovo movimento', onclick: () => apriForm() }, '+'),
  );
}

function aggiornaSaldi() {
  const saldi = C.saldi(s.conti, s.movimenti);
  viste.disponibile.textContent = euro(C.disponibile(s.conti, saldi));
  viste.conti.replaceChildren(...contiVivi().map((c) => el('button', {
    type: 'button',
    class: 'conto-saldo' + (c.daParte ? ' da-parte' : '') + (s.soloConto === c.id ? ' scelto' : ''),
    'aria-pressed': String(s.soloConto === c.id),
    onclick: () => { s.soloConto = s.soloConto === c.id ? null : c.id; s.righe = MAX_RIGHE; aggiornaSaldi(); aggiornaElenco(); },
  }, el('span', {}, c.nome), el('strong', { class: saldi[c.id] < 0 ? 'negativo' : null }, euro(saldi[c.id])), c.daParte ? el('small', {}, 'escluso dal disponibile') : null)));
  viste.scorciatoie.replaceChildren(...SCORCIATOIE.map((g) => el('button', {
    type: 'button', class: 'pulsante piccolo',
    disabled: !(conto(g.da) && conto(g.a) && !conto(g.da).annullato && !conto(g.a).annullato),
    onclick: () => apriForm({ tipo: 'giroconto', conto: g.da, contoA: g.a, nota: g.nota, titolo: g.titolo }),
  }, g.nome)),
  // F7b: l'importazione della lista della Banca sta in Altro
  el('button', { type: 'button', class: 'pulsante piccolo', onclick: () => ctx.vaiA('altro') }, 'Importa'));
}

function aggiornaElenco() {
  let lista = s.movimenti.filter((m) => s.annullati || !m.annullato);
  if (s.soloConto) lista = lista.filter((m) => m.conto === s.soloConto || m.contoA === s.soloConto);
  // Il titolo «Versamento al fondo» si deve trovare anche cercandolo.
  const trovati = new Set(C.cerca(lista.map((m) => (m.versamentoFondo ? { ...m, nota: (m.nota || '') + ' versamento al fondo' } : m)), s.cerca, nomi()).map((m) => m.id));
  lista = lista.filter((m) => trovati.has(m.id));
  viste.filtro.replaceChildren(s.soloConto
    ? el('button', { type: 'button', class: 'chip scelto', onclick: () => { s.soloConto = null; aggiornaSaldi(); aggiornaElenco(); } }, 'Solo ' + nomeConto(s.soloConto) + '  ✕')
    : '');
  if (!lista.length) {
    viste.elenco.replaceChildren(el('div', { class: 'vuoto' }, el('p', {},
      s.movimenti.length ? 'Nessun movimento trovato.' : 'Ancora nessun movimento. Tocca + per segnare una spesa.')));
    return;
  }
  const gruppi = C.perGiorno(lista);
  let mostrate = 0;
  const blocchi = [];
  for (const g of gruppi) {
    if (mostrate >= s.righe) break;
    const righe = g.movimenti.slice(0, s.righe - mostrate);
    mostrate += righe.length;
    const totale = [g.entrate ? '+' + D.scriviImporto(g.entrate) : '', g.uscite ? '−' + D.scriviImporto(g.uscite) : ''].filter(Boolean).join('  ');
    blocchi.push(el('section', { class: 'giorno' },
      el('h3', {}, el('span', {}, giornoLeggibile(g.data)), el('span', { class: 'tenue' }, totale)),
      righe.map(rigaMovimento)));
  }
  if (mostrate < lista.length) {
    blocchi.push(el('button', { type: 'button', class: 'pulsante largo', onclick: () => { s.righe += MAX_RIGHE; aggiornaElenco(); } },
      'Mostra altri (' + (lista.length - mostrate) + ')'));
  }
  viste.elenco.replaceChildren(...blocchi);
}

function rigaMovimento(m) {
  const f = frase(m);
  return el('button', { type: 'button', class: 'riga-mov ' + m.tipo + (m.annullato ? ' annullato' : ''), onclick: () => apriDettaglio(m.id) },
    el('span', { class: 'mov-importo' }, segno(m) + D.scriviImporto(m.importo)),
    el('span', { class: 'mov-testo' }, f.titolo, f.dettaglio ? el('small', {}, f.dettaglio) : null, m.annullato ? el('small', {}, 'annullato') : null));
}

// ---------- Pannelli (inserimento e dettaglio) ----------

let pannello = null;
function apriPannello(titolo, ...contenuto) {
  chiudiPannello();
  pannello = el('div', { class: 'pannello', role: 'dialog', 'aria-modal': 'true', 'aria-label': titolo },
    el('div', { class: 'pannello-testata' },
      el('button', { type: 'button', class: 'pulsante piccolo', onclick: chiudiPannello }, '← Indietro'),
      el('h2', {}, titolo)),
    el('div', { class: 'pannello-corpo' }, ...contenuto));
  ctx.elemento.append(pannello);
  document.body.classList.add('con-pannello');
  return pannello;
}
function chiudiPannello() {
  if (pannello) pannello.remove();
  pannello = null;
  document.body.classList.remove('con-pannello');
}

// ---------- Inserimento e modifica ----------

function leggiBozza() {
  try { return JSON.parse(localStorage.getItem(CHIAVE_BOZZA) || 'null'); } catch (e) { return null; }
}

/**
 * Apre l'inserimento. Senza argomenti: nuovo movimento (riprende la bozza se c'è).
 * preset: { tipo, conto, contoA, nota, titolo } per le scorciatoie; { modifica: voce } per correggere.
 */
function apriForm(preset) {
  preset = preset || {};
  const voce = preset.modifica || null;
  let f;
  let ripresa = false;
  if (voce) {
    f = { tipo: voce.tipo, importo: D.scriviImporto(voce.importo), categoria: voce.categoria || null, conto: voce.conto,
      contoA: voce.contoA || null, tramite: voce.tramite || null, data: voce.data, nota: voce.nota || '', detraibile: voce.detraibile || null };
  } else if (preset.tipo) {
    f = { tipo: preset.tipo, importo: '', categoria: null, conto: preset.conto, contoA: preset.contoA, contoScelto: true, tramite: null, data: C.dataLocale(), nota: preset.nota || '' };
  } else {
    const b = leggiBozza();
    ripresa = !!(b && (b.importo || b.nota || b.categoria));
    f = ripresa ? b : { tipo: 'uscita', importo: '', categoria: null, conto: null, contoA: null, tramite: null, data: C.dataLocale(), nota: '' };
  }
  if (!f.conto || !conto(f.conto)) f.conto = C.contoProposto(scelti(), s.conti, f.tipo);
  // Commissione della ricarica (F13): null = quella proposta, finché l'utente non la scrive.
  const commissioneOra = voce ? RI.commissioneDi(voce.id, s.movimenti) : null;
  if (voce) f.commissione = D.scriviImporto(commissioneOra && !commissioneOra.annullato ? commissioneOra.importo : 0);
  const eRicarica = () => RI.eRicarica(f, s.conti);
  const testoCommissione = () => (f.commissione != null ? f.commissione : D.scriviImporto(RI.proposta(f, s.conti)));
  let confermaInsolito = false;
  let nuovaCategoria = false;
  const detraibileAdatto = () => f.tipo === 'uscita' && CD.categoriaAdatta(categoria(f.categoria));

  const salvaBozza = () => { if (!voce) localStorage.setItem(CHIAVE_BOZZA, JSON.stringify(f)); };

  // Campi che non si ridisegnano (per non perdere il cursore)
  const importo = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'campo-importo', placeholder: 'Importo', 'aria-label': 'Importo in euro', value: f.importo,
    oninput: () => { f.importo = importo.value; erroreImporto.hidden = true; confermaInsolito = false; salvaBozza(); aggiornaArrivo(); aggiornaTasto(); } });
  const erroreImporto = el('p', { class: 'errore', hidden: true });
  const nota = el('input', { type: 'text', autocomplete: 'off', placeholder: 'Nota (facoltativa)', 'aria-label': 'Nota', value: f.nota, enterkeyhint: 'done',
    oninput: () => { f.nota = nota.value; salvaBozza(); } });
  const dataScelta = el('input', { type: 'date', value: f.data, 'aria-label': 'Data', class: 'campo-data',
    onchange: () => { if (dataScelta.value) { f.data = dataScelta.value; salvaBozza(); disegnaParti(); } } });

  const commissione = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'campo-importo-piccolo', 'aria-label': 'Commissione in euro',
    oninput: () => { f.commissione = commissione.value; messaggio.hidden = true; salvaBozza(); aggiornaArrivo(); } });
  const arrivo = el('p', { class: 'tenue piccolo' });
  const parteCommissione = el('div', { hidden: true }, el('div', { class: 'riga-saldo' }, el('label', {}, 'Commissione'), commissione), arrivo);

  // Parti che si ridisegnano
  const tipi = el('div', { class: 'segmenti', role: 'group', 'aria-label': 'Tipo' });
  const parteCategorie = el('div');
  const parteConti = el('div');
  const parteData = el('div', { class: 'riga-chip' });
  const parteDetraibile = el('div', { class: 'parte-detraibile' });
  const messaggio = el('p', { class: 'errore', hidden: true });
  const tasto = el('button', { type: 'submit', class: 'pulsante primario grande largo' });

  function chip(testo, scelto, azione, extra) {
    return el('button', Object.assign({ type: 'button', class: 'chip' + (scelto ? ' scelto' : ''), 'aria-pressed': String(!!scelto), onclick: azione }, extra || {}), testo);
  }

  /** Sotto la commissione: quanto arriva sulla carta, o cosa non va. */
  function aggiornaArrivo() {
    let c = 0;
    try { c = D.leggiImporto(f.importo); } catch (e) { /* si mostra al salvataggio */ }
    try {
      const k = RI.leggiTesto(testoCommissione(), c, D.leggiImporto);
      arrivo.className = 'tenue piccolo';
      arrivo.textContent = (c ? 'Sulla carta arrivano ' + euro(c - k) + '. ' : '') + 'Scrivi 0 se non c\'è.';
    } catch (e) {
      arrivo.className = 'errore piccolo';
      arrivo.textContent = e.message;
    }
  }

  function disegnaParti() {
    parteCommissione.hidden = !eRicarica();
    if (commissione.value !== testoCommissione()) commissione.value = testoCommissione();
    aggiornaArrivo();
    tipi.replaceChildren(...[['uscita', 'Uscita'], ['entrata', 'Entrata'], ['giroconto', 'Giroconto']].map(([t, n]) =>
      chip(n, f.tipo === t, () => {
        if (f.tipo === t) return;
        f.tipo = t;
        if (!voce && !f.contoScelto) f.conto = C.contoProposto(scelti(), s.conti, t);
        if (t === 'giroconto') { f.categoria = null; f.tramite = null; }
        else {
          f.contoA = null;
          if (f.categoria && (categoria(f.categoria) || {}).tipo !== t) f.categoria = null;
        }
        salvaBozza(); disegnaParti();
      })));

    // Categorie (non per i giroconti)
    if (f.tipo === 'giroconto') parteCategorie.replaceChildren();
    else {
      const cat = s.categorie.filter((k) => !k.annullato && k.tipo === f.tipo).sort(perOrdine);
      parteCategorie.replaceChildren(
        el('h3', { class: 'etichetta' }, 'Categoria'),
        el('div', { class: 'griglia-chip' },
          cat.map((k) => chip(k.nome, f.categoria === k.id, () => { f.categoria = k.id; messaggio.hidden = true; salvaBozza(); disegnaParti(); })),
          chip('+ Nuova', false, () => { nuovaCategoria = !nuovaCategoria; disegnaParti(); }, { class: 'chip nuova' })),
        ...(nuovaCategoria ? [formNuovaCategoria()] : []));
    }

    // Conti
    const vivi = contiVivi();
    const proposto = C.contoProposto(scelti(), s.conti, f.tipo);
    const righeConti = (titolo, chiave, escluso) => [
      el('h3', { class: 'etichetta' }, titolo),
      el('div', { class: 'riga-chip' }, vivi.map((c) => chip(c.nome, f[chiave] === c.id,
        () => { f[chiave] = c.id; f.contoScelto = true; if (c.tipo !== 'prepagata' && chiave === 'conto') f.tramite = null; messaggio.hidden = true; salvaBozza(); disegnaParti(); },
        { disabled: escluso === c.id, class: 'chip' + (f[chiave] === c.id ? ' scelto' : '') + (chiave === 'conto' && c.id === proposto && !voce ? ' proposto' : '') }))),
    ];
    const prepagata = (conto(f.conto) || {}).tipo === 'prepagata';
    parteConti.replaceChildren(...(f.tipo === 'giroconto'
      ? [...righeConti('Da', 'conto', f.contoA), ...righeConti('A', 'contoA', f.conto)]
      : [...righeConti('Conto', 'conto'),
        el('div', { class: 'riga-chip' }, chip('PayPal', f.tramite === 'paypal', () => { f.tramite = f.tramite === 'paypal' ? null : 'paypal'; salvaBozza(); disegnaParti(); },
          { disabled: f.tipo === 'giroconto' || !prepagata, title: prepagata ? 'Pagato con PayPal' : 'PayPal solo con la Prepagata' }))]));

    const oggi = C.dataLocale(), ieri = C.spostaData(oggi, -1);
    dataScelta.value = f.data;
    parteData.replaceChildren(
      chip('Oggi', f.data === oggi, () => { f.data = oggi; salvaBozza(); disegnaParti(); }),
      chip('Ieri', f.data === ieri, () => { f.data = ieri; salvaBozza(); disegnaParti(); }),
      dataScelta);
    disegnaDetraibile();
    aggiornaTasto();
  }

  // Casella «Detraibile 730» (F6): solo per le uscite di categorie sanitarie; mai scelta in anticipo.
  function disegnaDetraibile() {
    if (!detraibileAdatto()) { parteDetraibile.replaceChildren(); return; }
    const scegli = (id) => () => { f.detraibile = id; salvaBozza(); disegnaDetraibile(); };
    const tipo = CD.tipo(f.detraibile);
    const parti = [
      el('h3', { class: 'etichetta' }, 'Detraibile 730'),
      el('div', { class: 'riga-chip' },
        chip('No', !tipo, scegli(null)),
        CD.TIPI.map((t) => chip(t.breve, f.detraibile === t.id, scegli(t.id), { title: t.nome }))),
    ];
    if (CD.contantiDaAvvisare(f.detraibile, conto(f.conto))) {
      parti.push(el('p', { class: 'avviso' }, tipo.breve + ' in contanti: per il 730 serve un pagamento tracciabile (bonifico, carta, assegno).'));
    }
    parteDetraibile.replaceChildren(...parti);
  }

  function formNuovaCategoria() {
    const nome = el('input', { type: 'text', autocomplete: 'off', placeholder: 'Nome della categoria', 'aria-label': 'Nome della nuova categoria', enterkeyhint: 'done' });
    let gruppo = f.tipo === 'entrata' ? null : 'altro';
    const gruppi = el('div', { class: 'riga-chip' });
    const errore = el('p', { class: 'errore', hidden: true });
    const disegnaGruppi = () => gruppi.replaceChildren(...(f.tipo === 'entrata'
      ? [['lavoro', 'Lavoro'], ['extra', 'Extra'], ['altro', 'Altro']].map(([g, n]) => chip(n, gruppo === g, () => { gruppo = g; disegnaGruppi(); }))
      : []));
    disegnaGruppi();
    const aggiungi = async () => {
      const n = nome.value.trim();
      if (!n) { errore.textContent = 'Scrivi il nome.'; errore.hidden = false; return; }
      if (!gruppo) { errore.textContent = 'Scegli se è un\'entrata di lavoro, extra o altro.'; errore.hidden = false; return; }
      const uguale = s.categorie.find((k) => !k.annullato && k.tipo === f.tipo && k.nome.toLowerCase() === n.toLowerCase());
      try {
        const k = uguale || await ctx.archivio.crea('categorie', { nome: n, tipo: f.tipo, gruppo, ordine: Math.max(0, ...s.categorie.map((x) => x.ordine || 0)) + 1 });
        if (!uguale) { metti(s.categorie, k); ctx.segnalaCambio('categorie'); }
        f.categoria = k.id;
        nuovaCategoria = false;
        salvaBozza();
        disegnaParti();
      } catch (e) { errore.textContent = e.message; errore.hidden = false; }
    };
    nome.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); aggiungi(); } });
    setTimeout(() => nome.focus(), 0);
    return el('div', { class: 'nuova-categoria' }, nome, gruppi, errore,
      el('button', { type: 'button', class: 'pulsante', onclick: aggiungi }, 'Aggiungi categoria'));
  }

  function aggiornaTasto() {
    let c = null;
    try { c = D.leggiImporto(f.importo); } catch (e) { /* si mostra al salvataggio */ }
    const cifra = c ? euro(c) : '';
    const verbo = confermaInsolito ? 'Conferma' : (voce ? 'Salva' : (f.tipo === 'giroconto' ? 'Sposta' : 'Salva'));
    let testo = verbo + (cifra ? ' ' + cifra : '');
    if (f.tipo === 'uscita' && f.conto) testo += ' da ' + nomeConto(f.conto);
    else if (f.tipo === 'entrata' && f.conto) testo += ' su ' + nomeConto(f.conto);
    else if (f.tipo === 'giroconto' && f.conto && f.contoA) testo += ' da ' + nomeConto(f.conto) + ' a ' + nomeConto(f.contoA);
    if (voce) testo = verbo + ' modifiche';
    tasto.textContent = testo;
  }

  async function salva(ev) {
    ev.preventDefault();
    let c;
    try { c = D.leggiImporto(f.importo); } catch (e) {
      erroreImporto.textContent = e.message;
      erroreImporto.hidden = false;
      importo.focus();
      return;
    }
    if (c <= 0) { erroreImporto.textContent = 'L\'importo deve essere maggiore di zero.'; erroreImporto.hidden = false; return; }
    const manca = (t) => { messaggio.textContent = t; messaggio.hidden = false; };
    if (voce && voce.versamentoFondo && f.tipo !== 'uscita') return manca('È collegato al fondo: prima tocca «Scollega dal fondo» nel dettaglio.');
    if (f.tipo !== 'giroconto' && !f.categoria) return manca('Scegli la categoria.');
    if (!f.conto) return manca('Scegli il conto.');
    if (f.tipo === 'giroconto' && (!f.contoA || f.contoA === f.conto)) return manca('Scegli due conti diversi.');
    if (voce && voce.ricarica && (f.tipo !== 'uscita' || f.conto !== voce.conto)) return manca('È la commissione di una ricarica: tipo e conto non si cambiano. Se non serve, annullala.');
    let centCommissione = 0;
    if (eRicarica()) {
      try { centCommissione = RI.leggiTesto(testoCommissione(), c, D.leggiImporto); } catch (e) { commissione.focus(); return manca(e.message); }
    }
    if (f.tipo === 'uscita' && !confermaInsolito && (!voce || voce.importo !== c) && C.importoInsolito(c, scelti())) {
      confermaInsolito = true;
      manca('Importo alto: ' + euro(c) + '. Controlla e tocca di nuovo per confermare.');
      aggiornaTasto();
      return;
    }
    const campi = {
      data: f.data, importo: c, tipo: f.tipo, conto: f.conto,
      contoA: f.tipo === 'giroconto' ? f.contoA : null,
      categoria: f.tipo === 'giroconto' ? null : f.categoria,
      nota: f.nota.trim() || null,
      tramite: f.tipo !== 'giroconto' && (conto(f.conto) || {}).tipo === 'prepagata' ? f.tramite : null,
    };
    // F6: `detraibile` si scrive solo se c'è, o se c'era (così i movimenti vecchi non cambiano storia).
    const detraibile = detraibileAdatto() && CD.tipo(f.detraibile) ? f.detraibile : null;
    if (detraibile || (voce && voce.detraibile != null)) campi.detraibile = detraibile;
    tasto.disabled = true;
    try {
      let v, k = null;
      if (voce && voce.versamentoFondo) {
        const r = await RF.aggiornaInsieme(ctx.archivio, voce, campi);
        v = r.movimento;
        if (r.versamento) ctx.segnalaCambio('versamenti-fondo');
      } else if (voce && (eRicarica() || commissioneOra)) {
        const r = await RI.aggiornaInsieme(ctx.archivio, voce, campi, centCommissione, s.conti);
        v = r.ricarica;
        k = r.commissione;
      } else if (voce) v = await ctx.archivio.aggiorna('movimenti', voce.id, campi);
      else {
        Object.keys(campi).forEach((k) => { if (campi[k] == null) delete campi[k]; });
        if (centCommissione) {
          const r = await RI.creaInsieme(ctx.archivio, campi, D.nuovoId(), centCommissione);
          v = r.ricarica;
          k = r.commissione;
        } else v = await ctx.archivio.crea('movimenti', campi);
        localStorage.removeItem(CHIAVE_BOZZA);
      }
      metti(s.movimenti, v);
      if (k) metti(s.movimenti, k);
      chiudiPannello();
      aggiornaSaldi();
      aggiornaElenco();
      ctx.segnalaCambio('movimenti');
      const fr = frase(v);
      const eraViva = commissioneOra && !commissioneOra.annullato;
      const cambiata = k && (!commissioneOra || k.modificato !== commissioneOra.modificato);
      const diCommissione = !cambiata ? '' : k.annullato ? (eraViva ? ' · commissione annullata' : '') : ' · commissione ' + euro(k.importo);
      ctx.avvisa((voce ? (v === voce && !cambiata ? 'Nessuna modifica' : 'Modificato') : 'Salvato') + ': ' + segno(v) + D.scriviImporto(v.importo) + ' € · ' + fr.titolo + diCommissione);
    } catch (e) {
      tasto.disabled = false;
      manca('Non salvato: ' + e.message);
    }
  }

  const titolo = voce ? 'Modifica movimento' : (preset.titolo || 'Nuovo movimento');
  const avvisoBozza = ripresa ? el('p', { class: 'avviso riga-bozza' }, 'Ripresa la bozza di prima. ',
    el('button', { type: 'button', class: 'link', onclick: () => { localStorage.removeItem(CHIAVE_BOZZA); apriForm(); } }, 'Svuota')) : null;
  apriPannello(titolo,
    el('form', { class: 'form-mov', autocomplete: 'off', onsubmit: salva },
      avvisoBozza,
      tipi,
      importo, erroreImporto,
      parteCategorie,
      parteConti,
      parteCommissione,
      parteDetraibile,
      el('h3', { class: 'etichetta' }, 'Data'), parteData,
      nota,
      el('div', { class: 'barra-salva' }, messaggio, tasto)));
  disegnaParti();
  importo.focus(); // nello stesso tocco che apre il pannello: su iPhone apre la tastiera
}

// ---------- Dettaglio ----------

function apriDettaglio(id) {
  const m = s.movimenti.find((x) => x.id === id);
  if (!m) return;
  const f = frase(m);
  const c = conto(m.conto);
  // F13: la ricarica mostra la sua commissione e viceversa.
  const commissione = RI.commissioneDi(m.id, s.movimenti);
  const madre = m.ricarica ? s.movimenti.find((x) => x.id === m.ricarica) : null;
  const collegato = commissione || madre;
  const righe = [
    ['Data', C.valoreLeggibile('data', m.data)],
    m.tipo === 'giroconto' ? ['Da', nomeConto(m.conto)] : ['Conto', nomeConto(m.conto)],
    m.tipo === 'giroconto' ? ['A', nomeConto(m.contoA)] : ['Categoria', f.titolo],
    m.tramite ? ['Tramite', C.valoreLeggibile('tramite', m.tramite)] : null,
    m.nota ? ['Nota', m.nota] : null,
    CD.tipo(m.detraibile) ? ['Detraibile 730', CD.tipo(m.detraibile).nome] : null,
    commissione ? ['Commissione', commissione.annullato ? 'annullata' : euro(commissione.importo) + ' · sulla carta arrivano ' + euro(m.importo - commissione.importo)] : null,
    madre ? ['Ricarica', euro(madre.importo) + ' del ' + C.valoreLeggibile('data', madre.data) + (madre.annullato ? ' (annullata)' : '')] : null,
    m.versamentoFondo ? ['Fondo', 'collegato al versamento: nel Riepilogo è «Investito»'] : null,
  ].filter(Boolean);
  const contantiDetraibile = m.tipo === 'uscita' && CD.contantiDaAvvisare(m.detraibile, c);
  const primaDelSaldo = c && m.data < c.dataSaldoIniziale;
  // Il collegamento al fondo si racconta a parole, senza l'id del versamento.
  const storia = C.descriviStoria(m, nomi()).map((r) => ({ ...r, cambi: r.cambi.map((c) => (!c.startsWith('versamentoFondo ') ? c : c.endsWith('→ —') ? 'scollegato dal fondo' : 'collegato al fondo')) }));
  const collegabile = !m.annullato && m.tipo === 'uscita' && !m.spesaCoppia && !m.pareggioCoppia && !m.ricarica;
  const NOMI_STORIA = { creato: 'creato', modifica: 'modificato', annulla: 'annullato', ripristina: 'ripristinato', 'ripristino-copia': 'dalla copia' };

  apriPannello('Movimento',
    el('div', { class: 'scheda dettaglio' + (m.annullato ? ' annullato' : '') },
      el('p', { class: 'importo-grande ' + m.tipo }, segno(m) + euro(m.importo)),
      el('p', {}, el('strong', {}, f.titolo)),
      m.annullato ? el('p', { class: 'avviso' }, 'Annullato: non conta nei saldi.') : null,
      primaDelSaldo ? el('p', { class: 'avviso' }, 'Data prima del saldo iniziale del conto: non cambia il saldo.') : null,
      contantiDetraibile ? el('p', { class: 'avviso' }, 'Pagata in contanti: per il 730 serve un pagamento tracciabile.') : null,
      el('dl', { class: 'campi' }, righe.map(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]))),
    el('div', { class: 'riga-pulsanti' },
      m.annullato
        ? el('button', { type: 'button', class: 'pulsante primario', onclick: () => cambiaAnnullato(m, false) }, 'Ripristina')
        : [el('button', { type: 'button', class: 'pulsante primario', onclick: () => apriForm({ modifica: m }) }, 'Modifica'),
          el('button', { type: 'button', class: 'pulsante pericolo', onclick: () => cambiaAnnullato(m, true) }, 'Annulla movimento')],
      m.annullato ? null : m.versamentoFondo
        ? el('button', { type: 'button', class: 'pulsante', onclick: () => scollega(m) }, 'Scollega dal fondo')
        : collegabile ? el('button', { type: 'button', class: 'pulsante', onclick: () => apriCollega(m) }, 'Collega al fondo') : null,
      collegato ? el('button', { type: 'button', class: 'pulsante', onclick: () => apriDettaglio(collegato.id) }, madre ? 'Vedi la ricarica' : 'Vedi la commissione') : null),
    el('div', { class: 'scheda' },
      el('h3', { class: 'etichetta' }, 'Storia'),
      el('ul', { class: 'storia' }, storia.map((r) => el('li', {},
        el('span', { class: 'tenue' }, quandoLeggibile(r.quando)), ' ', NOMI_STORIA[r.cosa] || r.cosa,
        r.cambi.length ? el('small', {}, r.cambi.join(' · ')) : null)))));
}

// ---------- Collegamento con il fondo (F10) ----------

async function apriCollega(m) {
  let versamenti, fondi;
  try {
    [versamenti, fondi] = await Promise.all([ctx.archivio.elenco('versamenti-fondo'), ctx.archivio.elenco('fondi')]);
  } catch (e) { ctx.avvisa('Non riesco a leggere i versamenti: ' + e.message, true); return; }
  const simili = RF.versamentiSimili({ data: m.data, importo: m.importo }, versamenti);
  const scelte = RF.fondiPerVersare(fondi);
  const nomeFondo = (id) => (fondi.find((x) => x.id === id) || {}).nome || 'Fondo';
  const tasti = [];
  const collega = async (dati) => {
    tasti.forEach((t) => { t.disabled = true; });
    try {
      const r = await RF.collegaVersamento(ctx.archivio, m, dati);
      metti(s.movimenti, r.movimento);
      aggiornaElenco();
      ctx.segnalaCambio('movimenti');
      ctx.segnalaCambio('fondi');
      ctx.segnalaCambio('versamenti-fondo');
      ctx.avvisa('Collegato al versamento di ' + euro(r.versamento.importo) + '.');
      apriDettaglio(m.id);
    } catch (e) { tasti.forEach((t) => { t.disabled = false; }); ctx.avvisa('Non collegato: ' + e.message, true); }
  };
  const tasto = (testo, classe, dati) => {
    const t = el('button', { type: 'button', class: 'pulsante largo ' + classe, onclick: () => collega(dati) }, testo);
    tasti.push(t);
    return t;
  };
  apriPannello('Collega al fondo',
    el('p', {}, el('strong', {}, segno(m) + euro(m.importo)), ' del ' + C.valoreLeggibile('data', m.data)),
    el('p', { class: 'tenue' }, 'Collegato, il movimento diventa «Versamento al fondo»: il saldo del conto non cambia, e nel Riepilogo è «Investito» e non una spesa.'),
    el('div', { class: 'scheda' }, el('h3', { class: 'etichetta' }, 'Versamenti già inseriti'),
      simili.length
        ? simili.map((v) => el('p', {}, tasto('Collega a ' + euro(v.importo) + ' del ' + C.valoreLeggibile('data', v.data) + ' · ' + nomeFondo(v.fondo), 'primario', { fondo: v.fondo, idVersamento: v.id })))
        : el('p', { class: 'tenue' }, 'Nessun versamento libero di ' + euro(m.importo) + ' entro ' + RF.GIORNI_VERSAMENTO + ' giorni.')),
    el('div', { class: 'scheda' }, el('h3', { class: 'etichetta' }, simili.length ? 'Se è un altro versamento' : 'Non l\'hai ancora inserito nel fondo?'),
      scelte.map((f) => el('p', {}, tasto('Crea il versamento in ' + f.nome, simili.length ? '' : 'primario', { fondo: f.id })))));
}

async function scollega(m) {
  const ok = await ctx.chiedi('Scollegare dal fondo?', 'Il movimento torna una spesa normale nel Riepilogo. Il versamento resta nel fondo: se non serve, annullalo da Risparmi.', 'Sì, scollega', 'No');
  if (!ok) return;
  try {
    const r = await RF.scollegaVersamento(ctx.archivio, m);
    metti(s.movimenti, r.movimento);
    aggiornaElenco();
    ctx.segnalaCambio('movimenti');
    ctx.segnalaCambio('versamenti-fondo');
    ctx.avvisa('Scollegato dal fondo.');
    apriDettaglio(m.id);
  } catch (e) { ctx.avvisa('Non riuscito: ' + e.message, true); }
}

async function cambiaAnnullato(m, annulla) {
  const commissione = RI.commissioneDi(m.id, s.movimenti);
  if (annulla) {
    const ok = await ctx.chiedi('Annullare il movimento?',
      segno(m) + euro(m.importo) + ' · ' + frase(m).titolo + '. Non conterà più nei saldi' + (m.versamentoFondo ? ' e si annulla anche il versamento collegato nel fondo' : '') + (commissione && !commissione.annullato ? ' e si annulla anche la commissione di ' + euro(commissione.importo) : '') + ', ma resta tra gli annullati e si può ripristinare.' + (m.ricarica ? ' La ricarica resta com\'è.' : ''),
      'Sì, annulla', 'No');
    if (!ok) return;
  }
  try {
    let conCommissione = false;
    if (commissione) {
      const r = await RI.cambiaInsieme(ctx.archivio, m, annulla);
      metti(s.movimenti, r.ricarica);
      if (r.commissione) { metti(s.movimenti, r.commissione); conCommissione = true; }
    } else if (m.ricarica && !annulla) {
      metti(s.movimenti, await RI.ripristinaCommissione(ctx.archivio, m, s.conti));
    } else {
      const r = await RF.cambiaInsieme(ctx.archivio, 'movimenti', m, annulla);
      metti(s.movimenti, r.voce);
      if (r.altra) ctx.segnalaCambio(r.altra.raccolta);
    }
    aggiornaSaldi();
    aggiornaElenco();
    ctx.segnalaCambio('movimenti');
    const cosa = conCommissione ? 'Ricarica e commissione ' : 'Movimento ';
    ctx.avvisa(cosa + (annulla ? (conCommissione ? 'annullate. Le trovi' : 'annullato. Lo trovi') + ' spuntando «annullati».' : conCommissione ? 'ripristinate.' : 'ripristinato.'));
    apriDettaglio(m.id);
  } catch (e) {
    ctx.avvisa('Non riuscito: ' + e.message, true);
  }
}

// ---------- Registrazione ----------

export default {
  async avvia(contesto) {
    ctx = contesto;
    D = ctx.D;
    C = ctx.C;
    RF.dichiaraRaccolte(D);
    ctx.suCambio((raccolta, daChi) => {
      if (daChi === 'movimenti') return;
      if (raccolta === 'tutto' || raccolta === 'conti' || raccolta === 'categorie' || raccolta === 'movimenti') { viste = null; chiudiPannello(); ricarica(); }
    });
    await ricarica();
  },
};
