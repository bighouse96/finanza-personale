// Sezione Scadenze (F2): da segnare, in arrivo («tra X giorni»), abbonamenti, rate.
// Contratto delle sezioni: sessioni/dati.md («Sezioni»). Dati propri: sessioni/dati-scadenze.md.
// I movimenti ricorrenti non si segnano mai da soli: restano in «Da segnare» finché non li confermi.
import './calcoli-scadenze.js';
import './calcoli-ricarica.js'; // commissione della ricarica (F13)

const S = window.CalcoliScadenze;
const RI = window.CalcoliRicarica;
const CHIAVE_BOZZA = 'fp-bozza-ricorrenza';
const FINESTRA = 30; // giorni di «In arrivo» prima di «Mostra tutto» e dell'avviso della prepagata

const GENERI = [
  { id: 'abbonamento', nome: 'Abbonamento', tipo: 'uscita', esempio: 'es. Netflix' },
  { id: 'spesa', nome: 'Spesa fissa', tipo: 'uscita', esempio: 'es. Luce' },
  { id: 'entrata', nome: 'Entrata fissa', tipo: 'entrata', esempio: 'es. Stipendio' },
  { id: 'rata', nome: 'Rata', tipo: 'uscita', esempio: 'es. TV a rate' },
];
const UNITA = [['giorno', 'Giorni'], ['settimana', 'Settimane'], ['mese', 'Mesi'], ['anno', 'Anni']];
const PREAVVISI = [[0, 'Il giorno'], [1, '1 giorno'], [3, '3 giorni'], [7, '7 giorni'], [14, '14 giorni']];
const NOMI_STORIA = { creato: 'creata', modifica: 'modificata', annulla: 'annullata', ripristina: 'ripristinata', 'ripristino-copia': 'dalla copia' };

let ctx, D, C;
const s = { ricorrenze: [], movimenti: [], conti: [], categorie: [], tutto: false, chiuse: false, occupato: false };
let corpo = null;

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
const genere = (id) => GENERI.find((g) => g.id === id) || GENERI[1];
const segno = (r) => (r.tipo === 'entrata' ? '+ ' : '− ');
const oggi = () => S.oggi();
function metti(lista, voce) {
  const i = lista.findIndex((x) => x.id === voce.id);
  if (i === -1) lista.push(voce); else lista[i] = voce;
}
function dataBreve(data) {
  const [a, m, g] = data.split('-').map(Number);
  return new Date(a, m - 1, g).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: a === new Date().getFullYear() ? undefined : 'numeric' });
}
function quandoLeggibile(ms) {
  return new Date(ms).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}
function chip(testo, scelto, azione, extra) {
  return el('button', Object.assign({ type: 'button', class: 'chip' + (scelto ? ' scelto' : ''), 'aria-pressed': String(!!scelto), onclick: azione }, extra || {}), testo);
}
function nomi() {
  const n = { conti: {}, categorie: {} };
  s.conti.forEach((c) => { n.conti[c.id] = c.nome; });
  s.categorie.forEach((c) => { n.categorie[c.id] = c.nome; });
  return n;
}

// ---------- Caricamento ----------

async function ricarica() {
  try {
    const a = ctx.archivio;
    const [ricorrenze, movimenti, conti, categorie] = await Promise.all([
      a.elenco('ricorrenze', { ancheAnnullati: true }),
      a.elenco('movimenti'),
      a.elenco('conti', { ancheAnnullati: true }),
      a.elenco('categorie', { ancheAnnullati: true }),
    ]);
    Object.assign(s, { ricorrenze, movimenti, conti, categorie });
  } catch (e) {
    corpo.replaceChildren(el('div', { class: 'vuoto' }, el('p', { class: 'errore' }, 'Non riesco a leggere i dati: ' + e.message)));
    return;
  }
  disegna();
  await allineaProssime();
}

/**
 * Tiene `prossima` e `conclusa` giuste per le notifiche (F8) quando un movimento segnato
 * è stato annullato o ripristinato in Movimenti. Cambia solo queste date, mai un importo.
 */
async function allineaProssime() {
  let cambiate = 0;
  for (const r of s.ricorrenze) {
    if (r.annullato) continue;
    const dopo = S.campiDopo(r, s.movimenti);
    if (dopo.prossima === r.prossima && !!dopo.conclusa === !!r.conclusa) continue;
    try { metti(s.ricorrenze, await ctx.archivio.aggiorna('ricorrenze', r.id, dopo)); cambiate++; } catch (e) { /* si riprova al prossimo caricamento */ }
  }
  if (cambiate) { disegna(); ctx.segnalaCambio('ricorrenze'); }
}

// ---------- Pagina ----------

let giornoDisegnato = null; // il giorno con cui sono scritti «tra N giorni» e «Da segnare»

/** L'app resta aperta per giorni sull'iPhone: se è cambiato il giorno si ridisegna, mai mentre si scrive un importo. */
function controllaGiorno() {
  if (document.visibilityState !== 'visible' || !giornoDisegnato || giornoDisegnato === oggi()) return;
  if (corpo.querySelector('input:not([hidden])')) return; // riprova al prossimo controllo
  disegna();
  if (dettaglioAperto) apriDettaglio(dettaglioAperto);
}

function disegna() {
  giornoDisegnato = oggi();
  if (!contiVivi().length) {
    corpo.replaceChildren(el('div', { class: 'vuoto' },
      el('p', {}, 'Prima crea i conti nella sezione Movimenti.'),
      el('button', { type: 'button', class: 'pulsante primario', onclick: () => ctx.vaiA('movimenti') }, 'Vai a Movimenti')));
    return;
  }
  const g = oggi();
  const vive = s.ricorrenze.filter((r) => !r.annullato);
  const daSegnare = S.elencoDaSegnare(vive, s.movimenti, g);
  const arrivo = S.inArrivo(vive, s.movimenti, g, s.tutto ? null : FINESTRA);
  const tutteInArrivo = S.inArrivo(vive, s.movimenti, g).length;
  const abb = S.abbonamenti(vive, s.movimenti, g);
  const rate = S.rate(vive, s.movimenti);
  const chiuse = s.ricorrenze.filter((r) => r.annullato || !S.prossimaFutura(r, s.movimenti, g) && !S.daSegnare(r, s.movimenti, g).length);

  const parti = [
    el('div', { class: 'scad-testata' },
      el('button', { type: 'button', class: 'pulsante primario', onclick: () => apriForm() }, '+ Nuova')),
  ];

  if (!s.ricorrenze.length) {
    parti.push(el('div', { class: 'vuoto' },
      el('p', {}, 'Nessuna scadenza.'),
      el('p', { class: 'tenue' }, 'Aggiungi abbonamenti, bollette, stipendio e rate con «+ Nuova»: qui vedrai cosa arriva e cosa c\'è da segnare.')));
    corpo.replaceChildren(...parti);
    return;
  }

  parti.push(...S.prepagateScoperte(s.conti, C.saldi(s.conti, s.movimenti), vive, s.movimenti, g, FINESTRA).map(avvisoPrepagata));

  if (daSegnare.length) {
    parti.push(el('section', { class: 'scad-blocco' },
      el('h3', { class: 'etichetta' }, 'Da segnare (' + daSegnare.length + ')'),
      daSegnare.map(schedaDaSegnare)));
  }

  parti.push(el('section', { class: 'scad-blocco' },
    el('h3', { class: 'etichetta' }, s.tutto ? 'In arrivo (tutte)' : 'In arrivo (prossimi ' + FINESTRA + ' giorni)'),
    arrivo.length
      ? el('div', { class: 'scad-elenco' }, arrivo.map(rigaInArrivo))
      : el('p', { class: 'tenue' }, 'Niente nei prossimi ' + FINESTRA + ' giorni.'),
    tutteInArrivo > arrivo.length || s.tutto
      ? el('button', { type: 'button', class: 'pulsante piccolo', onclick: () => { s.tutto = !s.tutto; disegna(); } },
        s.tutto ? 'Solo i prossimi ' + FINESTRA + ' giorni' : 'Mostra tutto (' + tutteInArrivo + ')')
      : null));

  if (abb.righe.length) {
    parti.push(el('section', { class: 'scad-blocco scheda' },
      el('h3', { class: 'etichetta' }, 'Abbonamenti'),
      el('p', { class: 'scad-totale' }, el('strong', {}, euro(abb.mensile)), ' al mese · ', el('strong', {}, euro(abb.annuo)), ' l\'anno'),
      el('div', { class: 'scad-tabella' }, abb.righe.map((x) => el('button', { type: 'button', class: 'scad-riga-abb', onclick: () => apriDettaglio(x.ricorrenza.id) },
        el('span', { class: 'scad-nome' }, x.ricorrenza.nome, el('small', {}, D.scriviImporto(x.ricorrenza.importo) + ' ' + S.frequenza(x.ricorrenza))),
        el('span', { class: 'scad-cifre' }, D.scriviImporto(x.mensile) + '/mese', el('small', {}, D.scriviImporto(x.annuo) + '/anno')))))));
  }

  if (rate.length) {
    parti.push(el('section', { class: 'scad-blocco scheda' },
      el('h3', { class: 'etichetta' }, 'Rate'),
      rate.map(({ ricorrenza: r, stato: st }) => el('button', { type: 'button', class: 'scad-rata', onclick: () => apriDettaglio(r.id) },
        el('span', { class: 'scad-rata-testa' }, el('strong', {}, r.nome), el('span', {}, 'pagate ' + st.pagate + ' su ' + st.totali)),
        el('span', { class: 'scad-barra', 'aria-hidden': 'true' }, el('span', { style: 'width:' + (st.totali ? Math.round(st.pagate * 100 / st.totali) : 0) + '%' })),
        el('small', {}, st.mancanti
          ? 'mancano ' + st.mancanti + ' · ' + euro(st.residuo) + (st.ultima ? ' · ultima ' + dataBreve(st.ultima) : '') + (st.saltate ? ' · saltate ' + st.saltate : '')
          : 'Pagata tutta ✓')))));
  }

  if (chiuse.length) {
    parti.push(el('section', { class: 'scad-blocco' },
      el('button', { type: 'button', class: 'pulsante piccolo', onclick: () => { s.chiuse = !s.chiuse; disegna(); } },
        (s.chiuse ? 'Nascondi' : 'Concluse e annullate') + ' (' + chiuse.length + ')'),
      s.chiuse ? el('div', { class: 'scad-elenco' }, chiuse.map((r) => el('button', { type: 'button', class: 'scad-riga annullata-o-chiusa', onclick: () => apriDettaglio(r.id) },
        el('span', { class: 'scad-quando' }, r.annullato ? 'annullata' : 'conclusa'),
        el('span', { class: 'scad-nome' }, r.nome, el('small', {}, genere(S.genere(r)).nome)),
        el('span', { class: 'scad-importo ' + r.tipo }, segno(r) + D.scriviImporto(r.importo))))) : null));
  }

  corpo.replaceChildren(...parti);
}

/** Avviso «ricarica»: x viene da S.prepagateScoperte. Sparisce quando il saldo basta. */
function avvisoPrepagata(x) {
  const cifra = el('strong', {}, euro(RI.daRicaricare(x.manca))); // con la commissione (F13)
  return el('section', { class: 'scheda scad-ricarica' + (x.tra <= S.PREAVVISO ? ' vicina' : ''), 'aria-label': 'Ricarica ' + x.conto.nome },
    el('h3', {}, x.conto.nome + ': ', x.tra === 0 ? 'ricarica subito almeno ' : 'entro il ' + dataBreve(x.data) + ' ricarica almeno ', cifra),
    el('p', {}, 'Compreso ' + euro(RI.COMMISSIONE) + ' di commissione: sulla carta arrivano ' + euro(x.manca) + '.'),
    el('p', {}, 'Saldo usato: ' + euro(x.saldo) + '. ' + (x.saldo < 0 ? 'Il primo da coprire è ' : 'Il primo che non ci sta è ') + x.voce.nome + ' (' + euro(x.voce.importo) + ').'),
    x.mancaFino > x.manca ? el('p', {}, 'Per coprire tutto fino al ' + dataBreve(x.fino) + ' con una ricarica sola: ', el('strong', {}, euro(RI.daRicaricare(x.mancaFino))), '.') : null,
    el('p', { class: 'scad-ricarica-nota' }, 'Il conto usa i movimenti segnati nell\'app. La notifica si basa sul saldo dell\'ultima apertura.'));
}

function schedaDaSegnare(x) {
  const r = x.ricorrenza;
  const tra = S.giorniTra(oggi(), x.data);
  const rata = S.genere(r) === 'rata' ? ' · rata ' + x.numero + ' di ' + r.rateTotali : '';
  const altro = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: 'Importo', 'aria-label': 'Importo diverso per ' + r.nome, class: 'campo-importo-piccolo', hidden: true });
  const errore = el('p', { class: 'errore piccolo', hidden: true });
  const tastoSegna = el('button', { type: 'button', class: 'pulsante primario' }, 'Segna ' + euro(r.importo));
  const tastoAltro = el('button', { type: 'button', class: 'pulsante' }, 'Altro importo');
  const tastoSalta = el('button', { type: 'button', class: 'pulsante' }, 'Salta');
  tastoSegna.addEventListener('click', async () => {
    let importo = r.importo;
    if (!altro.hidden) {
      try { importo = D.leggiImporto(altro.value); } catch (e) { errore.textContent = e.message; errore.hidden = false; altro.focus(); return; }
      if (!(importo > 0)) { errore.textContent = 'L\'importo deve essere maggiore di zero.'; errore.hidden = false; return; }
    }
    await segna(r, x.data, importo);
  });
  tastoAltro.addEventListener('click', () => {
    altro.hidden = !altro.hidden;
    errore.hidden = true;
    tastoAltro.textContent = altro.hidden ? 'Altro importo' : 'Importo solito';
    tastoSegna.textContent = altro.hidden ? 'Segna ' + euro(r.importo) : 'Segna';
    if (!altro.hidden) altro.focus();
  });
  tastoSalta.addEventListener('click', () => salta(r, x.data));
  return el('div', { class: 'scheda scad-da-segnare ' + r.tipo },
    el('button', { type: 'button', class: 'scad-titolo', onclick: () => apriDettaglio(r.id) },
      el('strong', {}, r.nome),
      el('span', { class: 'scad-importo ' + r.tipo }, segno(r) + D.scriviImporto(r.importo))),
    el('p', { class: 'tenue' }, nomeConto(r.conto) + ' · ' + (tra === 0 ? 'oggi' : 'era il ' + dataBreve(x.data)) + rata),
    altro, errore,
    el('div', { class: 'riga-pulsanti' }, tastoSegna, tastoAltro, tastoSalta));
}

function rigaInArrivo(x) {
  const r = x.ricorrenza;
  const rata = S.genere(r) === 'rata' ? el('small', {}, 'rata ' + x.numero + ' di ' + r.rateTotali) : el('small', {}, nomeConto(r.conto));
  return el('button', { type: 'button', class: 'scad-riga' + (x.inPreavviso ? ' vicina' : ''), onclick: () => apriDettaglio(r.id) },
    el('span', { class: 'scad-quando' }, S.quando(x.tra), el('small', {}, dataBreve(x.data))),
    el('span', { class: 'scad-nome' }, r.nome, rata),
    el('span', { class: 'scad-importo ' + r.tipo }, segno(r) + D.scriviImporto(r.importo)));
}

// ---------- Segna e salta ----------

async function segna(r, scadenza, importo) {
  if (s.occupato) return;
  s.occupato = true;
  try {
    const g = oggi();
    const campi = {
      data: scadenza <= g ? scadenza : g, // segnata in anticipo: il movimento è di oggi
      importo, tipo: r.tipo, conto: r.conto, nota: r.nome,
      origine: 'ricorrenza', ricorrenza: r.id, scadenza,
    };
    if (r.categoria) campi.categoria = r.categoria;
    const m = await ctx.archivio.crea('movimenti', campi);
    metti(s.movimenti, m);
    ctx.segnalaCambio('movimenti');
    try {
      metti(s.ricorrenze, await ctx.archivio.aggiorna('ricorrenze', r.id, S.campiDopo(r, s.movimenti)));
      ctx.segnalaCambio('ricorrenze');
    } catch (e) { /* la data si riallinea al prossimo caricamento */ }
    ctx.avvisa('Segnato: ' + segno(r) + euro(importo) + ' · ' + r.nome + '. Si corregge da Movimenti.');
  } catch (e) {
    ctx.avvisa('Non segnato: ' + e.message, true);
  } finally {
    s.occupato = false;
    disegna();
    if (dettaglioAperto === r.id) apriDettaglio(r.id);
  }
}

async function salta(r, data) {
  const ok = await ctx.chiedi('Saltare questa volta?',
    r.nome + ' del ' + dataBreve(data) + ': non diventa un movimento. Puoi rimetterla da segnare dal dettaglio.', 'Sì, salta', 'No');
  if (!ok) return;
  await cambiaSaltate(r, (r.saltate || []).concat([data]).sort(), 'Saltata: ' + r.nome + ' del ' + dataBreve(data) + '.');
}

async function cambiaSaltate(r, saltate, messaggio) {
  try {
    const dopo = S.campiDopo({ ...r, saltate }, s.movimenti);
    metti(s.ricorrenze, await ctx.archivio.aggiorna('ricorrenze', r.id, { saltate, ...dopo }));
    ctx.segnalaCambio('ricorrenze');
    ctx.avvisa(messaggio);
  } catch (e) {
    ctx.avvisa('Non riuscito: ' + e.message, true);
  }
  disegna();
  if (dettaglioAperto === r.id) apriDettaglio(r.id);
}

// ---------- Pannelli ----------

let pannello = null;
let dettaglioAperto = null; // id della scadenza aperta nel dettaglio, per ridisegnarlo dopo un cambio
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
  dettaglioAperto = null;
  document.body.classList.remove('con-pannello');
}

// ---------- Dettaglio ----------

function apriDettaglio(id) {
  const r = s.ricorrenze.find((x) => x.id === id);
  if (!r) { chiudiPannello(); return; }
  const scroll = pannello && dettaglioAperto === id ? pannello.scrollTop : 0;
  const g = oggi();
  const gen = S.genere(r);
  const k = categoria(r.categoria);
  const prossima = S.prossimaFutura(r, s.movimenti, g);
  const aperte = S.daSegnare(r, s.movimenti, g);
  const segnati = s.movimenti.filter((m) => m.ricorrenza === r.id).sort((a, b) => ((a.scadenza || a.data) < (b.scadenza || b.data) ? 1 : -1));
  const righe = [
    ['Genere', genere(gen).nome],
    ['Importo', segno(r) + euro(r.importo)],
    ['Quando', S.frequenza(r)],
    ['Conto', nomeConto(r.conto)],
    k ? ['Categoria', k.nome] : null,
    ['Prossima', prossima ? dataBreve(prossima.data) + ' (' + S.quando(prossima.tra) + ')' : (aperte.length ? 'da segnare' : 'nessuna')],
    ['Avviso', S.preavviso(r) === 0 ? 'il giorno stesso' : S.preavviso(r) + ' giorni prima'],
    r.fine ? ['Fino al', dataBreve(r.fine)] : null,
  ].filter(Boolean);
  let extra = null;
  if (gen === 'abbonamento') {
    const c = S.costo(r);
    extra = el('p', {}, 'Costa ', el('strong', {}, euro(c.mensile)), ' al mese, ', el('strong', {}, euro(c.annuo)), ' l\'anno.');
  } else if (gen === 'rata') {
    const st = S.statoRata(r, s.movimenti);
    extra = el('p', {}, 'Pagate ' + st.pagate + ' su ' + st.totali + (r.ratePrima ? ' (' + r.ratePrima + ' prima dell\'app)' : '') + '. ',
      st.mancanti ? ['Mancano ' + st.mancanti + ': ', el('strong', {}, euro(st.residuo)), st.ultima ? ', ultima il ' + dataBreve(st.ultima) + '.' : '.'] : 'Pagata tutta.');
  }
  const storia = C.descriviStoria(r, nomi());

  apriPannello(r.nome,
    el('div', { class: 'scheda dettaglio' + (r.annullato ? ' annullato' : '') },
      el('p', { class: 'importo-grande ' + r.tipo }, segno(r) + euro(r.importo)),
      r.annullato ? el('p', { class: 'avviso' }, 'Annullata: non compare tra le scadenze. I movimenti già segnati restano.') : null,
      el('dl', { class: 'campi' }, righe.map(([a, b]) => [el('dt', {}, a), el('dd', {}, b)])),
      extra ? el('div', { class: 'scad-extra' }, extra) : null),
    el('div', { class: 'riga-pulsanti' },
      r.annullato
        ? el('button', { type: 'button', class: 'pulsante primario', onclick: () => cambiaAnnullata(r, false) }, 'Ripristina')
        : [
          !aperte.length && prossima
            ? el('button', { type: 'button', class: 'pulsante primario', onclick: () => segna(r, prossima.data, r.importo) }, 'Segna ora la prossima')
            : null,
          el('button', { type: 'button', class: 'pulsante', onclick: () => apriForm(r) }, 'Modifica'),
          el('button', { type: 'button', class: 'pulsante pericolo', onclick: () => cambiaAnnullata(r, true) }, 'Annulla scadenza'),
        ]),
    aperte.length ? el('p', { class: 'avviso' }, 'Da segnare: ' + aperte.map((x) => dataBreve(x.data)).join(', ') + '. Le trovi in cima alla pagina.') : null,
    el('div', { class: 'scheda' },
      el('h3', { class: 'etichetta' }, 'Segnati (' + segnati.length + ')'),
      segnati.length
        ? el('ul', { class: 'storia' }, segnati.map((m) => el('li', {},
          dataBreve(m.scadenza || m.data), ' · ', euro(m.importo), (m.scadenza && m.data !== m.scadenza) ? el('small', {}, 'segnato il ' + dataBreve(m.data)) : null)))
        : el('p', { class: 'tenue' }, 'Ancora nessuno.'),
      (r.saltate || []).length ? [
        el('h3', { class: 'etichetta' }, 'Saltate'),
        el('ul', { class: 'storia' }, r.saltate.map((d) => el('li', { class: 'scad-saltata' }, dataBreve(d),
          r.annullato ? null : el('button', { type: 'button', class: 'link', onclick: () => cambiaSaltate(r, r.saltate.filter((x) => x !== d), 'Rimessa da segnare: ' + dataBreve(d) + '.') }, 'Rimetti da segnare')))),
      ] : null),
    el('div', { class: 'scheda' },
      el('h3', { class: 'etichetta' }, 'Storia'),
      el('ul', { class: 'storia' }, storia.map((x) => el('li', {},
        el('span', { class: 'tenue' }, quandoLeggibile(x.quando)), ' ', NOMI_STORIA[x.cosa] || x.cosa,
        x.cambi.length ? el('small', {}, x.cambi.join(' · ')) : null)))));
  dettaglioAperto = id;
  pannello.scrollTop = scroll;
}

async function cambiaAnnullata(r, annulla) {
  if (annulla) {
    const ok = await ctx.chiedi('Annullare la scadenza?',
      r.nome + ' non comparirà più tra le scadenze. I movimenti già segnati restano. Si può ripristinare.', 'Sì, annulla', 'No');
    if (!ok) return;
  }
  try {
    const v = annulla ? await ctx.archivio.annulla('ricorrenze', r.id) : await ctx.archivio.ripristina('ricorrenze', r.id);
    metti(s.ricorrenze, v);
    ctx.segnalaCambio('ricorrenze');
    ctx.avvisa(annulla ? 'Scadenza annullata. La trovi in «Concluse e annullate».' : 'Scadenza ripristinata.');
  } catch (e) {
    ctx.avvisa('Non riuscito: ' + e.message, true);
  }
  disegna();
  apriDettaglio(r.id);
}

// ---------- Nuova e modifica ----------

function leggiBozza() {
  try { return JSON.parse(localStorage.getItem(CHIAVE_BOZZA) || 'null'); } catch (e) { return null; }
}

function apriForm(voce) {
  voce = voce || null;
  let f;
  let ripresa = false;
  if (voce) {
    f = { genere: S.genere(voce), nome: voce.nome, importo: D.scriviImporto(voce.importo), conto: voce.conto, categoria: voce.categoria || null,
      ogni: String(voce.ogni), unita: voce.unita, data: S.prossimaAperta(voce, s.movimenti) || voce.prossima, fine: voce.fine || '',
      rateTotali: voce.rateTotali != null ? String(voce.rateTotali) : '', ratePrima: voce.ratePrima != null ? String(voce.ratePrima) : '0',
      preavviso: S.preavviso(voce) };
  } else {
    const b = leggiBozza();
    ripresa = !!(b && (b.nome || b.importo));
    f = ripresa ? b : { genere: null, nome: '', importo: '', conto: null, categoria: null, ogni: '1', unita: 'mese', data: oggi(), fine: '', rateTotali: '', ratePrima: '0', preavviso: S.PREAVVISO };
  }
  const salvaBozza = () => { if (!voce) localStorage.setItem(CHIAVE_BOZZA, JSON.stringify(f)); };
  const tipoDi = () => (f.genere ? genere(f.genere).tipo : 'uscita');

  const campo = (chiave, attr) => {
    const i = el('input', Object.assign({ type: 'text', autocomplete: 'off', value: f[chiave] }, attr));
    i.addEventListener('input', () => { f[chiave] = i.value; messaggio.hidden = true; salvaBozza(); aggiornaTasto(); });
    return i;
  };
  const nome = campo('nome', { placeholder: 'Nome', 'aria-label': 'Nome', enterkeyhint: 'next' });
  const importo = campo('importo', { inputmode: 'decimal', class: 'campo-importo', placeholder: 'Importo', 'aria-label': 'Importo in euro' });
  const ogni = campo('ogni', { inputmode: 'numeric', class: 'scad-numero', 'aria-label': 'Ogni quanti' });
  const rateTotali = campo('rateTotali', { inputmode: 'numeric', class: 'scad-numero', 'aria-label': 'Rate in tutto' });
  const ratePrima = campo('ratePrima', { inputmode: 'numeric', class: 'scad-numero', 'aria-label': 'Rate già pagate' });
  const data = el('input', { type: 'date', value: f.data, class: 'campo-data', 'aria-label': 'Data',
    onchange: () => { if (data.value) { f.data = data.value; salvaBozza(); } } });
  const fine = el('input', { type: 'date', value: f.fine, class: 'campo-data', 'aria-label': 'Fino al (facoltativo)',
    onchange: () => { f.fine = fine.value; salvaBozza(); } });

  const generi = el('div', { class: 'scad-generi', role: 'group', 'aria-label': 'Genere' });
  const parteCategorie = el('div');
  const parteConti = el('div');
  const parteUnita = el('div', { class: 'riga-chip' });
  const parteRate = el('div', { class: 'scad-rate-campi' }, el('label', {}, 'Rate in tutto ', rateTotali), el('label', {}, 'Già pagate prima ', ratePrima));
  const parteFine = el('div', { class: 'riga-chip' }, el('span', { class: 'tenue' }, 'Fino al (facoltativo)'), fine,
    el('button', { type: 'button', class: 'link', onclick: () => { fine.value = ''; f.fine = ''; salvaBozza(); } }, 'nessuna'));
  const etichettaData = el('h3', { class: 'etichetta' });
  const partePreavviso = el('div', { class: 'riga-chip' });
  const messaggio = el('p', { class: 'errore', hidden: true });
  const tasto = el('button', { type: 'submit', class: 'pulsante primario grande largo' });

  function disegnaParti() {
    generi.replaceChildren(...GENERI.map((g) => chip(g.nome, f.genere === g.id, () => {
      if (f.genere === g.id) return;
      const tipoPrima = tipoDi();
      f.genere = g.id;
      if (tipoDi() !== tipoPrima && f.categoria && (categoria(f.categoria) || {}).tipo !== tipoDi()) f.categoria = null;
      if (g.id === 'abbonamento' && !f.categoria && categoria('cat-abbonamenti')) f.categoria = 'cat-abbonamenti';
      messaggio.hidden = true; salvaBozza(); disegnaParti();
    })));
    nome.placeholder = 'Nome' + (f.genere ? ' (' + genere(f.genere).esempio + ')' : '');

    const cat = s.categorie.filter((k) => !k.annullato && k.tipo === tipoDi()).sort(perOrdine);
    parteCategorie.replaceChildren(el('h3', { class: 'etichetta' }, 'Categoria'),
      el('div', { class: 'griglia-chip' }, cat.map((k) => chip(k.nome, f.categoria === k.id, () => { f.categoria = k.id; messaggio.hidden = true; salvaBozza(); disegnaParti(); }))));

    parteConti.replaceChildren(el('h3', { class: 'etichetta' }, 'Conto'),
      el('div', { class: 'riga-chip' }, contiVivi().map((c) => chip(c.nome, f.conto === c.id, () => { f.conto = c.id; messaggio.hidden = true; salvaBozza(); disegnaParti(); }))));

    parteUnita.replaceChildren(el('span', {}, 'Ogni'), ogni, ...UNITA.map(([u, n]) => chip(n, f.unita === u, () => { f.unita = u; salvaBozza(); disegnaParti(); })));
    parteRate.hidden = f.genere !== 'rata';
    parteFine.hidden = f.genere === 'rata';
    etichettaData.textContent = voce ? 'Prossima volta' : (f.genere === 'rata' ? 'Prossima rata da pagare' : 'Prossima volta (se è già passata, va in «Da segnare»)');
    partePreavviso.replaceChildren(el('span', { class: 'tenue' }, 'Avvisami'), ...PREAVVISI.map(([n, t]) => chip(t, f.preavviso === n, () => { f.preavviso = n; salvaBozza(); disegnaParti(); })));
    aggiornaTasto();
  }

  function aggiornaTasto() {
    let c = null;
    try { c = D.leggiImporto(f.importo); } catch (e) { /* si dice al salvataggio */ }
    tasto.textContent = voce ? 'Salva modifiche' : 'Salva' + (c ? ' ' + euro(c) : '') + (f.nome.trim() ? ' · ' + f.nome.trim() : '');
  }

  async function salva(ev) {
    ev.preventDefault();
    const manca = (t, focus) => { messaggio.textContent = t; messaggio.hidden = false; if (focus) focus.focus(); };
    if (!f.genere) return manca('Scegli il genere: abbonamento, spesa fissa, entrata fissa o rata.');
    if (!f.nome.trim()) return manca('Scrivi il nome.', nome);
    let c;
    try { c = D.leggiImporto(f.importo); } catch (e) { return manca(e.message, importo); }
    if (!(c > 0)) return manca('L\'importo deve essere maggiore di zero.', importo);
    if (!f.conto) return manca('Scegli il conto.');
    if (!f.categoria) return manca('Scegli la categoria.');
    const n = Number(String(f.ogni).trim());
    if (!Number.isInteger(n) || n < 1 || n > 99) return manca('«Ogni» deve essere un numero intero da 1 a 99.', ogni);
    if (!f.data) return manca('Scegli la data.', data);
    const campi = {
      nome: f.nome.trim(), importo: c, tipo: tipoDi(), conto: f.conto, categoria: f.categoria,
      ogni: n, unita: f.unita, genere: f.genere, preavviso: f.preavviso,
      fine: f.genere !== 'rata' && f.fine ? f.fine : null,
    };
    if (campi.fine && campi.fine < f.data) return manca('La data di fine è prima della prossima volta.', fine);
    if (f.genere === 'rata') {
      campi.rateTotali = Number(String(f.rateTotali).trim());
      campi.ratePrima = String(f.ratePrima).trim() === '' ? 0 : Number(String(f.ratePrima).trim());
    } else if (voce && voce.rateTotali != null) {
      campi.rateTotali = null; campi.ratePrima = null;
    }
    // Lo schema riparte dalla data scritta se cambia la data o il ritmo.
    const schemaCambiato = !voce || f.data !== (S.prossimaAperta(voce, s.movimenti) || voce.prossima) || n !== voce.ogni || f.unita !== voce.unita;
    if (schemaCambiato) campi.inizio = f.data;
    else if (!voce.inizio) campi.inizio = S.dataNumero(voce, 0);
    if (!voce) campi.saltate = [];
    const prova = { ...(voce || {}), ...campi };
    const errore = S.controlla(prova);
    if (errore) return manca(errore);
    Object.assign(campi, S.campiDopo(prova, s.movimenti));
    tasto.disabled = true;
    try {
      let v;
      if (voce) v = await ctx.archivio.aggiorna('ricorrenze', voce.id, campi);
      else {
        Object.keys(campi).forEach((k) => { if (campi[k] == null) delete campi[k]; });
        v = await ctx.archivio.crea('ricorrenze', campi);
        localStorage.removeItem(CHIAVE_BOZZA);
      }
      metti(s.ricorrenze, v);
      ctx.segnalaCambio('ricorrenze');
      disegna();
      ctx.avvisa((voce ? (v === voce ? 'Nessuna modifica: ' : 'Modificata: ') : 'Aggiunta: ') + v.nome + ', ' + S.frequenza(v) + '.');
      apriDettaglio(v.id);
    } catch (e) {
      tasto.disabled = false;
      manca('Non salvata: ' + e.message);
    }
  }

  const avvisoBozza = ripresa ? el('p', { class: 'avviso riga-bozza' }, 'Ripresa la bozza di prima. ',
    el('button', { type: 'button', class: 'link', onclick: () => { localStorage.removeItem(CHIAVE_BOZZA); apriForm(); } }, 'Svuota')) : null;
  apriPannello(voce ? 'Modifica scadenza' : 'Nuova scadenza',
    el('form', { class: 'form-mov', autocomplete: 'off', onsubmit: salva },
      avvisoBozza,
      generi,
      nome, importo,
      parteConti,
      parteCategorie,
      el('h3', { class: 'etichetta' }, 'Ritmo'), parteUnita,
      etichettaData, data,
      parteRate,
      parteFine,
      el('h3', { class: 'etichetta' }, 'Avviso prima della scadenza'), partePreavviso,
      el('div', { class: 'barra-salva' }, messaggio, tasto)));
  disegnaParti();
}

// ---------- Registrazione ----------

export default {
  async avvia(contesto) {
    ctx = contesto;
    D = ctx.D;
    C = ctx.C;
    corpo = el('div', { class: 'scadenze' });
    ctx.elemento.replaceChildren(corpo);
    if (!S) { corpo.replaceChildren(el('p', { class: 'errore' }, 'Calcoli delle scadenze non caricati.')); return; }
    ctx.suCambio((raccolta, daChi) => {
      if (daChi === 'scadenze') return;
      if (raccolta === 'tutto') { chiudiPannello(); ricarica(); return; }
      if (['movimenti', 'conti', 'categorie', 'ricorrenze'].includes(raccolta)) {
        ricarica().then(() => { if (dettaglioAperto) apriDettaglio(dettaglioAperto); });
      }
    });
    document.addEventListener('visibilitychange', controllaGiorno);
    setInterval(controllaGiorno, 60 * 1000);
    await ricarica();
  },
};
