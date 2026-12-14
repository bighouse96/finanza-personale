// Sezione Detrazioni 730 (F6), un riquadro dentro Altro: elenco annuale delle spese segnate
// «Detraibile» nell'inserimento, totali per tipo, avvisi sui contanti, stampa A4.
// Contratto: sessioni/dati.md («Sezioni»). Dati e regole: sessioni/dati-detrazioni.md.
// Non ha raccolte proprie: legge il campo `detraibile` dei movimenti.
import './calcoli-detrazioni.js';

const CD = window.CalcoliDetrazioni;
let ctx, D;
const s = { movimenti: [], conti: [], categorie: [], anno: new Date().getFullYear() };
let cornice = null; // iframe di stampa, preparato all'avvio (Safari: si stampa da lì)

function el(tag, attributi, ...figli) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attributi || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const f of figli.flat(Infinity)) if (f != null && f !== false) e.append(f.nodeType ? f : String(f));
  return e;
}
const euro = (c) => D.scriviImporto(c) + ' €';
const dataBreve = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);
const dataLunga = (d) => d.split('-').reverse().join('/');
const nomeConto = (id) => (s.conti.find((c) => c.id === id) || {}).nome || 'conto sconosciuto';
const nomeCategoria = (id) => (s.categorie.find((c) => c.id === id) || {}).nome || '';
const descrizione = (r) => [CD.tipo(r.tipo).breve, r.nota ? '«' + r.nota + '»' : nomeCategoria(r.categoria)].filter(Boolean).join(' · ');
const escapa = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function ricarica() {
  try {
    const a = ctx.archivio;
    const [movimenti, conti, categorie] = await Promise.all([
      a.elenco('movimenti'), a.elenco('conti', { ancheAnnullati: true }), a.elenco('categorie', { ancheAnnullati: true }),
    ]);
    Object.assign(s, { movimenti, conti, categorie });
  } catch (e) {
    ctx.elemento.replaceChildren(el('div', { class: 'scheda' }, el('h2', {}, 'Detrazioni 730'),
      el('p', { class: 'errore' }, 'Non riesco a leggere i dati: ' + e.message)));
    return;
  }
  disegna();
}

function disegna() {
  const annoAttuale = new Date().getFullYear();
  const anni = CD.anni(s.movimenti, annoAttuale);
  if (anni.indexOf(s.anno) === -1) s.anno = annoAttuale;
  const i = anni.indexOf(s.anno);
  const e = CD.elencoAnno(s.movimenti, s.conti, s.anno);

  // Anni: ◀ più vecchio, ▶ più recente; tasti spenti al loro posto.
  const scelta = el('div', { class: 'det-anno', role: 'group', 'aria-label': 'Anno' },
    el('button', { type: 'button', class: 'pulsante piccolo', 'aria-label': 'Anno prima', disabled: i >= anni.length - 1,
      onclick: () => { s.anno = anni[i + 1]; disegna(); } }, '◀'),
    el('strong', {}, String(s.anno)),
    el('button', { type: 'button', class: 'pulsante piccolo', 'aria-label': 'Anno dopo', disabled: i <= 0,
      onclick: () => { s.anno = anni[i - 1]; disegna(); } }, '▶'));
  const stampa = el('button', { type: 'button', class: 'pulsante piccolo', disabled: !e.righe.length, onclick: () => stampaA4(e) }, 'Stampa A4');

  const parti = [
    el('div', { class: 'det-testata' }, el('h2', {}, 'Detrazioni 730'), scelta, stampa),
    el('p', { class: 'tenue piccolo' }, 'Non è consulenza fiscale. Tieni scontrini e fatture: servono quelli. Segna una spesa con «Detraibile 730» quando la inserisci.'),
  ];
  if (!e.righe.length) {
    parti.push(el('p', { class: 'tenue' }, 'Nessuna spesa detraibile nel ' + s.anno + '.'));
  } else {
    parti.push(riepilogo(e), elenco(e));
  }
  ctx.elemento.replaceChildren(el('div', { class: 'scheda detrazioni' }, parti));
}

function riepilogo(e) {
  const righe = e.perTipo.map((t) => el('tr', {},
    el('th', { scope: 'row' }, t.nome, el('small', { class: 'tenue' }, ' (' + t.numero + ')')),
    el('td', { class: 'num' }, euro(t.totale)),
    el('td', {}, t.contanti ? el('span', { class: 'det-contanti' }, '⚠ ' + t.contanti + ' in contanti') : '')));
  const note = [];
  if (e.sanitarie.totale) {
    note.push(el('p', {}, 'Sanitarie: ', el('strong', {}, euro(e.sanitarie.totale)),
      e.sanitarie.oltre ? ' · oltre la franchigia di 129,11 €: ' + euro(e.sanitarie.oltre) + ' · stima 19% ≈ ' + euro(e.sanitarie.detrazione)
        : ' · sotto la franchigia di 129,11 €: per ora niente detrazione'));
  }
  if (e.veterinarie.totale) {
    note.push(el('p', {}, 'Veterinario: ', el('strong', {}, euro(e.veterinarie.totale)),
      e.veterinarie.totale > CD.TETTO_VETERINARIE ? ' (conta fino a 550 €)' : '',
      e.veterinarie.oltre ? ' · stima 19% ≈ ' + euro(e.veterinarie.detrazione) : ' · sotto la franchigia di 129,11 €'));
  }
  if (e.contanti) {
    note.push(el('p', { class: 'avviso' }, e.contanti === 1 ? '1 spesa pagata in contanti' : e.contanti + ' spese pagate in contanti',
      ' dove serve un pagamento tracciabile: per il 730 potrebbe non valere.'));
  }
  return el('div', { class: 'det-riepilogo' }, el('table', { class: 'det-tabella' }, el('tbody', {}, righe)), note,
    el('p', { class: 'tenue piccolo' }, 'La stima è indicativa: non tiene conto di reddito, familiari o altri limiti.'));
}

function elenco(e) {
  return el('ul', { class: 'det-elenco' }, e.righe.map((r) => el('li', { class: r.contanti ? 'contanti' : null },
    el('span', { class: 'det-data' }, dataBreve(r.data)),
    el('span', { class: 'det-testo' }, descrizione(r), el('small', {}, nomeConto(r.conto), r.contanti ? ' ⚠ serve pagamento tracciabile' : '')),
    el('span', { class: 'num' }, euro(r.importo)))));
}

// ---------- Stampa A4 ----------

function preparaCornice() {
  cornice = document.createElement('iframe');
  cornice.className = 'det-cornice-stampa';
  cornice.setAttribute('aria-hidden', 'true');
  cornice.tabIndex = -1;
  document.body.append(cornice);
}

const STILE_STAMPA = `
@page { size: A4; margin: 14mm; }
* { box-sizing: border-box; }
body { font: 10.5pt/1.35 -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #000; margin: 0; }
h1 { font-size: 15pt; margin: 0 0 2mm; }
h2 { font-size: 11.5pt; margin: 5mm 0 1.5mm; }
p { margin: 0 0 1.5mm; }
.tenue { color: #444; font-size: 9pt; }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; padding: 1mm 1.5mm; border-bottom: .2mm solid #999; vertical-align: top; }
th { font-size: 9pt; }
.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.data { white-space: nowrap; width: 22mm; }
tfoot td { font-weight: 700; border-bottom: none; border-top: .4mm solid #000; }
.contanti td { background: #e6e6e6; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.avviso { border: .3mm solid #000; padding: 1.5mm 2mm; }
tr { break-inside: avoid; }
.voci { table-layout: fixed; }
.voci .conto { width: 38mm; }
.voci .num { width: 28mm; }
`;

function htmlStampa(e) {
  const blocchi = e.perTipo.map((t) => {
    const righe = e.righe.filter((r) => r.tipo === t.id).map((r) =>
      `<tr${r.contanti ? ' class="contanti"' : ''}><td class="data">${dataLunga(r.data)}</td><td>${escapa(r.nota || nomeCategoria(r.categoria) || '')}</td>` +
      `<td class="conto">${escapa(nomeConto(r.conto))}${r.contanti ? ' ⚠' : ''}</td><td class="num">${euro(r.importo)}</td></tr>`).join('');
    return `<h2>${escapa(t.nome)}</h2><table class="voci"><thead><tr><th class="data">Data</th><th>Descrizione</th><th class="conto">Conto</th><th class="num">Importo</th></tr></thead>` +
      `<tbody>${righe}</tbody><tfoot><tr><td colspan="3">Totale ${escapa(t.nome.toLowerCase())} (${t.numero})</td><td class="num">${euro(t.totale)}</td></tr></tfoot></table>`;
  }).join('');
  const sintesi = [];
  const nota = (g, conTetto) => (g.oltre
    ? (conTetto && g.totale > g.considerato ? 'considerate fino a 550 € · ' : '') + 'oltre la franchigia di 129,11 €: ' + euro(g.oltre) + ' · stima 19% ≈ ' + euro(g.detrazione)
    : 'sotto la franchigia di 129,11 €');
  if (e.sanitarie.totale) sintesi.push(`<tr><td>Spese sanitarie</td><td class="num">${euro(e.sanitarie.totale)}</td><td>${nota(e.sanitarie)}</td></tr>`);
  if (e.veterinarie.totale) sintesi.push(`<tr><td>Spese veterinarie</td><td class="num">${euro(e.veterinarie.totale)}</td><td>${nota(e.veterinarie, true)}</td></tr>`);
  const oggi = new Date().toLocaleDateString('it-IT');
  return `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><title>Spese detraibili ${e.anno}</title><style>${STILE_STAMPA}</style></head><body>` +
    `<h1>Spese detraibili ${e.anno} — per il 730</h1>` +
    `<p class="tenue">Stampato il ${oggi}. Elenco promemoria, non è consulenza fiscale: valgono scontrini, fatture e ricevute.</p>` +
    `<table><tbody>${sintesi.join('')}</tbody></table>` +
    (e.contanti ? `<p class="avviso">${e.contanti} spes${e.contanti === 1 ? 'a pagata' : 'e pagate'} in contanti dove serve un pagamento tracciabile (righe in grigio): per il 730 potrebbe non valere.</p>` : '') +
    blocchi + '</body></html>';
}

function stampaA4(e) {
  ctx.avvisa('Preparo la stampa…');
  const titolo = document.title;
  const nome = 'Spese detraibili ' + e.anno;
  try {
    const doc = cornice.contentDocument;
    doc.documentElement.innerHTML = htmlStampa(e).replace(/^<!DOCTYPE html><html lang="it">|<\/html>$/g, '');
    doc.documentElement.lang = 'it';
    doc.title = nome;
    document.title = nome; // il nome del PDF
    cornice.contentWindow.focus();
    cornice.contentWindow.print();
  } catch (err) {
    ctx.avvisa('Stampa non riuscita: ' + err.message, true);
  } finally {
    setTimeout(() => { document.title = titolo; }, 1000);
  }
}

export default {
  async avvia(contesto) {
    ctx = contesto;
    D = ctx.D;
    preparaCornice();
    ctx.suCambio((raccolta) => {
      if (raccolta === 'tutto' || raccolta === 'movimenti' || raccolta === 'conti' || raccolta === 'categorie') ricarica();
    });
    await ricarica();
  },
};
