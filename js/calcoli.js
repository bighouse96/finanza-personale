/*
 * Calcoli di Finanza personale: saldi, disponibile, totali, elenco per giorno, ricerca, storia.
 * Puro JavaScript, senza DOM né Firebase: funziona nel browser (window.Calcoli) e in Node (require).
 * Importi sempre in centesimi interi. Il saldo di un conto non si salva mai: si calcola qui.
 */
(function (radice) {
  'use strict';

  function attivi(voci) { return (voci || []).filter(function (v) { return v && !v.annullato; }); }

  /** Data locale "AAAA-MM-GG" (di oggi se non indicata). */
  function dataLocale(d) {
    d = d || new Date();
    var m = d.getMonth() + 1, g = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (g < 10 ? '0' : '') + g;
  }

  /** "2026-12-13" spostata di n giorni. */
  function spostaData(data, n) {
    var p = data.split('-');
    return dataLocale(new Date(+p[0], +p[1] - 1, +p[2] + n));
  }

  /**
   * Saldi di tutti i conti: { idConto: centesimi }.
   * saldo = saldoIniziale + entrate − uscite ± giroconti, contando solo i movimenti non annullati
   * con data uguale o successiva alla data del saldo iniziale (quelli prima sono già nel saldo iniziale).
   * Un movimento su un conto sconosciuto o annullato non cambia nessun saldo.
   */
  function saldi(conti, movimenti) {
    var r = {}, dal = {};
    attivi(conti).forEach(function (c) { r[c.id] = c.saldoIniziale; dal[c.id] = c.dataSaldoIniziale || ''; });
    function applica(idConto, delta, data) {
      if (!(idConto in r) || data < dal[idConto]) return;
      r[idConto] += delta;
    }
    attivi(movimenti).forEach(function (m) {
      if (m.tipo === 'uscita') applica(m.conto, -m.importo, m.data);
      else if (m.tipo === 'entrata') applica(m.conto, m.importo, m.data);
      else if (m.tipo === 'giroconto') {
        applica(m.conto, -m.importo, m.data);
        applica(m.contoA, m.importo, m.data);
      }
    });
    return r;
  }

  /** Somma dei saldi dei conti attivi senza `daParte`. */
  function disponibile(conti, s) {
    return attivi(conti).reduce(function (t, c) { return c.daParte ? t : t + (s[c.id] || 0); }, 0);
  }

  /** Somma dei saldi dei conti `daParte`. */
  function messoDaParte(conti, s) {
    return attivi(conti).reduce(function (t, c) { return c.daParte ? t + (s[c.id] || 0) : t; }, 0);
  }

  /**
   * Entrate e uscite (i giroconti non contano) tra due date comprese.
   * da/a facoltative. Restituisce { entrate, uscite, netto }.
   */
  function totali(movimenti, da, a) {
    var e = 0, u = 0;
    attivi(movimenti).forEach(function (m) {
      if (da && m.data < da) return;
      if (a && m.data > a) return;
      if (m.tipo === 'entrata') e += m.importo;
      else if (m.tipo === 'uscita') u += m.importo;
    });
    return { entrate: e, uscite: u, netto: e - u };
  }

  /** Ordine dell'elenco: data più recente prima, a parità l'ultimo creato prima. Fisso, non cambia toccando. */
  function confronta(a, b) {
    if (a.data !== b.data) return a.data < b.data ? 1 : -1;
    if (a.creato !== b.creato) return b.creato - a.creato;
    return a.id < b.id ? -1 : 1;
  }

  /**
   * Movimenti raggruppati per giorno: [{ data, movimenti, entrate, uscite }].
   * I totali del giorno non contano annullati e giroconti.
   */
  function perGiorno(movimenti) {
    var ordinati = (movimenti || []).slice().sort(confronta);
    var gruppi = [], ultimo = null;
    ordinati.forEach(function (m) {
      if (!ultimo || ultimo.data !== m.data) {
        ultimo = { data: m.data, movimenti: [], entrate: 0, uscite: 0 };
        gruppi.push(ultimo);
      }
      ultimo.movimenti.push(m);
      if (!m.annullato) {
        if (m.tipo === 'entrata') ultimo.entrate += m.importo;
        else if (m.tipo === 'uscita') ultimo.uscite += m.importo;
      }
    });
    return gruppi;
  }

  function normalizza(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  }

  function centesimiInTesto(c) {
    var euro = Math.floor(c / 100), cent = c % 100;
    var s = String(euro).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return s + ',' + (cent < 10 ? '0' : '') + cent;
  }

  /**
   * Ricerca: ogni parola deve comparire in nota, categoria, conto, tramite o importo ("12,50", "1.200").
   * nomi: { conti: {id: nome}, categorie: {id: nome} }.
   */
  function cerca(movimenti, testo, nomi) {
    var parole = normalizza(testo).split(/\s+/).filter(Boolean);
    if (!parole.length) return (movimenti || []).slice();
    nomi = nomi || {};
    var nc = nomi.conti || {}, nk = nomi.categorie || {};
    return (movimenti || []).filter(function (m) {
      var imp = centesimiInTesto(m.importo);
      var campi = normalizza([
        m.nota, nk[m.categoria], nc[m.conto], m.contoA ? nc[m.contoA] : '', m.tramite,
        imp, imp.replace(/\./g, ''), m.data.split('-').reverse().join('/')
      ].join(' | '));
      return parole.every(function (p) { return campi.indexOf(p) !== -1; });
    });
  }

  /**
   * Conto da proporre per un tipo di movimento: quello dell'ultimo movimento dello stesso tipo
   * (il più recente creato, non annullato), altrimenti il primo conto per ordine che non sia da parte.
   */
  function contoProposto(movimenti, conti, tipo) {
    var vivi = attivi(conti);
    var ids = vivi.map(function (c) { return c.id; });
    var ultimo = null;
    attivi(movimenti).forEach(function (m) {
      if (m.tipo === tipo && ids.indexOf(m.conto) !== -1 && (!ultimo || m.creato > ultimo.creato)) ultimo = m;
    });
    if (ultimo) return ultimo.conto;
    var primi = vivi.filter(function (c) { return !c.daParte; }).sort(function (a, b) { return (a.ordine || 0) - (b.ordine || 0); });
    return primi.length ? primi[0].id : null;
  }

  /**
   * Avviso (non blocca) per un importo lontano dal solito: oltre 2.000 € se ci sono meno di 10 uscite,
   * altrimenti oltre 20 volte la mediana delle uscite (e comunque oltre 200 €).
   */
  function importoInsolito(importo, movimenti) {
    var u = attivi(movimenti).filter(function (m) { return m.tipo === 'uscita'; }).map(function (m) { return m.importo; }).sort(function (a, b) { return a - b; });
    if (u.length < 10) return importo > 200000;
    var mediana = u[Math.floor(u.length / 2)];
    return importo > 20000 && importo > mediana * 20;
  }

  var ETICHETTE = { data: 'data', importo: 'importo', tipo: 'tipo', conto: 'conto', contoA: 'verso', categoria: 'categoria', nota: 'nota', tramite: 'tramite', detraibile: 'detraibile 730' };
  var TIPI_DETRAIBILI = { farmaci: 'farmaci', dispositivi: 'dispositivi medici', ssn: 'visita SSN', private: 'visita privata', veterinarie: 'veterinario' };
  var DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

  function valoreLeggibile(campo, v, nomi) {
    if (v == null || v === '') return '—';
    if (Array.isArray(v)) return v.length ? v.map(function (x) { return valoreLeggibile(campo, x, nomi); }).join(', ') : '—';
    if (campo === 'importo' && Number.isInteger(v)) return centesimiInTesto(v) + ' €';
    if ((campo === 'conto' || campo === 'contoA') && nomi && nomi.conti && nomi.conti[v]) return nomi.conti[v];
    if (campo === 'categoria' && nomi && nomi.categorie && nomi.categorie[v]) return nomi.categorie[v];
    if (typeof v === 'string' && DATA_ISO.test(v)) return v.split('-').reverse().join('/');
    if (campo === 'tramite' && v === 'paypal') return 'PayPal';
    if (campo === 'detraibile' && TIPI_DETRAIBILI[v]) return TIPI_DETRAIBILI[v];
    return String(v);
  }

  /**
   * Storia leggibile, dalla più recente: [{ quando, cosa, cambi: ["importo 12,50 € → 15,00 €"] }].
   * Il valore "dopo" di ogni cambio è il "prima" del cambio successivo sullo stesso campo, o il valore attuale.
   */
  function descriviStoria(voce, nomi) {
    var storia = voce.storia || [];
    var righe = storia.map(function (s, i) {
      var cambi = [];
      if (s.cosa === 'modifica' || s.cosa === 'ripristino-copia') {
        Object.keys(s.prima || {}).forEach(function (k) {
          if (k === 'annullato' && s.cosa === 'ripristino-copia') return;
          var dopo = voce[k];
          for (var j = i + 1; j < storia.length; j++) {
            if (storia[j].prima && k in storia[j].prima) { dopo = storia[j].prima[k]; break; }
          }
          cambi.push((ETICHETTE[k] || k) + ' ' + valoreLeggibile(k, s.prima[k], nomi) + ' → ' + valoreLeggibile(k, dopo, nomi));
        });
      }
      return { quando: s.quando, cosa: s.cosa, cambi: cambi };
    });
    righe.reverse();
    righe.push({ quando: voce.creato, cosa: 'creato', cambi: [] });
    return righe;
  }

  var Calcoli = {
    dataLocale: dataLocale,
    spostaData: spostaData,
    saldi: saldi,
    disponibile: disponibile,
    messoDaParte: messoDaParte,
    totali: totali,
    perGiorno: perGiorno,
    cerca: cerca,
    contoProposto: contoProposto,
    importoInsolito: importoInsolito,
    descriviStoria: descriviStoria,
    valoreLeggibile: valoreLeggibile
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Calcoli;
  else radice.Calcoli = Calcoli;
})(typeof window !== 'undefined' ? window : this);
