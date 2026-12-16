/*
 * Calcoli della sezione Coppia (F5): quote, saldo «chi deve a chi», elenco per mese, storia leggibile.
 * Puro JavaScript, senza DOM né Firebase: nel browser window.CalcoliCoppia, in Node require.
 * Importi sempre in centesimi interi. Persone: 'a' (chi ha creato lo spazio) e 'b' (l'altra persona).
 * Dati descritti in sessioni/dati-coppia.md.
 */
(function (radice) {
  'use strict';

  function attivi(voci) { return (voci || []).filter(function (v) { return v && !v.annullato; }); }
  function altro(p) { return p === 'a' ? 'b' : 'a'; }
  function intero(n) { return Number.isInteger(n) && n >= 0; }

  /**
   * Quota di a (centesimi) per una divisione.
   * divisione: 'meta' | 'tuttaA' | 'tuttaB' | 'altro' (con quotaScritta = quota di a).
   * A metà con un centesimo dispari, il centesimo in più resta a chi ha pagato:
   * 10,01 € pagati da a → a 5,01, b 5,00 (b deve 5,00). La somma delle quote è sempre l'importo.
   */
  function quotaA(importo, divisione, pagatoDa, quotaScritta) {
    if (!intero(importo)) throw new Error('Importo non valido.');
    if (divisione === 'meta') {
      var piccola = Math.floor(importo / 2);
      return pagatoDa === 'a' ? importo - piccola : piccola;
    }
    if (divisione === 'tuttaA') return importo;
    if (divisione === 'tuttaB') return 0;
    if (divisione === 'altro') {
      if (!intero(quotaScritta) || quotaScritta > importo) throw new Error('La quota deve stare tra zero e l\'importo.');
      return quotaScritta;
    }
    throw new Error('Divisione sconosciuta.');
  }

  /** Riconosce la divisione di una spesa salvata (anche senza il campo `divisione`). */
  function divisione(spesa) {
    if (spesa.divisione === 'meta' || spesa.divisione === 'tuttaA' || spesa.divisione === 'tuttaB' || spesa.divisione === 'altro') return spesa.divisione;
    if (spesa.quotaA === spesa.importo) return 'tuttaA';
    if (spesa.quotaA === 0) return 'tuttaB';
    if (spesa.quotaA === quotaA(spesa.importo, 'meta', spesa.pagatoDa)) return 'meta';
    return 'altro';
  }

  /** Quanto una spesa fa dovere a chi: { da, a, importo } (importo 0 se chi ha pagato aveva tutta la quota). */
  function debitoDiSpesa(s) {
    var quotaB = s.importo - s.quotaA;
    return s.pagatoDa === 'a' ? { da: 'b', a: 'a', importo: quotaB } : { da: 'a', a: 'b', importo: s.quotaA };
  }

  /**
   * Saldo: { deve: 'a'|'b'|null, a: 'b'|'a'|null, importo }.
   * Ogni spesa non annullata fa dovere a chi non ha pagato la sua quota; ogni pareggio non annullato
   * da X a Y riduce quanto X deve a Y (e, se è più alto, lo rovescia).
   */
  function saldo(spese, pareggi) {
    var bDeveAdA = 0; // positivo: b deve ad a; negativo: a deve a b
    attivi(spese).forEach(function (s) {
      var d = debitoDiSpesa(s);
      bDeveAdA += d.da === 'b' ? d.importo : -d.importo;
    });
    attivi(pareggi).forEach(function (p) {
      bDeveAdA += p.da === 'b' ? -p.importo : p.importo;
    });
    if (bDeveAdA === 0) return { deve: null, a: null, importo: 0 };
    return bDeveAdA > 0 ? { deve: 'b', a: 'a', importo: bDeveAdA } : { deve: 'a', a: 'b', importo: -bDeveAdA };
  }

  /**
   * Testata «a turni»: { tocca: 'a'|'b'|null (chi è in debito), saldo, pagatoA, pagatoB, differenza, datoA, datoB }.
   * pagato = spese non annullate pagate da ciascuno, dall'inizio; dato = pareggi dati all'altra persona.
   */
  function turno(spese, pareggi) {
    var r = { pagatoA: 0, pagatoB: 0, datoA: 0, datoB: 0 };
    attivi(spese).forEach(function (s) { r[s.pagatoDa === 'a' ? 'pagatoA' : 'pagatoB'] += s.importo; });
    attivi(pareggi).forEach(function (p) { r[p.da === 'a' ? 'datoA' : 'datoB'] += p.importo; });
    r.saldo = saldo(spese, pareggi);
    r.tocca = r.saldo.deve;
    r.differenza = Math.abs(r.pagatoA - r.pagatoB);
    return r;
  }

  /** "2026-12" → "Dicembre 2026". */
  var MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
  function meseLeggibile(mese) {
    var p = mese.split('-');
    return MESI[+p[1] - 1] + ' ' + p[0];
  }

  /**
   * Elenco per mese, dal più recente: [{ mese: "2026-12", voci: [{ tipo: 'spesa'|'pareggio', voce }],
   * totale (spese non annullate), pagatoA, pagatoB, quotaA, quotaB }]. Dentro il mese: data decrescente, poi creazione.
   * Le voci annullate compaiono solo se `ancheAnnullate`.
   */
  function perMese(spese, pareggi, ancheAnnullate) {
    var tutte = [];
    (spese || []).forEach(function (v) { if (v && (ancheAnnullate || !v.annullato)) tutte.push({ tipo: 'spesa', voce: v }); });
    (pareggi || []).forEach(function (v) { if (v && (ancheAnnullate || !v.annullato)) tutte.push({ tipo: 'pareggio', voce: v }); });
    tutte.sort(function (x, y) {
      if (x.voce.data !== y.voce.data) return x.voce.data < y.voce.data ? 1 : -1;
      return (y.voce.creato || 0) - (x.voce.creato || 0);
    });
    var gruppi = [];
    var ultimo = null;
    tutte.forEach(function (r) {
      var mese = r.voce.data.slice(0, 7);
      if (!ultimo || ultimo.mese !== mese) {
        ultimo = { mese: mese, voci: [], totale: 0, pagatoA: 0, pagatoB: 0, quotaA: 0, quotaB: 0 };
        gruppi.push(ultimo);
      }
      ultimo.voci.push(r);
      if (r.tipo === 'spesa' && !r.voce.annullato) {
        var s = r.voce;
        ultimo.totale += s.importo;
        if (s.pagatoDa === 'a') ultimo.pagatoA += s.importo; else ultimo.pagatoB += s.importo;
        ultimo.quotaA += s.quotaA;
        ultimo.quotaB += s.importo - s.quotaA;
      }
    });
    return gruppi;
  }

  /** Centesimi → "1.200,50" (senza dipendere da dati.js). */
  function inTesto(c) {
    var neg = c < 0;
    c = Math.abs(c);
    var e = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    var cc = c % 100;
    return (neg ? '-' : '') + e + ',' + (cc < 10 ? '0' : '') + cc;
  }

  /** Breve descrizione della divisione: "metà", "solo per Davide", "Davide 10,00 / Giulia 30,00". */
  function testoDivisione(s, nomi) {
    nomi = nomi || { a: 'A', b: 'B' };
    var d = divisione(s);
    if (d === 'meta') return 'metà';
    if (d === 'tuttaA') return 'solo per ' + nomi.a;
    if (d === 'tuttaB') return 'solo per ' + nomi.b;
    return nomi.a + ' ' + inTesto(s.quotaA) + ' / ' + nomi.b + ' ' + inTesto(s.importo - s.quotaA);
  }

  var ETICHETTE = { data: 'data', importo: 'importo', descrizione: 'descrizione', pagatoDa: 'pagato da', quotaA: 'quota', divisione: 'divisione', da: 'da', a: 'a', movimento: 'movimento', categoria: 'categoria' };
  var DIVISIONI = { meta: 'metà', tuttaA: 'solo per a', tuttaB: 'solo per b', altro: 'altra quota' };

  function valoreLeggibile(campo, v, nomi) {
    if (v == null || v === '') return '—';
    if ((campo === 'importo') && Number.isInteger(v)) return inTesto(v) + ' €';
    if (campo === 'quotaA' && Number.isInteger(v)) return ((nomi && nomi.a) || 'a') + ' ' + inTesto(v) + ' €';
    if ((campo === 'pagatoDa' || campo === 'da' || campo === 'a') && nomi && nomi[v]) return nomi[v];
    if (campo === 'divisione') return (DIVISIONI[v] || String(v)).replace(/ per a$/, ' per ' + ((nomi && nomi.a) || 'a')).replace(/ per b$/, ' per ' + ((nomi && nomi.b) || 'b'));
    if (campo === 'data' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v.split('-').reverse().join('/');
    if (campo === 'movimento') return 'collegato';
    if (campo === 'categoria') return (nomi && nomi.categorie && nomi.categorie[v]) || 'categoria sconosciuta';
    return String(v);
  }

  /** Storia leggibile, dalla più recente, come Calcoli.descriviStoria: [{ quando, cosa, cambi }]. */
  function descriviStoria(voce, nomi) {
    var storia = voce.storia || [];
    var righe = storia.map(function (s, i) {
      var cambi = [];
      if (s.cosa === 'modifica' || s.cosa === 'ripristino-copia') {
        Object.keys(s.prima || {}).forEach(function (k) {
          if (k === 'annullato' && s.cosa === 'ripristino-copia') return;
          if (k === 'movimento') return; // dettaglio tecnico: il collegamento si vede nel dettaglio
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

  var CalcoliCoppia = {
    altro: altro,
    quotaA: quotaA,
    divisione: divisione,
    debitoDiSpesa: debitoDiSpesa,
    saldo: saldo,
    turno: turno,
    perMese: perMese,
    meseLeggibile: meseLeggibile,
    testoDivisione: testoDivisione,
    valoreLeggibile: valoreLeggibile,
    descriviStoria: descriviStoria
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CalcoliCoppia;
  else radice.CalcoliCoppia = CalcoliCoppia;
})(typeof window !== 'undefined' ? window : this);
