// Sezione Riepilogo (F3): il mese in numeri, budget con avviso, spese per categoria, andamento.
// Contratto: sessioni/dati.md («Sezioni»). Dati propri: sessioni/dati-riepilogo.md. Calcoli in js/calcoli-riepilogo.js.
import './calcoli-riepilogo.js';

const R = window.CalcoliRiepilogo;
const RACCOLTA = 'budget';
const SCELTE_MESI = [6, 12];

let ctx, D, C;
let vista = null; // contenitore della schermata: il pannello dei budget sta accanto e non si cancella ridisegnando
// movimenti: già passati da R.laTuaParte (spese di coppia per la sola parte dell'utente).
const s = { mese: null, nMesi: 6, categorie: [], movimenti: [], budget: [], errore: null };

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
const SVG = 'http://www.w3.org/2000/svg';
function svg(tag, attributi, ...figli) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attributi || {})) e.setAttribute(k, v);
  for (const f of figli) if (f != null) e.append(f.nodeType ? f : String(f));
  return e;
}
const euro = (c) => D.scriviImporto(c) + ' €';
const importo = (c) => D.scriviImporto(c);
const interi = (c) => {
  const n = R.euroInteri(c);
  return (n < 0 ? '−' : '') + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
};
const meseCorrente = () => R.meseDi(C.dataLocale());
function nomeMese(mese, corto) {
  const d = new Date(+mese.slice(0, 4), +mese.slice(5, 7) - 1, 1);
  const t = corto ? d.toLocaleDateString('it-IT', { month: 'short' }) : d.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
  return t.charAt(0).toUpperCase() + t.slice(1).replace('.', '');
}
const categorieUscita = () => s.categorie.filter((k) => !k.annullato && k.tipo === 'uscita')
  .sort((a, b) => (a.ordine || 0) - (b.ordine || 0) || (a.nome < b.nome ? -1 : 1));

// ---------- Raccolta dei budget ----------

function dichiaraRaccolta() {
  try {
    D.aggiungiRaccolta(RACCOLTA, {
      ramo: 'personale',
      valida(v) {
        D.controlli.testo(v.categoria, 'categoria');
        D.controlli.centesimi(v.tetto, 'tetto', true);
      },
    });
  } catch (e) {
    if (!/esiste già/.test(e.message)) throw e;
  }
}

// ---------- Caricamento ----------

async function ricarica() {
  try {
    const a = ctx.archivio;
    const [categorie, movimenti, budget] = await Promise.all([
      a.elenco('categorie', { ancheAnnullati: true }),
      a.elenco('movimenti'),
      a.elenco(RACCOLTA, { ancheAnnullati: true }),
    ]);
    Object.assign(s, { categorie, movimenti: R.laTuaParte(movimenti, await speseCoppia()), budget, errore: null });
  } catch (e) {
    console.error('Riepilogo', e);
    s.errore = e.message;
  }
  disegna();
}

// Spese di coppia (ramo coppia), per contare la sola parte dell'utente. Senza spazio di coppia: nessuna.
async function speseCoppia() {
  const a = ctx.archivio;
  try {
    if (!a.apriCoppia || !(await a.apriCoppia())) return [];
    return await a.elenco('spese', { ancheAnnullati: true });
  } catch (e) {
    console.warn('Riepilogo: spese di coppia non lette, contano per intero', e);
    return [];
  }
}

// ---------- Disegno ----------

function disegna() {
  if (!vista || !vista.isConnected) { vista = el('div'); ctx.elemento.replaceChildren(vista); }
  if (s.errore) {
    vista.replaceChildren(el('div', { class: 'vuoto' },
      el('p', { class: 'errore' }, 'Riepilogo non disponibile: ' + s.errore),
      el('button', { type: 'button', class: 'pulsante', onclick: ricarica }, 'Riprova')));
    return;
  }
  const corrente = meseCorrente();
  const contenuto = el('div', { class: 'riepilogo' },
    disegnaTestata(corrente),
    disegnaMese(),
    disegnaBudget(),
    disegnaCategorie(),
    disegnaAndamento());
  vista.replaceChildren(contenuto);
}

function vaiAlMese(m) { s.mese = m; disegna(); }

function disegnaTestata(corrente) {
  const dopoSpento = s.mese >= corrente;
  return el('div', { class: 'rp-testata' },
    el('button', { type: 'button', class: 'pulsante rp-freccia', 'aria-label': 'Mese prima', onclick: () => vaiAlMese(R.spostaMese(s.mese, -1)) }, '◀'),
    el('div', { class: 'rp-titolo' },
      el('h2', {}, nomeMese(s.mese)),
      s.mese !== corrente
        ? el('button', { type: 'button', class: 'link rp-oggi', onclick: () => vaiAlMese(corrente) }, 'torna a questo mese')
        : el('span', { class: 'tenue rp-oggi' }, 'questo mese')),
    el('button', { type: 'button', class: 'pulsante rp-freccia', 'aria-label': 'Mese dopo', disabled: dopoSpento, onclick: () => vaiAlMese(R.spostaMese(s.mese, 1)) }, '▶'));
}

function riga(etichetta, valore, classe) {
  return el('div', { class: 'rp-riga ' + (classe || '') }, el('span', {}, etichetta), el('span', { class: 'rp-num' }, valore));
}

function disegnaMese() {
  const r = R.mese(s.movimenti, s.categorie, s.mese);
  const pct = r.percentuale == null ? '—' : r.percentuale + '%';
  return el('section', { class: 'scheda rp-mese', 'aria-label': 'Il mese in numeri' },
    riga('Entrate', euro(r.entrate.totale), 'rp-forte rp-entrate'),
    riga('lavoro', importo(r.entrate.lavoro), 'rp-sotto'),
    riga('extra', importo(r.entrate.extra), 'rp-sotto'),
    r.entrate.altro ? riga('altre', importo(r.entrate.altro), 'rp-sotto') : null,
    riga('Uscite', euro(r.uscite), 'rp-forte rp-uscite'),
    el('div', { class: 'rp-rimasto ' + (r.rimasto < 0 ? 'negativo' : 'positivo') },
      el('span', {}, 'Rimasto'),
      el('strong', { class: 'rp-num' }, euro(r.rimasto)),
      el('span', { class: 'rp-pct' }, pct)),
    // «di cui» solo se è vero: con un mese in perdita l'investito è più del rimasto.
    r.investito ? riga(r.rimasto >= r.investito ? 'di cui Investito' : 'Investito', euro(r.investito), 'rp-sotto rp-investito') : null);
}

function barra(percentuale, classe) {
  const larga = Math.max(0, Math.min(100, percentuale || 0));
  return el('div', { class: 'rp-barra ' + (classe || '') }, el('div', { class: 'rp-barra-piena', style: 'width:' + larga + '%' }));
}

const SEGNO_LIVELLO = { superato: '⚠ ', attenzione: '! ', ok: '' };
const FRASE_LIVELLO = { superato: 'superato', attenzione: 'quasi al limite', ok: '' };

function disegnaBudget() {
  const stato = R.statoBudget(s.budget, s.movimenti, s.categorie, s.mese);
  const testata = el('div', { class: 'rp-testata-scheda' },
    el('h3', { class: 'etichetta' }, 'Budget'),
    el('button', { type: 'button', class: 'pulsante piccolo', onclick: apriBudget }, 'Modifica'));
  if (!stato.length) {
    return el('section', { class: 'scheda' }, testata,
      el('p', { class: 'tenue' }, 'Nessun budget. Con «Modifica» metti un tetto mensile a una categoria di spesa.'));
  }
  return el('section', { class: 'scheda' }, testata,
    el('ul', { class: 'rp-elenco' }, stato.map((b) => el('li', { class: 'rp-budget ' + b.livello },
      el('div', { class: 'rp-riga' },
        el('span', { class: 'rp-nome' }, SEGNO_LIVELLO[b.livello] + b.nome,
          FRASE_LIVELLO[b.livello] ? el('small', {}, FRASE_LIVELLO[b.livello]) : null),
        el('span', { class: 'rp-num' }, importo(b.speso) + ' / ' + importo(b.tetto))),
      el('div', { class: 'rp-riga-barra' }, barra(b.percentuale, b.livello), el('span', { class: 'rp-pct' }, b.percentuale + '%'))))));
}

function disegnaCategorie() {
  const spese = R.spesePerCategoria(s.movimenti, s.categorie, s.mese);
  const testata = el('h3', { class: 'etichetta' }, 'Spese per categoria');
  if (!spese.length) return el('section', { class: 'scheda' }, testata, el('p', { class: 'tenue' }, 'Nessuna spesa in questo mese.'));
  const max = spese[0].importo;
  return el('section', { class: 'scheda' }, testata,
    el('ul', { class: 'rp-elenco' }, spese.map((k) => el('li', { class: 'rp-categoria' },
      el('div', { class: 'rp-riga' }, el('span', { class: 'rp-nome' }, k.nome), el('span', { class: 'rp-num' }, importo(k.importo))),
      barra(Math.round(k.importo * 100 / max), 'spesa')))),
    R.ciSonoCoppia(s.movimenti, s.mese) ? el('p', { class: 'tenue piccolo' }, 'spese di coppia: conta la tua parte, anche se ha pagato l\'altra persona') : null);
}

function grafico(mesi) {
  const L = 24, ALTO = 90, SOTTO = 16, n = mesi.length;
  const larghezza = n * L;
  const max = Math.max(1, ...mesi.map((m) => Math.max(m.entrate, m.uscite)));
  const h = (c) => Math.round(c * ALTO / max);
  const g = svg('svg', { viewBox: `0 0 ${larghezza} ${ALTO + SOTTO}`, class: 'rp-grafico', role: 'img', 'aria-label': 'Entrate e uscite degli ultimi ' + n + ' mesi' });
  g.append(svg('line', { x1: 0, x2: larghezza, y1: ALTO + .5, y2: ALTO + .5, class: 'rp-asse' }));
  mesi.forEach((m, i) => {
    const x = i * L;
    if (m.mese === s.mese) g.append(svg('rect', { x: x + 1, y: 0, width: L - 2, height: ALTO, rx: 3, class: 'rp-scelto' }));
    g.append(svg('rect', { x: x + 4, y: ALTO - h(m.entrate), width: 7, height: h(m.entrate), class: 'rp-g-entrate' }));
    g.append(svg('rect', { x: x + 13, y: ALTO - h(m.uscite), width: 7, height: h(m.uscite), class: 'rp-g-uscite' }));
    g.append(svg('text', { x: x + L / 2, y: ALTO + 12, 'text-anchor': 'middle', class: 'rp-g-mese' }, nomeMese(m.mese, true).charAt(0)));
  });
  return g;
}

function disegnaAndamento() {
  const mesi = R.andamento(s.movimenti, s.mese, s.nMesi);
  const scelta = el('div', { class: 'rp-scelta', role: 'group', 'aria-label': 'Quanti mesi' },
    SCELTE_MESI.map((n) => el('button', {
      type: 'button', class: 'pulsante piccolo' + (n === s.nMesi ? ' attiva' : ''), 'aria-pressed': String(n === s.nMesi),
      onclick: () => { s.nMesi = n; disegna(); },
    }, n + ' mesi')));
  const righe = mesi.slice().reverse().map((m) => el('tr', { class: m.mese === s.mese ? 'scelto' : null },
    el('th', { scope: 'row' }, el('button', { type: 'button', class: 'link', onclick: () => vaiAlMese(m.mese) }, nomeMese(m.mese, true) + ' ' + m.mese.slice(2, 4))),
    el('td', {}, interi(m.entrate)),
    el('td', {}, interi(m.uscite)),
    el('td', { class: m.rimasto < 0 ? 'negativo' : null }, interi(m.rimasto))));
  return el('section', { class: 'scheda' },
    el('div', { class: 'rp-testata-scheda' }, el('h3', { class: 'etichetta' }, 'Andamento'), scelta),
    grafico(mesi),
    el('p', { class: 'rp-legenda tenue' }, el('span', { class: 'rp-quadretto entrate' }), 'entrate ', el('span', { class: 'rp-quadretto uscite' }), 'uscite · euro interi'),
    el('table', { class: 'rp-tabella' },
      el('thead', {}, el('tr', {}, el('th', {}, ''), el('th', {}, 'entrate'), el('th', {}, 'uscite'), el('th', {}, 'rimasto'))),
      el('tbody', {}, righe)));
}

// ---------- Modifica dei budget ----------

let pannello = null;
function chiudiPannello() {
  if (pannello) pannello.remove();
  pannello = null;
  document.body.classList.remove('con-pannello');
}

function apriBudget() {
  chiudiPannello();
  const perCategoria = {};
  s.budget.forEach((b) => { perCategoria[b.categoria] = b; });
  const righe = categorieUscita().map((k) => {
    const b = perCategoria[k.id];
    const campo = el('input', {
      type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'campo-importo-piccolo',
      id: 'rp-tetto-' + k.id, placeholder: 'nessuno', value: b && !b.annullato ? D.scriviImporto(b.tetto) : '',
    });
    const errore = el('p', { class: 'errore piccolo', hidden: true });
    return { k, b, campo, errore, nodo: el('div', { class: 'riga-saldo' }, el('label', { for: campo.id }, k.nome), campo, errore) };
  });
  const salva = el('button', { type: 'submit', class: 'pulsante primario grande largo' }, 'Salva i budget');
  const form = el('form', { class: 'rp-form-budget', novalidate: true },
    el('p', { class: 'tenue' }, 'Tetto mensile per categoria, in euro. Vuoto = nessun budget. L\'avviso compare oltre l\'80% e oltre il 100%.'),
    righe.map((r) => r.nodo),
    el('div', { class: 'barra-salva' }, salva));
  form.addEventListener('submit', (ev) => { ev.preventDefault(); salvaBudget(righe, salva); });
  pannello = el('div', { class: 'pannello', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Budget' },
    el('div', { class: 'pannello-testata' },
      el('button', { type: 'button', class: 'pulsante piccolo', onclick: chiudiPannello }, '← Indietro'),
      el('h2', {}, 'Budget mensili')),
    el('div', { class: 'pannello-corpo' }, form));
  ctx.elemento.append(pannello);
  document.body.classList.add('con-pannello');
}

async function salvaBudget(righe, pulsante) {
  // Prima si leggono tutti i campi: un importo non capito blocca tutto il salvataggio.
  let primoErrore = null;
  const lavori = [];
  for (const r of righe) {
    r.errore.hidden = true;
    const t = r.campo.value.trim();
    let tetto = null;
    if (t !== '') {
      try {
        tetto = D.leggiImporto(t);
        if (tetto <= 0) throw new Error('Scrivi un tetto maggiore di zero, o lascia vuoto.');
      } catch (e) {
        r.errore.textContent = e.message;
        r.errore.hidden = false;
        primoErrore = primoErrore || r.campo;
        continue;
      }
    }
    lavori.push({ r, tetto });
  }
  if (primoErrore) { primoErrore.focus(); ctx.avvisa('Controlla gli importi segnati.', true); return; }

  pulsante.disabled = true;
  const a = ctx.archivio;
  let cambiati = 0;
  try {
    for (const { r, tetto } of lavori) {
      const b = r.b;
      if (tetto == null) {
        if (b && !b.annullato) { await a.annulla(RACCOLTA, b.id); cambiati++; }
        continue;
      }
      if (!b) { await a.crea(RACCOLTA, { categoria: r.k.id, tetto }, R.idBudget(r.k.id)); cambiati++; continue; }
      if (b.annullato) { await a.ripristina(RACCOLTA, b.id); cambiati++; }
      if (b.tetto !== tetto) { await a.aggiorna(RACCOLTA, b.id, { tetto }); if (!b.annullato) cambiati++; }
    }
  } catch (e) {
    pulsante.disabled = false;
    ctx.avvisa('Salvataggio non riuscito: ' + e.message, true);
    await ricarica();
    return;
  }
  chiudiPannello();
  ctx.segnalaCambio(RACCOLTA);
  ctx.avvisa(cambiati ? 'Budget salvati.' : 'Nessun cambiamento.');
  await ricarica();
}

// ---------- Registrazione ----------

export default {
  async avvia(contesto) {
    ctx = contesto;
    D = ctx.D;
    C = ctx.C;
    dichiaraRaccolta();
    s.mese = meseCorrente();
    ctx.suCambio((raccolta, daChi) => {
      if (daChi === 'riepilogo') return;
      if (raccolta === 'tutto') chiudiPannello();
      if (['tutto', 'movimenti', 'categorie', 'coppia', 'spese', 'pareggi', RACCOLTA].includes(raccolta)) ricarica();
    });
    await ricarica();
  },
};
