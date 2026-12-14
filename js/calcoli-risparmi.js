/*
 * Calcoli della sezione Risparmi (F4): obiettivi, fondi (Allianz), patrimonio.
 * Puro JavaScript: nel browser window.CalcoliRisparmi, in Node require. Importi in centesimi interi.
 * Solo numeri: nessun consiglio di investimento. Dati descritti in sessioni/dati-risparmi.md.
 */
(function (radice) {
  'use strict';

  var MESI_VALORE_VECCHIO = 3;

  function attivi(voci) { return (voci || []).filter(function (v) { return v && !v.annullato; }); }

  // ---------- Raccolte (le registra risparmi.js con D.aggiungiRaccolta) ----------

  /** Definizioni delle raccolte proprie, con i controlli di Dati.controlli. */
  function definizioniRaccolte(k) {
    function nonNegativo(v, campo) {
      k.centesimi(v, campo);
      if (v < 0) throw Object.assign(new Error('«' + campo + '» non può essere negativo.'), { name: 'ErroreDati', campo: campo });
    }
    return {
      obiettivi: {
        ramo: 'personale',
        valida: function (v) {
          k.testo(v.nome, 'nome');
          k.centesimi(v.cifra, 'cifra', true);
          k.data(v.data, 'data', true);
          k.scelta(v.alimento, 'alimento', ['mano', 'conto']);
          if (v.alimento === 'conto') k.testo(v.conto, 'conto');
          else nonNegativo(v.messo, 'messo');
        }
      },
      fondi: {
        ramo: 'personale',
        valida: function (v) { k.testo(v.nome, 'nome'); }
      },
      'versamenti-fondo': {
        ramo: 'personale',
        valida: function (v) {
          k.testo(v.fondo, 'fondo');
          k.data(v.data, 'data');
          k.centesimi(v.importo, 'importo', true);
          k.testo(v.nota, 'nota', true);
        }
      },
      'valori-fondo': {
        ramo: 'personale',
        valida: function (v) {
          k.testo(v.fondo, 'fondo');
          k.data(v.data, 'data');
          nonNegativo(v.valore, 'valore');
        }
      }
    };
  }

  // ---------- Date ----------

  function parti(d) { return d.split('-').map(Number); }
  function due(n) { return (n < 10 ? '0' : '') + n; }

  /** "2026-11-30" + 3 mesi → "2027-02-28" (fine mese se il giorno non esiste). */
  function aggiungiMesi(data, n) {
    var p = parti(data);
    var m0 = p[1] - 1 + n;
    var a = p[0] + Math.floor(m0 / 12);
    var m = ((m0 % 12) + 12) % 12;
    var ultimo = new Date(Date.UTC(a, m + 1, 0)).getUTCDate();
    return a + '-' + due(m + 1) + '-' + due(Math.min(p[2], ultimo));
  }

  /** Mesi interi da oggi alla data (0 se la data è oggi, passata o a meno di un mese). */
  function mesiInteri(oggi, data) {
    if (!data || data <= oggi) return 0;
    var a = parti(oggi), b = parti(data);
    var n = (b[0] - a[0]) * 12 + (b[1] - a[1]);
    if (aggiungiMesi(oggi, n) > data) n--;
    return Math.max(0, n);
  }

  // ---------- Obiettivi ----------

  /**
   * Stato di un obiettivo. saldi: { idConto: centesimi } (Calcoli.saldi), conti: per sapere se il conto c'è ancora.
   * { messo, manca, percento (0-100, intero per difetto), raggiunto, mesi, alMese, entroLaData, scaduto, contoMancante }
   * alMese: quanto mettere da parte ogni mese per arrivarci in tempo (per eccesso al centesimo); null senza data.
   */
  function statoObiettivo(ob, saldi, conti, oggi) {
    var contoMancante = false;
    var messo;
    if (ob.alimento === 'conto') {
      var c = attivi(conti).filter(function (x) { return x.id === ob.conto; })[0];
      contoMancante = !c;
      messo = c && saldi && Number.isInteger(saldi[ob.conto]) ? saldi[ob.conto] : 0;
    } else {
      messo = Number.isInteger(ob.messo) ? ob.messo : 0;
    }
    var manca = Math.max(0, ob.cifra - messo);
    var percento = messo <= 0 ? 0 : Math.min(100, Math.floor(messo * 100 / ob.cifra));
    var r = { messo: messo, manca: manca, percento: percento, raggiunto: manca === 0, mesi: null, alMese: null, entroLaData: false, scaduto: false, contoMancante: contoMancante };
    if (ob.data && manca > 0) {
      if (ob.data < oggi) r.scaduto = true;
      else {
        r.mesi = mesiInteri(oggi, ob.data);
        if (r.mesi >= 1) r.alMese = Math.ceil(manca / r.mesi);
        else r.entroLaData = true; // meno di un mese: serve tutto quello che manca
      }
    }
    return r;
  }

  /** Conti collegati a più di un obiettivo attivo: { idConto: [nomi obiettivi] }. */
  function contiCondivisi(obiettivi) {
    var per = {};
    attivi(obiettivi).forEach(function (o) {
      if (o.alimento !== 'conto' || !o.conto) return;
      (per[o.conto] = per[o.conto] || []).push(o.nome);
    });
    Object.keys(per).forEach(function (k) { if (per[k].length < 2) delete per[k]; });
    return per;
  }

  // ---------- Fondi ----------

  function perData(a, b) {
    if (a.data !== b.data) return a.data < b.data ? -1 : 1;
    if ((a.creato || 0) !== (b.creato || 0)) return (a.creato || 0) - (b.creato || 0);
    return a.id < b.id ? -1 : 1;
  }

  /**
   * Stato di un fondo dai suoi versamenti e valori (anche di altri fondi: filtra per id).
   * { versato, ultimo (voce valore o null), versatoDopo (versamenti dopo la data dell'ultimo valore),
   *   valore (ultimo valore + versatoDopo; senza valori = versato), senzaValore,
   *   differenza (valore − versato), decimiPercento (differenza su versato, in decimi di punto; null se versato 0),
   *   vecchio (ultimo valore di oltre 3 mesi fa) }
   */
  function statoFondo(idFondo, versamenti, valori, oggi) {
    var vers = attivi(versamenti).filter(function (v) { return v.fondo === idFondo; });
    var val = attivi(valori).filter(function (v) { return v.fondo === idFondo; }).sort(perData);
    var versato = vers.reduce(function (t, v) { return t + v.importo; }, 0);
    var ultimo = val.length ? val[val.length - 1] : null;
    var versatoDopo = ultimo ? vers.reduce(function (t, v) { return v.data > ultimo.data ? t + v.importo : t; }, 0) : 0;
    var valore = ultimo ? ultimo.valore + versatoDopo : versato;
    var differenza = valore - versato;
    return {
      versato: versato,
      ultimo: ultimo,
      versatoDopo: versatoDopo,
      valore: valore,
      senzaValore: !ultimo,
      differenza: differenza,
      decimiPercento: versato > 0 ? Math.round(differenza * 1000 / versato) : null,
      vecchio: !!ultimo && aggiungiMesi(ultimo.data, MESI_VALORE_VECCHIO) < oggi
    };
  }

  /** 100 → "+10,0%", -25 → "−2,5%", 0 → "0,0%". */
  function scriviPercento(decimi) {
    if (decimi == null) return '—';
    var a = Math.abs(decimi);
    var s = Math.floor(a / 10) + ',' + (a % 10) + '%';
    return decimi > 0 ? '+' + s : decimi < 0 ? '−' + s : s;
  }

  // ---------- Patrimonio ----------

  /**
   * Patrimonio = saldi di tutti i conti attivi (compresi quelli daParte) + valore dei fondi attivi
   * − quanto resta da pagare delle rate. `rate` = CalcoliScadenze.rate(ricorrenze, movimenti), facoltativo.
   * { conti, investimenti, rate, totale, righeConti: [{id, nome, saldo, daParte}], righeFondi: [{id, nome, valore}],
   *   righeRate: [{id, nome, residuo, mancanti}] (solo rate con residuo) }
   */
  function patrimonio(conti, saldi, fondi, versamenti, valori, oggi, rate) {
    var righeConti = attivi(conti).slice().sort(function (a, b) { return (a.ordine || 0) - (b.ordine || 0); }).map(function (c) {
      return { id: c.id, nome: c.nome, saldo: (saldi && saldi[c.id]) || 0, daParte: !!c.daParte };
    });
    var righeFondi = attivi(fondi).slice().sort(function (a, b) { return (a.ordine || 0) - (b.ordine || 0); }).map(function (f) {
      var s = statoFondo(f.id, versamenti, valori, oggi);
      return { id: f.id, nome: f.nome, valore: s.valore, senzaValore: s.senzaValore };
    });
    var tc = righeConti.reduce(function (t, r) { return t + r.saldo; }, 0);
    var ti = righeFondi.reduce(function (t, r) { return t + r.valore; }, 0);
    var righeRate = (rate || []).filter(function (x) {
      return x && x.ricorrenza && x.stato && Number.isInteger(x.stato.residuo) && x.stato.residuo > 0;
    }).map(function (x) {
      return { id: x.ricorrenza.id, nome: x.ricorrenza.nome, residuo: x.stato.residuo, mancanti: x.stato.mancanti };
    });
    var tr = righeRate.reduce(function (t, r) { return t + r.residuo; }, 0);
    return { conti: tc, investimenti: ti, rate: tr, totale: tc + ti - tr, righeConti: righeConti, righeFondi: righeFondi, righeRate: righeRate };
  }

  // ---------- Storia leggibile ----------

  var ETICHETTE = { nome: 'nome', cifra: 'cifra', data: 'data', alimento: 'come', conto: 'conto', messo: 'messi', importo: 'importo', valore: 'valore', nota: 'nota', annullato: 'annullato' };
  var IMPORTI = ['cifra', 'messo', 'importo', 'valore'];

  function scriviCent(c) {
    var neg = c < 0, a = Math.abs(c);
    return (neg ? '-' : '') + String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + due(a % 100) + ' €';
  }

  function leggibile(campo, v, nomiConti) {
    if (v == null || v === '') return campo === 'data' ? 'senza data' : '—';
    if (IMPORTI.indexOf(campo) !== -1 && Number.isInteger(v)) return scriviCent(v);
    if (campo === 'data' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v.split('-').reverse().join('/');
    if (campo === 'conto') return (nomiConti && nomiConti[v]) || 'conto sconosciuto';
    if (campo === 'alimento') return v === 'conto' ? 'saldo di un conto' : 'a mano';
    return String(v);
  }

  /** Storia dalla più recente: [{ quando, cosa, cambi: ["messi 100,00 € → 150,00 €"] }]. */
  function storiaLeggibile(voce, nomiConti) {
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
          cambi.push((ETICHETTE[k] || k) + ' ' + leggibile(k, s.prima[k], nomiConti) + ' → ' + leggibile(k, dopo, nomiConti));
        });
      }
      return { quando: s.quando, cosa: s.cosa, cambi: cambi };
    });
    righe.reverse();
    righe.push({ quando: voce.creato, cosa: 'creato', cambi: [] });
    return righe;
  }

  var CalcoliRisparmi = {
    MESI_VALORE_VECCHIO: MESI_VALORE_VECCHIO,
    definizioniRaccolte: definizioniRaccolte,
    aggiungiMesi: aggiungiMesi,
    mesiInteri: mesiInteri,
    statoObiettivo: statoObiettivo,
    contiCondivisi: contiCondivisi,
    statoFondo: statoFondo,
    scriviPercento: scriviPercento,
    patrimonio: patrimonio,
    storiaLeggibile: storiaLeggibile
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CalcoliRisparmi;
  else radice.CalcoliRisparmi = CalcoliRisparmi;
})(typeof window !== 'undefined' ? window : this);
