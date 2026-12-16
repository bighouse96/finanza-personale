// Sezione Coppia (F5): spazio di coppia, spese comuni con chi paga e come si divide,
// saldo «chi deve a chi», elenco per mese, pareggio, annulla e ripristina, movimenti collegati.
// Contratto: sessioni/dati.md («Sezioni»). Dati propri: sessioni/dati-coppia.md. Calcoli in js/calcoli-coppia.js.
import './calcoli-coppia.js';

const K = window.CalcoliCoppia;
const CHIAVE_BOZZA = 'fp-bozza-coppia';
const CAT_RIMBORSI = 'cat-rimborsi';
const CAT_PAREGGIO_USCITA = 'cat-altre-spese';

let ctx, D, C;
const s = { coppia: null, spese: [], pareggi: [], conti: [], categorie: [], movimenti: [], annullate: false };
let radice = null; // vista principale; il pannello sta accanto, così ridisegnare l'elenco non lo chiude
let pannello = null;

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
const nomi = () => (s.coppia && s.coppia.nomi) || { a: 'Io', b: 'Partner' };
const nome = (p) => nomi()[p] || p;
const perOrdine = (a, b) => (a.ordine || 0) - (b.ordine || 0) || (a.nome < b.nome ? -1 : 1);
const contiVivi = () => s.conti.filter((c) => !c.annullato).sort(perOrdine);
const conto = (id) => s.conti.find((c) => c.id === id);
const categoria = (id) => s.categorie.find((k) => k.id === id);
const movimento = (id) => (id ? s.movimenti.find((m) => m.id === id) : null);
function metti(lista, voce) {
  const i = lista.findIndex((x) => x.id === voce.id);
  if (i === -1) lista.push(voce); else lista[i] = voce;
}
function quandoLeggibile(ms) {
  return new Date(ms).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}
const dataBreve = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);
function chip(testo, scelto, azione, extra) {
  return el('button', Object.assign({ type: 'button', class: 'chip' + (scelto ? ' scelto' : ''), 'aria-pressed': String(!!scelto), onclick: azione }, extra || {}), testo);
}
function fraseSaldo(sal) {
  return sal.importo ? nome(sal.deve) + ' deve ' + euro(sal.importo) + ' a ' + nome(sal.a) : 'Siete pari';
}
/** Categoria per il movimento di un pareggio: quella fissa, o la prima del tipo se manca. */
function categoriaPareggio(tipo) {
  const fissa = categoria(tipo === 'entrata' ? CAT_RIMBORSI : CAT_PAREGGIO_USCITA);
  if (fissa && !fissa.annullato) return fissa.id;
  const prima = s.categorie.filter((k) => !k.annullato && k.tipo === tipo).sort(perOrdine)[0];
  return prima ? prima.id : null;
}

// ---------- Caricamento ----------

async function ricarica() {
  try {
    const a = ctx.archivio;
    const id = await a.apriCoppia();
    if (!id) { s.coppia = null; chiudiPannello(); disegnaPrimoAvvio(); return; }
    const [coppia, spese, pareggi, conti, categorie, movimenti] = await Promise.all([
      a.leggiCoppia(),
      a.elenco('spese', { ancheAnnullati: true }),
      a.elenco('pareggi', { ancheAnnullati: true }),
      a.elenco('conti', { ancheAnnullati: true }),
      a.elenco('categorie', { ancheAnnullati: true }),
      a.elenco('movimenti', { ancheAnnullati: true }),
    ]);
    Object.assign(s, { coppia, spese, pareggi, conti, categorie, movimenti });
  } catch (e) {
    chiudiPannello();
    radice = null;
    ctx.elemento.replaceChildren(el('div', { class: 'vuoto' }, el('p', { class: 'errore' }, 'Non riesco a leggere le spese di coppia: ' + e.message)));
    return;
  }
  disegna();
}

function disegna() {
  if (!radice || !radice.isConnected) {
    radice = el('div', { class: 'coppia' });
    ctx.elemento.replaceChildren(radice);
    if (pannello) ctx.elemento.append(pannello);
  }
  const annullate = s.spese.filter((v) => v.annullato).length + s.pareggi.filter((v) => v.annullato).length;
  radice.replaceChildren(...[
    schedaTurno(),
    annullate
      ? el('label', { class: 'spunta' },
        el('input', { type: 'checkbox', checked: s.annullate, onchange: (ev) => { s.annullate = ev.target.checked; disegna(); } }),
        'mostra annullate (' + annullate + ')')
      : null,
    elencoPerMese(),
    el('p', { class: 'coppia-piede' }, el('button', { type: 'button', class: 'link', onclick: apriNomi }, 'Cambia i nomi')),
    el('button', { type: 'button', class: 'tasto-nuovo', 'aria-label': 'Nuova spesa comune', onclick: () => apriSpesa() }, '+'),
  ].filter(Boolean));
}

/** In alto: a chi tocca pagare la prossima volta, il debito vero e quanto ha pagato ciascuno. */
function schedaTurno() {
  const t = K.turno(s.spese, s.pareggi);
  const riga = (testo, importo) => el('div', { class: 'coppia-riga' }, el('span', {}, testo), el('span', {}, euro(importo)));
  return el('div', { class: 'scheda coppia-saldo' + (t.tocca ? '' : ' pari') },
    t.tocca
      ? [el('p', { class: 'coppia-turno' }, 'La prossima volta tocca a ', el('strong', { class: 'coppia-frase' }, nome(t.tocca))),
        el('p', { class: 'coppia-debito' }, fraseSaldo(t.saldo))]
      : [el('p', { class: 'coppia-frase' }, 'Siete pari'), el('p', { class: 'coppia-debito' }, 'La prossima volta è uguale chi paga.')],
    t.pagatoA || t.pagatoB
      ? el('div', { class: 'coppia-conti' },
        riga(nome('a') + ' ha pagato', t.pagatoA),
        riga(nome('b') + ' ha pagato', t.pagatoB),
        riga('Differenza', t.differenza),
        t.datoA ? riga('Pareggi: ' + nome('a') + ' → ' + nome('b'), t.datoA) : null,
        t.datoB ? riga('Pareggi: ' + nome('b') + ' → ' + nome('a'), t.datoB) : null)
      : null,
    el('button', { type: 'button', class: 'link coppia-pareggia', onclick: () => apriPareggio() }, t.tocca ? 'Pareggia…' : 'Segna un pareggio…'));
}

// ---------- Primo avvio ----------

function disegnaPrimoAvvio() {
  radice = null;
  const tu = el('input', { type: 'text', autocomplete: 'off', 'aria-label': 'Il tuo nome', placeholder: 'Il tuo nome', enterkeyhint: 'next' });
  const lei = el('input', { type: 'text', autocomplete: 'off', 'aria-label': 'Nome dell\'altra persona', placeholder: 'Nome dell\'altra persona', enterkeyhint: 'done' });
  const errore = el('p', { class: 'errore', hidden: true });
  const tasto = el('button', { type: 'submit', class: 'pulsante primario grande largo' }, 'Crea lo spazio di coppia');
  const form = el('form', { class: 'scheda', autocomplete: 'off', onsubmit: async (ev) => {
    ev.preventDefault();
    const a = tu.value.trim(), b = lei.value.trim();
    errore.hidden = true;
    if (!a || !b) { errore.textContent = 'Scrivi tutti e due i nomi.'; errore.hidden = false; return; }
    if (a.toLowerCase() === b.toLowerCase()) { errore.textContent = 'Servono due nomi diversi.'; errore.hidden = false; return; }
    tasto.disabled = true;
    try {
      await ctx.archivio.creaCoppia({ membri: [ctx.utente.email], nomi: { a, b } });
      ctx.segnalaCambio('coppia');
      ctx.avvisa('Spazio di coppia creato.');
      await ricarica();
    } catch (e) {
      errore.textContent = 'Non riuscito: ' + e.message;
      errore.hidden = false;
      tasto.disabled = false;
    }
  } },
  el('h2', {}, 'Spese di coppia'),
  el('p', { class: 'tenue' }, 'Qui segni le spese comuni e vedi sempre chi deve quanto a chi. Per ora le scrivi tu per tutti e due.'),
  el('label', { class: 'etichetta' }, 'Tu'), tu,
  el('label', { class: 'etichetta' }, 'Partner'), lei,
  errore, tasto);
  ctx.elemento.replaceChildren(form);
}

// ---------- Elenco per mese ----------

function elencoPerMese() {
  const gruppi = K.perMese(s.spese, s.pareggi, s.annullate);
  if (!gruppi.length) {
    return el('div', { class: 'vuoto' }, el('p', {}, s.spese.length || s.pareggi.length ? 'Nessuna voce da mostrare.' : 'Ancora nessuna spesa comune. Tocca + per segnarne una.'));
  }
  return el('div', { class: 'elenco-giorni' }, gruppi.map((g) => el('section', { class: 'giorno mese-coppia' },
    el('h3', {}, el('span', {}, K.meseLeggibile(g.mese)), el('span', { class: 'tenue' }, g.totale ? 'spese ' + euro(g.totale) : '')),
    g.totale ? el('p', { class: 'mese-riepilogo tenue' },
      'pagato: ' + nome('a') + ' ' + euro(g.pagatoA) + ' · ' + nome('b') + ' ' + euro(g.pagatoB)) : null,
    g.voci.map((r) => (r.tipo === 'spesa' ? rigaSpesa(r.voce) : rigaPareggio(r.voce))))));
}

function rigaSpesa(v) {
  return el('button', { type: 'button', class: 'riga-mov spesa-coppia' + (v.annullato ? ' annullato' : ''), onclick: () => apriDettaglioSpesa(v.id) },
    el('span', { class: 'mov-importo' }, D.scriviImporto(v.importo)),
    el('span', { class: 'mov-testo' }, v.descrizione,
      el('small', {}, dataBreve(v.data) + ' · pagato ' + nome(v.pagatoDa) + ' · ' + K.testoDivisione(v, nomi())),
      v.annullato ? el('small', {}, 'annullata') : null));
}

function rigaPareggio(v) {
  return el('button', { type: 'button', class: 'riga-mov pareggio-coppia' + (v.annullato ? ' annullato' : ''), onclick: () => apriDettaglioPareggio(v.id) },
    el('span', { class: 'mov-importo' }, '✓ ' + D.scriviImporto(v.importo)),
    el('span', { class: 'mov-testo' }, 'Pareggio',
      el('small', {}, dataBreve(v.data) + ' · ' + nome(v.da) + ' ha dato a ' + nome(v.a)),
      v.annullato ? el('small', {}, 'annullato') : null));
}

// ---------- Pannello ----------

function apriPannello(titolo, ...contenuto) {
  chiudiPannello();
  pannello = el('div', { class: 'pannello', role: 'dialog', 'aria-modal': 'true', 'aria-label': titolo },
    el('div', { class: 'pannello-testata' },
      el('button', { type: 'button', class: 'pulsante piccolo', onclick: chiudiPannello }, '← Indietro'),
      el('h2', {}, titolo)),
    el('div', { class: 'pannello-corpo' }, ...contenuto));
  ctx.elemento.append(pannello);
  document.body.classList.add('con-pannello');
}
function chiudiPannello() {
  if (pannello) pannello.remove();
  pannello = null;
  document.body.classList.remove('con-pannello');
}

// ---------- Movimenti collegati ----------

/** Crea, aggiorna, annulla o ripristina il movimento personale collegato. Restituisce l'id da salvare (o null). */
async function allineaMovimento(idAttuale, vuole, campi, cambiati) {
  const a = ctx.archivio;
  const m = movimento(idAttuale);
  if (!vuole) {
    if (m && !m.annullato) { metti(s.movimenti, await a.annulla('movimenti', m.id)); cambiati.add('movimenti'); }
    return null;
  }
  if (m) {
    let v = m;
    if (v.annullato) v = await a.ripristina('movimenti', v.id);
    v = await a.aggiorna('movimenti', v.id, campi);
    if (v !== m) { metti(s.movimenti, v); cambiati.add('movimenti'); }
    return v.id;
  }
  const nuovo = await a.crea('movimenti', campi);
  metti(s.movimenti, nuovo);
  cambiati.add('movimenti');
  return nuovo.id;
}

/** Conti e categorie per il movimento collegato. */
function parteMovimento(f, tipo, conCategorie, ridisegna) {
  const vivi = contiVivi();
  if (!vivi.length) return [el('p', { class: 'tenue piccolo' }, 'Per segnarla anche nei tuoi movimenti crea prima i conti nella sezione Movimenti.')];
  const proposto = C.contoProposto(s.movimenti.filter((m) => !m.ricarica), s.conti, tipo); // senza le commissioni delle ricariche (F13)
  const parti = [
    el('label', { class: 'spunta coppia-spunta' },
      el('input', { type: 'checkbox', checked: f.segna, onchange: (ev) => { f.segna = ev.target.checked; ridisegna(); } }),
      tipo === 'entrata' ? 'Segna l\'entrata nei miei movimenti' : 'Segna anche nei miei movimenti'),
  ];
  if (!f.segna) return parti;
  if (!f.conto || !conto(f.conto)) f.conto = proposto;
  parti.push(el('h3', { class: 'etichetta' }, tipo === 'entrata' ? 'Su quale conto arrivano' : 'Da quale conto'),
    el('div', { class: 'riga-chip' }, vivi.map((c) => chip(c.nome, f.conto === c.id, () => { f.conto = c.id; ridisegna(); },
      { class: 'chip' + (f.conto === c.id ? ' scelto' : '') + (c.id === proposto ? ' proposto' : '') }))));
  if (conCategorie) {
    const cat = s.categorie.filter((k) => !k.annullato && k.tipo === 'uscita').sort(perOrdine);
    parti.push(el('h3', { class: 'etichetta' }, 'Categoria'),
      el('div', { class: 'griglia-chip' }, cat.map((k) => chip(k.nome, f.categoria === k.id, () => { f.categoria = k.id; ridisegna(); }))));
  }
  return parti;
}

/** Categoria facoltativa di una spesa pagata da b: serve al Riepilogo, che conta la quota di a. */
function parteCategoriaB(f, ridisegna) {
  const cat = s.categorie.filter((k) => !k.annullato && k.tipo === 'uscita').sort(perOrdine);
  if (!cat.length) return [];
  return [el('h3', { class: 'etichetta' }, 'Categoria (facoltativa)'),
    el('p', { class: 'tenue piccolo' }, 'La quota di ' + nome('a') + ' conta nel Riepilogo. Senza categoria va in «Altre spese».'),
    el('div', { class: 'griglia-chip' }, cat.map((k) => chip(k.nome, f.categoria === k.id, () => { f.categoria = f.categoria === k.id ? null : k.id; ridisegna(); })))];
}

// ---------- Nuova spesa e modifica ----------

function leggiBozza() {
  try { return JSON.parse(localStorage.getItem(CHIAVE_BOZZA) || 'null'); } catch (e) { return null; }
}

function apriSpesa(voce) {
  let f;
  let ripresa = false;
  if (voce) {
    const m = movimento(voce.movimento);
    f = { importo: D.scriviImporto(voce.importo), descrizione: voce.descrizione, data: voce.data, pagatoDa: voce.pagatoDa,
      divisione: K.divisione(voce), quota: D.scriviImporto(voce.quotaA),
      segna: !!(m && !m.annullato), conto: m ? m.conto : null, categoria: voce.pagatoDa === 'b' ? voce.categoria || null : m ? m.categoria : null };
  } else {
    const b = leggiBozza();
    ripresa = !!(b && (b.importo || b.descrizione));
    f = ripresa ? b : { importo: '', descrizione: '', data: C.dataLocale(), pagatoDa: null, divisione: 'meta', quota: '', segna: true, conto: null, categoria: null };
  }
  if (!f.divisione) f.divisione = 'meta'; // bozze di prima della 0.9.1
  const salvaBozza = () => { if (!voce) localStorage.setItem(CHIAVE_BOZZA, JSON.stringify(f)); };

  const importo = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'campo-importo', placeholder: 'Importo', 'aria-label': 'Importo in euro', value: f.importo,
    oninput: () => { f.importo = importo.value; erroreImporto.hidden = true; salvaBozza(); aggiornaAnteprima(); } });
  const erroreImporto = el('p', { class: 'errore', hidden: true });
  const descrizione = el('input', { type: 'text', autocomplete: 'off', placeholder: 'Descrizione (es. Spesa Conad)', 'aria-label': 'Descrizione', value: f.descrizione, enterkeyhint: 'done',
    oninput: () => { f.descrizione = descrizione.value; salvaBozza(); } });
  const quota = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': 'Quota di ' + nome('a'), placeholder: 'Quota di ' + nome('a') + ' (es. 10,00)', value: f.quota,
    oninput: () => { f.quota = quota.value; salvaBozza(); aggiornaAnteprima(); } });
  const dataScelta = el('input', { type: 'date', value: f.data, 'aria-label': 'Data', class: 'campo-data',
    onchange: () => { if (dataScelta.value) { f.data = dataScelta.value; salvaBozza(); disegnaParti(); } } });

  const parteData = el('div', { class: 'riga-chip' });
  const partePagato = el('div', { class: 'riga-chip' });
  const parteDivisione = el('div', { class: 'griglia-chip coppia-divisioni' });
  const parteQuota = el('div');
  const anteprima = el('p', { class: 'coppia-anteprima' });
  const parteMov = el('div');
  const messaggio = el('p', { class: 'errore', hidden: true });
  const tasto = el('button', { type: 'submit', class: 'pulsante primario grande largo' });

  /** Calcola le quote dai campi; null se manca qualcosa (con il motivo in `perche`). */
  function calcola() {
    let c;
    try { c = D.leggiImporto(f.importo); } catch (e) { return { perche: e.message, campo: 'importo' }; }
    if (c <= 0) return { perche: 'L\'importo deve essere maggiore di zero.', campo: 'importo' };
    if (!f.pagatoDa) return { importo: c, perche: 'Scegli chi ha pagato.' };
    if (!f.divisione) return { importo: c, perche: 'Scegli come si divide.' };
    let scritta;
    if (f.divisione === 'altro') {
      try { scritta = D.leggiImporto(f.quota); } catch (e) { return { importo: c, perche: 'Quota di ' + nome('a') + ': ' + e.message }; }
      if (scritta > c) return { importo: c, perche: 'La quota di ' + nome('a') + ' è più alta dell\'importo.' };
    }
    const qa = K.quotaA(c, f.divisione, f.pagatoDa, scritta);
    return { importo: c, quotaA: qa };
  }

  function aggiornaAnteprima() {
    const r = calcola();
    if (r.quotaA == null) {
      anteprima.replaceChildren();
      anteprima.hidden = true;
    } else {
      const d = K.debitoDiSpesa({ importo: r.importo, pagatoDa: f.pagatoDa, quotaA: r.quotaA });
      anteprima.hidden = false;
      anteprima.replaceChildren(
        el('span', {}, nome('a') + ' ' + euro(r.quotaA) + ' · ' + nome('b') + ' ' + euro(r.importo - r.quotaA)),
        el('strong', {}, d.importo ? '→ ' + nome(d.da) + ' deve ' + euro(d.importo) + ' a ' + nome(d.a) : '→ nessun debito'),
        d.importo ? '' : el('span', {}, nome(f.pagatoDa) + ' ha pagato una spesa solo sua: così non cambia chi deve pagare la prossima volta.'));
    }
    tasto.textContent = (voce ? 'Salva modifiche' : 'Salva' + (r.importo ? ' ' + euro(r.importo) : ''));
  }

  function disegnaParti() {
    const oggi = C.dataLocale(), ieri = C.spostaData(oggi, -1);
    dataScelta.value = f.data;
    parteData.replaceChildren(
      chip('Oggi', f.data === oggi, () => { f.data = oggi; salvaBozza(); disegnaParti(); }),
      chip('Ieri', f.data === ieri, () => { f.data = ieri; salvaBozza(); disegnaParti(); }),
      dataScelta);
    partePagato.replaceChildren(...['a', 'b'].map((p) => chip(nome(p), f.pagatoDa === p, () => { f.pagatoDa = p; messaggio.hidden = true; salvaBozza(); disegnaParti(); })));
    parteDivisione.replaceChildren(...[['meta', 'Metà'], ['tuttaA', 'Solo per ' + nome('a')], ['tuttaB', 'Solo per ' + nome('b')], ['altro', 'Altro…']].map(([d, t]) =>
      chip(t, f.divisione === d, () => {
        f.divisione = d; messaggio.hidden = true; salvaBozza(); disegnaParti();
        if (d === 'altro') quota.focus();
      })));
    parteQuota.replaceChildren(...(f.divisione === 'altro'
      ? [el('label', { class: 'etichetta' }, 'Quota di ' + nome('a') + ' (quella di ' + nome('b') + ' è il resto)'), quota]
      : []));
    parteMov.replaceChildren(...(f.pagatoDa === 'a' ? parteMovimento(f, 'uscita', true, () => { salvaBozza(); disegnaParti(); })
      : f.pagatoDa === 'b' ? parteCategoriaB(f, () => { salvaBozza(); disegnaParti(); }) : []));
    aggiornaAnteprima();
  }

  async function salva(ev) {
    ev.preventDefault();
    const r = calcola();
    if (r.campo === 'importo') { erroreImporto.textContent = r.perche; erroreImporto.hidden = false; importo.focus(); return; }
    const manca = (t) => { messaggio.textContent = t; messaggio.hidden = false; };
    if (!f.descrizione.trim()) return manca('Scrivi una descrizione.');
    if (r.quotaA == null) return manca(r.perche);
    const vuoleMov = f.pagatoDa === 'a' && f.segna && contiVivi().length > 0;
    if (vuoleMov && !f.conto) return manca('Scegli il conto.');
    if (vuoleMov && !f.categoria) return manca('Scegli la categoria del movimento.');
    const campi = { data: f.data, importo: r.importo, descrizione: f.descrizione.trim(), pagatoDa: f.pagatoDa, quotaA: r.quotaA, divisione: f.divisione };
    // La categoria sta sulla spesa solo se paga b: se paga a, è quella del movimento collegato.
    const cat = f.pagatoDa === 'b' ? f.categoria || null : null;
    if (cat || (voce && voce.categoria != null)) campi.categoria = cat;
    const campiMov = { data: f.data, importo: r.importo, tipo: 'uscita', conto: f.conto, categoria: f.categoria, nota: 'Coppia: ' + campi.descrizione };
    tasto.disabled = true;
    const cambiati = new Set();
    const a = ctx.archivio;
    try {
      let v;
      if (voce) {
        const idMov = await allineaMovimento(voce.movimento, vuoleMov, Object.assign({ spesaCoppia: voce.id }, campiMov), cambiati);
        v = await a.aggiorna('spese', voce.id, Object.assign(campi, { movimento: idMov || null }));
      } else {
        const id = D.nuovoId();
        const idMov = await allineaMovimento(null, vuoleMov, Object.assign({ spesaCoppia: id }, campiMov), cambiati);
        try {
          v = await a.crea('spese', Object.assign(campi, { movimento: idMov || null }), id);
        } catch (e) {
          if (idMov) await allineaMovimento(idMov, false, null, cambiati); // niente movimento senza la sua spesa
          throw e;
        }
        localStorage.removeItem(CHIAVE_BOZZA);
      }
      metti(s.spese, v);
      cambiati.add('spese');
      chiudiPannello();
      disegna();
      ctx.avvisa((voce ? (v === voce ? 'Nessuna modifica' : 'Modificata') : 'Salvata') + ': ' + euro(v.importo) + ' · ' + v.descrizione + (v.movimento ? ' (anche nei movimenti)' : ''));
    } catch (e) {
      tasto.disabled = false;
      manca('Non salvata: ' + e.message);
    }
    cambiati.forEach((r2) => ctx.segnalaCambio(r2));
  }

  const avvisoBozza = ripresa ? el('p', { class: 'avviso riga-bozza' }, 'Ripresa la bozza di prima. ',
    el('button', { type: 'button', class: 'link', onclick: () => { localStorage.removeItem(CHIAVE_BOZZA); apriSpesa(); } }, 'Svuota')) : null;
  apriPannello(voce ? 'Modifica spesa comune' : 'Nuova spesa comune',
    el('form', { class: 'form-mov', autocomplete: 'off', onsubmit: salva },
      avvisoBozza,
      importo, erroreImporto,
      descrizione,
      el('h3', { class: 'etichetta' }, 'Data'), parteData,
      el('h3', { class: 'etichetta' }, 'Chi ha pagato?'), partePagato,
      el('h3', { class: 'etichetta' }, 'Come si divide?'), parteDivisione,
      parteQuota,
      anteprima,
      parteMov,
      el('div', { class: 'barra-salva' }, messaggio, tasto)));
  disegnaParti();
  importo.focus(); // nello stesso tocco che apre il pannello: su iPhone apre la tastiera
}

// ---------- Pareggio ----------

function apriPareggio() {
  const sal = K.saldo(s.spese, s.pareggi);
  const f = { da: sal.deve, a: sal.a, importo: sal.importo ? D.scriviImporto(sal.importo) : '', data: C.dataLocale(), segna: true, conto: null };
  let confermaTroppo = false;

  const importo = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'campo-importo', 'aria-label': 'Importo del pareggio', placeholder: 'Importo', value: f.importo,
    oninput: () => { f.importo = importo.value; errore.hidden = true; confermaTroppo = false; aggiornaTasto(); } });
  const errore = el('p', { class: 'errore', hidden: true });
  const parteChi = el('div', { class: 'riga-chip' });
  const parteData = el('div', { class: 'riga-chip' });
  const dataScelta = el('input', { type: 'date', value: f.data, 'aria-label': 'Data', class: 'campo-data', onchange: () => { if (dataScelta.value) { f.data = dataScelta.value; disegnaParti(); } } });
  const parteMov = el('div');
  const messaggio = el('p', { class: 'errore', hidden: true });
  const tasto = el('button', { type: 'submit', class: 'pulsante primario grande largo' });

  const tipoMov = () => (f.a === 'a' ? 'entrata' : 'uscita');

  function aggiornaTasto() {
    let c = null;
    try { c = D.leggiImporto(f.importo); } catch (e) { /* si dice al salvataggio */ }
    tasto.textContent = f.da && c ? (confermaTroppo ? 'Conferma: ' : 'Sì, pareggia: ') + nome(f.da) + ' dà ' + euro(c) + ' a ' + nome(f.a) : 'Sì, pareggia';
  }
  function disegnaParti() {
    parteChi.replaceChildren(
      chip(nome('b') + ' dà a ' + nome('a'), f.da === 'b', () => { f.da = 'b'; f.a = 'a'; f.conto = null; confermaTroppo = false; disegnaParti(); }),
      chip(nome('a') + ' dà a ' + nome('b'), f.da === 'a', () => { f.da = 'a'; f.a = 'b'; f.conto = null; confermaTroppo = false; disegnaParti(); }));
    const oggi = C.dataLocale();
    dataScelta.value = f.data;
    parteData.replaceChildren(chip('Oggi', f.data === oggi, () => { f.data = oggi; disegnaParti(); }), dataScelta);
    parteMov.replaceChildren(...(f.da ? parteMovimento(f, tipoMov(), false, disegnaParti) : []));
    aggiornaTasto();
  }

  async function salva(ev) {
    ev.preventDefault();
    const manca = (t) => { messaggio.textContent = t; messaggio.hidden = false; };
    let c;
    try { c = D.leggiImporto(f.importo); } catch (e) { errore.textContent = e.message; errore.hidden = false; return; }
    if (c <= 0) { errore.textContent = 'L\'importo deve essere maggiore di zero.'; errore.hidden = false; return; }
    if (!f.da) return manca('Scegli chi dà a chi.');
    const ora = K.saldo(s.spese, s.pareggi);
    const dovuto = ora.deve === f.da ? ora.importo : 0;
    if (c > dovuto && !confermaTroppo) {
      confermaTroppo = true;
      aggiornaTasto();
      return manca(dovuto
        ? 'È più del dovuto (' + euro(dovuto) + '): dopo sarà ' + nome(f.a) + ' a dovere ' + euro(c - dovuto) + '. Tocca di nuovo per confermare.'
        : nome(f.da) + ' non deve niente: dopo sarà ' + nome(f.a) + ' a dovere ' + euro(c) + '. Tocca di nuovo per confermare.');
    }
    const vuoleMov = f.segna && contiVivi().length > 0;
    if (vuoleMov && !f.conto) return manca('Scegli il conto.');
    const cat = vuoleMov ? categoriaPareggio(tipoMov()) : null;
    if (vuoleMov && !cat) return manca('Manca una categoria di ' + tipoMov() + ' per il movimento.');
    tasto.disabled = true;
    const cambiati = new Set();
    try {
      const id = D.nuovoId();
      const idMov = await allineaMovimento(null, vuoleMov,
        { data: f.data, importo: c, tipo: tipoMov(), conto: f.conto, categoria: cat, nota: 'Coppia: pareggio ' + nome(f.da) + ' → ' + nome(f.a), pareggioCoppia: id }, cambiati);
      let v;
      try {
        v = await ctx.archivio.crea('pareggi', { data: f.data, importo: c, da: f.da, a: f.a, movimento: idMov || null }, id);
      } catch (e) {
        if (idMov) await allineaMovimento(idMov, false, null, cambiati);
        throw e;
      }
      metti(s.pareggi, v);
      cambiati.add('pareggi');
      chiudiPannello();
      disegna();
      ctx.avvisa('Pareggio segnato. ' + fraseSaldo(K.saldo(s.spese, s.pareggi)) + '.');
    } catch (e) {
      tasto.disabled = false;
      manca('Non salvato: ' + e.message);
    }
    cambiati.forEach((r) => ctx.segnalaCambio(r));
  }

  apriPannello('Pareggio',
    el('form', { class: 'form-mov', autocomplete: 'off', onsubmit: salva },
      el('p', { class: 'tenue' }, 'Ora: ' + fraseSaldo(sal) + '.'),
      el('h3', { class: 'etichetta' }, 'Chi dà a chi'), parteChi,
      importo, errore,
      el('h3', { class: 'etichetta' }, 'Data'), parteData,
      parteMov,
      el('div', { class: 'barra-salva' }, messaggio,
        el('div', { class: 'riga-pulsanti' },
          el('button', { type: 'button', class: 'pulsante grande', onclick: chiudiPannello }, 'No'),
          tasto))));
  disegnaParti();
}

// ---------- Dettagli ----------

const NOMI_STORIA = { creato: 'creata', modifica: 'modificata', annulla: 'annullata', ripristina: 'ripristinata', 'ripristino-copia': 'dalla copia' };

function schedaStoria(v) {
  return el('div', { class: 'scheda' },
    el('h3', { class: 'etichetta' }, 'Storia'),
    el('ul', { class: 'storia' }, K.descriviStoria(v, Object.assign({ categorie: Object.fromEntries(s.categorie.map((k) => [k.id, k.nome])) }, nomi())).map((r) => el('li', {},
      el('span', { class: 'tenue' }, quandoLeggibile(r.quando)), ' ', NOMI_STORIA[r.cosa] || r.cosa,
      r.cambi.length ? el('small', {}, r.cambi.join(' · ')) : null))));
}
function rigaMovimentoCollegato(idMov) {
  const m = movimento(idMov);
  if (!m) return idMov ? ['Nei movimenti', 'collegato (non ancora caricato)'] : ['Nei movimenti', 'no'];
  const k = categoria(m.categoria);
  return ['Nei movimenti', [(conto(m.conto) || {}).nome || 'conto sconosciuto', k ? k.nome : null, m.annullato ? 'annullato' : null].filter(Boolean).join(' · ')];
}

function apriDettaglioSpesa(id) {
  const v = s.spese.find((x) => x.id === id);
  if (!v) return;
  const d = K.debitoDiSpesa(v);
  const righe = [
    ['Data', K.valoreLeggibile('data', v.data)],
    ['Pagato da', nome(v.pagatoDa)],
    ['Divisione', K.testoDivisione(v, nomi())],
    ['Quote', nome('a') + ' ' + euro(v.quotaA) + ' · ' + nome('b') + ' ' + euro(v.importo - v.quotaA)],
    ['Debito', d.importo ? nome(d.da) + ' deve ' + euro(d.importo) + ' a ' + nome(d.a) : 'nessuno'],
    v.pagatoDa === 'b'
      ? ['Categoria', (categoria(v.categoria) || {}).nome || 'nessuna: conta in «Altre spese»']
      : rigaMovimentoCollegato(v.movimento),
  ];
  apriPannello('Spesa comune',
    el('div', { class: 'scheda dettaglio' + (v.annullato ? ' annullato' : '') },
      el('p', { class: 'importo-grande' }, euro(v.importo)),
      el('p', {}, el('strong', {}, v.descrizione)),
      v.annullato ? el('p', { class: 'avviso' }, 'Annullata: non conta nel saldo.') : null,
      el('dl', { class: 'campi' }, righe.map(([k, x]) => [el('dt', {}, k), el('dd', {}, x)]))),
    el('div', { class: 'riga-pulsanti' },
      v.annullato
        ? el('button', { type: 'button', class: 'pulsante primario', onclick: () => cambiaAnnullato('spese', v, false) }, 'Ripristina')
        : [el('button', { type: 'button', class: 'pulsante primario', onclick: () => apriSpesa(v) }, 'Modifica'),
          el('button', { type: 'button', class: 'pulsante pericolo', onclick: () => cambiaAnnullato('spese', v, true) }, 'Annulla spesa')]),
    schedaStoria(v));
}

function apriDettaglioPareggio(id) {
  const v = s.pareggi.find((x) => x.id === id);
  if (!v) return;
  const righe = [['Data', K.valoreLeggibile('data', v.data)], ['Chi', nome(v.da) + ' ha dato a ' + nome(v.a)], rigaMovimentoCollegato(v.movimento)];
  apriPannello('Pareggio',
    el('div', { class: 'scheda dettaglio' + (v.annullato ? ' annullato' : '') },
      el('p', { class: 'importo-grande' }, euro(v.importo)),
      v.annullato ? el('p', { class: 'avviso' }, 'Annullato: non conta nel saldo.') : null,
      el('dl', { class: 'campi' }, righe.map(([k, x]) => [el('dt', {}, k), el('dd', {}, x)]))),
    el('p', { class: 'tenue' }, 'Per correggere un pareggio annullalo e segnane uno nuovo.'),
    el('div', { class: 'riga-pulsanti' },
      v.annullato
        ? el('button', { type: 'button', class: 'pulsante primario', onclick: () => cambiaAnnullato('pareggi', v, false) }, 'Ripristina')
        : el('button', { type: 'button', class: 'pulsante pericolo', onclick: () => cambiaAnnullato('pareggi', v, true) }, 'Annulla pareggio')),
    schedaStoria(v));
}

/** Annulla o ripristina una spesa o un pareggio, e con lui il movimento collegato. */
async function cambiaAnnullato(raccolta, v, annulla) {
  const spesa = raccolta === 'spese';
  const m = movimento(v.movimento);
  if (annulla) {
    const cosa = spesa ? euro(v.importo) + ' · ' + v.descrizione : 'Pareggio di ' + euro(v.importo) + ' (' + nome(v.da) + ' → ' + nome(v.a) + ')';
    const ok = await ctx.chiedi(spesa ? 'Annullare la spesa?' : 'Annullare il pareggio?',
      cosa + '. Non conterà più nel saldo' + (m && !m.annullato ? ' e si annulla anche il movimento collegato' : '') + ', ma resta tra le annullate e si può ripristinare.',
      'Sì, annulla', 'No');
    if (!ok) return;
  }
  const cambiati = new Set();
  try {
    const a = ctx.archivio;
    const n = annulla ? await a.annulla(raccolta, v.id) : await a.ripristina(raccolta, v.id);
    metti(spesa ? s.spese : s.pareggi, n);
    cambiati.add(raccolta);
    if (m && m.annullato !== annulla) {
      metti(s.movimenti, annulla ? await a.annulla('movimenti', m.id) : await a.ripristina('movimenti', m.id));
      cambiati.add('movimenti');
    }
    if (annulla && !s.annullate) s.annullate = true; // così la voce resta visibile dove era
    disegna();
    ctx.avvisa((spesa ? (annulla ? 'Spesa annullata.' : 'Spesa ripristinata.') : (annulla ? 'Pareggio annullato.' : 'Pareggio ripristinato.')) + ' ' + fraseSaldo(K.saldo(s.spese, s.pareggi)) + '.');
    if (spesa) apriDettaglioSpesa(v.id); else apriDettaglioPareggio(v.id);
  } catch (e) {
    ctx.avvisa('Non riuscito: ' + e.message, true);
  }
  cambiati.forEach((r) => ctx.segnalaCambio(r));
}

// ---------- Nomi ----------

function apriNomi() {
  const n = nomi();
  const a = el('input', { type: 'text', autocomplete: 'off', value: n.a, 'aria-label': 'Il tuo nome' });
  const b = el('input', { type: 'text', autocomplete: 'off', value: n.b, 'aria-label': 'Nome dell\'altra persona' });
  const errore = el('p', { class: 'errore', hidden: true });
  apriPannello('Nomi',
    el('form', { class: 'form-mov', autocomplete: 'off', onsubmit: async (ev) => {
      ev.preventDefault();
      const na = a.value.trim(), nb = b.value.trim();
      if (!na || !nb || na.toLowerCase() === nb.toLowerCase()) { errore.textContent = 'Servono due nomi diversi.'; errore.hidden = false; return; }
      try {
        s.coppia = await ctx.archivio.aggiornaCoppia({ nomi: { a: na, b: nb } });
        ctx.segnalaCambio('coppia');
        chiudiPannello();
        disegna();
        ctx.avvisa('Nomi salvati.');
      } catch (e) { errore.textContent = 'Non riuscito: ' + e.message; errore.hidden = false; }
    } },
    el('label', { class: 'etichetta' }, 'Tu'), a,
    el('label', { class: 'etichetta' }, 'Partner'), b,
    errore,
    el('button', { type: 'submit', class: 'pulsante primario grande largo' }, 'Salva i nomi')));
}

// ---------- Registrazione ----------

const MIE = ['tutto', 'coppia', 'spese', 'pareggi', 'conti', 'categorie', 'movimenti'];

export default {
  async avvia(contesto) {
    ctx = contesto;
    D = ctx.D;
    C = ctx.C;
    ctx.suCambio((raccolta, daChi) => {
      if (daChi === 'coppia' || !MIE.includes(raccolta)) return;
      if (raccolta === 'tutto') { chiudiPannello(); radice = null; }
      ricarica(); // il pannello aperto resta: si ridisegna solo l'elenco sotto
    });
    await ricarica();
  },
};
