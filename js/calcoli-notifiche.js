/*
 * Calcoli delle notifiche (F8): avvisi dei prossimi giorni e file .ics per il Calendario.
 * Dati descritti in sessioni/dati-notifiche.md. Usa CalcoliScadenze (window o require).
 * Puro JavaScript, senza DOM né Firebase. Date "AAAA-MM-GG", importi in centesimi interi.
 */
(function (radice) {
  'use strict';

  var S = radice.CalcoliScadenze || (typeof require === 'function' ? require('./calcoli-scadenze.js') : null);
  var GIORNI = 60;      // avvisi mandati al Worker: da oggi a oggi + 60
  var MESI_ICS = 12;    // scadenze nel file .ics
  var ORA_ALLARME = 9;  // ora dell'allarme del Calendario

  function attive(voci) { return (voci || []).filter(function (v) { return v && !v.annullato && !v.conclusa; }); }

  /** Date già coperte da un movimento non annullato o saltate di proposito. */
  function coperte(r, movimenti) {
    var c = {};
    (movimenti || []).forEach(function (m) {
      if (m && !m.annullato && m.ricorrenza === r.id) c[m.scadenza || m.data] = true;
    });
    (r.saltate || []).forEach(function (d) { c[d] = true; });
    return c;
  }

  /**
   * Date aperte (non segnate né saltate) di una ricorrenza da `dal` ad `al` compresi.
   * La prima è `CalcoliScadenze.prossimaAperta`, cioè la `prossima` del brief di F2.
   */
  function dateAperte(r, movimenti, dal, al) {
    var c = coperte(r, movimenti);
    return S.date(r, al, movimenti).filter(function (x) { return x.data >= dal && !c[x.data]; });
  }

  /**
   * Avvisi da oggi a oggi + giorni: uno per ogni data aperta, il giorno data − preavviso
   * (lo stesso di CalcoliScadenze.dataAvviso per la prossima). Un avviso già passato non si ripete.
   * [{ giorno, data, ricorrenza }] in ordine di giorno.
   */
  function avvisi(ricorrenze, movimenti, oggi, giorni) {
    var fino = S.piuGiorni(oggi, giorni == null ? GIORNI : giorni);
    var r = [];
    attive(ricorrenze).forEach(function (ric) {
      var p = S.preavviso(ric);
      dateAperte(ric, movimenti, oggi, S.piuGiorni(fino, p)).forEach(function (x) {
        var giorno = S.piuGiorni(x.data, -p);
        if (giorno >= oggi && giorno <= fino) r.push({ giorno: giorno, data: x.data, ricorrenza: ric });
      });
    });
    return r.sort(function (a, b) {
      return a.giorno < b.giorno ? -1 : a.giorno > b.giorno ? 1 : a.data < b.data ? -1 : a.data > b.data ? 1 : 0;
    });
  }

  /**
   * Avvisi della prepagata che non basta (F11). `scoperte` viene da CalcoliScadenze.prepagateScoperte.
   * Il giorno è la data scoperta − 3, oppure il primo orario utile: oggi se l'ora scelta deve ancora arrivare, se no domani.
   * Una notifica sola per ogni data scoperta: `memoria` { 'conto|scadenza': giorno } è quello che il Worker ha già avuto.
   * Se il giorno in memoria è oggi resta oggi (il Worker non manda due volte), se è passato non si ripete.
   * Restituisce { giorni: [giorno], memoria } (memoria nuova, solo con le date ancora scoperte).
   */
  function avvisiPrepagata(scoperte, oggi, oraAdesso, ora, memoria) {
    var utile = oraAdesso < ora ? oggi : S.piuGiorni(oggi, 1);
    var fino = S.piuGiorni(oggi, GIORNI);
    var giorni = [], nuova = {};
    (scoperte || []).forEach(function (x) {
      var chiave = x.conto.id + '|' + x.scadenza;
      var g = (memoria || {})[chiave];
      if (!g || g > oggi) {
        g = S.piuGiorni(x.data, -S.PREAVVISO);
        if (g < utile) g = utile;
        if (g > fino) return;
      }
      nuova[chiave] = g;
      if (g >= oggi && giorni.indexOf(g) === -1) giorni.push(g);
    });
    return { giorni: giorni.sort(), memoria: nuova };
  }

  /**
   * Quando cambia l'ora dell'avviso: via dalla memoria le notifiche non ancora partite con l'ora vecchia,
   * così si ricalcolano con quella nuova.
   */
  function memoriaDopoCambioOra(memoria, oggi, oraAdesso, oraVecchia) {
    var r = {};
    Object.keys(memoria || {}).forEach(function (k) {
      if (memoria[k] < oggi || (memoria[k] === oggi && oraAdesso >= oraVecchia)) r[k] = memoria[k];
    });
    return r;
  }

  /**
   * Quello che va al Worker: solo giorno, quante scadenze e, se serve, `prepagata: true`. Niente saldo, nomi né importi.
   * [{ giorno, quante, prepagata? }] in ordine di giorno. `quante` può essere 0 solo con `prepagata`.
   */
  function perGiorno(elenco, giorniPrepagata) {
    var r = [];
    elenco.forEach(function (a) {
      var u = r[r.length - 1];
      if (u && u.giorno === a.giorno) u.quante++;
      else r.push({ giorno: a.giorno, quante: 1 });
    });
    (giorniPrepagata || []).forEach(function (g) {
      var x = r.filter(function (y) { return y.giorno === g; })[0];
      if (x) x.prepagata = true;
      else r.push({ giorno: g, quante: 0, prepagata: true });
    });
    r.sort(function (a, b) { return a.giorno < b.giorno ? -1 : a.giorno > b.giorno ? 1 : 0; });
    return r;
  }

  /** Testo della notifica, uguale a quello del Worker. */
  function testo(quante, prepagata) {
    if (prepagata && !quante) return 'La prepagata potrebbe non bastare: tocca per vedere';
    if (prepagata) return (quante === 1 ? '1 scadenza' : quante + ' scadenze') + ' in arrivo. La prepagata potrebbe non bastare';
    return quante === 1 ? '1 scadenza in arrivo: tocca per vedere' : quante + ' scadenze in arrivo';
  }

  /** Impronta breve dell'elenco, per non rimandarlo al Worker se non è cambiato. */
  function impronta(elenco, ora) {
    var s = String(ora) + '|' + elenco.map(function (a) { return a.giorno + ':' + a.quante + (a.prepagata ? 'p' : ''); }).join(',');
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  // ---------- File .ics ----------

  function scriviEuro(c) {
    var segno = c < 0 ? '-' : '';
    c = Math.abs(c);
    var intero = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return segno + intero + ',' + String(c % 100).padStart(2, '0') + ' €';
  }

  /** Testo per un campo .ics: \ ; , e a capo protetti. */
  function proteggi(t) {
    return String(t == null ? '' : t).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  }

  /** Righe più lunghe di 75 byte spezzate come vuole lo standard (riga dopo con uno spazio). */
  function piega(riga) {
    var fuori = [], pezzo = '', byte = 0, limite = 75;
    for (var ch of riga) {
      var n = new TextEncoder().encode(ch).length;
      if (byte + n > limite) { fuori.push(pezzo); pezzo = ' '; byte = 1; limite = 75; }
      pezzo += ch;
      byte += n;
    }
    fuori.push(pezzo);
    return fuori.join('\r\n');
  }

  /** Allarme per un evento di tutto il giorno: alle 9 di N giorni prima. */
  function allarme(giorni) {
    var ore = 24 * giorni - ORA_ALLARME;
    return ore > 0 ? '-PT' + ore + 'H' : 'PT' + (-ore) + 'H';
  }

  /**
   * File .ics con le date aperte dei prossimi 12 mesi, ognuna con un allarme.
   * `giorniAllarme`: numero di giorni prima, oppure null per usare il preavviso di ogni scadenza.
   * `adesso`: istante per DTSTAMP (ms). L'UID non cambia: reimportando, il Calendario può riconoscere l'evento.
   */
  function ics(ricorrenze, movimenti, oggi, giorniAllarme, adesso) {
    var fino = S.piuMesi(oggi, MESI_ICS);
    var stamp = new Date(adesso || 0).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    var eventi = [];
    attive(ricorrenze).forEach(function (r) {
      dateAperte(r, movimenti, oggi, fino).forEach(function (x) { eventi.push({ r: r, data: x.data, numero: x.numero }); });
    });
    eventi.sort(function (a, b) { return a.data < b.data ? -1 : a.data > b.data ? 1 : 0; });
    var righe = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Finanza personale//Scadenze//IT', 'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH', 'X-WR-CALNAME:Scadenze'];
    eventi.forEach(function (e) {
      var r = e.r;
      var nome = r.nome || 'Scadenza';
      if (S.genere(r) === 'rata' && Number.isInteger(r.rateTotali)) nome += ' (rata ' + e.numero + ' di ' + r.rateTotali + ')';
      var segno = r.tipo === 'entrata' ? '+' : '';
      var giorno = e.data.replace(/-/g, '');
      var dopo = S.piuGiorni(e.data, 1).replace(/-/g, '');
      var n = giorniAllarme == null ? S.preavviso(r) : giorniAllarme;
      righe.push('BEGIN:VEVENT',
        'UID:' + proteggi(r.id) + '-' + giorno + '@finanza-personale',
        'DTSTAMP:' + stamp,
        'DTSTART;VALUE=DATE:' + giorno,
        'DTEND;VALUE=DATE:' + dopo,
        'SUMMARY:' + proteggi(nome + ' ' + segno + scriviEuro(r.importo || 0)),
        'TRANSP:TRANSPARENT',
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + proteggi(nome), 'TRIGGER:' + allarme(n), 'END:VALARM',
        'END:VEVENT');
    });
    righe.push('END:VCALENDAR');
    return { testo: righe.map(piega).join('\r\n') + '\r\n', quanti: eventi.length };
  }

  var CalcoliNotifiche = {
    GIORNI: GIORNI,
    MESI_ICS: MESI_ICS,
    dateAperte: dateAperte,
    avvisi: avvisi,
    avvisiPrepagata: avvisiPrepagata,
    memoriaDopoCambioOra: memoriaDopoCambioOra,
    perGiorno: perGiorno,
    testo: testo,
    impronta: impronta,
    ics: ics,
    allarme: allarme
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CalcoliNotifiche;
  else radice.CalcoliNotifiche = CalcoliNotifiche;
})(typeof window !== 'undefined' ? window : this);
