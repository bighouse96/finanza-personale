/*
 * Calcoli della sezione Riepilogo (F3): il mese in numeri, spese per categoria, andamento, budget.
 * Puro JavaScript: nel browser window.CalcoliRiepilogo, in Node require. Importi in centesimi interi.
 * Contano solo entrate e uscite non annullate: i giroconti non sono né entrate né uscite.
 * Un'uscita collegata a un versamento al fondo (`versamentoFondo`) è «Investito», non una spesa.
 * Spese di coppia: prima passare i movimenti da laTuaParte (conta solo la parte dell'utente).
 */
(function (radice) {
  'use strict';

  var SOGLIA_ATTENZIONE = 80; // oltre l'80% del tetto
  var CAT_ALTRE_SPESE = 'cat-altre-spese';
  var GRUPPI = ['lavoro', 'extra', 'altro'];

  function eInvestito(m) { return m.tipo === 'uscita' && !!m.versamentoFondo; }
  function contano(movimenti) {
    return (movimenti || []).filter(function (m) {
      return m && !eInvestito(m) && !m.annullato && (m.tipo === 'entrata' || m.tipo === 'uscita') && Number.isInteger(m.importo);
    });
  }
  function delMese(m, mese) { return typeof m.data === 'string' && m.data.slice(0, 7) === mese; }
  function perId(voci) {
    var r = {};
    (voci || []).forEach(function (v) { if (v && v.id) r[v.id] = v; });
    return r;
  }

  /**
   * Spese di coppia: conta la parte dell'utente, chiunque paghi (decisione 2026-12-15, F10).
   * Restituisce una copia dei movimenti, mai modificati, da dare agli altri calcoli:
   * - uscita collegata a una spesa di coppia viva (`spesaCoppia`): conta la quota di a (`quotaA`),
   *   in proporzione se l'importo del movimento è diverso da quello della spesa;
   * - movimento collegato a un pareggio (`pareggioCoppia`), ricevuto o pagato: non conta, le quote sono già contate;
   * - spesa viva pagata da b: si aggiunge un'uscita di `quotaA` alla sua data, con la sua categoria
   *   (senza: «Altre spese»), a meno che un movimento vivo non la rappresenti già.
   * Spesa sconosciuta o annullata: il movimento conta per intero, come un movimento normale.
   * Ogni voce cambiata ha `coppia: true` (e `intero` = importo vero).
   */
  function laTuaParte(movimenti, spese) {
    var sp = perId(spese);
    var conMovimento = {};
    (movimenti || []).forEach(function (m) { if (m && !m.annullato && m.spesaCoppia) conMovimento[m.spesaCoppia] = true; });
    var pagateDaB = (spese || []).filter(function (s) {
      return s && !s.annullato && s.pagatoDa === 'b' && Number.isInteger(s.quotaA) && s.quotaA > 0 && !conMovimento[s.id];
    }).map(function (s) {
      return { id: 'coppia-' + s.id, data: s.data, importo: s.quotaA, intero: s.importo, tipo: 'uscita', categoria: s.categoria || CAT_ALTRE_SPESE, coppia: true };
    });
    return (movimenti || []).map(function (m) {
      if (!m) return m;
      if (m.pareggioCoppia && (m.tipo === 'entrata' || m.tipo === 'uscita')) return Object.assign({}, m, { importo: 0, intero: m.importo, coppia: true });
      var s = m.spesaCoppia && m.tipo === 'uscita' ? sp[m.spesaCoppia] : null;
      if (!s || s.annullato || !Number.isInteger(s.importo) || s.importo <= 0 || !Number.isInteger(s.quotaA) || !Number.isInteger(m.importo)) return m;
      var parte = m.importo === s.importo ? s.quotaA : Math.round(m.importo * s.quotaA / s.importo);
      return Object.assign({}, m, { importo: parte, intero: m.importo, coppia: true });
    }).concat(pagateDaB);
  }

  /** Versato nei fondi nel mese: le uscite collegate a un versamento. */
  function investito(movimenti, mese) {
    return (movimenti || []).reduce(function (t, m) {
      return m && !m.annullato && eInvestito(m) && Number.isInteger(m.importo) && delMese(m, mese) ? t + m.importo : t;
    }, 0);
  }

  /** true se nel mese c'è almeno un movimento vivo contato con la sola tua parte. */
  function ciSonoCoppia(movimenti, mese) {
    return contano(movimenti).some(function (m) { return m.coppia && delMese(m, mese); });
  }

  /** "2026-12-14" → "2026-12". */
  function meseDi(data) { return String(data).slice(0, 7); }

  /** spostaMese("2026-12", 1) → "2027-01". */
  function spostaMese(mese, n) {
    var a = +mese.slice(0, 4), m = +mese.slice(5, 7) - 1 + n;
    a += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return a + '-' + (m < 9 ? '0' : '') + (m + 1);
  }

  /** Percentuale intera arrotondata, null se il totale è 0. */
  function percentuale(parte, totale) {
    if (!totale) return null;
    return Math.round(parte * 100 / totale);
  }

  /**
   * Il mese in numeri: { entrate: { lavoro, extra, altro, totale }, uscite, investito, rimasto, percentuale }.
   * rimasto = entrate − uscite: l'investito è compreso, sono soldi messi via e non spesi.
   * Il gruppo viene dalla categoria; senza categoria (o sconosciuta) un'entrata va in «altro».
   * percentuale = rimasto / entrate (null se non ci sono entrate).
   */
  function mese(movimenti, categorie, mese) {
    var cat = perId(categorie);
    var e = { lavoro: 0, extra: 0, altro: 0, totale: 0 };
    var u = 0;
    var inv = investito(movimenti, mese);
    contano(movimenti).forEach(function (m) {
      if (!delMese(m, mese)) return;
      if (m.tipo === 'uscita') { u += m.importo; return; }
      var k = cat[m.categoria];
      var g = k && GRUPPI.indexOf(k.gruppo) !== -1 ? k.gruppo : 'altro';
      e[g] += m.importo;
      e.totale += m.importo;
    });
    return { entrate: e, uscite: u, investito: inv, rimasto: e.totale - u, percentuale: percentuale(e.totale - u, e.totale) };
  }

  /**
   * Uscite del mese per categoria, dalla più grande: [{ categoria, nome, importo, colore }].
   * A parità di importo vale l'ordine delle categorie. Senza categoria: categoria null, «Senza categoria».
   */
  function spesePerCategoria(movimenti, categorie, mese) {
    var cat = perId(categorie);
    var somme = {};
    contano(movimenti).forEach(function (m) {
      if (m.tipo !== 'uscita' || !delMese(m, mese)) return;
      var id = cat[m.categoria] ? m.categoria : '';
      somme[id] = (somme[id] || 0) + m.importo;
    });
    return Object.keys(somme).filter(function (id) { return somme[id] !== 0; }).map(function (id) {
      var k = cat[id];
      return { categoria: id || null, nome: k ? k.nome : 'Senza categoria', importo: somme[id], colore: k ? k.colore || null : null, ordine: k ? k.ordine || 0 : 9999 };
    }).sort(function (a, b) {
      return b.importo - a.importo || a.ordine - b.ordine || (a.nome < b.nome ? -1 : 1);
    }).map(function (r) { delete r.ordine; return r; });
  }

  /** Gli ultimi n mesi fino a fine compreso, dal più vecchio: [{ mese, entrate, uscite, rimasto }]. */
  function andamento(movimenti, fine, n) {
    var r = [];
    var indice = {};
    for (var i = n - 1; i >= 0; i--) {
      var m = spostaMese(fine, -i);
      indice[m] = r.length;
      r.push({ mese: m, entrate: 0, uscite: 0, rimasto: 0 });
    }
    contano(movimenti).forEach(function (mv) {
      var j = indice[meseDi(mv.data)];
      if (j === undefined) return;
      if (mv.tipo === 'entrata') r[j].entrate += mv.importo; else r[j].uscite += mv.importo;
    });
    r.forEach(function (x) { x.rimasto = x.entrate - x.uscite; });
    return r;
  }

  /** Livello di un budget: 'ok', 'attenzione' (oltre l'80%), 'superato' (oltre il 100%). */
  function livello(speso, tetto) {
    if (speso > tetto) return 'superato';
    if (speso * 100 > tetto * SOGLIA_ATTENZIONE) return 'attenzione';
    return 'ok';
  }

  /**
   * Budget del mese: [{ id, categoria, nome, tetto, speso, percentuale, livello }].
   * Solo budget non annullati di categorie esistenti e non annullate. Ordine: superati, poi
   * in attenzione, poi gli altri, ognuno nell'ordine delle categorie.
   */
  function statoBudget(budget, movimenti, categorie, mese) {
    var cat = perId(categorie);
    var spese = {};
    spesePerCategoria(movimenti, categorie, mese).forEach(function (s) { if (s.categoria) spese[s.categoria] = s.importo; });
    var peso = { superato: 0, attenzione: 1, ok: 2 };
    return (budget || []).filter(function (b) {
      var k = b && cat[b.categoria];
      return b && !b.annullato && k && !k.annullato && Number.isInteger(b.tetto) && b.tetto > 0;
    }).map(function (b) {
      var k = cat[b.categoria];
      var speso = spese[b.categoria] || 0;
      return { id: b.id, categoria: b.categoria, nome: k.nome, ordine: k.ordine || 0, tetto: b.tetto, speso: speso, percentuale: percentuale(speso, b.tetto), livello: livello(speso, b.tetto) };
    }).sort(function (a, b) {
      return peso[a.livello] - peso[b.livello] || a.ordine - b.ordine || (a.nome < b.nome ? -1 : 1);
    }).map(function (r) { delete r.ordine; return r; });
  }

  /** Id fisso del budget di una categoria: due dispositivi non ne creano due. */
  function idBudget(idCategoria) { return 'budget-' + idCategoria; }

  /** Centesimi → euro interi arrotondati (per la tabella dei mesi). */
  function euroInteri(c) {
    var r = Math.round(Math.abs(c) / 100); // arrotonda allo stesso modo positivi e negativi
    return c < 0 && r ? -r : r;
  }

  var CalcoliRiepilogo = {
    SOGLIA_ATTENZIONE: SOGLIA_ATTENZIONE,
    laTuaParte: laTuaParte,
    investito: investito,
    ciSonoCoppia: ciSonoCoppia,
    meseDi: meseDi,
    spostaMese: spostaMese,
    percentuale: percentuale,
    mese: mese,
    spesePerCategoria: spesePerCategoria,
    andamento: andamento,
    livello: livello,
    statoBudget: statoBudget,
    idBudget: idBudget,
    euroInteri: euroInteri
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CalcoliRiepilogo;
  else radice.CalcoliRiepilogo = CalcoliRiepilogo;
})(typeof window !== 'undefined' ? window : this);
