// Import dei movimenti della Banca dal PDF (lista «Movimenti» di RelaxBanking, F7b; estratto F7), un riquadro dentro Altro.
// Il PDF si legge solo su questo dispositivo con pdf.js (app/lib/pdfjs, nessun servizio esterno).
// Contratto: sessioni/dati.md («Sezioni»). Dati e regole: sessioni/dati-importa.md.
// Movimenti già entrati con la descrizione di un altro (F12): schermata «Da correggere», prima del controllo.
// Versamento al fondo (F10): nasce insieme al movimento, collegato. Funzioni in js/calcoli-risparmi.js.
import './calcoli-importa.js';
import './calcoli-risparmi.js';
import './calcoli-ricarica.js'; // commissione della ricarica prepagata (F13)

const CI = window.CalcoliImporta;
const RF = window.CalcoliRisparmi;
const RI = window.CalcoliRicarica;
const CAT_FONDO = 'cat-altre-spese'; // categoria di riserva: nel Riepilogo il versamento è «Investito»
const RACCOLTA_REGOLE = 'regoleImport';
const CONTO = 'banca';
let ctx, D;
const s = { conti: [], categorie: [], regole: [], fondi: [], versamenti: [], lavoro: false, riquadro: null };

function el(tag, attributi, ...figli) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attributi || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'checked' || k === 'value') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const f of figli.flat(Infinity)) if (f != null && f !== false) e.append(f.nodeType ? f : String(f));
  return e;
}
// replaceChildren scriverebbe «null»: si tolgono i figli vuoti.
const riempi = (nodo, ...figli) => nodo.replaceChildren(...figli.flat(Infinity).filter((f) => f != null && f !== false));
const euro = (c) => D.scriviImporto(c) + ' €';
const dataBreve = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);
const dataLunga = (d) => d.split('-').reverse().join('/');
const perOrdine = (a, b) => (a.ordine || 0) - (b.ordine || 0) || (a.nome < b.nome ? -1 : 1);
const categoria = (id) => s.categorie.find((c) => c.id === id);
const nomeCategoria = (id) => (categoria(id) || {}).nome || '';
const nomeConto = (id) => (s.conti.find((c) => c.id === id) || {}).nome || 'conto sconosciuto';
const fondiProponibili = () => RF.fondiPerVersare(s.fondi);
const nomeFondo = (id) => (fondiProponibili().find((f) => f.id === id) || s.fondi.find((f) => f.id === id) || {}).nome || 'fondo';
const categoriaFondo = () => (categoria(CAT_FONDO) && !categoria(CAT_FONDO).annullato ? CAT_FONDO : null);
const regoleVive = () => s.regole.filter((r) => !r.annullato).sort((a, b) => (a.creato || 0) - (b.creato || 0));

// ---------- Raccolta delle regole di categoria ----------

function dichiaraRaccolta() {
  if (D.RACCOLTE && D.RACCOLTE[RACCOLTA_REGOLE]) return;
  D.aggiungiRaccolta(RACCOLTA_REGOLE, {
    ramo: 'personale',
    valida(v) {
      D.controlli.testo(v.testo, 'testo');
      D.controlli.testo(v.categoria, 'categoria');
      D.controlli.testo(v.fondo, 'fondo', true);
    },
  });
}

async function ricarica() {
  try {
    const a = ctx.archivio;
    const [conti, categorie, regole, fondi] = await Promise.all([
      a.elenco('conti', { ancheAnnullati: true }), a.elenco('categorie', { ancheAnnullati: true }),
      a.elenco(RACCOLTA_REGOLE, { ancheAnnullati: true }), a.elenco('fondi', { ancheAnnullati: true }),
    ]);
    Object.assign(s, { conti, categorie, regole, fondi });
    disegna();
  } catch (e) {
    s.riquadro.replaceChildren(el('div', { class: 'scheda importa' }, el('h2', {}, 'Importa movimenti della Banca'),
      el('p', { class: 'errore' }, 'Non riesco a leggere i dati: ' + e.message)));
  }
}

// ---------- Riquadro in Altro ----------

function disegna() {
  const file = el('input', { type: 'file', accept: 'application/pdf,.pdf', class: 'imp-file', onchange: (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f) leggiPdf(f);
  } });
  const n = regoleVive().length;
  s.riquadro.replaceChildren(el('div', { class: 'scheda importa' },
    el('h2', {}, 'Importa movimenti della Banca'),
    el('p', { class: 'tenue piccolo' }, 'Il PDF della lista «Movimenti» di RelaxBanking: apri Movimenti, scegli il periodo e scarica il PDF. Fallo quando vuoi, per esempio ogni settimana o ogni mese: se i periodi si sovrappongono, niente entra due volte. Il PDF si legge solo su questo telefono e niente entra senza la tua conferma.'),
    el('div', { class: 'riga-pulsanti' },
      el('button', { type: 'button', class: 'pulsante primario', disabled: s.lavoro, onclick: () => file.click() }, s.lavoro ? 'Leggo il PDF…' : 'Scegli il PDF'),
      el('button', { type: 'button', class: 'pulsante', onclick: apriRegole }, 'Regole di categoria (' + n + ')')),
    file));
}

// ---------- Lettura del PDF ----------

let pdfjs = null;
async function caricaPdfjs() {
  if (pdfjs) return pdfjs;
  pdfjs = await import('../lib/pdfjs/pdf.min.js');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../lib/pdfjs/pdf.worker.min.js', import.meta.url).href;
  return pdfjs;
}

async function pagineDelPdf(buffer) {
  const lib = await caricaPdfjs();
  const compito = lib.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, disableFontFace: true });
  try {
    const doc = await compito.promise;
    const pagine = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const pagina = await doc.getPage(n);
      const testo = await pagina.getTextContent();
      pagine.push(testo.items.filter((i) => typeof i.str === 'string' && i.str.trim())
        .map((i) => ({ t: i.str, x: i.transform[4], y: i.transform[5], w: i.width })));
    }
    return pagine;
  } finally {
    compito.destroy();
  }
}

async function leggiPdf(file) {
  if (!s.conti.find((c) => c.id === CONTO && !c.annullato)) {
    ctx.avvisa('Manca il conto «Banca»: crealo prima in Movimenti.', true);
    return;
  }
  s.lavoro = true;
  disegna();
  try {
    const pagine = await pagineDelPdf(await file.arrayBuffer());
    const estratto = CI.leggi(pagine); // lista «Movimenti» o estratto, riconosciuto dalle colonne
    CI.impronte(estratto.righe);
    CI.conLetturaVecchia(estratto, pagine); // per ritrovare i movimenti entrati con la descrizione sbagliata
    await prepara(estratto);
    if (estratto.controllo.ok && daSistemare(estratto.righe).length) apriCorrezioni(estratto, file.name);
    else apriControllo(estratto, file.name);
  } catch (e) {
    const testo = /password/i.test(e && e.name || '') ? 'Il PDF è protetto da password: scaricane uno senza.' : 'Non riesco a leggere il PDF: ' + (e && e.message || e);
    ctx.avvisa(testo, true);
  } finally {
    s.lavoro = false;
    disegna();
  }
}

/** Confronta le righe con l'archivio di adesso e azzera le scelte. Si rifà dopo le correzioni. */
async function prepara(estratto) {
  estratto.movimenti = await ctx.archivio.elenco('movimenti', { ancheAnnullati: true });
  s.versamenti = await ctx.archivio.elenco('versamenti-fondo');
  const banca = s.conti.find((c) => c.id === CONTO);
  CI.confronta(estratto.righe, estratto.movimenti, { conto: CONTO, dataSaldoIniziale: banca.dataSaldoIniziale });
  estratto.righe.forEach((r) => {
    if (r.scelto && r.scelto.annullato) { r.stato = 'importato'; r.giaIn = r.scelto; } // scelto in «Da correggere»
    r.proposta = CI.proponi(r, regoleVive(), s.categorie, s.conti, fondiProponibili());
    r.scelta = valoreDa(r.proposta);
    r.spunta = CI.spuntaIniziale(r);
    r.ricorda = false;
    r.decisione = null; // per «già segnato?»: 'stesso' | 'diversi'
    r.versamento = null; // versamento già inserito che somiglia
    r.versamentoDeciso = null; // 'collega' | 'nuovo'
    r.parola = ''; // parola da ricordare per il fondo
    r.commissione = null; // testo scritto dall'utente; null = quella proposta
    const ricarica = r.simile && RI.eRicarica(r.simile, s.conti) ? r.simile : null;
    r.commissioneGia = ricarica ? RI.commissioneDi(ricarica.id, estratto.movimenti) : null;
    r.commissioneAMano = ricarica && !r.commissioneGia ? RI.giaAMano(ricarica, estratto.movimenti) : null;
  });
}

// La scelta di una riga sta in un solo valore: 'cat:<id>', 'giro:<conto>', 'fondo:<id>' o '' (da scegliere).
function valoreDa(p) {
  if (p.tipo === 'fondo') return 'fondo:' + p.fondo;
  if (p.tipo === 'giroconto') return 'giro:' + p.contoA;
  return p.categoria ? 'cat:' + p.categoria : '';
}
function sceltaDa(riga) {
  const v = riga.scelta || '';
  if (v.startsWith('giro:')) return { tipo: 'giroconto', contoA: v.slice(5) };
  if (v.startsWith('fondo:')) return { tipo: 'uscita', categoria: categoriaFondo(), fondo: v.slice(6) };
  return { tipo: riga.segno === 'dare' ? 'uscita' : 'entrata', categoria: v.startsWith('cat:') ? v.slice(4) : null };
}

// ---------- Versamento al fondo ----------

/** Il fondo a cui va la riga, se entra (o si collega) come versamento; altrimenti null. */
function fondoDi(r) {
  if (r.stato === 'importato' || !(r.scelta || '').startsWith('fondo:')) return null;
  const entra = r.stato === 'simile' ? (r.decisione === 'stesso' ? !r.simile.versamentoFondo && !r.simile.spesaCoppia && r.simile.tipo === 'uscita' : r.decisione === 'diversi' && r.spunta) : r.spunta;
  return entra ? r.scelta.slice(6) : null;
}

/** Cerca per ogni riga il versamento già inserito; se è cambiato, la risposta di prima non vale più. */
function abbina(righe) {
  const mie = righe.filter(fondoDi);
  // Un movimento segnato a mano tiene la sua data: il versamento si confronta con quella.
  const trovati = RF.abbinaVersamenti(mie.map((r) => ({ data: r.decisione === 'stesso' ? r.simile.data : r.dataContabile, importo: r.importo, fondo: fondoDi(r) })), s.versamenti);
  righe.forEach((r) => {
    const i = mie.indexOf(r);
    const v = i === -1 ? null : trovati[i];
    if (i !== -1 && (v && v.id) !== (r.versamento && r.versamento.id)) r.versamentoDeciso = null;
    if (i !== -1) r.versamento = v;
  });
}
const daDecidere = (r) => !!(fondoDi(r) && r.versamento && !r.versamentoDeciso);
/** Motivo per cui la parola da ricordare non va bene (vuota va bene: non si ricorda). */
const problemaParola = (r) => (fondoDi(r) && r.proposta.tipo !== 'fondo' && r.parola.trim() ? CI.problemaParola(r.parola, r) : null);

function parteFondo(r, ridisegna) {
  if (!fondoDi(r)) return null;
  const parti = [];
  if (r.versamento) {
    const scegli = (cosa, testo) => el('button', { type: 'button', class: 'chip' + (r.versamentoDeciso === cosa ? ' scelto' : ''), 'aria-pressed': String(r.versamentoDeciso === cosa),
      onclick: () => { r.versamentoDeciso = cosa; ridisegna(); } }, testo);
    parti.push(el('div', { class: 'imp-simile' },
      el('span', { class: 'piccolo' }, 'C\'è già un versamento di ' + euro(r.versamento.importo) + ' del ' + dataBreve(r.versamento.data)),
      el('div', { class: 'riga-chip' }, scegli('collega', 'È lo stesso, collegalo'), scegli('nuovo', 'È un altro'))));
  }
  if (r.proposta.tipo !== 'fondo') {
    const errore = el('span', { class: 'errore piccolo' }, problemaParola(r) || '');
    parti.push(el('label', { class: 'imp-parola piccolo' }, 'Parola per riconoscerlo la prossima volta (facoltativa)',
      el('input', { type: 'text', autocomplete: 'off', autocapitalize: 'characters', placeholder: 'una parola della descrizione', value: r.parola,
        // Non si ridisegna la riga mentre si scrive: si aggiorna solo il tasto in basso.
        oninput: (e) => { r.parola = e.target.value; errore.textContent = problemaParola(r) || ''; ridisegna.barra(); } }), errore));
  }
  return parti.length ? el('div', { class: 'imp-fondo' }, parti) : null;
}

// ---------- Commissione della ricarica (F13) ----------

/** Vero se la riga entra come ricarica, o si collega a una ricarica segnata a mano. */
function haCommissione(r) {
  if (r.stato === 'importato') return false;
  if (r.stato === 'simile' && r.decisione === 'stesso') return RI.eRicarica(r.simile, s.conti);
  return !!r.spunta && RI.eRicarica({ ...sceltaDa(r), conto: CONTO }, s.conti);
}
const stessaRicarica = (r) => r.stato === 'simile' && r.decisione === 'stesso';
const commissioneViva = (r) => stessaRicarica(r) && r.commissioneGia && !r.commissioneGia.annullato;

function testoCommissione(r) {
  if (r.commissione != null) return r.commissione;
  // Già tolta dall'utente, o già segnata a mano: si parte da zero.
  if (stessaRicarica(r) && (r.commissioneGia || r.commissioneAMano)) return D.scriviImporto(0);
  return D.scriviImporto(RI.COMMISSIONE);
}
/** Centesimi da aggiungere (0 = niente). Lancia un errore se il testo non si capisce. */
function commissioneDa(r) {
  return haCommissione(r) && !commissioneViva(r) ? RI.leggiTesto(testoCommissione(r), r.importo, D.leggiImporto) : 0;
}
function problemaCommissione(r) {
  try { commissioneDa(r); return null; } catch (e) { return e.message; }
}

function parteCommissione(r, ridisegna) {
  if (!haCommissione(r)) return null;
  if (commissioneViva(r)) return el('div', { class: 'imp-commissione piccolo' }, 'Commissione di ' + euro(r.commissioneGia.importo) + ' già segnata');
  const sotto = el('span', {});
  const m = r.commissioneAMano && stessaRicarica(r) ? r.commissioneAMano : null;
  const aggiorna = () => {
    const problema = problemaCommissione(r);
    sotto.className = problema ? 'errore piccolo' : 'tenue piccolo';
    // Con una commissione già scritta a mano lo 0 vuol dire «non aggiungerne un'altra», non «arriva tutto».
    sotto.textContent = problema || (m && !commissioneDa(r) ? 'Non ne aggiungo un\'altra.' : 'Sulla carta arrivano ' + euro(r.importo - commissioneDa(r)) + '. Scrivi 0 se non c\'è.');
  };
  aggiorna();
  const nota = !stessaRicarica(r) ? null : r.commissioneGia ? 'L\'avevi annullata: scrivi 1,00 se la rivuoi.'
    : m ? 'C\'è già un\'uscita di ' + euro(m.importo) + ' del ' + dataBreve(m.data) + ' dalla carta: se è la commissione, lascia 0.' : null;
  return el('div', { class: 'imp-commissione' },
    el('label', {}, stessaRicarica(r) ? 'Aggiungi commissione' : 'Commissione',
      el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: testoCommissione(r),
        // Come per la parola del fondo: mentre si scrive la riga non si ridisegna.
        oninput: (e) => { r.commissione = e.target.value; aggiorna(); ridisegna.barra(); } })),
    nota ? el('span', { class: 'piccolo' }, nota) : null, sotto);
}

// ---------- «Da correggere» (F12) ----------
// Movimenti già entrati con la descrizione di un altro: prima e dopo, le domande, una sola conferma.
// Finché manca una risposta non si scrive niente. Poi si passa a «Controllo movimenti» per le righe nuove.

const daSistemare = (righe) => righe.filter((r) => r.stato === 'correggere' || r.stato === 'incerto');
/** Il movimento della riga: quello riconosciuto o, se incerto, quello indicato dall'utente. */
const movimentoDi = (r) => r.daCorreggere || r.scelto || null;
const maiuscola = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const etichettaScelta = (x) => (x.tipo === 'giroconto' ? 'Giroconto → ' + nomeConto(x.contoA) : nomeCategoria(x.categoria) || 'Senza categoria');

/** Situazione con le risposte date finora: { voci: [{ r, m, c }], sospette, annullare }. */
function correzioni(estratto) {
  const vive = regoleVive();
  const sospette = CI.regoleSospette(estratto.righe.map((r) => ({ ...r, daCorreggere: movimentoDi(r) })), vive);
  const annullare = sospette.map((x) => x.regola).filter((x) => estratto.regoleDecise[x.id] === 'annulla');
  const restano = vive.filter((x) => !annullare.includes(x));
  const voci = daSistemare(estratto.righe).map((r) => {
    const m = movimentoDi(r);
    const c = m && !m.annullato ? CI.correzione(r, m, restano, s.categorie, s.conti, fondiProponibili(), vive) : null;
    // Annullando una regola la proposta può cambiare: «Metti…» valeva per quella di prima.
    if (c && r.catDecisa === 'metti' && r.messa !== etichettaScelta(c.scelta.dopo)) r.catDecisa = null;
    return { r, m, c };
  });
  return { voci, sospette, annullare };
}
const completa = (x) => x.tipo === 'giroconto' ? !!x.contoA : !!x.categoria;

function mancaRisposta({ r, m, c }) {
  if (!m) return !r.nuovaCerta;
  if (!c || c.scelta.modo !== 'chiedi') return false;
  return !(r.catDecisa === 'tieni' || r.catDecisa === 'metti' || (r.catDecisa === 'altra' && r.altra));
}

/** I campi da scrivere sul movimento, con le risposte dell'utente. */
function cambiDi({ r, c }) {
  const cambi = { ...c.cambi };
  if (c.nota.modo === 'auto' || (c.nota.modo === 'mano' && r.notaDecisa === 'banca')) Object.assign(cambi, c.nota.cambi);
  if (c.scelta.modo === 'auto' || (c.scelta.modo === 'chiedi' && r.catDecisa === 'metti')) Object.assign(cambi, c.scelta.cambi);
  if (c.scelta.modo === 'chiedi' && r.catDecisa === 'altra' && r.altra) {
    const x = sceltaDa({ segno: r.segno, scelta: r.altra });
    const nuova = { tipo: x.tipo, categoria: x.categoria || null, contoA: x.contoA || null };
    for (const k of Object.keys(nuova)) if (nuova[k] !== c.scelta.prima[k]) cambi[k] = nuova[k];
  }
  return cambi;
}

function apriCorrezioni(estratto, nomeFile) {
  estratto.regoleDecise = {}; // id regola → 'tieni' | 'annulla'
  estratto.righe.forEach((r) => { r.scelto = null; r.nuovaCerta = false; r.notaDecisa = 'mia'; r.catDecisa = null; r.altra = ''; r.messa = ''; });
  const corpo = el('div', { class: 'imp-correzioni' });
  const barra = el('div', { class: 'barra-salva imp-barra' });
  const ridisegna = () => {
    const stato = correzioni(estratto);
    const decide = (v) => v.r.stato === 'incerto' || v.c.scelta.modo === 'chiedi' || v.c.nota.modo === 'mano';
    const parte = (titolo, voci) => voci.length && el('section', { class: 'imp-gruppo' },
      el('h3', { class: 'etichetta' }, titolo + ' (' + voci.length + ')'),
      el('ul', { class: 'imp-elenco' }, voci.map((v) => rigaCorrezione(v, estratto, ridisegna))));
    riempi(corpo,
      el('p', {}, 'Questi movimenti sono già entrati con la descrizione di un altro. Date e importi sono giusti e non cambiano.'),
      parte('Decidi tu', stato.voci.filter(decide)) || null,
      parte('Pronti', stato.voci.filter((v) => !decide(v))) || null,
      stato.sospette.length ? el('section', { class: 'imp-gruppo' },
        el('h3', { class: 'etichetta' }, 'Regole da controllare (' + stato.sospette.length + ')'),
        el('ul', { class: 'imp-elenco' }, stato.sospette.map((x) => rigaRegola(x, estratto, ridisegna)))) : null);
    barraCorrezioni(barra, estratto, nomeFile, stato, ridisegna);
  };
  ridisegna();
  apriPannello('Da correggere (' + daSistemare(estratto.righe).length + ')', corpo, barra);
}

function rispostaChip(scelto, testo, fai) {
  return el('button', { type: 'button', class: 'chip' + (scelto ? ' scelto' : ''), 'aria-pressed': String(!!scelto), onclick: fai }, testo);
}

function rigaCorrezione({ r, m, c }, estratto, ridisegna) {
  const confronto = [];
  const riga = (nome, classe, ...testo) => confronto.push(el('dt', {}, nome), el('dd', { class: classe }, ...testo));
  const banca = r.esercente || r.descrizione;
  const intera = el('small', {}, r.descrizione);
  const auto = c && c.scelta.modo === 'auto';
  if (c && c.nota.modo === 'mano') {
    const via = r.notaDecisa === 'banca';
    riga('Prima', null, el('span', { class: via ? 'via' : null }, c.nota.prima || 'nessuna nota'));
    riga('Banca', via ? 'dopo' : null, banca, intera);
    if (auto) riga('Categoria', null, el('span', { class: 'via' }, etichettaScelta(c.scelta.prima)), ' ', etichettaScelta(c.scelta.dopo));
  } else {
    // Stesso nome breve prima e dopo: la differenza è nella descrizione intera.
    const prima = c ? (c.nota.modo === 'uguale' ? m.descrizioneBanca : c.nota.prima) || 'senza descrizione' : null;
    if (c) riga('Prima', null, el('span', { class: 'via' }, prima + (auto ? ' · ' + etichettaScelta(c.scelta.prima) : '')));
    riga('Dopo', 'dopo', banca + (auto ? ' · ' + etichettaScelta(c.scelta.dopo) : ''), intera);
  }

  const parti = [];
  if (r.stato === 'incerto') {
    const presi = daSistemare(estratto.righe).filter((x) => x !== r).map(movimentoDi);
    const scegli = (mov) => () => { r.scelto = mov; r.nuovaCerta = !mov; r.catDecisa = null; r.altra = ''; r.notaDecisa = 'mia'; ridisegna(); };
    parti.push(el('p', { class: 'imp-corr-domanda' }, 'Quale di questi è?'),
      el('div', { class: 'riga-chip' },
        r.candidati.filter((x) => !presi.includes(x)).map((x) => rispostaChip(r.scelto === x,
          '«' + (x.nota || x.descrizioneBanca || 'senza descrizione') + '» · ' + (x.versamentoFondo ? 'Versamento al fondo' : etichettaScelta(x)) + (x.annullato ? ' (annullato)' : ''), scegli(x))),
        rispostaChip(r.nuovaCerta, 'Nessuno, è nuovo', scegli(null))));
    if (r.scelto && r.scelto.annullato) parti.push(el('p', { class: 'tenue piccolo' }, 'È annullato: resta com\'è e non rientra.'));
  }
  if (c && c.nota.modo === 'mano') {
    parti.push(el('p', { class: 'imp-corr-domanda' }, c.nota.prima ? 'Nota: l\'hai scritta tu' : 'Nota: era vuota'),
      el('div', { class: 'riga-chip' },
        rispostaChip(r.notaDecisa === 'mia', c.nota.prima ? 'Tieni la mia' : 'Lascia vuota', () => { r.notaDecisa = 'mia'; ridisegna(); }),
        rispostaChip(r.notaDecisa === 'banca', 'Usa ' + c.nota.dopo, () => { r.notaDecisa = 'banca'; ridisegna(); })));
  }
  if (c && c.scelta.modo === 'chiedi') {
    const select = r.catDecisa === 'altra' ? el('select', { class: 'imp-categoria', 'aria-label': 'Categoria giusta',
      onchange: (e) => { r.altra = e.target.value; ridisegna(); } }, opzioni({ segno: r.segno, scelta: r.altra }, true)) : null;
    if (select) select.value = r.altra;
    const dopo = etichettaScelta(c.scelta.dopo);
    parti.push(el('p', { class: 'imp-corr-domanda' }, m.detraibile ? 'Categoria: è nel 730' : 'Categoria: l\'avevi scelta tu'),
      el('div', { class: 'riga-chip' },
        rispostaChip(r.catDecisa === 'tieni', 'Tieni ' + etichettaScelta(c.scelta.prima), () => { r.catDecisa = 'tieni'; ridisegna(); }),
        completa(c.scelta.dopo) ? rispostaChip(r.catDecisa === 'metti', 'Metti ' + dopo, () => { r.catDecisa = 'metti'; r.messa = dopo; ridisegna(); }) : null,
        rispostaChip(r.catDecisa === 'altra', 'Altra…', () => { r.catDecisa = 'altra'; ridisegna(); })), select);
  }
  const avvisi = !c ? [] : [
    m.versamentoFondo ? 'Resta collegato al fondo.' : null,
    m.spesaCoppia ? 'Resta collegato alla spesa di coppia.' : null,
    m.pareggioCoppia ? 'Resta collegato al pareggio di coppia.' : null,
    m.detraibile ? 'Resta segnato per il 730: controlla in Movimenti che sia la spesa giusta.' : null,
    c.fondo ? 'Sembra un versamento al fondo → ' + nomeFondo(c.fondo) + ': dopo la correzione collegalo da Movimenti.' : null,
  ].filter(Boolean);
  return el('li', { class: 'imp-corr' },
    el('div', { class: 'imp-corr-testa' }, el('span', { class: 'imp-data' }, dataBreve(r.dataContabile)), importo(r)),
    el('dl', { class: 'imp-corr-confronto' }, confronto),
    parti,
    avvisi.map((t) => el('p', { class: 'tenue piccolo' }, t)));
}

function rigaRegola({ regola, nate, giuste }, estratto, ridisegna) {
  const elenco = (righe) => righe.slice(0, 3).map((r) => euro(r.importo) + ' del ' + dataBreve(r.dataContabile)).join(', ') + (righe.length > 3 ? ' e altri ' + (righe.length - 3) : '');
  const decidi = (cosa) => () => { estratto.regoleDecise[regola.id] = cosa; ridisegna(); };
  const decisa = estratto.regoleDecise[regola.id];
  return el('li', { class: 'imp-corr' },
    el('strong', {}, regola.testo + ' → ' + (regola.fondo ? 'Versamento al fondo · ' + nomeFondo(regola.fondo) : nomeCategoria(regola.categoria) || 'categoria annullata')),
    el('p', { class: 'tenue piccolo' }, 'Questo testo era finito per sbaglio su ' + elenco(nate) + '. ' +
      (giuste.length ? 'In questa lista è davvero di ' + elenco(giuste) + '.' : 'In questa lista non è di nessun movimento.')),
    el('div', { class: 'riga-chip' }, rispostaChip(decisa === 'tieni', 'Tieni', decidi('tieni')), rispostaChip(decisa === 'annulla', 'Annulla la regola', decidi('annulla'))));
}

/** «Prepagata +100,00 €»: i saldi che cambiano con le risposte date finora. */
function testoSaldi(estratto, voci) {
  const nuovi = new Map(voci.filter((v) => v.c).map((v) => [v.m.id, cambiDi(v)]));
  const prima = ctx.C.saldi(s.conti, estratto.movimenti);
  const dopo = ctx.C.saldi(s.conti, estratto.movimenti.map((m) => (nuovi.has(m.id) ? { ...m, ...nuovi.get(m.id) } : m)));
  const cambiati = Object.keys(dopo).filter((id) => dopo[id] !== prima[id])
    .map((id) => nomeConto(id) + ' ' + (dopo[id] > prima[id] ? '+' : '−') + euro(Math.abs(dopo[id] - prima[id])));
  return cambiati.length ? 'Saldi dopo la correzione: ' + cambiati.join(', ') + '. Gli altri restano uguali.' : 'I saldi dei conti non cambiano.';
}

function barraCorrezioni(barra, estratto, nomeFile, stato, ridisegna) {
  const mancano = stato.voci.filter(mancaRisposta).length + stato.sospette.filter((x) => !estratto.regoleDecise[x.regola.id]).length;
  const n = stato.voci.filter((v) => v.c || (v.r.stato === 'incerto' && !v.r.nuovaCerta && !v.m)).length;
  const r = stato.annullare.length;
  const cose = [n ? 'correggi ' + n + (n === 1 ? ' movimento' : ' movimenti') : null, r ? 'annulla ' + r + (r === 1 ? ' regola' : ' regole') : null].filter(Boolean);
  riempi(barra,
    el('p', { class: 'tenue piccolo imp-saldi-dopo' }, testoSaldi(estratto, stato.voci)),
    mancano ? el('p', { class: 'errore' }, mancano === 1 ? 'Manca 1 risposta.' : 'Mancano ' + mancano + ' risposte.') : null,
    el('button', { type: 'button', class: 'pulsante primario grande largo', disabled: !!mancano,
      onclick: (e) => correggi(estratto, nomeFile, e.target, ridisegna) }, cose.length ? maiuscola(cose.join(' e ')) : 'Avanti'));
}

async function correggi(estratto, nomeFile, tasto, ridisegna) {
  tasto.disabled = true;
  tasto.textContent = 'Correggo…';
  const a = ctx.archivio;
  let corretti = 0, annullate = 0;
  const cambiato = () => new Error('un movimento è cambiato nel frattempo');
  try {
    const { voci, annullare } = correzioni(estratto);
    const lavori = voci.filter((v) => v.c).map((v) => ({ m: v.m, cambi: cambiDi(v) }));
    // Prima si controlla tutto sui dati di adesso, poi si scrive.
    const adesso = await a.elenco('movimenti', { ancheAnnullati: true });
    const miei = new Set(lavori.map((x) => x.m.id));
    const prese = new Set(adesso.filter((m) => m.impronta && !miei.has(m.id)).map((m) => m.impronta));
    for (const { m, cambi } of lavori) {
      const ora = adesso.find((x) => x.id === m.id);
      if (!ora || ora.modificato !== m.modificato || prese.has(cambi.impronta)) throw cambiato();
      D.valida('movimenti', D.modifica(ora, cambi, Date.now()));
    }
    for (const { m, cambi } of lavori) {
      // I valori di prima restano nella storia. Se non è più una ricarica, la sua commissione si annulla (F13).
      await RI.aggiornaInsieme(a, m, cambi, null, s.conti);
      corretti++;
    }
    for (const x of annullare) {
      await a.annulla(RACCOLTA_REGOLE, x.id);
      annullate++;
    }
    await ricarica(); // regole e categorie di adesso, per proporre le righe nuove
    await prepara(estratto);
    ctx.avvisa([corretti ? 'Corretti ' + corretti + (corretti === 1 ? ' movimento' : ' movimenti') : null,
      annullate ? (annullate === 1 ? '1 regola annullata' : annullate + ' regole annullate') : null].filter(Boolean).join(', ') || 'Niente da correggere');
    if (estratto.righe.some((r) => r.stato !== 'importato')) apriControllo(estratto, nomeFile);
    else chiudiPannello();
  } catch (e) {
    ctx.avvisa((corretti ? 'Correzione interrotta dopo ' + corretti + ' movimenti: ' : 'Non ho corretto niente: ') + e.message + '. Ricarica lo stesso PDF: riprende da dove è arrivata.', true);
    if (corretti || annullate) chiudiPannello();
    else ridisegna();
  } finally {
    if (corretti) ctx.segnalaCambio('movimenti');
    if (annullate) ctx.segnalaCambio(RACCOLTA_REGOLE);
  }
}

// ---------- Pannello di controllo ----------

let pannello = null;
function apriPannello(titolo, ...contenuto) {
  chiudiPannello();
  pannello = el('div', { class: 'pannello imp-pannello', role: 'dialog', 'aria-modal': 'true', 'aria-label': titolo },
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

function apriControllo(estratto, nomeFile) {
  const righe = estratto.righe;
  const c = estratto.controllo;
  const conta = (stato) => righe.filter((r) => r.stato === stato).length;
  const corpo = el('div', { class: 'imp-controllo' });
  const barra = el('div', { class: 'barra-salva imp-barra' });

  const periodo = estratto.dataIniziale && estratto.dataFinale ? dataLunga(estratto.dataIniziale) + ' – ' + dataLunga(estratto.dataFinale) : '';
  const saldi = c.atteso != null
    ? el('div', { class: 'imp-saldi ' + (c.ok ? 'ok' : 'ko') },
      el('strong', {}, c.ok ? '✔ I saldi tornano' : '✖ I saldi non tornano: lettura non sicura, non importo niente'),
      el('div', { class: 'piccolo' }, euro(estratto.saldoIniziale) + ' + ' + euro(totaleSegno(righe, 'avere')) + ' − ' + euro(totaleSegno(righe, 'dare')) +
        ' = ' + euro(c.atteso) + (c.ok ? '' : ' · il PDF dice ' + euro(c.letto) + ' (differenza ' + euro(c.differenza) + ')')))
    : el('div', { class: 'imp-saldi ko' }, el('strong', {}, '✖ Non riesco a leggere i saldi: non importo niente'));

  const parti = [
    el('p', { class: 'tenue piccolo imp-file-nome' }, nomeFile, periodo ? ' · ' + periodo : '', ' · ', righe.length + ' righe'),
    saldi,
    estratto.problemi.length ? el('ul', { class: 'imp-problemi errore' }, estratto.problemi.map((p) => el('li', {}, p))) : null,
    el('p', { class: 'imp-conteggi' }, 'Nuovi ' + conta('nuovo') + ' · Già importati ' + conta('importato') + ' · Già segnati? ' + conta('simile') +
      (conta('prima') ? ' · Prima del saldo iniziale ' + conta('prima') : '') + (daSistemare(righe).length ? ' · Da correggere ' + daSistemare(righe).length : '')),
    corpo,
  ];

  const ridisegna = () => {
    abbina(righe);
    corpo.replaceChildren(...[
      gruppo('Già segnati?', 'Stessa cifra di un movimento che hai già segnato. Se è lo stesso, lo collego; se sono due spese diverse, lo importo.', righe.filter((r) => r.stato === 'simile'), ridisegna),
      gruppo('Nuovi', null, righe.filter((r) => r.stato === 'nuovo'), ridisegna),
      gruppo('Prima del saldo iniziale della Banca', 'Sono prima del ' + dataLunga((s.conti.find((x) => x.id === CONTO) || {}).dataSaldoIniziale || '') + ': se le importi non cambiano il saldo.', righe.filter((r) => r.stato === 'prima'), ridisegna),
      giaImportati(righe.filter((r) => r.stato === 'importato'))].filter(Boolean));
    aggiornaBarra(barra, estratto, ridisegna);
  };
  ridisegna.barra = () => aggiornaBarra(barra, estratto, ridisegna);
  ridisegna();
  apriPannello('Controllo movimenti', ...parti, barra);
}

function totaleSegno(righe, segno) {
  return righe.filter((r) => r.segno === segno).reduce((t, r) => t + r.importo, 0);
}

function gruppo(titolo, spiegazione, righe, ridisegna) {
  if (!righe.length) return null;
  return el('section', { class: 'imp-gruppo' },
    el('h3', { class: 'etichetta' }, titolo + ' (' + righe.length + ')'),
    spiegazione ? el('p', { class: 'tenue piccolo' }, spiegazione) : null,
    el('ul', { class: 'imp-elenco' }, righe.map((r) => rigaControllo(r, ridisegna))));
}

function giaImportati(righe) {
  if (!righe.length) return null;
  return el('details', { class: 'imp-gruppo imp-gia' },
    el('summary', { class: 'etichetta' }, 'Già importati (' + righe.length + ') · non si aggiungono'),
    el('ul', { class: 'imp-elenco' }, righe.map((r) => el('li', { class: 'imp-riga spenta' },
      el('span', { class: 'imp-data' }, dataBreve(r.dataContabile)),
      el('span', { class: 'imp-testo' }, r.esercente, el('small', {}, r.giaIn && r.giaIn.annullato ? 'annullato: si ripristina da Movimenti' : 'già nei movimenti')),
      importo(r)))));
}

function importo(r) {
  return el('span', { class: 'num imp-importo ' + (r.segno === 'dare' ? 'uscita' : 'entrata') }, (r.segno === 'dare' ? '−' : '+') + D.scriviImporto(r.importo));
}

function opzioni(r, senzaFondo) {
  const tipo = r.segno === 'dare' ? 'uscita' : 'entrata';
  const cats = s.categorie.filter((c) => !c.annullato && c.tipo === tipo).sort(perOrdine);
  const lista = [];
  if (!r.scelta) lista.push(el('option', { value: '' }, '— scegli la categoria —'));
  lista.push(el('optgroup', { label: tipo === 'uscita' ? 'Uscita' : 'Entrata' }, cats.map((c) => el('option', { value: 'cat:' + c.id }, c.nome))));
  if (r.segno === 'dare') {
    const conti = s.conti.filter((c) => !c.annullato && c.id !== CONTO).sort(perOrdine);
    if (!senzaFondo) lista.push(el('optgroup', { label: 'Versamento al fondo' }, fondiProponibili().map((f) => el('option', { value: 'fondo:' + f.id }, 'Versamento al fondo → ' + f.nome))));
    lista.push(el('optgroup', { label: 'Giroconto dalla Banca a' }, conti.map((c) => el('option', { value: 'giro:' + c.id }, '→ ' + c.nome))));
  }
  return lista;
}

function rigaControllo(r, ridisegna) {
  const spunta = el('input', { type: 'checkbox', class: 'imp-spunta', checked: !!r.spunta, 'aria-label': 'Importa questa riga',
    disabled: r.stato === 'simile' && r.decisione !== 'diversi',
    onchange: (e) => { r.spunta = e.target.checked; ridisegna(); } });
  const select = el('select', { class: 'imp-categoria', 'aria-label': 'Categoria', onchange: (e) => {
    r.scelta = e.target.value;
    r.ricorda = r.scelta.startsWith('cat:') && r.scelta !== valoreDa(r.proposta) && r.proposta.tipo !== 'fondo' && CI.ricordaDiSolito(r);
    ridisegna();
  } }, opzioni(r));
  select.value = r.scelta || '';

  const extra = [];
  if (r.stato === 'simile') {
    const m = r.simile;
    extra.push(el('div', { class: 'imp-simile' },
      el('span', { class: 'piccolo' }, 'Simile a «' + (m.nota || nomeCategoria(m.categoria) || (m.tipo === 'giroconto' ? 'giroconto → ' + nomeConto(m.contoA) : 'movimento')) + '» del ' + dataBreve(m.data) +
        (m.origine === 'ricorrenza' ? ' (scadenza)' : ' (a mano)')),
      el('div', { class: 'riga-chip' },
        el('button', { type: 'button', class: 'chip' + (r.decisione === 'stesso' ? ' scelto' : ''), 'aria-pressed': String(r.decisione === 'stesso'),
          onclick: () => { r.decisione = 'stesso'; r.commissione = null; r.spunta = false; r.scelta = valoreDa(r.proposta); ridisegna(); } }, 'È lo stesso'),
        el('button', { type: 'button', class: 'chip' + (r.decisione === 'diversi' ? ' scelto' : ''), 'aria-pressed': String(r.decisione === 'diversi'),
          onclick: () => { r.decisione = 'diversi'; r.commissione = null; r.spunta = true; ridisegna(); } }, 'Sono due diversi'))));
  }
  if (r.scelta && r.scelta.startsWith('cat:') && r.scelta !== valoreDa(r.proposta) && r.proposta.tipo !== 'fondo' && r.spunta) {
    const testo = CI.testoRegola(r);
    extra.push(el('label', { class: 'imp-ricorda piccolo' },
      el('input', { type: 'checkbox', checked: !!r.ricorda, onchange: (e) => { r.ricorda = e.target.checked; } }),
      ' Ricorda: ' + testo + ' → ' + nomeCategoria(r.scelta.slice(4))));
  }
  // «È lo stesso» di una riga che va al fondo: il movimento già segnato diventa un versamento, o resta com'è.
  if (r.stato === 'simile' && r.decisione === 'stesso' && r.proposta.tipo === 'fondo' && !r.simile.versamentoFondo && !r.simile.spesaCoppia && r.simile.tipo === 'uscita') {
    extra.push(el('label', { class: 'imp-ricorda piccolo' },
      el('input', { type: 'checkbox', checked: !!fondoDi(r), onchange: (e) => { r.scelta = e.target.checked ? valoreDa(r.proposta) : ''; ridisegna(); } }),
      ' Segnalo come versamento al fondo → ' + nomeFondo(r.proposta.fondo)));
  }
  extra.push(parteFondo(r, ridisegna), parteCommissione(r, ridisegna));
  const mostraScelta = !(r.stato === 'simile' && r.decisione !== 'diversi');
  return el('li', { class: 'imp-riga' + (r.spunta ? '' : ' spenta') + (r.stato === 'simile' && r.decisione === 'stesso' ? ' collegata' : '') },
    el('label', { class: 'imp-sinistra' }, spunta, el('span', { class: 'imp-data' }, dataBreve(r.dataContabile))),
    el('span', { class: 'imp-testo' }, r.esercente || r.descrizione,
      el('small', {}, r.descrizione + (r.dataOperazione && r.dataOperazione !== r.dataContabile ? ' · operazione del ' + dataBreve(r.dataOperazione) : ''))),
    importo(r),
    mostraScelta ? el('div', { class: 'imp-scelta' }, select, r.spunta && !r.scelta ? el('span', { class: 'errore piccolo' }, 'Scegli la categoria') : null) : null,
    extra);
}

function aggiornaBarra(barra, estratto, ridisegna) {
  const righe = estratto.righe;
  const scelte = righe.map((r) => !!r.spunta && r.stato !== 'importato');
  const t = CI.totali(righe, scelte);
  const collega = righe.filter((r) => r.stato === 'simile' && r.decisione === 'stesso').length;
  const mancano = righe.filter((r, i) => scelte[i] && !r.scelta).length;
  const ok = estratto.controllo.ok;
  const versamenti = righe.filter(daDecidere).length;
  const parole = righe.filter(problemaParola).length;
  const commissioniSbagliate = righe.filter(problemaCommissione).length;
  const commissioni = commissioniSbagliate ? 0 : righe.filter((r) => commissioneDa(r) > 0).length;
  let messaggio = null;
  if (!ok) messaggio = 'I saldi non tornano: per sicurezza non importo niente.';
  else if (mancano) messaggio = mancano === 1 ? '1 riga spuntata senza categoria.' : mancano + ' righe spuntate senza categoria.';
  else if (versamenti) messaggio = 'Versamento al fondo: scegli se è quello già inserito o un altro.';
  else if (parole) messaggio = 'Correggi la parola del fondo, o lasciala vuota.';
  else if (commissioniSbagliate) messaggio = 'Correggi la commissione della ricarica, o scrivi 0.';
  const cose = [t.n + (t.n === 1 ? ' movimento' : ' movimenti'), commissioni ? commissioni + (commissioni === 1 ? ' commissione' : ' commissioni') : null,
    collega ? 'collega ' + collega : null].filter(Boolean);
  const testo = 'Importa ' + (cose.length > 1 ? cose.slice(0, -1).join(', ') + ' e ' + cose[cose.length - 1] : cose[0]);
  riempi(barra, 
    el('p', { class: 'imp-totali' }, 'Uscite ', el('strong', { class: 'uscita' }, '−' + euro(t.dare)), ' · Entrate ', el('strong', { class: 'entrata' }, '+' + euro(t.avere))),
    messaggio ? el('p', { class: 'errore' }, messaggio) : null,
    el('button', { type: 'button', class: 'pulsante primario grande largo', disabled: !ok || !!mancano || !!versamenti || !!parole || !!commissioniSbagliate || (t.n + collega === 0),
      onclick: (e) => importa(estratto, e.target, ridisegna) }, testo));
}

// ---------- Import ----------

async function importa(estratto, tasto, ridisegna) {
  tasto.disabled = true;
  tasto.textContent = 'Importo…';
  const a = ctx.archivio;
  let creati = 0, collegati = 0, regoleNuove = 0, versati = 0, commissioni = 0, interrotto = true;
  try {
    // Riletti adesso: se nel frattempo qualcosa è entrato (altro dispositivo, doppio tocco), non si raddoppia.
    const presenti = new Set((await a.elenco('movimenti', { ancheAnnullati: true })).map((m) => m.impronta).filter(Boolean));
    const daCreare = estratto.righe.filter((r) => r.spunta && r.stato !== 'importato' && !(r.stato === 'simile' && r.decisione !== 'diversi'));
    const daCollegare = estratto.righe.filter((r) => r.stato === 'simile' && r.decisione === 'stesso');
    s.versamenti = await a.elenco('versamenti-fondo');
    abbina(estratto.righe);
    if (estratto.righe.some(daDecidere)) throw new Error('i versamenti al fondo sono cambiati, ricontrolla la riga');
    const datiFondo = (r) => ({ fondo: fondoDi(r), idVersamento: r.versamentoDeciso === 'collega' && r.versamento ? r.versamento.id : null });
    const delFondo = daCreare.concat(daCollegare).filter(fondoDi); // prima che le righe diventino «importate»
    // Prima si controlla tutto, poi si scrive: un errore qui non lascia l'import a metà.
    const nuovi = daCreare.map((r) => ({ r, campi: CI.movimentoDa(r, sceltaDa(r), CONTO) }));

    const commissione = new Map(daCreare.concat(daCollegare).map((r) => [r, commissioneDa(r)]));

    for (const { r, campi } of nuovi) {
      if (presenti.has(r.impronta)) continue;
      if (fondoDi(r)) {
        await RF.creaConVersamento(a, campi, CI.idDaImpronta(r.impronta), datiFondo(r));
        versati++;
      } else if (RI.eRicarica(campi, s.conti)) {
        // Id ricavato dall'impronta: dopo un'interruzione si ritrova la commissione già scritta.
        const id = CI.idDaImpronta(r.impronta);
        await RI.creaInsieme(a, campi, await a.leggi('movimenti', id) ? D.nuovoId() : id, commissione.get(r));
        if (commissione.get(r)) commissioni++;
      } else await a.crea('movimenti', campi);
      presenti.add(r.impronta);
      r.stato = 'importato';
      creati++;
    }
    for (const r of daCollegare) {
      if (presenti.has(r.impronta)) continue;
      const cambi = { impronta: r.impronta, descrizioneBanca: r.descrizione };
      if (r.dataOperazione && r.dataOperazione !== r.dataContabile) cambi.dataOperazione = r.dataOperazione;
      if (fondoDi(r)) {
        await RF.collegaVersamento(a, await a.leggi('movimenti', r.simile.id), datiFondo(r), cambi);
        versati++;
      } else {
        const ora = await a.leggi('movimenti', r.simile.id);
        if (commissione.get(r) && !ora.annullato && RI.eRicarica(ora, s.conti)) {
          await RI.assicura(a, ora, commissione.get(r));
          commissioni++;
        }
        await a.aggiorna('movimenti', r.simile.id, cambi);
      }
      presenti.add(r.impronta);
      r.stato = 'importato';
      collegati++;
    }
    // Regole ricordate (una per testo, se non c'è già).
    const giaFondo = new Set(regoleVive().filter((x) => x.fondo).map((x) => x.testo.toUpperCase()));
    for (const r of delFondo) {
      const testo = r.proposta.tipo === 'fondo' ? '' : r.parola.replace(/\s+/g, ' ').trim().toUpperCase();
      if (!testo || giaFondo.has(testo)) continue;
      await a.crea(RACCOLTA_REGOLE, { testo, categoria: CAT_FONDO, fondo: r.scelta.slice(6) });
      giaFondo.add(testo);
      regoleNuove++;
    }
    const giaRegole = new Set(regoleVive().map((x) => x.testo.toUpperCase()));
    for (const r of daCreare) {
      if (!r.ricorda || !r.scelta.startsWith('cat:')) continue;
      const testo = CI.testoRegola(r);
      if (!testo || giaRegole.has(testo)) continue;
      await a.crea(RACCOLTA_REGOLE, { testo, categoria: r.scelta.slice(4) });
      giaRegole.add(testo);
      regoleNuove++;
    }
    ctx.avvisa('Importati ' + creati + (creati === 1 ? ' movimento' : ' movimenti') + (commissioni ? ', ' + commissioni + (commissioni === 1 ? ' commissione' : ' commissioni') : '') + (collegati ? ', collegati ' + collegati : '') +
      (versati ? ', ' + versati + (versati === 1 ? ' versamento al fondo' : ' versamenti al fondo') : '') +
      (regoleNuove ? ', ' + regoleNuove + (regoleNuove === 1 ? ' regola nuova' : ' regole nuove') : '') + '.');
    chiudiPannello();
  } catch (e) {
    ctx.avvisa('Import interrotto dopo ' + creati + ' movimenti: ' + e.message + '. Ricarica lo stesso PDF: quelli già entrati non si ripetono.', true);
    ridisegna();
  } finally {
    if (versati) { ctx.segnalaCambio('fondi'); ctx.segnalaCambio('versamenti-fondo'); }
    if (creati || collegati || commissioni) ctx.segnalaCambio('movimenti');
    if (regoleNuove) ctx.segnalaCambio(RACCOLTA_REGOLE);
    await ricarica();
  }
}

// ---------- Regole di categoria ----------

function apriRegole() {
  const corpo = el('div', { class: 'imp-regole' });
  const disegnaRegole = () => {
    const vive = regoleVive();
    const annullate = s.regole.filter((r) => r.annullato);
    const testo = el('input', { type: 'text', placeholder: 'Testo nella descrizione, es. ENERGYCA', 'aria-label': 'Testo da cercare', autocapitalize: 'characters' });
    const cats = s.categorie.filter((c) => !c.annullato).sort((a, b) => (a.tipo === b.tipo ? perOrdine(a, b) : a.tipo === 'uscita' ? -1 : 1));
    const scelta = el('select', { 'aria-label': 'Categoria' }, el('option', { value: '' }, '— categoria —'),
      cats.map((c) => el('option', { value: c.id }, c.nome + (c.tipo === 'entrata' ? ' (entrata)' : ''))),
      el('optgroup', { label: 'Versamento al fondo' }, fondiProponibili().map((f) => el('option', { value: 'fondo:' + f.id }, 'Versamento al fondo → ' + f.nome))));
    const errore = el('p', { class: 'errore', hidden: true });
    const aggiungi = async () => {
      const t = testo.value.replace(/\s+/g, ' ').trim().toUpperCase();
      errore.hidden = true;
      if (!t || !scelta.value) { errore.textContent = 'Scrivi il testo e scegli la categoria.'; errore.hidden = false; return; }
      const fondo = scelta.value.startsWith('fondo:') ? scelta.value.slice(6) : null;
      const problema = fondo ? CI.problemaParola(t) : null;
      if (problema) { errore.textContent = problema; errore.hidden = false; return; }
      if (vive.some((r) => r.testo.toUpperCase() === t)) { errore.textContent = 'C\'è già una regola per «' + t + '».'; errore.hidden = false; return; }
      try {
        await ctx.archivio.crea(RACCOLTA_REGOLE, fondo ? { testo: t, categoria: CAT_FONDO, fondo } : { testo: t, categoria: scelta.value });
        ctx.segnalaCambio(RACCOLTA_REGOLE);
        await ricarica();
        disegnaRegole();
      } catch (e) { ctx.avvisa('Non salvata: ' + e.message, true); }
    };
    const cambia = async (r, annulla) => {
      try {
        await (annulla ? ctx.archivio.annulla(RACCOLTA_REGOLE, r.id) : ctx.archivio.ripristina(RACCOLTA_REGOLE, r.id));
        ctx.segnalaCambio(RACCOLTA_REGOLE);
        await ricarica();
        disegnaRegole();
      } catch (e) { ctx.avvisa('Non riuscito: ' + e.message, true); }
    };
    riempi(corpo, 
      el('p', { class: 'tenue piccolo' }, 'Se la descrizione della banca contiene il testo, propongo la categoria. Vince la prima regola dell\'elenco, ma quelle del fondo vengono prima di tutte. Prelievi ATM, ricariche della prepagata, stipendio e commissioni hanno già una regola fissa.'),
      vive.length ? el('ul', { class: 'elenco imp-elenco-regole' }, vive.map((r) => el('li', {},
        el('span', { class: 'voce-testo' }, r.testo, el('small', {}, '→ ' + (r.fondo ? 'Versamento al fondo · ' + nomeFondo(r.fondo) : nomeCategoria(r.categoria) || 'categoria annullata'))),
        el('button', { type: 'button', class: 'pulsante piccolo', onclick: () => cambia(r, true) }, 'Annulla'))))
        : el('p', { class: 'tenue' }, 'Nessuna regola tua per ora. Si creano anche cambiando una categoria nel controllo dei movimenti.'),
      el('div', { class: 'imp-nuova-regola' }, el('h3', { class: 'etichetta' }, 'Nuova regola'), testo, scelta, errore,
        el('button', { type: 'button', class: 'pulsante primario', onclick: aggiungi }, 'Aggiungi regola')),
      annullate.length ? el('details', {}, el('summary', { class: 'tenue' }, 'Annullate (' + annullate.length + ')'),
        el('ul', { class: 'elenco' }, annullate.map((r) => el('li', { class: 'annullata' },
          el('span', { class: 'voce-testo' }, r.testo, el('small', {}, '→ ' + (r.fondo ? 'Versamento al fondo' : nomeCategoria(r.categoria)))),
          el('button', { type: 'button', class: 'pulsante piccolo', onclick: () => cambia(r, false) }, 'Ripristina'))))) : null);
  };
  disegnaRegole();
  apriPannello('Regole di categoria', corpo);
}

export default {
  async avvia(contesto) {
    ctx = contesto;
    D = ctx.D;
    dichiaraRaccolta();
    RF.dichiaraRaccolte(D);
    // Il riquadro si ridisegna da solo; il pannello di controllo sta accanto, così non si perde.
    s.riquadro = el('div', { class: 'imp-riquadro' });
    ctx.elemento.replaceChildren(s.riquadro);
    ctx.suCambio((raccolta) => {
      if (raccolta === 'tutto' || raccolta === 'conti' || raccolta === 'categorie' || raccolta === 'fondi' || raccolta === RACCOLTA_REGOLE) ricarica();
    });
    await ricarica();
  },
};
