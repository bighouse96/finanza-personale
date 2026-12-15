/*
 * Calcoli dell'import dal PDF della Banca: lista «Movimenti» di RelaxBanking (F7b) ed estratto conto (F7).
 * Dati in sessioni/dati-importa.md.
 * Puro JavaScript, senza DOM né Firebase: nel browser window.CalcoliImporta, in Node require.
 * Riceve il testo già estratto da pdf.js, pagina per pagina, come pezzi con posizione:
 *   pagine = [[{ t: 'testo', x, y, w }]]   (x, y in punti PDF, y cresce verso l'alto)
 * Date sempre "AAAA-MM-GG", importi in centesimi interi.
 */
(function (radice) {
  'use strict';

  var TOLLERANZA_Y = 2.5;     // pezzi con y così vicine stanno sulla stessa riga
  var MARGINE_DESCR = 6;      // un pezzo che inizia poco prima di DESCRIZIONE è ancora descrizione
  var SALTO_MAX = 30;         // una riga senza data più lontana di così non continua quella sopra
  var GIORNI_SIMILI = 3;      // «già segnato?»: stessa cifra entro ±3 giorni

  var RE_DATA = /^(\d{2})\/(\d{2})\/(\d{2}|\d{4})$/;
  var RE_IMPORTO = /^\d{1,3}(?:\.\d{3})*,\d{2}$/;

  // ---------- Utilità ----------

  function due(n) { return (n < 10 ? '0' : '') + n; }

  /** "04/11/26" → "2026-11-04"; null se non è una data vera. */
  function leggiData(t) {
    var m = RE_DATA.exec(String(t).trim()) || /^(\d{2})\.(\d{2})\.(\d{2}|\d{4})$/.exec(String(t).trim());
    if (!m) return null;
    var g = +m[1], me = +m[2], a = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    if (me < 1 || me > 12 || g < 1) return null;
    var ultimo = new Date(Date.UTC(a, me, 0)).getUTCDate();
    if (g > ultimo) return null;
    return a + '-' + due(me) + '-' + due(g);
  }

  /** "1.214,00" → 121400; null se il formato non è quello della banca. */
  function leggiImporto(t) {
    t = String(t).trim();
    if (!RE_IMPORTO.test(t)) return null;
    var p = t.replace(/\./g, '').split(',');
    return parseInt(p[0], 10) * 100 + parseInt(p[1], 10);
  }

  function giorniTra(a, b) {
    var x = a.split('-'), y = b.split('-');
    return Math.round((Date.UTC(+y[0], +y[1] - 1, +y[2]) - Date.UTC(+x[0], +x[1] - 1, +x[2])) / 86400000);
  }

  function spazi(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }

  /** FNV-1a 32 bit in esadecimale: impronta corta della descrizione. */
  function hash(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ('0000000' + h.toString(16)).slice(-8);
  }

  // ---------- Dai pezzi alle righe ----------

  /**
   * Divide i pezzi che contengono più parole («04/11/26 04/11/26») stimando la x di ogni parola,
   * poi li raggruppa in righe dall'alto in basso. Ogni riga: { pagina, y, celle: [{ t, x, w }] } in ordine di x.
   */
  function righeDaPagine(pagine) {
    var righe = [];
    (pagine || []).forEach(function (pezzi, np) {
      var celle = [];
      (pezzi || []).forEach(function (p) {
        var testo = String(p.t == null ? '' : p.t);
        if (!testo.trim()) return;
        var largo = p.w || testo.length * 4.5;
        var perCar = largo / Math.max(testo.length, 1);
        var re = /\S+/g, m;
        while ((m = re.exec(testo))) {
          celle.push({ t: m[0], x: p.x + m.index * perCar, w: m[0].length * perCar, y: p.y });
        }
      });
      celle.sort(function (a, b) { return b.y - a.y || a.x - b.x; });
      var corrente = null;
      celle.forEach(function (c) {
        if (!corrente || Math.abs(corrente.y - c.y) > TOLLERANZA_Y) {
          corrente = { pagina: np + 1, y: c.y, celle: [] };
          righe.push(corrente);
        }
        corrente.celle.push({ t: c.t, x: c.x, w: c.w });
      });
      righe.forEach(function (r) { if (r.pagina === np + 1) r.celle.sort(function (a, b) { return a.x - b.x; }); });
    });
    return righe;
  }

  /** Posizioni delle colonne se la riga è l'intestazione della tabella, altrimenti null. */
  function intestazione(riga) {
    var trova = function (re) {
      for (var i = 0; i < riga.celle.length; i++) if (re.test(riga.celle[i].t)) return riga.celle[i];
      return null;
    };
    var data = trova(/^DATA$/i), valuta = trova(/^VALUTA$/i), descr = trova(/^DESCRIZIONE$/i);
    var dare = trova(/DARE$/i), avere = trova(/AVERE$/i);
    if (!data || !valuta || !descr || !dare || !avere) return null;
    return {
      descrizione: descr.x,
      // Gli importi della banca sono allineati a destra: si confronta il bordo destro.
      confine: ((dare.x + dare.w) + (avere.x + avere.w)) / 2
    };
  }

  // ---------- Lettura dell'estratto ----------

  /**
   * Legge l'estratto: { righe, saldoIniziale, saldoFinale, dataIniziale, dataFinale, controllo, problemi }.
   * riga: { n, dataContabile, valuta, segno: 'dare'|'avere', importo, descrizione (pulita), dataOperazione, esercente }.
   * controllo: { ok, atteso, letto, differenza } (iniziale + avere − dare contro il saldo finale).
   */
  function leggiEstratto(pagine) {
    var righe = righeDaPagine(pagine);
    var esito = { righe: [], saldoIniziale: null, saldoFinale: null, dataIniziale: null, dataFinale: null, controllo: null, problemi: [] };
    var colonne = null, paginaColonne = 0, ultima = null, yUltima = null, dentro = false, finito = false;

    for (var i = 0; i < righe.length && !finito; i++) {
      var r = righe[i];
      var cols = intestazione(r);
      // Intestazione (anche ripetuta sulla pagina dopo): la descrizione può continuare sotto di essa.
      if (cols) { colonne = cols; paginaColonne = r.pagina; yUltima = r.y; continue; }
      if (!colonne || r.pagina !== paginaColonne) continue; // fuori tabella (riepilogo, intestazioni di pagina)

      var sinistra = [], descr = [];
      r.celle.forEach(function (c) { (c.x >= colonne.descrizione - MARGINE_DESCR ? descr : sinistra).push(c); });
      var date = [], importi = [], altro = [];
      sinistra.forEach(function (c) {
        var d = leggiData(c.t), imp = leggiImporto(c.t);
        if (d) date.push(d);
        else if (imp != null) importi.push({ c: c, imp: imp });
        else if (!/^\*+$/.test(c.t)) altro.push(c.t);
      });
      var testo = spazi(descr.map(function (c) { return c.t; }).join(' '));
      var saldo = /SALDO\s+(INIZIALE|FINALE)/i.exec(testo);

      if (date.length === 0 && importi.length === 0) {
        // Riga senza data: continua la descrizione sopra, se è vicina e sta tutta nella colonna.
        if (ultima && !altro.length && testo && yUltima - r.y <= SALTO_MAX) {
          ultima.descrizione = spazi(ultima.descrizione + ' ' + testo);
          yUltima = r.y;
        } else if (ultima) {
          colonne = null; // fine della tabella su questa pagina (piè di pagina): si riprende alla prossima intestazione
        }
        continue;
      }
      yUltima = r.y;

      if (importi.length !== 1) {
        esito.problemi.push('Pagina ' + r.pagina + ': riga non capita («' + spazi(r.celle.map(function (c) { return c.t; }).join(' ')).slice(0, 80) + '»).');
        ultima = null;
        continue;
      }
      var imp = importi[0];
      var segno = imp.c.x + imp.c.w <= colonne.confine ? 'dare' : 'avere';

      if (saldo) {
        var valore = segno === 'avere' ? imp.imp : -imp.imp;
        if (saldo[1].toUpperCase() === 'INIZIALE') {
          esito.saldoIniziale = valore; esito.dataIniziale = date[0] || null; dentro = true;
        } else {
          esito.saldoFinale = valore; esito.dataFinale = date[0] || null; finito = true;
        }
        ultima = null;
        continue;
      }
      if (!dentro) continue;
      if (!date.length) {
        esito.problemi.push('Pagina ' + r.pagina + ': importo senza data.');
        ultima = null;
        continue;
      }
      ultima = { n: esito.righe.length + 1, dataContabile: date[0], valuta: date[1] || date[0], segno: segno, importo: imp.imp, descrizione: testo };
      esito.righe.push(ultima);
    }

    esito.formato = 'estratto';
    rifinisci(esito.righe);
    if (esito.saldoIniziale == null) esito.problemi.push('Non trovo il SALDO INIZIALE: è l\'estratto conto della Banca?');
    if (esito.saldoFinale == null) esito.problemi.push('Non trovo il SALDO FINALE.');
    return controlla(esito);
  }

  /** Descrizione pulita, data dell'operazione ed esercente di ogni riga. */
  function rifinisci(righe) {
    righe.forEach(function (x) {
      x.descrizione = pulisci(x.descrizione);
      x.dataOperazione = dataOperazione(x.descrizione);
      x.esercente = esercente(x.descrizione);
    });
  }

  /** Controllo dei saldi: iniziale + entrate − uscite = finale, al centesimo e senza problemi di lettura. */
  function controlla(esito) {
    if (esito.saldoIniziale != null && esito.saldoFinale != null) {
      var atteso = esito.saldoIniziale;
      esito.righe.forEach(function (x) { atteso += x.segno === 'avere' ? x.importo : -x.importo; });
      esito.controllo = { ok: atteso === esito.saldoFinale && !esito.problemi.length, atteso: atteso, letto: esito.saldoFinale, differenza: esito.saldoFinale - atteso };
    } else {
      esito.controllo = { ok: false, atteso: null, letto: esito.saldoFinale, differenza: null };
    }
    return esito;
  }

  // ---------- Lettura della lista «Movimenti» di RelaxBanking ----------

  var PAROLE_LISTA = /^(DATA|CONTABILE|VALUTA|IMPORTO|DESCRIZIONE)$/i;
  var RE_IMPORTO_SEGNO = /^([+\-−]?)((?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})$/;
  var RE_PIEDE = /Stampa\s+da\s+Relax\s*Banking|^Pagina\s+\d+\s+di\s+\d+$/i;
  var ALTEZZA_INTESTAZIONE = 20; // l'intestazione della lista può andare a capo su due righe

  /** "-1.967,00" → -196700, "64,00" → 6400; null se non è un importo con il segno. */
  function leggiImportoSegno(t) {
    var m = RE_IMPORTO_SEGNO.exec(String(t).trim().replace(/\s*€$|^€\s*/, ''));
    if (!m) return null;
    var p = m[2].replace(/\./g, '').split(',');
    var c = parseInt(p[0], 10) * 100 + parseInt(p[1], 10);
    return m[1] && m[1] !== '+' ? -c : c;
  }

  /**
   * Intestazione della lista a partire dalla riga i: { descrizione, fine } (fine = ultima riga
   * dell'intestazione) o null. Serve Data contabile, Data valuta, Importo, Descrizione, anche su due righe;
   * le righe devono contenere solo queste parole (il riquadro «Dati del conto» non c'entra).
   */
  function intestazioneLista(righe, i) {
    var parole = {}, descr = null, fine = -1;
    for (var j = i; j < righe.length; j++) {
      var r = righe[j];
      if (r.pagina !== righe[i].pagina || righe[i].y - r.y > ALTEZZA_INTESTAZIONE) break;
      if (!r.celle.every(function (c) { return PAROLE_LISTA.test(c.t); })) break;
      r.celle.forEach(function (c) {
        var p = c.t.toUpperCase();
        parole[p] = (parole[p] || 0) + 1;
        if (p === 'DESCRIZIONE') descr = c;
      });
      fine = j;
    }
    if (fine < 0 || !descr || !parole.CONTABILE || !parole.VALUTA || !parole.IMPORTO || (parole.DATA || 0) < 2) return null;
    return { descrizione: descr.x, fine: fine };
  }

  /**
   * Legge la lista «Movimenti»: stesso risultato di leggiEstratto (righe dalla più vecchia alla più recente).
   * Nella lista l'importo ha il segno (meno = uscita), la prima riga è il saldo finale e l'ultima l'iniziale.
   */
  function leggiLista(pagine) {
    var righe = righeDaPagine(pagine);
    var esito = { formato: 'lista', righe: [], saldoIniziale: null, saldoFinale: null, dataIniziale: null, dataFinale: null, controllo: null, problemi: [] };
    var colonne = null, paginaColonne = 0, ultima = null, yUltima = null, finito = false;

    for (var i = 0; i < righe.length && !finito; i++) {
      var r = righe[i];
      var cols = intestazioneLista(righe, i);
      if (cols) { colonne = cols; paginaColonne = r.pagina; yUltima = righe[cols.fine].y; i = cols.fine; continue; }
      if (!colonne || r.pagina !== paginaColonne) continue;
      var tutto = spazi(r.celle.map(function (c) { return c.t; }).join(' '));
      // Piè di pagina («Stampa da Relax Banking per il contratto: …», «Pagina N di M»): mai letto, mai salvato.
      if (RE_PIEDE.test(tutto)) { colonne = null; continue; }

      var sinistra = [], descr = [];
      r.celle.forEach(function (c) { (c.x >= colonne.descrizione - MARGINE_DESCR ? descr : sinistra).push(c); });
      var date = [], importi = [], altro = [];
      for (var k = 0; k < sinistra.length; k++) {
        var t = sinistra[k].t;
        // il segno può arrivare staccato dalla cifra («- 64,00»)
        if (/^[+\-−]$/.test(t) && k + 1 < sinistra.length && leggiImportoSegno(sinistra[k + 1].t) != null) {
          t = t + sinistra[k + 1].t; k++;
        }
        var d = leggiData(t), imp = leggiImportoSegno(t);
        if (d) date.push(d);
        else if (imp != null) importi.push(imp);
        else if (t !== '€') altro.push(t);
      }
      var testo = spazi(descr.map(function (c) { return c.t; }).join(' '));
      // «Saldo finale al gg/mm/aaaa»: all'inizio del testo della riga (dalla colonna data o descrizione), senza valuta.
      var saldo = date.length <= 1 ? /^SALDO\s+(INIZIALE|FINALE)(?:\s+AL\s+(\d{2}\/\d{2}\/\d{4}))?/i.exec(spazi(altro.join(' ') + ' ' + testo)) : null;

      if (!saldo && date.length === 0 && importi.length === 0) {
        if (ultima && !altro.length && testo && yUltima - r.y <= SALTO_MAX) {
          ultima.descrizione = spazi(ultima.descrizione + ' ' + testo);
          yUltima = r.y;
        } else if (ultima) {
          colonne = null;
        }
        continue;
      }
      yUltima = r.y;

      if (importi.length !== 1) {
        esito.problemi.push('Pagina ' + r.pagina + ': riga non capita («' + tutto.slice(0, 80) + '»).');
        ultima = null;
        continue;
      }
      if (saldo) {
        var quando = saldo[2] ? leggiData(saldo[2]) : (date[0] || null);
        if (saldo[1].toUpperCase() === 'FINALE') {
          esito.saldoFinale = importi[0]; esito.dataFinale = quando;
        } else {
          esito.saldoIniziale = importi[0]; esito.dataIniziale = quando; finito = true;
        }
        ultima = null;
        continue;
      }
      if (esito.saldoFinale == null) {
        esito.problemi.push('Pagina ' + r.pagina + ': un movimento prima del saldo finale.');
        ultima = null;
        continue;
      }
      if (!date.length || importi[0] === 0) {
        esito.problemi.push('Pagina ' + r.pagina + ': ' + (date.length ? 'importo zero.' : 'importo senza data.'));
        ultima = null;
        continue;
      }
      ultima = { dataContabile: date[0], valuta: date[1] || date[0], segno: importi[0] < 0 ? 'dare' : 'avere', importo: Math.abs(importi[0]), descrizione: testo };
      esito.righe.push(ultima);
    }

    esito.righe.reverse(); // la lista va dal più recente al più vecchio
    esito.righe.forEach(function (x, n) { x.n = n + 1; });
    rifinisci(esito.righe);
    if (esito.saldoFinale == null) esito.problemi.push('Non trovo il «Saldo finale»: è la lista Movimenti di RelaxBanking?');
    if (esito.saldoIniziale == null) esito.problemi.push('Non trovo il «Saldo iniziale» in fondo alla lista.');
    return controlla(esito);
  }

  // ---------- Riconoscimento del formato ----------

  /** 'estratto', 'lista' o null, dalle intestazioni delle colonne. */
  function riconosci(pagine) {
    var righe = righeDaPagine(pagine);
    for (var i = 0; i < righe.length; i++) {
      if (intestazione(righe[i])) return 'estratto';
      if (intestazioneLista(righe, i)) return 'lista';
    }
    return null;
  }

  /** Legge il PDF nel formato che riconosce; se non lo riconosce, nessuna riga e un messaggio chiaro. */
  function leggi(pagine) {
    var formato = riconosci(pagine);
    if (formato === 'lista') return leggiLista(pagine);
    if (formato === 'estratto') return leggiEstratto(pagine);
    return {
      formato: null, righe: [], saldoIniziale: null, saldoFinale: null, dataIniziale: null, dataFinale: null,
      controllo: { ok: false, atteso: null, letto: null, differenza: null },
      problemi: ['Non riconosco questo PDF: serve la lista «Movimenti» scaricata da RelaxBanking. Non importo niente.']
    };
  }

  // ---------- Descrizioni ----------

  /** Toglie il numero della carta e le lunghe sequenze di cifre (non si salvano). */
  function pulisci(d) {
    return spazi(String(d || '')
      .replace(/\bCARTA\s*(?:N\.?\s*)?[\d*Xx][\d*Xx\s]{3,}/gi, ' ')
      .replace(/\b\d[\d ]{11,}\d\b/g, ' '));
  }

  /** Data dentro «DEL gg.mm.aa» (o gg/mm/aa), se c'è. */
  function dataOperazione(d) {
    var m = /\bDEL\s+(\d{2}[./]\d{2}[./]\d{2,4})/i.exec(d || '');
    return m ? leggiData(m[1].replace(/\./g, '/')) : null;
  }

  var TOGLI = [
    /\bDEL\s+\d{2}[./]\d{2}[./]\d{2,4}/gi,
    /\bORE\s+\d{1,2}[.:]\d{2}\b/gi,
    /\b\d{1,2}[.:]\d{2}\b/g,
    /\bCARTA\b/gi
  ];

  function senzaDateOre(t) {
    TOGLI.forEach(function (re) { t = t.replace(re, ' '); });
    return spazi(t);
  }

  var NOMI = [
    { re: /^Pagamenti\s+PagoBancomat\s*/i, fai: function (t) { return senzaDateOre(t); } },
    { re: /^Operazione\s+POS\s*/i, fai: function (t) { return senzaDateOre(t); } },
    { re: /^Prelievi?\s+(su\s+)?ATM/i, fai: function () { return 'Prelievo ATM'; } },
    { re: /^Ricarica\s+carta\s+prepagata/i, fai: function () { return 'Ricarica prepagata'; } },
    { re: /^Emolumenti\s*/i, fai: function (t) { var m = /\*\s*([^*]+?)(?:\s{2,}|$)/.exec(t); return 'Emolumenti ' + spazi((m ? m[1] : t)).split(' ').slice(0, 3).join(' '); } },
    { re: /^SDD\s+Core\s*-?\s*Richiesta\s+Incasso\s+SEPA\s*/i, fai: function (t) { return t; } },
    { re: /^Bonifico\s+tramite\s+Internet\s+Banking\s+a\s+favore\s+di\s*/i, fai: function (t) { return 'Bonifico a ' + t; } }
  ];

  /** Nome breve per la nota: esercente, creditore o tipo di operazione (al massimo 40 caratteri). */
  function esercente(d) {
    d = spazi(d);
    for (var i = 0; i < NOMI.length; i++) {
      var m = NOMI[i].re.exec(d);
      if (m) {
        var nome = spazi(NOMI[i].fai(d.slice(m[0].length)));
        if (nome) return nome.slice(0, 40).trim();
      }
    }
    return d.slice(0, 40).trim();
  }

  // ---------- Impronte ----------

  function normalizzaDescrizione(d) {
    return String(d || '').toUpperCase().normalize('NFD').replace(/[^A-Z0-9]/g, '');
  }

  /**
   * Impronta di ogni riga: data|segno|importo|hash della descrizione, più #n se nello stesso
   * estratto ci sono righe identiche. Scrive riga.impronta e restituisce le righe.
   */
  function impronte(righe) {
    var visti = {};
    (righe || []).forEach(function (r) {
      var base = r.dataContabile + '|' + (r.segno === 'dare' ? 'u' : 'e') + '|' + r.importo + '|' + hash(normalizzaDescrizione(r.descrizione));
      visti[base] = (visti[base] || 0) + 1;
      r.impronta = base + '#' + visti[base];
    });
    return righe;
  }

  // ---------- Categorie ----------

  var REGOLE_FISSE = [
    { re: /^Prelievi?\s+(su\s+)?ATM/i, segno: 'dare', esito: { tipo: 'giroconto', contoA: 'contanti' } },
    { re: /^Ricarica\s+carta\s+prepagata/i, segno: 'dare', esito: { tipo: 'giroconto', contoA: 'prepagata' } },
    { re: /^Emolumenti/i, segno: 'avere', esito: { tipo: 'entrata', categoria: 'cat-stipendio' } },
    { re: /^(Comm\.|Commissione|Canone|Imposta\s+di\s+bollo)/i, segno: 'dare', esito: { tipo: 'uscita', categoria: 'cat-tasse' } }
  ];

  /**
   * Proposta per una riga: { tipo, categoria, contoA, regola: 'utente'|'fissa'|null }.
   * Con `fondi` (quelli a cui si può versare), una regola con `fondo` propone { tipo: 'fondo', fondo } sulle
   * uscite: queste regole vengono prima delle altre.
   * regoleUtente: [{ id, testo, categoria }] (non annullate), in ordine; vince la prima che compare
   * nella descrizione ed è del verso giusto. categorie/conti: elenchi dell'archivio.
   */
  function proponi(riga, regoleUtente, categorie, conti, fondi) {
    var tipoSegno = riga.segno === 'dare' ? 'uscita' : 'entrata';
    var cat = {};
    (categorie || []).forEach(function (c) { if (!c.annullato) cat[c.id] = c; });
    var conto = {};
    (conti || []).forEach(function (c) { if (!c.annullato) conto[c.id] = c; });
    var testo = normalizzaDescrizione(riga.descrizione);

    var rs = regoleUtente || [];
    var delFondo = riga.segno !== 'dare' ? [] : rs.filter(function (x) {
      if (!x || x.annullato || !x.fondo || !(fondi || []).some(function (f) { return f.id === x.fondo; })) return false;
      var parola = normalizzaDescrizione(x.testo);
      return !!parola && testo.indexOf(parola) >= 0;
    });
    if (delFondo.length) return { tipo: 'fondo', categoria: null, contoA: null, fondo: delFondo[0].fondo, regola: 'utente', idRegola: delFondo[0].id };
    for (var i = 0; i < rs.length; i++) {
      var r = rs[i];
      if (!r || r.annullato || !r.testo) continue;
      var c = cat[r.categoria];
      var chiave = normalizzaDescrizione(r.testo);
      if (c && c.tipo === tipoSegno && chiave && testo.indexOf(chiave) >= 0) {
        return { tipo: tipoSegno, categoria: c.id, contoA: null, regola: 'utente', idRegola: r.id };
      }
    }
    for (var j = 0; j < REGOLE_FISSE.length; j++) {
      var f = REGOLE_FISSE[j];
      if (f.segno !== riga.segno || !f.re.test(riga.descrizione)) continue;
      if (f.esito.tipo === 'giroconto' && conto[f.esito.contoA]) return { tipo: 'giroconto', categoria: null, contoA: f.esito.contoA, regola: 'fissa' };
      if (f.esito.categoria && cat[f.esito.categoria]) return { tipo: f.esito.tipo, categoria: f.esito.categoria, contoA: null, regola: 'fissa' };
    }
    if (riga.segno === 'dare') return { tipo: 'uscita', categoria: cat['cat-altre-spese'] ? 'cat-altre-spese' : null, contoA: null, regola: null };
    return { tipo: 'entrata', categoria: null, contoA: null, regola: null };
  }

  /**
   * «Ricorda» già spuntato dopo un cambio di categoria? Sì per i pagamenti con carta e gli addebiti SEPA
   * (l'esercente si ripete); no per bonifici e altro, dove il testo cambia ogni volta.
   */
  function ricordaDiSolito(riga) {
    return /^(Pagamenti\s+PagoBancomat|Operazione\s+POS|SDD\s+Core)/i.test(riga.descrizione || '');
  }

  /** Testo per una nuova regola dopo un cambio di categoria: l'esercente, in maiuscolo. */
  function testoRegola(riga) {
    return spazi(riga.esercente || riga.descrizione).toUpperCase().slice(0, 40);
  }

  /**
   * Controlla la parola che riconosce il fondo: null se va bene, altrimenti il motivo.
   * Deve comparire nella descrizione e non può contenere un numero lungo (polizza, mandato).
   */
  function problemaParola(parola, riga) {
    var p = normalizzaDescrizione(parola);
    if (p.length < 3) return 'Scrivi almeno tre lettere.';
    if (/\d{4,}/.test(p)) return 'Usa solo parole, senza numeri di polizza.';
    if (riga && normalizzaDescrizione(riga.descrizione).indexOf(p) < 0) return 'Questa parola non c\'è nella descrizione della banca.';
    return null;
  }

  /** Id del movimento nato da una riga: lo stesso se si riprova, per non creare due versamenti. */
  function idDaImpronta(impronta) {
    return ('imp-' + String(impronta).replace(/[^A-Za-z0-9]+/g, '-')).slice(0, 60);
  }

  // ---------- Doppioni ----------

  /** Verso del movimento sul conto: 'dare' se esce, 'avere' se entra, null se non lo tocca. */
  function verso(m, idConto) {
    if (m.tipo === 'giroconto') return m.conto === idConto ? 'dare' : (m.contoA === idConto ? 'avere' : null);
    if (m.conto !== idConto) return null;
    return m.tipo === 'uscita' ? 'dare' : 'avere';
  }

  /**
   * Stato di ogni riga rispetto ai movimenti dell'archivio (annullati compresi):
   *  'importato' (stessa impronta già salvata: riga.giaIn = movimento),
   *  'simile' (stesso verso e importo, entro ±3 giorni, segnato a mano: riga.simile = movimento),
   *  'prima' (prima del saldo iniziale del conto), 'nuovo'.
   * Un movimento si abbina al più a una riga, scegliendo la più vicina di data.
   */
  function confronta(righe, movimenti, opzioni) {
    var o = opzioni || {};
    var idConto = o.conto || 'banca';
    var perImpronta = {};
    (movimenti || []).forEach(function (m) { if (m.impronta) perImpronta[m.impronta] = m; });
    var liberi = (movimenti || []).filter(function (m) { return !m.annullato && !m.impronta && verso(m, idConto); });
    var usati = {};

    (righe || []).forEach(function (r) {
      r.giaIn = null; r.simile = null;
      var gia = perImpronta[r.impronta];
      if (gia) { r.stato = 'importato'; r.giaIn = gia; return; }
      var migliore = null, distanza = Infinity;
      liberi.forEach(function (m) {
        if (usati[m.id] || m.importo !== r.importo || verso(m, idConto) !== r.segno) return;
        var d = Math.abs(giorniTra(m.data, r.dataContabile));
        if (r.dataOperazione) d = Math.min(d, Math.abs(giorniTra(m.data, r.dataOperazione)));
        if (d <= GIORNI_SIMILI && d < distanza) { migliore = m; distanza = d; }
      });
      if (migliore) { usati[migliore.id] = true; r.stato = 'simile'; r.simile = migliore; return; }
      r.stato = o.dataSaldoIniziale && r.dataContabile < o.dataSaldoIniziale ? 'prima' : 'nuovo';
    });
    return righe;
  }

  /** Spunta di partenza: solo i nuovi. */
  function spuntaIniziale(riga) { return riga.stato === 'nuovo'; }

  // ---------- Dalla riga al movimento ----------

  /**
   * Campi del movimento da creare. Un versamento al fondo (scelta.fondo) può non avere categoria.
   * scelta: { tipo, categoria, contoA, fondo } (dalla proposta, eventualmente cambiata).
   * Lancia un errore leggibile se manca qualcosa (es. categoria di un'entrata).
   */
  function movimentoDa(riga, scelta, idConto) {
    var s = scelta || {};
    var campi = {
      data: riga.dataContabile,
      importo: riga.importo,
      tipo: s.tipo,
      conto: idConto || 'banca',
      nota: riga.esercente || '',
      descrizioneBanca: riga.descrizione,
      impronta: riga.impronta,
      origine: 'import'
    };
    if (riga.dataOperazione && riga.dataOperazione !== riga.dataContabile) campi.dataOperazione = riga.dataOperazione;
    if (s.tipo === 'giroconto') {
      if (riga.segno !== 'dare') throw new Error('Riga del ' + riga.dataContabile + ': un giroconto dalla Banca deve essere un\'uscita.');
      if (!s.contoA) throw new Error('Riga del ' + riga.dataContabile + ': scegli il conto del giroconto.');
      campi.contoA = s.contoA;
    } else {
      var atteso = riga.segno === 'dare' ? 'uscita' : 'entrata';
      if (s.tipo !== atteso) throw new Error('Riga del ' + riga.dataContabile + ': tipo non coerente con l\'importo letto dal PDF.');
      if (!s.categoria && !s.fondo) throw new Error('Riga del ' + riga.dataContabile + ' (' + (riga.esercente || '') + '): scegli la categoria.');
      if (s.categoria) campi.categoria = s.categoria;
    }
    return campi;
  }

  /** Totali delle righe scelte: { dare, avere, n }. */
  function totali(righe, scelte) {
    var t = { dare: 0, avere: 0, n: 0 };
    (righe || []).forEach(function (r, i) {
      if (!scelte[i]) return;
      t[r.segno] += r.importo;
      t.n++;
    });
    return t;
  }

  var CalcoliImporta = {
    leggiData: leggiData,
    leggiImporto: leggiImporto,
    righeDaPagine: righeDaPagine,
    leggiEstratto: leggiEstratto,
    leggiLista: leggiLista,
    leggiImportoSegno: leggiImportoSegno,
    riconosci: riconosci,
    leggi: leggi,
    pulisci: pulisci,
    dataOperazione: dataOperazione,
    esercente: esercente,
    impronte: impronte,
    proponi: proponi,
    testoRegola: testoRegola,
    ricordaDiSolito: ricordaDiSolito,
    problemaParola: problemaParola,
    idDaImpronta: idDaImpronta,
    confronta: confronta,
    spuntaIniziale: spuntaIniziale,
    movimentoDa: movimentoDa,
    totali: totali,
    GIORNI_SIMILI: GIORNI_SIMILI
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CalcoliImporta;
  else radice.CalcoliImporta = CalcoliImporta;
})(typeof window !== 'undefined' ? window : this);
