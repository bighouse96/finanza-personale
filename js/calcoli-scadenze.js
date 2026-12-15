/*
 * Calcoli della sezione Scadenze (F2): date delle ricorrenze, «da segnare», in arrivo,
 * costo degli abbonamenti, rate pagate e residuo. Dati descritti in sessioni/dati-scadenze.md.
 * Puro JavaScript, senza DOM né Firebase: nel browser window.CalcoliScadenze, in Node require.
 * Date sempre "AAAA-MM-GG", importi in centesimi interi.
 */
(function (radice) {
  'use strict';

  var MAX_PASSI = 5000; // limite di sicurezza per le ricorrenze giornaliere di lunga data
  var PREAVVISO = 3;

  function attive(voci) { return (voci || []).filter(function (v) { return v && !v.annullato; }); }
  function due(n) { return (n < 10 ? '0' : '') + n; }
  function scrivi(a, m, g) { return a + '-' + due(m) + '-' + due(g); }
  function parti(data) { var p = data.split('-'); return [+p[0], +p[1], +p[2]]; }
  function giorniDelMese(a, m) { return new Date(Date.UTC(a, m, 0)).getUTCDate(); }

  /** Data locale di oggi "AAAA-MM-GG". */
  function oggi(d) {
    d = d || new Date();
    return scrivi(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  /** Data spostata di n giorni. */
  function piuGiorni(data, n) {
    var p = parti(data);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
    return scrivi(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }

  /** Giorni da a fino a b (negativo se b è prima). */
  function giorniTra(a, b) {
    var x = parti(a), y = parti(b);
    return Math.round((Date.UTC(y[0], y[1] - 1, y[2]) - Date.UTC(x[0], x[1] - 1, x[2])) / 86400000);
  }

  /**
   * Data spostata di n mesi tenendo il giorno di partenza: il 31 diventa l'ultimo del mese
   * (28/29 feb, 30 apr) e il mese dopo torna 31. Il 29 febbraio negli anni non bisestili è il 28.
   */
  function piuMesi(data, n) {
    var p = parti(data);
    var t = p[0] * 12 + (p[1] - 1) + n;
    var a = Math.floor(t / 12), m = t - a * 12 + 1;
    return scrivi(a, m, Math.min(p[2], giorniDelMese(a, m)));
  }

  /** Inizio dello schema: `inizio`, oppure `prossima` per le ricorrenze senza `inizio`. */
  function partenza(r) { return r.inizio || r.prossima; }

  /** La k-esima data (da 0) a partire dall'inizio. */
  function dataNumero(r, k) {
    var base = partenza(r), ogni = r.ogni || 1;
    if (r.unita === 'giorno') return piuGiorni(base, k * ogni);
    if (r.unita === 'settimana') return piuGiorni(base, 7 * k * ogni);
    if (r.unita === 'anno') return piuMesi(base, 12 * k * ogni);
    return piuMesi(base, k * ogni);
  }

  function genere(r) {
    if (r.genere) return r.genere;
    return r.tipo === 'entrata' ? 'entrata' : 'spesa';
  }

  /** Movimenti non annullati segnati da questa ricorrenza. */
  function segnati(r, movimenti) {
    return attive(movimenti).filter(function (m) { return m.ricorrenza === r.id; });
  }

  /**
   * Quante date ha in tutto lo schema dall'inizio (Infinity se nessun limite di numero).
   * Per una rata: rate totali − rate già pagate prima dell'app − rate segnate con scadenza prima dell'inizio
   * (succede quando lo schema si cambia a metà).
   */
  function quanteDate(r, movimenti) {
    if (genere(r) !== 'rata' || !Number.isInteger(r.rateTotali)) return Infinity;
    var base = partenza(r);
    var prima = segnati(r, movimenti).filter(function (m) { return (m.scadenza || m.data) < base; }).length;
    return Math.max(0, r.rateTotali - (r.ratePrima || 0) - prima);
  }

  /**
   * Date dello schema fino ad `al` compreso (e fino a `fine`, e fino al numero di rate).
   * [{ data, numero }] dove numero parte da 1 (per le rate: numero della rata).
   */
  function date(r, al, movimenti) {
    var max = quanteDate(r, movimenti);
    var offset = 0;
    if (genere(r) === 'rata') {
      var base = partenza(r);
      offset = (r.ratePrima || 0) + segnati(r, movimenti).filter(function (m) { return (m.scadenza || m.data) < base; }).length;
    }
    var r2 = [];
    for (var k = 0; k < max && k < MAX_PASSI; k++) {
      var d = dataNumero(r, k);
      if (d > al || (r.fine && d > r.fine)) break;
      r2.push({ data: d, numero: offset + k + 1 });
    }
    return r2;
  }

  function coperte(r, movimenti) {
    var c = {};
    segnati(r, movimenti).forEach(function (m) { c[m.scadenza || m.data] = m; });
    (r.saltate || []).forEach(function (d) { c[d] = c[d] || 'saltata'; });
    return c;
  }

  /** Prima data non ancora segnata né saltata (anche nel passato), oppure null se lo schema è finito. */
  function prossimaAperta(r, movimenti) {
    var max = quanteDate(r, movimenti);
    var c = coperte(r, movimenti);
    for (var k = 0; k < max && k < MAX_PASSI; k++) {
      var d = dataNumero(r, k);
      if (r.fine && d > r.fine) return null;
      if (!c[d]) return d;
    }
    return null;
  }

  /** Date da segnare: arrivate (≤ oggi), senza movimento e non saltate. [{ data, numero }]. */
  function daSegnare(r, movimenti, giorno) {
    if (r.annullato) return [];
    var c = coperte(r, movimenti);
    return date(r, giorno, movimenti).filter(function (x) { return !c[x.data]; });
  }

  /** Prossima data futura (> oggi) non ancora segnata, oppure null. { data, numero, tra } */
  function prossimaFutura(r, movimenti, giorno) {
    var c = coperte(r, movimenti);
    var max = quanteDate(r, movimenti);
    var offset = genere(r) === 'rata' ? (r.rateTotali || 0) - max : 0;
    for (var k = 0; k < max && k < MAX_PASSI; k++) {
      var d = dataNumero(r, k);
      if (r.fine && d > r.fine) return null;
      if (d > giorno && !c[d]) return { data: d, numero: offset + k + 1, tra: giorniTra(giorno, d) };
    }
    return null;
  }

  /**
   * Tutte le date da segnare di tutte le ricorrenze attive, dalla più vecchia.
   * [{ ricorrenza, data, numero }]
   */
  function elencoDaSegnare(ricorrenze, movimenti, giorno) {
    var r = [];
    attive(ricorrenze).forEach(function (ric) {
      daSegnare(ric, movimenti, giorno).forEach(function (x) { r.push({ ricorrenza: ric, data: x.data, numero: x.numero }); });
    });
    return r.sort(function (a, b) { return a.data < b.data ? -1 : a.data > b.data ? 1 : (a.ricorrenza.nome < b.ricorrenza.nome ? -1 : 1); });
  }

  /**
   * In arrivo: la prossima data futura di ogni ricorrenza attiva, in ordine di data.
   * Con `entro` (giorni) solo quelle fino a oggi + entro. [{ ricorrenza, data, numero, tra, inPreavviso }]
   */
  function inArrivo(ricorrenze, movimenti, giorno, entro) {
    var r = [];
    attive(ricorrenze).forEach(function (ric) {
      var p = prossimaFutura(ric, movimenti, giorno);
      if (!p) return;
      if (entro != null && p.tra > entro) return;
      r.push({ ricorrenza: ric, data: p.data, numero: p.numero, tra: p.tra, inPreavviso: p.tra <= preavviso(ric) });
    });
    return r.sort(function (a, b) { return a.data < b.data ? -1 : a.data > b.data ? 1 : (a.ricorrenza.nome < b.ricorrenza.nome ? -1 : 1); });
  }

  /**
   * Il saldo di una prepagata copre le uscite in arrivo? Parte da `saldo` (Calcoli.saldi) e toglie in ordine di data
   * le uscite aperte dello stesso conto fino a giorno + giorni; quelle arrivate e non segnate contano da oggi.
   * Le entrate ricorrenti contano solo se future, e dopo le uscite dello stesso giorno.
   * null se basta, altrimenti { data, tra, manca, voce, scadenza, fino, mancaFino }:
   * data = primo giorno scoperto (mai prima di oggi), manca = quanto serve per coprire tutto quel giorno,
   * voce = prima ricorrenza che non ci sta, scadenza = la sua data vera (non cambia col passare dei giorni),
   * mancaFino = quanto serve per non restare mai scoperti fino a `fino`.
   */
  function scoperto(idConto, saldo, ricorrenze, movimenti, giorno, giorni) {
    var fino = piuGiorni(giorno, giorni == null ? 30 : giorni);
    var eventi = [];
    attive(ricorrenze).forEach(function (r) {
      if (r.conto !== idConto) return;
      var entrata = r.tipo === 'entrata';
      daSegnare(r, movimenti, fino).forEach(function (x) {
        if (entrata && x.data <= giorno) return;
        eventi.push({ ricorrenza: r, entrata: entrata, scadenza: x.data, data: x.data < giorno ? giorno : x.data });
      });
    });
    eventi.sort(function (a, b) {
      if (a.data !== b.data) return a.data < b.data ? -1 : 1;
      if (a.entrata !== b.entrata) return a.entrata ? 1 : -1;
      if (a.scadenza !== b.scadenza) return a.scadenza < b.scadenza ? -1 : 1;
      return a.ricorrenza.nome < b.ricorrenza.nome ? -1 : 1;
    });
    var resto = saldo, primo = null, manca = 0, mancaFino = 0;
    eventi.forEach(function (e) {
      resto += e.entrata ? e.ricorrenza.importo : -e.ricorrenza.importo;
      if (e.entrata || resto >= 0) return;
      if (!primo) primo = e;
      if (e.data === primo.data) manca = -resto;
      mancaFino = Math.max(mancaFino, -resto);
    });
    if (!primo) return null;
    return { data: primo.data, tra: giorniTra(giorno, primo.data), manca: manca, voce: primo.ricorrenza,
      scadenza: primo.scadenza, fino: fino, mancaFino: mancaFino };
  }

  /** Conti di tipo prepagata che restano scoperti: [{ conto, saldo, ...scoperto }]. `saldi` viene da Calcoli.saldi. */
  function prepagateScoperte(conti, saldi, ricorrenze, movimenti, giorno, giorni) {
    var r = [];
    attive(conti).forEach(function (c) {
      if (c.tipo !== 'prepagata' || !Number.isInteger(saldi[c.id])) return;
      var x = scoperto(c.id, saldi[c.id], ricorrenze, movimenti, giorno, giorni);
      if (!x) return;
      x.conto = c;
      x.saldo = saldi[c.id];
      r.push(x);
    });
    return r.sort(function (a, b) { return a.data < b.data ? -1 : a.data > b.data ? 1 : 0; });
  }

  function preavviso(r) { return Number.isInteger(r.preavviso) ? r.preavviso : PREAVVISO; }

  /** Giorno dell'avviso per F8: prossima − preavviso. */
  function dataAvviso(r) { return r.prossima ? piuGiorni(r.prossima, -preavviso(r)) : null; }

  /** Volte in un anno. */
  function volteAnno(r) {
    var ogni = r.ogni || 1;
    if (r.unita === 'giorno') return 365 / ogni;
    if (r.unita === 'settimana') return 52 / ogni;
    if (r.unita === 'anno') return 1 / ogni;
    return 12 / ogni;
  }

  /** Costo di un anno e di un mese, in centesimi interi: { annuo, mensile }. */
  function costo(r) {
    var annuo = Math.round(r.importo * volteAnno(r));
    return { annuo: annuo, mensile: Math.round(annuo / 12) };
  }

  /**
   * Abbonamenti attivi (non annullati e non finiti): righe e totale.
   * { righe: [{ ricorrenza, annuo, mensile }], annuo, mensile } (mensile del totale = annuo / 12).
   */
  function abbonamenti(ricorrenze, movimenti, giorno) {
    var righe = attive(ricorrenze).filter(function (r) {
      return genere(r) === 'abbonamento' && !(r.fine && r.fine < giorno) && prossimaAperta(r, movimenti) !== null;
    }).map(function (r) { var c = costo(r); return { ricorrenza: r, annuo: c.annuo, mensile: c.mensile }; })
      .sort(function (a, b) { return b.annuo - a.annuo || (a.ricorrenza.nome < b.ricorrenza.nome ? -1 : 1); });
    var annuo = righe.reduce(function (t, x) { return t + x.annuo; }, 0);
    return { righe: righe, annuo: annuo, mensile: Math.round(annuo / 12) };
  }

  /**
   * Stato di una rata: { totali, pagate, mancanti, residuo, ultima, saltate }.
   * pagate = già pagate prima + movimenti segnati non annullati; residuo = mancanti × importo.
   */
  function statoRata(r, movimenti) {
    var totali = r.rateTotali || 0;
    var pagate = Math.min(totali, (r.ratePrima || 0) + segnati(r, movimenti).length);
    var mancanti = totali - pagate;
    var tutte = date(r, '9999-12-31', movimenti);
    var c = coperte(r, movimenti);
    return {
      totali: totali,
      pagate: pagate,
      mancanti: mancanti,
      residuo: mancanti * r.importo,
      ultima: tutte.length ? tutte[tutte.length - 1].data : null,
      saltate: tutte.filter(function (x) { return c[x.data] === 'saltata'; }).length
    };
  }

  /** Rate attive con stato, prima quelle con più rate mancanti. */
  function rate(ricorrenze, movimenti) {
    return attive(ricorrenze).filter(function (r) { return genere(r) === 'rata'; })
      .map(function (r) { return { ricorrenza: r, stato: statoRata(r, movimenti) }; })
      .sort(function (a, b) { return (b.stato.mancanti > 0) - (a.stato.mancanti > 0) || (a.ricorrenza.nome < b.ricorrenza.nome ? -1 : 1); });
  }

  /**
   * Campi da salvare sulla ricorrenza dopo un Segna o un Salta: { prossima, conclusa }.
   * Se lo schema è finito `prossima` resta l'ultima data e `conclusa` è true.
   */
  function campiDopo(r, movimenti) {
    var p = prossimaAperta(r, movimenti);
    if (p) return { prossima: p, conclusa: false };
    var tutte = date(r, '9999-12-31', movimenti);
    return { prossima: tutte.length ? tutte[tutte.length - 1].data : r.prossima, conclusa: true };
  }

  /** Testo «oggi», «domani», «tra 5 giorni», «3 giorni fa». */
  function quando(tra) {
    if (tra === 0) return 'oggi';
    if (tra === 1) return 'domani';
    if (tra === -1) return 'ieri';
    return tra > 0 ? 'tra ' + tra + ' giorni' : (-tra) + ' giorni fa';
  }

  /** «ogni mese», «ogni 2 settimane», «ogni anno». */
  function frequenza(r) {
    var n = r.ogni || 1;
    var nomi = { giorno: ['giorno', 'giorni'], settimana: ['settimana', 'settimane'], mese: ['mese', 'mesi'], anno: ['anno', 'anni'] };
    var u = nomi[r.unita] || nomi.mese;
    return n === 1 ? 'ogni ' + u[0] : 'ogni ' + n + ' ' + u[1];
  }

  function dataValida(v) {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    var p = parti(v);
    return p[1] >= 1 && p[1] <= 12 && p[2] >= 1 && p[2] <= giorniDelMese(p[0], p[1]);
  }
  function intero(v, min, max) { return Number.isInteger(v) && v >= min && v <= max; }

  /**
   * Controlli dei campi aggiunti da F2 alle ricorrenze (dati.js controlla quelli di base).
   * Restituisce il testo dell'errore, oppure null se va bene.
   */
  function controlla(v) {
    if (v.genere != null && GENERI.indexOf(v.genere) === -1) return 'Genere non valido.';
    if (v.inizio != null && !dataValida(v.inizio)) return 'Data di inizio non valida.';
    if (v.preavviso != null && !intero(v.preavviso, 0, 60)) return 'Il preavviso va da 0 a 60 giorni.';
    if (v.genere === 'rata') {
      if (!intero(v.rateTotali, 1, 600)) return 'Scrivi quante rate in tutto (da 1 a 600).';
      if (v.ratePrima != null && !intero(v.ratePrima, 0, v.rateTotali - 1)) return 'Le rate già pagate devono essere meno delle rate in tutto.';
    }
    if (v.genere === 'entrata' && v.tipo !== 'entrata') return 'Un\'entrata fissa deve avere tipo entrata.';
    if (v.genere && v.genere !== 'entrata' && v.tipo !== 'uscita') return 'Abbonamenti, spese fisse e rate sono uscite.';
    if (v.saltate != null && (!Array.isArray(v.saltate) || !v.saltate.every(dataValida))) return 'Date saltate non valide.';
    if (v.conclusa != null && typeof v.conclusa !== 'boolean') return '«conclusa» deve essere sì o no.';
    return null;
  }

  var GENERI = ['abbonamento', 'spesa', 'entrata', 'rata'];

  var CalcoliScadenze = {
    PREAVVISO: PREAVVISO,
    GENERI: GENERI,
    controlla: controlla,
    oggi: oggi,
    piuGiorni: piuGiorni,
    piuMesi: piuMesi,
    giorniTra: giorniTra,
    dataNumero: dataNumero,
    genere: genere,
    date: date,
    prossimaAperta: prossimaAperta,
    daSegnare: daSegnare,
    prossimaFutura: prossimaFutura,
    elencoDaSegnare: elencoDaSegnare,
    inArrivo: inArrivo,
    scoperto: scoperto,
    prepagateScoperte: prepagateScoperte,
    preavviso: preavviso,
    dataAvviso: dataAvviso,
    costo: costo,
    abbonamenti: abbonamenti,
    statoRata: statoRata,
    rate: rate,
    campiDopo: campiDopo,
    quando: quando,
    frequenza: frequenza
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CalcoliScadenze;
  else radice.CalcoliScadenze = CalcoliScadenze;
})(typeof window !== 'undefined' ? window : this);
