// Import dei movimenti della Banca dal PDF (lista «Movimenti» di RelaxBanking, F7b; estratto F7), un riquadro dentro Altro.
// Il PDF si legge solo su questo dispositivo con pdf.js (app/lib/pdfjs, nessun servizio esterno).
// Contratto: sessioni/dati.md («Sezioni»). Dati e regole: sessioni/dati-importa.md.
// Versamento al fondo (F10): nasce insieme al movimento, collegato. Funzioni in js/calcoli-risparmi.js.
import './calcoli-importa.js';
import './calcoli-risparmi.js';

const CI = window.CalcoliImporta;
const RF = window.CalcoliRisparmi;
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
    const movimenti = await ctx.archivio.elenco('movimenti', { ancheAnnullati: true });
    s.versamenti = await ctx.archivio.elenco('versamenti-fondo');
    const banca = s.conti.find((c) => c.id === CONTO);
    CI.confronta(estratto.righe, movimenti, { conto: CONTO, dataSaldoIniziale: banca.dataSaldoIniziale });
    estratto.righe.forEach((r) => {
      r.proposta = CI.proponi(r, regoleVive(), s.categorie, s.conti, fondiProponibili());
      r.scelta = valoreDa(r.proposta);
      r.spunta = CI.spuntaIniziale(r);
      r.ricorda = false;
      r.decisione = null; // per «già segnato?»: 'stesso' | 'diversi'
      r.versamento = null; // versamento già inserito che somiglia
      r.versamentoDeciso = null; // 'collega' | 'nuovo'
      r.parola = ''; // parola da ricordare per il fondo
    });
    apriControllo(estratto, file.name);
  } catch (e) {
    const testo = /password/i.test(e && e.name || '') ? 'Il PDF è protetto da password: scaricane uno senza.' : 'Non riesco a leggere il PDF: ' + (e && e.message || e);
    ctx.avvisa(testo, true);
  } finally {
    s.lavoro = false;
    disegna();
  }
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
      (conta('prima') ? ' · Prima del saldo iniziale ' + conta('prima') : '')),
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

function opzioni(r) {
  const tipo = r.segno === 'dare' ? 'uscita' : 'entrata';
  const cats = s.categorie.filter((c) => !c.annullato && c.tipo === tipo).sort(perOrdine);
  const lista = [];
  if (!r.scelta) lista.push(el('option', { value: '' }, '— scegli la categoria —'));
  lista.push(el('optgroup', { label: tipo === 'uscita' ? 'Uscita' : 'Entrata' }, cats.map((c) => el('option', { value: 'cat:' + c.id }, c.nome))));
  if (r.segno === 'dare') {
    const conti = s.conti.filter((c) => !c.annullato && c.id !== CONTO).sort(perOrdine);
    lista.push(el('optgroup', { label: 'Versamento al fondo' }, fondiProponibili().map((f) => el('option', { value: 'fondo:' + f.id }, 'Versamento al fondo → ' + f.nome))));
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
          onclick: () => { r.decisione = 'stesso'; r.spunta = false; r.scelta = valoreDa(r.proposta); ridisegna(); } }, 'È lo stesso'),
        el('button', { type: 'button', class: 'chip' + (r.decisione === 'diversi' ? ' scelto' : ''), 'aria-pressed': String(r.decisione === 'diversi'),
          onclick: () => { r.decisione = 'diversi'; r.spunta = true; ridisegna(); } }, 'Sono due diversi'))));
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
  extra.push(parteFondo(r, ridisegna));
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
  let messaggio = null;
  if (!ok) messaggio = 'I saldi non tornano: per sicurezza non importo niente.';
  else if (mancano) messaggio = mancano === 1 ? '1 riga spuntata senza categoria.' : mancano + ' righe spuntate senza categoria.';
  else if (versamenti) messaggio = 'Versamento al fondo: scegli se è quello già inserito o un altro.';
  else if (parole) messaggio = 'Correggi la parola del fondo, o lasciala vuota.';
  const testo = 'Importa ' + t.n + (t.n === 1 ? ' movimento' : ' movimenti') + (collega ? ' e collega ' + collega : '');
  riempi(barra, 
    el('p', { class: 'imp-totali' }, 'Uscite ', el('strong', { class: 'uscita' }, '−' + euro(t.dare)), ' · Entrate ', el('strong', { class: 'entrata' }, '+' + euro(t.avere))),
    messaggio ? el('p', { class: 'errore' }, messaggio) : null,
    el('button', { type: 'button', class: 'pulsante primario grande largo', disabled: !ok || !!mancano || !!versamenti || !!parole || (t.n + collega === 0),
      onclick: (e) => importa(estratto, e.target, ridisegna) }, testo));
}

// ---------- Import ----------

async function importa(estratto, tasto, ridisegna) {
  tasto.disabled = true;
  tasto.textContent = 'Importo…';
  const a = ctx.archivio;
  let creati = 0, collegati = 0, regoleNuove = 0, versati = 0, interrotto = true;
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

    for (const { r, campi } of nuovi) {
      if (presenti.has(r.impronta)) continue;
      if (fondoDi(r)) {
        await RF.creaConVersamento(a, campi, CI.idDaImpronta(r.impronta), datiFondo(r));
        versati++;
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
      } else await a.aggiorna('movimenti', r.simile.id, cambi);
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
    ctx.avvisa('Importati ' + creati + (creati === 1 ? ' movimento' : ' movimenti') + (collegati ? ', collegati ' + collegati : '') +
      (versati ? ', ' + versati + (versati === 1 ? ' versamento al fondo' : ' versamenti al fondo') : '') +
      (regoleNuove ? ', ' + regoleNuove + (regoleNuove === 1 ? ' regola nuova' : ' regole nuove') : '') + '.');
    chiudiPannello();
  } catch (e) {
    ctx.avvisa('Import interrotto dopo ' + creati + ' movimenti: ' + e.message + '. Ricarica lo stesso PDF: quelli già entrati non si ripetono.', true);
    ridisegna();
  } finally {
    if (versati) { ctx.segnalaCambio('fondi'); ctx.segnalaCambio('versamenti-fondo'); }
    if (creati || collegati) ctx.segnalaCambio('movimenti');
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
