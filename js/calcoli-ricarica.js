/*
 * Commissione della ricarica prepagata (F13): la Banca addebita 200 €, sulla carta ne arrivano 199.
 * Il giroconto resta intero; accanto nasce un'uscita dalla Prepagata con `ricarica` = id del giroconto.
 * Dati in sessioni/dati-importa.md («Commissione della ricarica»).
 * Puro JavaScript, senza DOM né Firebase: nel browser window.CalcoliRicarica, in Node require.
 * `a` è sempre l'Archivio di dati.js. Importi in centesimi interi.
 */
(function (radice) {
  'use strict';

  var COMMISSIONE = 100;
  var CATEGORIA = 'cat-tasse';
  var NOTA = 'commissione ricarica';
  var GIORNI_SIMILI = 3;

  function tipoConto(id, conti) {
    var c = (conti || []).filter(function (x) { return x.id === id; })[0];
    return c ? c.tipo : null;
  }

  /** Vero per un giroconto che arriva su una prepagata, da qualunque conto. */
  function eRicarica(m, conti) { return !!m && m.tipo === 'giroconto' && tipoConto(m.contoA, conti) === 'prepagata'; }

  /** Commissione da proporre: 1 € dalla Banca, 0 dagli altri conti. */
  function proposta(m, conti) { return eRicarica(m, conti) && tipoConto(m.conto, conti) === 'banca' ? COMMISSIONE : 0; }

  /** Id fisso, ricavato dalla ricarica: riprovando dopo un'interruzione non nasce una seconda commissione. */
  function idCommissione(idRicarica) { return 'com-' + idRicarica; }

  /** La commissione di una ricarica (anche annullata), oppure null. */
  function commissioneDi(idRicarica, movimenti) {
    return (movimenti || []).filter(function (m) { return m.id === idCommissione(idRicarica) && m.ricarica === idRicarica; })[0] || null;
  }

  async function leggiCommissione(a, idRicarica) {
    var c = await a.leggi('movimenti', idCommissione(idRicarica));
    return c && c.ricarica === idRicarica ? c : null;
  }

  /** Testo scritto dall'utente → centesimi. Vuoto o 0 = nessuna commissione; non capito o troppo alta = errore. */
  function leggiTesto(testo, importo, leggiImporto) {
    if (String(testo == null ? '' : testo).trim() === '') return 0;
    var c;
    try { c = leggiImporto(testo); } catch (e) { throw new Error('Commissione non capita: scrivi ad esempio 1,00 oppure 0.'); }
    if (importo > 0 && c >= importo) throw new Error('La commissione deve essere più bassa della ricarica.');
    return c;
  }

  /** Uscita di 1 € dalla stessa carta, scritta a mano e non collegata, entro ±3 giorni: forse è già la commissione. */
  function giaAMano(ricarica, movimenti) {
    return (movimenti || []).filter(function (m) {
      return !m.annullato && !m.ricarica && m.tipo === 'uscita' && m.conto === ricarica.contoA && m.importo === COMMISSIONE &&
        Math.abs(Date.parse(m.data) - Date.parse(ricarica.data)) <= GIORNI_SIMILI * 86400000;
    })[0] || null;
  }

  /**
   * Porta la commissione a `centesimi`: la crea, la corregge, la ripristina o, con 0, la annulla.
   * ricarica: { id, data, contoA }. dataCambiata: la data della ricarica è appena cambiata e la commissione la segue.
   * Restituisce la commissione o null se non c'è mai stata.
   */
  async function assicura(a, ricarica, centesimi, dataCambiata) {
    var gia = await leggiCommissione(a, ricarica.id);
    if (!centesimi) return gia && !gia.annullato ? a.annulla('movimenti', gia.id) : gia;
    if (!gia) {
      return a.crea('movimenti', {
        data: ricarica.data, importo: centesimi, tipo: 'uscita', conto: ricarica.contoA,
        categoria: CATEGORIA, nota: NOTA, ricarica: ricarica.id
      }, idCommissione(ricarica.id));
    }
    var cambi = { importo: centesimi, conto: ricarica.contoA };
    if (gia.annullato) await a.ripristina('movimenti', gia.id);
    if (gia.annullato || dataCambiata) cambi.data = ricarica.data;
    return a.aggiorna('movimenti', gia.id, cambi);
  }

  /**
   * Crea ricarica e commissione. Prima la commissione: se ci si ferma a metà, la ricarica risulta ancora da fare
   * e riprovando con lo stesso id si ritrova la commissione già scritta. Restituisce { ricarica, commissione }.
   */
  async function creaInsieme(a, campi, idRicarica, centesimi) {
    var c = await assicura(a, { id: idRicarica, data: campi.data, contoA: campi.contoA }, centesimi, true);
    try {
      return { ricarica: await a.crea('movimenti', campi, idRicarica), commissione: c };
    } catch (e) {
      if (c && !c.annullato) await a.annulla('movimenti', c.id);
      throw e;
    }
  }

  /**
   * Corregge un giroconto e la sua commissione. centesimi: il nuovo importo, o null per lasciarlo com'è.
   * Data e carta cambiate passano alla commissione; se non è più una ricarica la commissione si annulla.
   * Restituisce { ricarica, commissione }.
   */
  async function aggiornaInsieme(a, ricarica, campi, centesimi, conti) {
    var m = await a.aggiorna('movimenti', ricarica.id, campi);
    try {
      var c = await leggiCommissione(a, m.id);
      var viva = c && !c.annullato;
      var quanto = !eRicarica(m, conti) ? 0 : centesimi != null ? centesimi : viva ? c.importo : 0;
      return { ricarica: m, commissione: await assicura(a, m, quanto, m.data !== ricarica.data) };
    } catch (e) {
      var prima = {};
      Object.keys(campi).forEach(function (k) { prima[k] = ricarica[k] === undefined ? null : ricarica[k]; });
      await a.aggiorna('movimenti', ricarica.id, prima);
      throw e;
    }
  }

  function ultimoAnnulla(m) {
    return (m.storia || []).reduce(function (t, h) { return h.cosa === 'annulla' ? Math.max(t, h.quando) : t; }, 0);
  }

  /**
   * Annulla o ripristina la ricarica con la sua commissione. Una commissione tolta da sola, prima, resta tolta.
   * Restituisce { ricarica, commissione } (commissione null se non è cambiata).
   */
  async function cambiaInsieme(a, ricarica, annulla) {
    var c = await leggiCommissione(a, ricarica.id);
    var prima = await a.leggi('movimenti', ricarica.id);
    var m = await (annulla ? a.annulla('movimenti', ricarica.id) : a.ripristina('movimenti', ricarica.id));
    var segue = c && (annulla ? !c.annullato : c.annullato && ultimoAnnulla(c) >= ultimoAnnulla(prima));
    if (!segue) return { ricarica: m, commissione: null };
    try {
      return { ricarica: m, commissione: await (annulla ? a.annulla('movimenti', c.id) : a.ripristina('movimenti', c.id)) };
    } catch (e) {
      await (annulla ? a.ripristina('movimenti', ricarica.id) : a.annulla('movimenti', ricarica.id));
      throw e;
    }
  }

  /** Ripristina solo la commissione, con data e carta della ricarica di adesso. La ricarica deve essere viva. */
  async function ripristinaCommissione(a, commissione, conti) {
    var r = await a.leggi('movimenti', commissione.ricarica);
    if (!r) throw new Error('la ricarica collegata non si trova');
    if (r.annullato) throw new Error('ripristina prima la ricarica collegata');
    if (!eRicarica(r, conti)) throw new Error('il movimento collegato non è più una ricarica');
    return assicura(a, r, commissione.importo);
  }

  /** Quanto ricaricare perché sulla carta arrivi `manca`. */
  function daRicaricare(manca) { return manca + COMMISSIONE; }

  var CalcoliRicarica = {
    COMMISSIONE: COMMISSIONE,
    CATEGORIA: CATEGORIA,
    eRicarica: eRicarica,
    proposta: proposta,
    idCommissione: idCommissione,
    commissioneDi: commissioneDi,
    leggiTesto: leggiTesto,
    giaAMano: giaAMano,
    assicura: assicura,
    creaInsieme: creaInsieme,
    aggiornaInsieme: aggiornaInsieme,
    cambiaInsieme: cambiaInsieme,
    ripristinaCommissione: ripristinaCommissione,
    daRicaricare: daRicaricare
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CalcoliRicarica;
  else radice.CalcoliRicarica = CalcoliRicarica;
})(typeof window !== 'undefined' ? window : this);
