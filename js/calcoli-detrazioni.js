/*
 * Calcoli della sezione Detrazioni 730 (F6). Puro JavaScript, senza DOM né Firebase:
 * nel browser window.CalcoliDetrazioni, in Node require. Importi in centesimi interi.
 * Regole e fonti: sessioni/dati-detrazioni.md (controllate il 2026-12-14). Non è consulenza fiscale.
 */
(function (radice) {
  'use strict';

  var FRANCHIGIA = 12911; // 129,11 €
  var TETTO_VETERINARIE = 55000; // 550 € di spesa massima
  var PERCENTUALE = 19;

  // Valori del campo `detraibile` del movimento. `tracciabile`: serve un pagamento tracciabile.
  var TIPI = [
    { id: 'farmaci', nome: 'Farmaci', breve: 'Farmaci', gruppo: 'sanitarie', tracciabile: false },
    { id: 'dispositivi', nome: 'Dispositivi medici', breve: 'Dispositivi', gruppo: 'sanitarie', tracciabile: false },
    { id: 'ssn', nome: 'Visite ed esami SSN o accreditati', breve: 'Visita SSN', gruppo: 'sanitarie', tracciabile: false },
    { id: 'private', nome: 'Visite private', breve: 'Visita privata', gruppo: 'sanitarie', tracciabile: true },
    { id: 'veterinarie', nome: 'Veterinario', breve: 'Veterinario', gruppo: 'veterinarie', tracciabile: true }
  ];
  var PER_ID = {};
  TIPI.forEach(function (t) { PER_ID[t.id] = t; });

  var PAROLE_ADATTE = /salut|farmac|medic|sanitar|veterin|dentist|ottic|animal/;

  function tipo(id) { return PER_ID[id] || null; }

  function normalizza(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  }

  /** La casella «Detraibile» compare per le uscite di queste categorie. */
  function categoriaAdatta(categoria) {
    if (!categoria || categoria.tipo !== 'uscita') return false;
    return categoria.id === 'cat-salute' || PAROLE_ADATTE.test(normalizza(categoria.nome));
  }

  function serveTracciabile(idTipo) {
    var t = tipo(idTipo);
    return !!(t && t.tracciabile);
  }

  /** Vero se la spesa detraibile è pagata in contanti e la regola chiede un pagamento tracciabile. */
  function contantiDaAvvisare(idTipo, conto) {
    return serveTracciabile(idTipo) && !!conto && conto.tipo === 'contanti';
  }

  /** Stima del 19% sulla parte che supera la franchigia (con il tetto, se c'è). Arrotondata al centesimo. */
  function stima(totale, tetto) {
    var considerato = tetto ? Math.min(totale, tetto) : totale;
    var oltre = Math.max(0, considerato - FRANCHIGIA);
    return { considerato: considerato, oltre: oltre, detrazione: Math.round(oltre * PERCENTUALE / 100) };
  }

  /** Anni con almeno una spesa detraibile, più l'anno indicato; dal più recente. */
  function anni(movimenti, annoCorrente) {
    var visti = {};
    if (annoCorrente) visti[annoCorrente] = true;
    (movimenti || []).forEach(function (m) {
      if (m && !m.annullato && m.tipo === 'uscita' && tipo(m.detraibile)) visti[+m.data.slice(0, 4)] = true;
    });
    return Object.keys(visti).map(Number).sort(function (a, b) { return b - a; });
  }

  /**
   * Elenco annuale. conti: [{id, nome, tipo}]. Restituisce
   * { righe: [{ id, data, importo, tipo, conto, contanti }] per data crescente,
   *   perTipo: [{ id, nome, totale, numero, contanti }] (solo i tipi presenti, nell'ordine di TIPI),
   *   sanitarie: { totale, considerato, oltre, detrazione }, veterinarie: { ... }, contanti, totale }.
   * Contano solo le uscite non annullate con `detraibile` valido.
   */
  function elencoAnno(movimenti, conti, anno) {
    var perConto = {};
    (conti || []).forEach(function (c) { perConto[c.id] = c; });
    var pref = String(anno) + '-';
    var righe = (movimenti || []).filter(function (m) {
      return m && !m.annullato && m.tipo === 'uscita' && tipo(m.detraibile) && String(m.data).indexOf(pref) === 0;
    }).map(function (m) {
      return { id: m.id, data: m.data, importo: m.importo, tipo: m.detraibile, conto: m.conto, nota: m.nota || '', categoria: m.categoria,
        contanti: contantiDaAvvisare(m.detraibile, perConto[m.conto]) };
    }).sort(function (a, b) { return a.data < b.data ? -1 : a.data > b.data ? 1 : (a.id < b.id ? -1 : 1); });

    var somme = {};
    righe.forEach(function (r) {
      var s = somme[r.tipo] || (somme[r.tipo] = { totale: 0, numero: 0, contanti: 0 });
      s.totale += r.importo;
      s.numero++;
      if (r.contanti) s.contanti++;
    });
    var perTipo = TIPI.filter(function (t) { return somme[t.id]; }).map(function (t) {
      return { id: t.id, nome: t.nome, totale: somme[t.id].totale, numero: somme[t.id].numero, contanti: somme[t.id].contanti };
    });
    var totaleGruppo = function (g) {
      return perTipo.reduce(function (t, x) { return tipo(x.id).gruppo === g ? t + x.totale : t; }, 0);
    };
    var san = totaleGruppo('sanitarie'), vet = totaleGruppo('veterinarie');
    var sSan = stima(san), sVet = stima(vet, TETTO_VETERINARIE);
    return {
      anno: anno,
      righe: righe,
      perTipo: perTipo,
      sanitarie: { totale: san, considerato: sSan.considerato, oltre: sSan.oltre, detrazione: sSan.detrazione },
      veterinarie: { totale: vet, considerato: sVet.considerato, oltre: sVet.oltre, detrazione: sVet.detrazione },
      contanti: righe.filter(function (r) { return r.contanti; }).length,
      totale: san + vet
    };
  }

  var CalcoliDetrazioni = {
    FRANCHIGIA: FRANCHIGIA,
    TETTO_VETERINARIE: TETTO_VETERINARIE,
    PERCENTUALE: PERCENTUALE,
    TIPI: TIPI,
    tipo: tipo,
    categoriaAdatta: categoriaAdatta,
    serveTracciabile: serveTracciabile,
    contantiDaAvvisare: contantiDaAvvisare,
    stima: stima,
    anni: anni,
    elencoAnno: elencoAnno
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CalcoliDetrazioni;
  else radice.CalcoliDetrazioni = CalcoliDetrazioni;
})(typeof window !== 'undefined' ? window : this);
