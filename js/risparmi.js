// Sezione Risparmi (F4): patrimonio, obiettivi con barra, fondo Allianz (versato, valore, differenza).
// Contratto: sessioni/dati.md («Sezioni»). Dati propri: sessioni/dati-risparmi.md. Calcoli in js/calcoli-risparmi.js.
// Solo numeri: nessun consiglio di investimento.
import './calcoli-risparmi.js';
import './calcoli-scadenze.js';

const R = window.CalcoliRisparmi;
const S = window.CalcoliScadenze;
const CHIAVE_BOZZA = 'fp-bozza-obiettivo';
const MIE = ['obiettivi', 'fondi', 'versamenti-fondo', 'valori-fondo'];
const ID_ALLIANZ = 'allianz';

let ctx, D, C;
const s = { conti: [], movimenti: [], ricorrenze: [], obiettivi: [], fondi: [], versamenti: [], valori: [], annullati: false };
let principale = null;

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
const conSegno = (c) => (c > 0 ? '+' : c < 0 ? '−' : '') + D.scriviImporto(Math.abs(c)) + ' €';
const dataIt = (d) => (d ? d.split('-').reverse().join('/') : '');
const oggi = () => C.dataLocale();
const perOrdine = (a, b) => (a.ordine || 0) - (b.ordine || 0) || (a.creato || 0) - (b.creato || 0);
const contiVivi = () => s.conti.filter((c) => !c.annullato).sort(perOrdine);
const nomiConti = () => Object.fromEntries(s.conti.map((c) => [c.id, c.nome]));
const nomeConto = (id) => nomiConti()[id] || 'conto sconosciuto';
const saldi = () => C.saldi(s.conti, s.movimenti);
function quandoLeggibile(ms) {
  return new Date(ms).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}
function metti(lista, voce) {
  const i = lista.findIndex((x) => x.id === voce.id);
  if (i === -1) lista.push(voce); else lista[i] = voce;
}
function chip(testo, scelto, azione, extra) {
  return el('button', Object.assign({ type: 'button', class: 'chip' + (scelto ? ' scelto' : ''), 'aria-pressed': String(!!scelto), onclick: azione }, extra || {}), testo);
}
function campoImporto(valore, etichetta) {
  return el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'campo-importo', placeholder: '0,00', 'aria-label': etichetta, value: valore || '' });
}
const LISTE = { obiettivi: 'obiettivi', fondi: 'fondi', 'versamenti-fondo': 'versamenti', 'valori-fondo': 'valori' };

// ---------- Caricamento ----------

async function ricarica() {
  try {
    const a = ctx.archivio;
    const letti = await Promise.all(['conti', 'movimenti', 'ricorrenze', ...MIE].map((r) => a.elenco(r, { ancheAnnullati: true })));
    [s.conti, s.movimenti, s.ricorrenze, s.obiettivi, s.fondi, s.versamenti, s.valori] = letti;
  } catch (e) {
    principale.replaceChildren(el('div', { class: 'vuoto' }, el('p', { class: 'errore' }, 'Non riesco a leggere i dati: ' + e.message)));
    return;
  }
  disegna();
}

function disegna() {
  const sl = saldi();
  principale.replaceChildren(schedaPatrimonio(sl), ...parteObiettivi(sl), ...parteFondi());
}

// ---------- Patrimonio ----------

function schedaPatrimonio(sl) {
  const p = R.patrimonio(s.conti, sl, s.fondi, s.versamenti, s.valori, oggi(), S.rate(s.ricorrenze, s.movimenti));
  const riga = (nome, importo, nota, classe) => el('div', { class: 'ris-riga' + (classe ? ' ' + classe : '') },
    el('span', {}, nome, nota ? el('small', { class: 'tenue' }, nota) : null),
    el('strong', { class: importo < 0 ? 'negativo' : null }, euro(importo)));
  return el('details', { class: 'scheda ris-patrimonio' },
    el('summary', {}, el('span', {}, 'Patrimonio'), el('strong', { class: 'importo-grande' + (p.totale < 0 ? ' negativo' : '') }, euro(p.totale))),
    riga('Conti', p.conti, null, 'ris-gruppo'),
    p.righeConti.map((r) => riga(r.nome, r.saldo, r.daParte ? 'da parte' : null, 'ris-sotto')),
    riga('Investimenti', p.investimenti, null, 'ris-gruppo'),
    p.righeFondi.length
      ? p.righeFondi.map((r) => riga(r.nome, r.valore, r.senzaValore ? 'valore mai scritto: conto il versato' : null, 'ris-sotto'))
      : el('p', { class: 'tenue ris-sotto' }, 'Nessun investimento.'),
    p.rate ? riga('Rate da pagare', -p.rate, null, 'ris-gruppo') : null,
    p.righeRate.map((r) => riga(r.nome, -r.residuo, r.mancanti + (r.mancanti === 1 ? ' rata' : ' rate'), 'ris-sotto')),
    el('p', { class: 'tenue piccolo' }, 'Saldi di tutti i conti, compresi quelli da parte, più il valore degli investimenti, meno quanto resta da pagare delle rate.'));
}

// ---------- Obiettivi ----------

function parteObiettivi(sl) {
  const lista = s.obiettivi.filter((o) => s.annullati || !o.annullato).sort(perOrdine);
  const condivisi = R.contiCondivisi(s.obiettivi);
  const annullati = el('input', { type: 'checkbox', checked: s.annullati, onchange: () => { s.annullati = annullati.checked; disegna(); } });
  return [
    el('div', { class: 'ris-titolo' }, el('h2', {}, 'Obiettivi'),
      el('label', { class: 'spunta' }, annullati, 'annullati'),
      el('button', { type: 'button', class: 'pulsante piccolo primario', onclick: () => apriFormObiettivo() }, '+ Nuovo')),
    lista.length
      ? el('div', { class: 'ris-obiettivi' }, lista.map((o) => el('button', { type: 'button', class: 'scheda ris-obiettivo' + (o.annullato ? ' annullato' : ''), onclick: () => apriObiettivo(o.id) },
        corpoObiettivo(o, sl, condivisi))))
      : el('div', { class: 'scheda vuoto ris-vuoto' }, el('p', {}, 'Nessun obiettivo. Tocca «+ Nuovo» per crearne uno.')),
  ];
}

function corpoObiettivo(o, sl, condivisi) {
  const st = R.statoObiettivo(o, sl, s.conti, oggi());
  let quando;
  if (st.raggiunto) quando = 'raggiunto!';
  else if (!o.data) quando = 'mancano ' + euro(st.manca) + ' · senza data';
  else quando = 'mancano ' + euro(st.manca) + ' · entro il ' + dataIt(o.data);
  let ritmo = null;
  if (st.alMese != null) ritmo = el('p', { class: 'ris-ritmo' }, '→ ' + euro(st.alMese) + ' al mese per arrivarci (' + st.mesi + (st.mesi === 1 ? ' mese' : ' mesi') + ')');
  else if (st.entroLaData) ritmo = el('p', { class: 'ris-ritmo' }, '→ meno di un mese: servono tutti i ' + euro(st.manca));
  else if (st.scaduto) ritmo = el('p', { class: 'ris-ritmo avviso' }, 'Data superata: cambia la data o la cifra se serve.');
  const anche = o.alimento === 'conto' && condivisi[o.conto] ? condivisi[o.conto].filter((n) => n !== o.nome) : [];
  const fonte = o.alimento === 'conto'
    ? (st.contoMancante ? 'conto collegato non trovato' : 'dal saldo di ' + nomeConto(o.conto))
    : 'messi a mano';
  return [
    el('div', { class: 'ris-riga' }, el('strong', {}, o.nome, st.raggiunto ? ' ✓' : ''), el('span', { class: 'tenue' }, st.percento + '%')),
    el('div', { class: 'ris-barra' + (st.raggiunto ? ' piena' : ''), role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(st.percento) },
      el('div', { style: 'width:' + st.percento + '%' })),
    el('p', { class: 'ris-cifre' }, el('span', { class: st.messo < 0 ? 'negativo' : null }, euro(st.messo)), ' su ', euro(o.cifra)),
    el('p', { class: 'tenue' }, quando),
    ritmo,
    el('p', { class: 'tenue piccolo' }, fonte),
    anche.length ? el('p', { class: 'avviso piccolo' }, 'Lo stesso conto vale anche per: ' + anche.join(', ') + '. I soldi sono contati due volte.') : null,
    o.annullato ? el('p', { class: 'tenue piccolo' }, 'annullato') : null,
  ];
}

function apriObiettivo(id) {
  const o = s.obiettivi.find((x) => x.id === id);
  if (!o) return;
  const NOMI = { creato: 'creato', modifica: 'modificato', annulla: 'annullato', ripristina: 'ripristinato', 'ripristino-copia': 'dalla copia' };
  const pulsanti = o.annullato
    ? [el('button', { type: 'button', class: 'pulsante primario', onclick: () => cambiaAnnullato('obiettivi', o, false) }, 'Ripristina')]
    : [
      o.alimento === 'mano' ? el('button', { type: 'button', class: 'pulsante primario', onclick: () => apriSoldi(o, 1) }, '+ Aggiungi soldi') : null,
      o.alimento === 'mano' ? el('button', { type: 'button', class: 'pulsante', onclick: () => apriSoldi(o, -1), disabled: !(o.messo > 0) }, '− Togli') : null,
      el('button', { type: 'button', class: 'pulsante', onclick: () => apriFormObiettivo(o) }, 'Modifica'),
      el('button', { type: 'button', class: 'pulsante pericolo', onclick: () => cambiaAnnullato('obiettivi', o, true) }, 'Annulla obiettivo'),
    ];
  apriPannello('Obiettivo',
    el('div', { class: 'scheda ris-obiettivo' + (o.annullato ? ' annullato' : '') }, corpoObiettivo(o, saldi(), R.contiCondivisi(s.obiettivi))),
    el('div', { class: 'riga-pulsanti' }, pulsanti),
    el('div', { class: 'scheda' },
      el('h3', { class: 'etichetta' }, 'Storia'),
      el('ul', { class: 'storia' }, R.storiaLeggibile(o, nomiConti()).map((r) => el('li', {},
        el('span', { class: 'tenue' }, quandoLeggibile(r.quando)), ' ', NOMI[r.cosa] || r.cosa,
        r.cambi.length ? el('small', {}, r.cambi.join(' · ')) : null)))));
}

/** Aggiunge (verso 1) o toglie (verso −1) soldi a un obiettivo a mano: resta traccia nella storia. */
function apriSoldi(o, verso) {
  const importo = campoImporto('', verso > 0 ? 'Quanto aggiungi' : 'Quanto togli');
  const errore = el('p', { class: 'errore', hidden: true });
  const tasto = el('button', { type: 'submit', class: 'pulsante primario grande largo' }, verso > 0 ? 'Aggiungi' : 'Togli');
  const sbaglio = (t) => { errore.textContent = t; errore.hidden = false; };
  apriPannello(verso > 0 ? 'Aggiungi a «' + o.nome + '»' : 'Togli da «' + o.nome + '»',
    el('form', { class: 'form-mov', autocomplete: 'off', onsubmit: async (ev) => {
      ev.preventDefault();
      let c;
      try { c = D.leggiImporto(importo.value); } catch (e) { sbaglio(e.message); importo.focus(); return; }
      if (c <= 0) return sbaglio('L\'importo deve essere maggiore di zero.');
      const nuovo = (o.messo || 0) + verso * c;
      if (nuovo < 0) return sbaglio('Ci sono solo ' + euro(o.messo || 0) + ': non puoi toglierne ' + euro(c) + '.');
      tasto.disabled = true;
      try {
        const v = await ctx.archivio.aggiorna('obiettivi', o.id, { messo: nuovo });
        metti(s.obiettivi, v);
        ctx.segnalaCambio('obiettivi');
        disegna();
        ctx.avvisa((verso > 0 ? 'Aggiunti ' : 'Tolti ') + euro(c) + ': ora ' + euro(nuovo) + ' su ' + euro(o.cifra) + '.');
        apriObiettivo(o.id);
      } catch (e) { tasto.disabled = false; sbaglio('Non salvato: ' + e.message); }
    } },
    el('p', { class: 'tenue' }, 'Ora: ' + euro(o.messo || 0) + ' su ' + euro(o.cifra) + '. Scrivi all\'italiana, ad esempio 50,00.'),
    importo, errore,
    el('div', { class: 'barra-salva' }, tasto)));
  importo.focus();
}

function leggiBozza() {
  try { return JSON.parse(localStorage.getItem(CHIAVE_BOZZA) || 'null'); } catch (e) { return null; }
}

/** Nuovo obiettivo (riprende la bozza) o modifica di uno esistente. */
function apriFormObiettivo(voce) {
  let f, ripresa = false;
  if (voce) {
    f = { nome: voce.nome, cifra: D.scriviImporto(voce.cifra), data: voce.data || '', alimento: voce.alimento, conto: voce.conto || null, messo: '' };
  } else {
    const b = leggiBozza();
    ripresa = !!(b && (b.nome || b.cifra));
    f = ripresa ? b : { nome: '', cifra: '', data: '', alimento: null, conto: null, messo: '' };
  }
  const salvaBozza = () => { if (!voce) localStorage.setItem(CHIAVE_BOZZA, JSON.stringify(f)); };

  const nome = el('input', { type: 'text', autocomplete: 'off', placeholder: 'Nome (es. Vacanza)', 'aria-label': 'Nome dell\'obiettivo', value: f.nome,
    oninput: () => { f.nome = nome.value; salvaBozza(); } });
  const cifra = campoImporto(f.cifra, 'Cifra da raggiungere');
  cifra.addEventListener('input', () => { f.cifra = cifra.value; erroreCifra.hidden = true; salvaBozza(); });
  const erroreCifra = el('p', { class: 'errore', hidden: true });
  const data = el('input', { type: 'date', class: 'campo-data', 'aria-label': 'Entro quando', value: f.data,
    onchange: () => { f.data = data.value; salvaBozza(); disegnaParti(); } });
  const messo = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'campo-importo-piccolo', placeholder: '0,00', 'aria-label': 'Già messi da parte', value: f.messo,
    oninput: () => { f.messo = messo.value; erroreMesso.hidden = true; salvaBozza(); } });
  const erroreMesso = el('p', { class: 'errore', hidden: true });
  const parteData = el('div', { class: 'riga-chip' });
  const parteAlimento = el('div');
  const messaggio = el('p', { class: 'errore', hidden: true });
  const tasto = el('button', { type: 'submit', class: 'pulsante primario grande largo' }, voce ? 'Salva modifiche' : 'Crea obiettivo');

  function disegnaParti() {
    data.value = f.data || '';
    parteData.replaceChildren(chip('Senza data', !f.data, () => { f.data = ''; salvaBozza(); disegnaParti(); }), data);
    const vivi = contiVivi();
    const usati = R.contiCondivisi(s.obiettivi.concat([{ nome: '(questo)', alimento: 'conto', conto: f.conto }]).filter((o) => !voce || o.id !== voce.id));
    parteAlimento.replaceChildren(el('div', {},
      el('h3', { class: 'etichetta' }, 'Come si riempie'),
      el('div', { class: 'riga-chip' },
        chip('A mano', f.alimento === 'mano', () => { f.alimento = 'mano'; messaggio.hidden = true; salvaBozza(); disegnaParti(); }),
        chip('Saldo di un conto', f.alimento === 'conto', () => { f.alimento = 'conto'; messaggio.hidden = true; salvaBozza(); disegnaParti(); })),
      f.alimento === 'conto' ? [
        el('div', { class: 'riga-chip' }, vivi.map((c) => chip(c.nome, f.conto === c.id, () => { f.conto = c.id; messaggio.hidden = true; salvaBozza(); disegnaParti(); }))),
        f.conto && usati[f.conto] ? el('p', { class: 'avviso piccolo' }, 'Questo conto è già collegato a: ' + usati[f.conto].filter((n) => n !== '(questo)').join(', ') + '. Si può fare, ma i soldi conteranno per tutti e due.') : null,
      ] : null,
      f.alimento === 'mano' && !voce ? [el('h3', { class: 'etichetta' }, 'Già messi da parte (facoltativo)'), messo, erroreMesso] : null,
      f.alimento === 'mano' && voce ? el('p', { class: 'tenue piccolo' }, 'I soldi messi si cambiano con «+ Aggiungi soldi» e «− Togli».') : null));
  }

  async function salva(ev) {
    ev.preventDefault();
    const manca = (t) => { messaggio.textContent = t; messaggio.hidden = false; };
    if (!f.nome.trim()) { manca('Scrivi il nome.'); nome.focus(); return; }
    let c;
    try { c = D.leggiImporto(f.cifra); } catch (e) { erroreCifra.textContent = e.message; erroreCifra.hidden = false; cifra.focus(); return; }
    if (c <= 0) { erroreCifra.textContent = 'La cifra deve essere maggiore di zero.'; erroreCifra.hidden = false; return; }
    if (!f.alimento) return manca('Scegli come si riempie: a mano o dal saldo di un conto.');
    if (f.alimento === 'conto' && !(f.conto && contiVivi().some((x) => x.id === f.conto))) return manca('Scegli il conto.');
    let m = 0;
    if (f.alimento === 'mano' && !voce && String(f.messo || '').trim() !== '') {
      try { m = D.leggiImporto(f.messo); } catch (e) { erroreMesso.textContent = e.message; erroreMesso.hidden = false; return; }
    }
    const campi = { nome: f.nome.trim(), cifra: c, data: f.data || null, alimento: f.alimento, conto: f.alimento === 'conto' ? f.conto : null };
    tasto.disabled = true;
    try {
      let v;
      if (voce) {
        if (f.alimento === 'mano' && !Number.isInteger(voce.messo)) campi.messo = 0;
        v = await ctx.archivio.aggiorna('obiettivi', voce.id, campi);
      } else {
        campi.messo = f.alimento === 'mano' ? m : null;
        campi.ordine = Math.max(0, ...s.obiettivi.map((x) => x.ordine || 0)) + 1;
        Object.keys(campi).forEach((k) => { if (campi[k] == null) delete campi[k]; });
        v = await ctx.archivio.crea('obiettivi', campi);
        localStorage.removeItem(CHIAVE_BOZZA);
      }
      metti(s.obiettivi, v);
      ctx.segnalaCambio('obiettivi');
      disegna();
      ctx.avvisa(voce ? (v === voce ? 'Nessuna modifica.' : 'Obiettivo modificato.') : 'Obiettivo creato: ' + v.nome + '.');
      apriObiettivo(v.id);
    } catch (e) { tasto.disabled = false; manca('Non salvato: ' + e.message); }
  }

  const avvisoBozza = ripresa ? el('p', { class: 'avviso riga-bozza' }, 'Ripresa la bozza di prima. ',
    el('button', { type: 'button', class: 'link', onclick: () => { localStorage.removeItem(CHIAVE_BOZZA); apriFormObiettivo(); } }, 'Svuota')) : null;
  apriPannello(voce ? 'Modifica obiettivo' : 'Nuovo obiettivo',
    el('form', { class: 'form-mov', autocomplete: 'off', onsubmit: salva },
      avvisoBozza,
      el('h3', { class: 'etichetta' }, 'Nome'), nome,
      el('h3', { class: 'etichetta' }, 'Cifra da raggiungere'), cifra, erroreCifra,
      el('h3', { class: 'etichetta' }, 'Entro quando'), parteData,
      parteAlimento,
      el('div', { class: 'barra-salva' }, messaggio, tasto)));
  disegnaParti();
  nome.focus();
}

// ---------- Fondi ----------

function parteFondi() {
  const vivi = s.fondi.filter((f) => !f.annullato).sort(perOrdine);
  const titolo = el('div', { class: 'ris-titolo' }, el('h2', {}, 'Investimenti'));
  if (!vivi.length) {
    return [titolo, el('div', { class: 'scheda' },
      el('p', {}, 'Fondo Allianz non ancora iniziato.'),
      el('p', { class: 'tenue piccolo' }, 'Segni i versamenti con la data e, quando arriva l\'estratto, il valore. Qui vedi solo i numeri.'),
      el('button', { type: 'button', class: 'pulsante primario', onclick: iniziaAllianz }, 'Inizia il fondo Allianz'))];
  }
  return [titolo, ...vivi.map(schedaFondo)];
}

async function iniziaAllianz() {
  try {
    const gia = await ctx.archivio.leggi('fondi', ID_ALLIANZ);
    const v = gia ? (gia.annullato ? await ctx.archivio.ripristina('fondi', ID_ALLIANZ) : gia)
      : await ctx.archivio.crea('fondi', { nome: 'Fondo Allianz', ordine: 1 }, ID_ALLIANZ);
    metti(s.fondi, v);
    ctx.segnalaCambio('fondi');
    disegna();
  } catch (e) { ctx.avvisa('Non riuscito: ' + e.message, true); }
}

function schedaFondo(f) {
  const st = R.statoFondo(f.id, s.versamenti, s.valori, oggi());
  const riga = (nome, valore, classe) => el('div', { class: 'ris-riga' }, el('span', {}, nome), el('strong', { class: classe || null }, valore));
  const diff = st.differenza > 0 ? 'positivo' : st.differenza < 0 ? 'negativo' : null;
  return el('div', { class: 'scheda ris-fondo' },
    el('h3', {}, f.nome),
    riga('Versato', euro(st.versato)),
    st.senzaValore
      ? riga('Valore', 'mai scritto')
      : riga('Valore al ' + dataIt(st.ultimo.data), euro(st.ultimo.valore)),
    st.versatoDopo ? el('p', { class: 'tenue piccolo' }, '+ ' + euro(st.versatoDopo) + ' versati dopo il ' + dataIt(st.ultimo.data) + ': valore contato ' + euro(st.valore)) : null,
    st.senzaValore ? null : riga('Differenza', conSegno(st.differenza) + '  (' + R.scriviPercento(st.decimiPercento) + ')', diff),
    st.vecchio ? el('p', { class: 'avviso' }, 'Il valore è fermo da oltre 3 mesi: aggiornalo dall\'ultimo estratto Allianz.') : null,
    st.senzaValore && st.versato ? el('p', { class: 'avviso' }, 'Scrivi il valore attuale per vedere guadagno o perdita.') : null,
    el('div', { class: 'riga-pulsanti' },
      el('button', { type: 'button', class: 'pulsante primario', onclick: () => apriFormFondo(f, 'versamento') }, '+ Versamento'),
      el('button', { type: 'button', class: 'pulsante', onclick: () => apriFormFondo(f, 'valore') }, 'Aggiorna valore'),
      el('button', { type: 'button', class: 'pulsante piccolo', onclick: () => apriStorico(f.id) }, 'Storico')));
}

/** Nuovo versamento o nuovo valore di un fondo. */
function apriFormFondo(f, cosa) {
  const versamento = cosa === 'versamento';
  const st = R.statoFondo(f.id, s.versamenti, s.valori, oggi());
  const importo = campoImporto('', versamento ? 'Importo versato' : 'Valore attuale');
  const data = el('input', { type: 'date', class: 'campo-data', 'aria-label': 'Data', value: oggi() });
  const nota = versamento ? el('input', { type: 'text', autocomplete: 'off', placeholder: 'Nota (facoltativa)', 'aria-label': 'Nota' }) : null;
  const errore = el('p', { class: 'errore', hidden: true });
  const tasto = el('button', { type: 'submit', class: 'pulsante primario grande largo' }, versamento ? 'Salva versamento' : 'Salva valore');
  let conferma = false;
  importo.addEventListener('input', () => { conferma = false; errore.hidden = true; tasto.textContent = versamento ? 'Salva versamento' : 'Salva valore'; });
  const sbaglio = (t) => { errore.textContent = t; errore.hidden = false; };
  apriPannello((versamento ? 'Versamento · ' : 'Valore · ') + f.nome,
    el('form', { class: 'form-mov', autocomplete: 'off', onsubmit: async (ev) => {
      ev.preventDefault();
      let c;
      try { c = D.leggiImporto(importo.value); } catch (e) { sbaglio(e.message); importo.focus(); return; }
      if (versamento && c <= 0) return sbaglio('L\'importo deve essere maggiore di zero.');
      if (!data.value) return sbaglio('Scegli la data.');
      if (data.value > oggi()) return sbaglio('La data è nel futuro.');
      // Valore molto lontano dal versato: si chiede conferma, senza bloccare.
      if (!versamento && !conferma && st.versato > 0 && (c < st.versato / 2 || c > st.versato * 2)) {
        conferma = true;
        tasto.textContent = 'Conferma ' + euro(c);
        return sbaglio('Valore molto diverso dal versato (' + euro(st.versato) + '). Controlla e tocca di nuovo per confermare.');
      }
      tasto.disabled = true;
      try {
        const campi = versamento
          ? Object.assign({ fondo: f.id, data: data.value, importo: c }, nota.value.trim() ? { nota: nota.value.trim() } : {})
          : { fondo: f.id, data: data.value, valore: c };
        const raccolta = versamento ? 'versamenti-fondo' : 'valori-fondo';
        const v = await ctx.archivio.crea(raccolta, campi);
        metti(s[LISTE[raccolta]], v);
        ctx.segnalaCambio(raccolta);
        disegna();
        chiudiPannello();
        ctx.avvisa((versamento ? 'Versamento salvato: ' : 'Valore salvato: ') + euro(c) + ' al ' + dataIt(v.data) + '.');
      } catch (e) { tasto.disabled = false; sbaglio('Non salvato: ' + e.message); }
    } },
    el('p', { class: 'tenue' }, versamento
      ? 'Quanto hai versato nel fondo. L\'uscita dalla Banca la segni in Movimenti, come sempre.'
      : 'Il valore scritto sull\'ultimo estratto Allianz, alla sua data.'),
    importo,
    el('h3', { class: 'etichetta' }, versamento ? 'Data del versamento' : 'Data dell\'estratto'), data,
    nota,
    el('div', { class: 'barra-salva' }, errore, tasto)));
  importo.focus();
}

/** Versamenti e valori di un fondo, dal più recente. Ognuno si annulla o si ripristina. */
function apriStorico(idFondo) {
  const f = s.fondi.find((x) => x.id === idFondo);
  if (!f) return;
  const voci = [
    ...s.versamenti.filter((v) => v.fondo === idFondo).map((v) => ({ v, raccolta: 'versamenti-fondo', testo: 'Versamento', importo: v.importo })),
    ...s.valori.filter((v) => v.fondo === idFondo).map((v) => ({ v, raccolta: 'valori-fondo', testo: 'Valore', importo: v.valore })),
  ].filter((x) => s.annullati || !x.v.annullato)
    .sort((a, b) => (a.v.data !== b.v.data ? (a.v.data < b.v.data ? 1 : -1) : (b.v.creato || 0) - (a.v.creato || 0)));
  const annullati = el('input', { type: 'checkbox', checked: s.annullati, onchange: () => { s.annullati = annullati.checked; disegna(); apriStorico(idFondo); } });
  apriPannello('Storico · ' + f.nome,
    el('label', { class: 'spunta' }, annullati, 'mostra annullati'),
    voci.length
      ? el('ul', { class: 'elenco ris-storico' }, voci.map((x) => el('li', { class: x.v.annullato ? 'annullata' : null },
        el('span', { class: 'voce-testo' }, dataIt(x.v.data) + ' · ' + x.testo + ' ' + euro(x.importo),
          x.v.nota ? el('small', {}, '«' + x.v.nota + '»') : null, x.v.annullato ? el('small', {}, 'annullato') : null),
        el('button', { type: 'button', class: 'pulsante piccolo' + (x.v.annullato ? '' : ' pericolo'),
          onclick: () => cambiaAnnullato(x.raccolta, x.v, !x.v.annullato, () => apriStorico(idFondo)) }, x.v.annullato ? 'Ripristina' : 'Annulla'))))
      : el('p', { class: 'tenue' }, 'Ancora niente.'),
    el('p', { class: 'tenue piccolo' }, 'Per correggere un numero sbagliato: annullalo e scrivilo di nuovo. L\'annullato resta qui.'));
}

// ---------- Annulla e ripristina ----------

async function cambiaAnnullato(raccolta, v, annulla, dopo) {
  const descr = raccolta === 'obiettivi' ? '«' + v.nome + '»'
    : (raccolta === 'versamenti-fondo' ? 'Versamento ' + euro(v.importo) : 'Valore ' + euro(v.valore)) + ' del ' + dataIt(v.data);
  if (annulla) {
    const ok = await ctx.chiedi('Annullare?', descr + '. Non conterà più, ma resta tra gli annullati e si può ripristinare.', 'Sì, annulla', 'No');
    if (!ok) return;
  }
  try {
    const n = annulla ? await ctx.archivio.annulla(raccolta, v.id) : await ctx.archivio.ripristina(raccolta, v.id);
    metti(s[LISTE[raccolta]], n);
    ctx.segnalaCambio(raccolta);
    disegna();
    ctx.avvisa(annulla ? 'Annullato. Lo trovi spuntando «annullati».' : 'Ripristinato.');
    if (dopo) dopo(); else if (raccolta === 'obiettivi') apriObiettivo(v.id);
  } catch (e) { ctx.avvisa('Non riuscito: ' + e.message, true); }
}

// ---------- Pannello ----------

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

// ---------- Registrazione ----------

export default {
  async avvia(contesto) {
    ctx = contesto;
    D = ctx.D;
    C = ctx.C;
    const defs = R.definizioniRaccolte(D.controlli);
    for (const nome of MIE) if (!D.RACCOLTE[nome]) D.aggiungiRaccolta(nome, defs[nome]);
    principale = el('div', { class: 'ris' });
    ctx.elemento.replaceChildren(principale);
    ctx.suCambio((raccolta, daChi) => {
      if (daChi === ctx.nome) return;
      if (raccolta === 'tutto') { chiudiPannello(); ricarica(); return; }
      // Il pannello aperto resta com'è: si aggiorna solo la pagina sotto.
      if (raccolta === 'conti' || raccolta === 'movimenti' || raccolta === 'ricorrenze' || MIE.includes(raccolta)) ricarica();
    });
    await ricarica();
  },
};
