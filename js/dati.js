/*
 * Strato dei dati di Finanza personale.
 * Puro JavaScript, senza Firebase: funziona nel browser (window.Dati) e in Node (require).
 * Schema dei dati: sessioni/dati.md.
 */
(function (radice) {
  'use strict';

  var SCHEMA = 1;
  var MAX_CENTESIMI = 99999999999; // circa 1 miliardo di euro
  var CAMPI_DI_SISTEMA = ['id', 'schema', 'creato', 'modificato', 'annullato', 'storia'];

  // ---------- Errori ----------

  function ErroreDati(messaggio, campo) {
    var e = new Error(messaggio);
    e.name = 'ErroreDati';
    e.campo = campo || null;
    return e;
  }

  // ---------- Importi all'italiana ----------

  /**
   * "1.200,50" → 120050. Accetta spazi e il simbolo €.
   * Il punto è solo separatore delle migliaia (gruppi di 3), la virgola separa i centesimi (max 2 cifre).
   * Tutto ciò che non è chiaro genera un errore: meglio bloccare il salvataggio che indovinare.
   */
  function leggiImporto(testo) {
    var t = String(testo == null ? '' : testo).replace(/[\s  €]/g, '');
    if (t === '') throw ErroreDati('Scrivi un importo.', 'importo');
    var m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(t);
    if (!m) {
      throw ErroreDati('Importo non capito: «' + testo + '». Scrivi ad esempio 1.200,50', 'importo');
    }
    var interi = m[1].replace(/\./g, '').replace(/^0+(?=\d)/, '');
    if (interi.length > 9) throw ErroreDati('Importo troppo grande.', 'importo');
    var decimali = ((m[2] || '') + '00').slice(0, 2);
    var c = parseInt(interi, 10) * 100 + parseInt(decimali, 10);
    if (!Number.isSafeInteger(c) || c > MAX_CENTESIMI) throw ErroreDati('Importo troppo grande.', 'importo');
    return c;
  }

  /** 120050 → "1.200,50"; -500 → "-5,00". */
  function scriviImporto(centesimi) {
    if (!Number.isInteger(centesimi)) throw ErroreDati('Importo non valido.', 'importo');
    var neg = centesimi < 0;
    var c = Math.abs(centesimi);
    var euro = Math.floor(c / 100);
    var cent = c % 100;
    var s = String(euro).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (neg ? '-' : '') + s + ',' + (cent < 10 ? '0' : '') + cent;
  }

  // ---------- Identificativi ----------

  // 32 simboli (base32): con (byte & 31) ogni simbolo ha la stessa probabilità.
  var ALFABETO = 'abcdefghijklmnopqrstuvwxyz234567';

  function cripto() {
    if (radice && radice.crypto && radice.crypto.getRandomValues) return radice.crypto;
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) return globalThis.crypto;
    if (typeof require === 'function') return require('crypto').webcrypto;
    throw new Error('Generatore casuale non disponibile');
  }

  /** 20 caratteri casuali (100 bit). */
  function nuovoId() {
    var b = new Uint8Array(20);
    cripto().getRandomValues(b);
    var s = '';
    for (var i = 0; i < b.length; i++) s += ALFABETO[b[i] & 31];
    return s;
  }

  function idValido(id) {
    return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
  }

  // ---------- Voci ----------

  function copia(v) { return v === undefined ? null : JSON.parse(JSON.stringify(v)); }
  function uguali(a, b) { return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b); }

  function senzaCampiDiSistema(campi) {
    var r = {};
    Object.keys(campi || {}).forEach(function (k) {
      if (CAMPI_DI_SISTEMA.indexOf(k) === -1 && campi[k] !== undefined) r[k] = copia(campi[k]);
    });
    return r;
  }

  /** Crea una voce nuova con i campi comuni. */
  function nuovaVoce(campi, ora, id) {
    var v = senzaCampiDiSistema(campi);
    v.id = id || nuovoId();
    if (!idValido(v.id)) throw ErroreDati('Identificativo non valido.', 'id');
    v.schema = SCHEMA;
    v.creato = ora;
    v.modificato = ora;
    v.annullato = false;
    v.storia = [];
    return v;
  }

  /**
   * Restituisce una voce nuova con i cambi applicati e una riga di storia con i valori di prima.
   * Se nulla cambia, restituisce la stessa voce.
   */
  function modifica(voce, cambi, ora) {
    if (voce.annullato) throw ErroreDati('La voce è annullata: ripristinala prima di modificarla.');
    var prima = {};
    var nuova = copia(voce);
    var cambiato = false;
    Object.keys(cambi || {}).forEach(function (k) {
      if (CAMPI_DI_SISTEMA.indexOf(k) !== -1) throw ErroreDati('Il campo «' + k + '» non si modifica a mano.', k);
      var valore = cambi[k] === undefined ? null : cambi[k];
      if (!uguali(voce[k], valore)) {
        prima[k] = k in voce ? copia(voce[k]) : null;
        nuova[k] = copia(valore);
        cambiato = true;
      }
    });
    if (!cambiato) return voce;
    nuova.modificato = ora;
    nuova.storia = (voce.storia || []).concat([{ quando: ora, cosa: 'modifica', prima: prima }]);
    return nuova;
  }

  function cambiaAnnullato(voce, valore, cosa, ora) {
    if (!!voce.annullato === valore) return voce;
    var nuova = copia(voce);
    nuova.annullato = valore;
    nuova.modificato = ora;
    nuova.storia = (voce.storia || []).concat([{ quando: ora, cosa: cosa, prima: { annullato: !valore } }]);
    return nuova;
  }
  function annulla(voce, ora) { return cambiaAnnullato(voce, true, 'annulla', ora); }
  function ripristina(voce, ora) { return cambiaAnnullato(voce, false, 'ripristina', ora); }

  // ---------- Controlli per raccolta ----------

  function testo(v, campo, facoltativo) {
    if (v == null || v === '') {
      if (facoltativo) return;
      throw ErroreDati('Manca «' + campo + '».', campo);
    }
    if (typeof v !== 'string') throw ErroreDati('«' + campo + '» deve essere un testo.', campo);
  }
  function centesimi(v, campo, positivo) {
    if (!Number.isInteger(v)) throw ErroreDati('«' + campo + '» deve essere in centesimi interi.', campo);
    if (Math.abs(v) > MAX_CENTESIMI) throw ErroreDati('«' + campo + '» troppo grande.', campo);
    if (positivo && v <= 0) throw ErroreDati('«' + campo + '» deve essere maggiore di zero.', campo);
  }
  function data(v, campo, facoltativo) {
    if (v == null || v === '') {
      if (facoltativo) return;
      throw ErroreDati('Manca la data («' + campo + '»).', campo);
    }
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    var ok = false;
    if (m) {
      var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
      ok = d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
    }
    if (!ok) throw ErroreDati('Data non valida: «' + v + '».', campo);
  }
  function scelta(v, campo, ammessi) {
    if (ammessi.indexOf(v) === -1) throw ErroreDati('«' + campo + '» deve essere uno tra: ' + ammessi.join(', ') + '.', campo);
  }

  var RACCOLTE = {
    conti: {
      ramo: 'personale',
      predefiniti: { daParte: false },
      valida: function (v) {
        testo(v.nome, 'nome');
        scelta(v.tipo, 'tipo', ['banca', 'prepagata', 'contanti']);
        centesimi(v.saldoIniziale, 'saldoIniziale');
        data(v.dataSaldoIniziale, 'dataSaldoIniziale');
        // daParte: conto escluso dal disponibile di ogni giorno (es. «Contanti da parte»).
        if (v.daParte != null && typeof v.daParte !== 'boolean') throw ErroreDati('«daParte» deve essere sì o no.', 'daParte');
      }
    },
    categorie: {
      ramo: 'personale',
      predefiniti: { gruppo: 'altro' },
      valida: function (v) {
        testo(v.nome, 'nome');
        scelta(v.tipo, 'tipo', ['uscita', 'entrata']);
        if (v.gruppo != null) scelta(v.gruppo, 'gruppo', ['lavoro', 'extra', 'altro']);
      }
    },
    movimenti: {
      ramo: 'personale',
      predefiniti: { origine: 'manuale' },
      valida: function (v) {
        data(v.data, 'data');
        centesimi(v.importo, 'importo', true);
        scelta(v.tipo, 'tipo', ['uscita', 'entrata', 'giroconto']);
        testo(v.conto, 'conto');
        if (v.tipo === 'giroconto') {
          testo(v.contoA, 'contoA');
          if (v.contoA === v.conto) throw ErroreDati('Un giroconto va tra due conti diversi.', 'contoA');
        }
        testo(v.categoria, 'categoria', true);
        testo(v.nota, 'nota', true);
        testo(v.tramite, 'tramite', true);
        scelta(v.origine, 'origine', ['manuale', 'ricorrenza', 'import']);
      }
    },
    ricorrenze: {
      ramo: 'personale',
      valida: function (v) {
        testo(v.nome, 'nome');
        centesimi(v.importo, 'importo', true);
        scelta(v.tipo, 'tipo', ['uscita', 'entrata', 'giroconto']);
        testo(v.conto, 'conto');
        if (!Number.isInteger(v.ogni) || v.ogni < 1) throw ErroreDati('«ogni» deve essere un numero intero da 1 in su.', 'ogni');
        scelta(v.unita, 'unita', ['giorno', 'settimana', 'mese', 'anno']);
        data(v.prossima, 'prossima');
        data(v.fine, 'fine', true);
      }
    },
    impostazioni: { ramo: 'personale', valida: function () {} },
    prove: { ramo: 'personale', valida: function () {} },
    spese: {
      ramo: 'coppia',
      valida: function (v) {
        data(v.data, 'data');
        centesimi(v.importo, 'importo', true);
        testo(v.descrizione, 'descrizione');
        scelta(v.pagatoDa, 'pagatoDa', ['a', 'b']);
        centesimi(v.quotaA, 'quotaA');
        if (v.quotaA < 0 || v.quotaA > v.importo) throw ErroreDati('La quota deve stare tra zero e l\'importo.', 'quotaA');
      }
    },
    pareggi: {
      ramo: 'coppia',
      valida: function (v) {
        data(v.data, 'data');
        centesimi(v.importo, 'importo', true);
        scelta(v.da, 'da', ['a', 'b']);
        scelta(v.a, 'a', ['a', 'b']);
        if (v.da === v.a) throw ErroreDati('Un pareggio va tra due persone diverse.', 'a');
      }
    }
  };

  // Conti e categorie da creare al primo avvio (li crea F1, approvati il 2026-12-13).
  // `id` fisso: se il primo avvio si fa su due dispositivi, le voci non si doppiano.
  // `id` è il nome del documento: Archivio.crea lo riceve a parte (crea(raccolta, campi, id)).
  var CONTI_DI_PARTENZA = [
    { id: 'banca', nome: 'Banca', tipo: 'banca', ordine: 1, daParte: false },
    { id: 'prepagata', nome: 'Prepagata', tipo: 'prepagata', ordine: 2, daParte: false },
    { id: 'contanti', nome: 'Contanti', tipo: 'contanti', ordine: 3, daParte: false },
    { id: 'daparte', nome: 'Contanti da parte', tipo: 'contanti', ordine: 4, daParte: true }
  ];

  var CATEGORIE_DI_PARTENZA = [
    { id: 'cat-spesa', nome: 'Spesa alimentare', tipo: 'uscita', gruppo: 'altro' },
    { id: 'cat-bar', nome: 'Bar e ristoranti', tipo: 'uscita', gruppo: 'altro' },
    { id: 'cat-carburante', nome: 'Carburante', tipo: 'uscita', gruppo: 'altro' },
    { id: 'cat-auto', nome: 'Auto', tipo: 'uscita', gruppo: 'altro' },
    { id: 'cat-casa', nome: 'Casa', tipo: 'uscita', gruppo: 'altro' },
    { id: 'cat-bollette', nome: 'Bollette', tipo: 'uscita', gruppo: 'altro' },
    { id: 'cat-telefono', nome: 'Telefono e internet', tipo: 'uscita', gruppo: 'altro' },
    { id: 'cat-abbonamenti', nome: 'Abbonamenti', tipo: 'uscita', gruppo: 'altro' },
    { id: 'cat-salute', nome: 'Salute e farmacia', tipo: 'uscita', gruppo: 'altro' },
    { id: 'cat-vestiti', nome: 'Vestiti', tipo: 'uscita', gruppo: 'altro' },
    { id: 'cat-svago', nome: 'Svago e uscite', tipo: 'uscita', gruppo: 'altro' },
    { id: 'cat-viaggi', nome: 'Viaggi', tipo: 'uscita', gruppo: 'altro' },
    { id: 'cat-regali-fatti', nome: 'Regali fatti', tipo: 'uscita', gruppo: 'altro' },
    { id: 'cat-tasse', nome: 'Tasse e commissioni', tipo: 'uscita', gruppo: 'altro' },
    { id: 'cat-altre-spese', nome: 'Altre spese', tipo: 'uscita', gruppo: 'altro' },
    { id: 'cat-stipendio', nome: 'Stipendio', tipo: 'entrata', gruppo: 'lavoro' },
    { id: 'cat-altro-lavoro', nome: 'Altro lavoro', tipo: 'entrata', gruppo: 'lavoro' },
    { id: 'cat-paghetta', nome: 'Paghetta', tipo: 'entrata', gruppo: 'extra' },
    { id: 'cat-regali-ricevuti', nome: 'Regali ricevuti', tipo: 'entrata', gruppo: 'extra' },
    { id: 'cat-altro-extra', nome: 'Altro extra', tipo: 'entrata', gruppo: 'extra' },
    { id: 'cat-rimborsi', nome: 'Rimborsi', tipo: 'entrata', gruppo: 'altro' }
  ];
  CATEGORIE_DI_PARTENZA.forEach(function (c, i) { c.ordine = i + 1; });

  // ---------- Raccolte delle sezioni ----------

  // Quelle qui sopra le conosce ogni versione. Le altre le dichiara ogni sezione nel proprio file
  // e, alla prima voce, l'Archivio ne annota il nome in impostazioni/raccolta-<nome>: così la copia
  // di sicurezza le trova anche se la sezione non è caricata.
  var DI_BASE = Object.keys(RACCOLTE);
  var RAMI = ['personale', 'coppia'];
  var PREFISSO_ANNOTATA = 'raccolta-';
  var ID_COPPIA = 'coppia'; // impostazioni/coppia: { idCoppia }

  function nomeRaccoltaValido(nome) {
    return typeof nome === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(nome) && nome !== 'coppie';
  }
  function trova(nome) {
    return Object.prototype.hasOwnProperty.call(RACCOLTE, nome) ? RACCOLTE[nome] : null;
  }

  /** Una sezione dichiara una raccolta propria: { ramo: 'personale'|'coppia', predefiniti, valida(voce) }. */
  function aggiungiRaccolta(nome, definizione) {
    var d = definizione || {};
    if (!nomeRaccoltaValido(nome)) throw ErroreDati('Nome di raccolta non valido: ' + nome);
    if (trova(nome)) throw ErroreDati('La raccolta «' + nome + '» esiste già.');
    scelta(d.ramo, 'ramo', RAMI);
    if (typeof d.valida !== 'function') throw ErroreDati('La raccolta «' + nome + '» non ha i controlli.');
    RACCOLTE[nome] = { ramo: d.ramo, predefiniti: copia(d.predefiniti) || {}, valida: d.valida };
  }

  function valida(raccolta, voce) {
    var r = trova(raccolta);
    if (!r) throw ErroreDati('Raccolta sconosciuta: ' + raccolta);
    r.valida(voce);
  }

  // ---------- Motori (dove finiscono i dati) ----------
  // Un motore ha: scrivi(percorso, id, voce), leggi(percorso, id), leggiTutti(percorso). Tutti asincroni.
  // Nessun motore cancella: non esiste "elimina".

  /** In memoria: per i test. */
  function MotoreMemoria() { this.dati = new Map(); }
  MotoreMemoria.prototype.scrivi = function (percorso, id, voce) {
    if (!this.dati.has(percorso)) this.dati.set(percorso, new Map());
    this.dati.get(percorso).set(id, JSON.stringify(voce));
    return Promise.resolve();
  };
  MotoreMemoria.prototype.leggi = function (percorso, id) {
    var r = this.dati.get(percorso);
    return Promise.resolve(r && r.has(id) ? JSON.parse(r.get(id)) : null);
  };
  MotoreMemoria.prototype.leggiTutti = function (percorso) {
    var r = this.dati.get(percorso);
    return Promise.resolve(r ? Array.from(r.values()).map(function (s) { return JSON.parse(s); }) : []);
  };

  /** In localStorage: per la modalità prova (Firebase spento). */
  function MotoreLocale(storage, prefisso) { this.storage = storage; this.prefisso = prefisso || 'fp-prova:'; }
  MotoreLocale.prototype._raccolta = function (percorso) {
    try { return JSON.parse(this.storage.getItem(this.prefisso + percorso) || '{}'); } catch (e) { return {}; }
  };
  MotoreLocale.prototype.scrivi = function (percorso, id, voce) {
    var r = this._raccolta(percorso);
    r[id] = voce;
    this.storage.setItem(this.prefisso + percorso, JSON.stringify(r));
    return Promise.resolve();
  };
  MotoreLocale.prototype.leggi = function (percorso, id) {
    var r = this._raccolta(percorso);
    return Promise.resolve(r[id] ? copia(r[id]) : null);
  };
  MotoreLocale.prototype.leggiTutti = function (percorso) {
    var r = this._raccolta(percorso);
    return Promise.resolve(Object.keys(r).map(function (k) { return copia(r[k]); }));
  };

  // ---------- Archivio ----------

  function Archivio(motore, opzioni) {
    opzioni = opzioni || {};
    if (!opzioni.uid) throw new Error('Archivio senza uid');
    this.motore = motore;
    this.uid = opzioni.uid;
    this.idCoppia = opzioni.idCoppia || null;
    this.orologio = opzioni.orologio || function () { return Date.now(); };
    this._giaAnnotate = {};
  }

  Archivio.prototype._percorsoRamo = function (nome, ramo) {
    if (ramo === 'coppia') {
      if (!this.idCoppia) throw ErroreDati('Lo spazio di coppia non è ancora stato creato.');
      return 'coppie/' + this.idCoppia + '/' + nome;
    }
    return 'utenti/' + this.uid + '/' + nome;
  };

  Archivio.prototype.percorso = function (raccolta) {
    var r = trova(raccolta);
    if (!r) throw ErroreDati('Raccolta sconosciuta: ' + raccolta);
    return this._percorsoRamo(raccolta, r.ramo);
  };

  Archivio.prototype.raccolteDisponibili = function () {
    var self = this;
    return Object.keys(RACCOLTE).filter(function (k) { return RACCOLTE[k].ramo === 'personale' || self.idCoppia; });
  };

  /** Annota il nome di una raccolta non di base. Se non riesce, il salvataggio della voce va avanti lo stesso. */
  Archivio.prototype._annota = function (nome, ramo) {
    var self = this;
    if (DI_BASE.indexOf(nome) !== -1 || self._giaAnnotate[nome]) return Promise.resolve();
    var percorso = self.percorso('impostazioni');
    var id = PREFISSO_ANNOTATA + nome;
    return self.motore.leggi(percorso, id).then(function (v) {
      if (v) return;
      return self.motore.scrivi(percorso, id, nuovaVoce({ nome: nome, ramo: ramo }, self.orologio(), id));
    }).then(function () { self._giaAnnotate[nome] = true; }, function (e) {
      console.warn('Raccolta non annotata: ' + nome, e);
    });
  };

  /** { nome: ramo } delle raccolte annotate nei dati. */
  Archivio.prototype._annotate = function () {
    return this.elenco('impostazioni', { ancheAnnullati: true }).then(function (voci) {
      var r = {};
      voci.forEach(function (v) {
        if (v.id.indexOf(PREFISSO_ANNOTATA) === 0 && nomeRaccoltaValido(v.nome) && RAMI.indexOf(v.ramo) !== -1) r[v.nome] = v.ramo;
      });
      return r;
    });
  };

  // ---------- Spazio di coppia ----------
  // Il documento coppie/{idCoppia} ha { membri: [email], nomi }. L'id è l'uid di chi lo crea:
  // due dispositivi non ne creano due. Il collegamento sta in impostazioni/coppia.

  /** Ritrova lo spazio di coppia, se c'è: imposta idCoppia e lo restituisce (altrimenti null). */
  Archivio.prototype.apriCoppia = function () {
    var self = this;
    if (self.idCoppia) return Promise.resolve(self.idCoppia);
    return self.leggi('impostazioni', ID_COPPIA).then(function (v) {
      if (v && !v.annullato && idValido(v.idCoppia)) self.idCoppia = v.idCoppia;
      return self.idCoppia;
    });
  };

  function controllaCoppia(v) {
    if (!Array.isArray(v.membri) || !v.membri.length || v.membri.some(function (m) { return typeof m !== 'string' || !m; })) {
      throw ErroreDati('Lo spazio di coppia deve avere almeno un\'email.', 'membri');
    }
  }

  Archivio.prototype._collegaCoppia = function (idCoppia) {
    var percorso = this.percorso('impostazioni');
    return this.motore.scrivi(percorso, ID_COPPIA, nuovaVoce({ idCoppia: idCoppia }, this.orologio(), ID_COPPIA));
  };

  /** Crea lo spazio di coppia: campi { membri: [email], nomi }. */
  Archivio.prototype.creaCoppia = function (campi) {
    var self = this;
    return self.apriCoppia().then(function (gia) {
      if (gia) throw ErroreDati('Lo spazio di coppia esiste già.');
      var v = nuovaVoce(campi, self.orologio(), self.uid);
      controllaCoppia(v);
      return self.motore.scrivi('coppie', v.id, v)
        .then(function () { return self._collegaCoppia(v.id); })
        .then(function () { self.idCoppia = v.id; return v; });
    });
  };

  /** Il documento dello spazio di coppia, o null. */
  Archivio.prototype.leggiCoppia = function () {
    var self = this;
    return self.apriCoppia().then(function (id) { return id ? self.motore.leggi('coppie', id) : null; });
  };

  Archivio.prototype.aggiornaCoppia = function (cambi) {
    var self = this;
    return self.leggiCoppia().then(function (v) {
      if (!v) throw ErroreDati('Lo spazio di coppia non è ancora stato creato.');
      var n = modifica(v, cambi, self.orologio());
      if (n === v) return v;
      controllaCoppia(n);
      return self.motore.scrivi('coppie', n.id, n).then(function () { return n; });
    });
  };

  Archivio.prototype.crea = function (raccolta, campi, id) {
    var self = this;
    return Promise.resolve().then(function () {
      var r = trova(raccolta);
      if (!r) throw ErroreDati('Raccolta sconosciuta: ' + raccolta);
      var v = nuovaVoce(Object.assign({}, r.predefiniti || {}, campi), self.orologio(), id);
      valida(raccolta, v);
      var percorso = self.percorso(raccolta);
      return self._annota(raccolta, r.ramo)
        .then(function () { return self.motore.scrivi(percorso, v.id, v); })
        .then(function () { return v; });
    });
  };

  Archivio.prototype.leggi = function (raccolta, id) {
    var self = this;
    return Promise.resolve().then(function () { return self.motore.leggi(self.percorso(raccolta), id); });
  };

  Archivio.prototype._cambia = function (raccolta, id, funzione) {
    var self = this;
    return this.leggi(raccolta, id).then(function (v) {
      if (!v) throw ErroreDati('Voce non trovata.');
      var n = funzione(v, self.orologio());
      if (n === v) return v;
      valida(raccolta, n);
      return self.motore.scrivi(self.percorso(raccolta), id, n).then(function () { return n; });
    });
  };

  Archivio.prototype.aggiorna = function (raccolta, id, cambi) {
    return this._cambia(raccolta, id, function (v, ora) { return modifica(v, cambi, ora); });
  };
  Archivio.prototype.annulla = function (raccolta, id) {
    return this._cambia(raccolta, id, annulla);
  };
  Archivio.prototype.ripristina = function (raccolta, id) {
    return this._cambia(raccolta, id, ripristina);
  };

  /**
   * Primo avvio: crea i conti di partenza con i saldi scritti dall'utente ({ banca: 12000, ... } in centesimi)
   * e le categorie di partenza. Le voci che esistono già (stesso id) non si toccano.
   * Se manca un saldo non crea niente.
   */
  Archivio.prototype.creaPartenza = function (saldiIniziali, dataSaldo) {
    var self = this;
    return Promise.resolve().then(function () {
      CONTI_DI_PARTENZA.forEach(function (c) {
        if (!Number.isInteger(saldiIniziali && saldiIniziali[c.id])) throw ErroreDati('Manca il saldo di «' + c.nome + '».', c.id);
      });
      data(dataSaldo, 'dataSaldoIniziale');
      var creati = { conti: 0, categorie: 0 };
      var lavori = CONTI_DI_PARTENZA.map(function (c) {
        return self.leggi('conti', c.id).then(function (c0) {
          if (c0) return;
          creati.conti++;
          return self.crea('conti', Object.assign({}, c, { saldoIniziale: saldiIniziali[c.id], dataSaldoIniziale: dataSaldo }), c.id);
        });
      }).concat(CATEGORIE_DI_PARTENZA.map(function (k) {
        return self.leggi('categorie', k.id).then(function (k0) {
          if (k0) return;
          creati.categorie++;
          return self.crea('categorie', k, k.id);
        });
      }));
      return Promise.all(lavori).then(function () { return creati; });
    });
  };

  /** Voci di una raccolta; le annullate solo se richiesto. */
  Archivio.prototype.elenco = function (raccolta, opzioni) {
    var anche = opzioni && opzioni.ancheAnnullati;
    var self = this;
    return Promise.resolve().then(function () { return self.motore.leggiTutti(self.percorso(raccolta)); })
      .then(function (voci) { return anche ? voci : voci.filter(function (v) { return !v.annullato; }); });
  };

  /**
   * Copia di sicurezza: tutte le voci, annullate comprese. Ci sono anche le raccolte annotate
   * nei dati da sezioni non caricate (`rami` dice dove stanno) e il documento di coppia.
   */
  Archivio.prototype.esporta = function () {
    var self = this;
    return self.apriCoppia().then(function () { return self._annotate(); }).then(function (annotate) {
      var tutti = {};
      Object.keys(RACCOLTE).forEach(function (n) { tutti[n] = RACCOLTE[n].ramo; });
      Object.keys(annotate).forEach(function (n) { if (!trova(n)) tutti[n] = annotate[n]; });
      var nomi = Object.keys(tutti).filter(function (n) { return tutti[n] === 'personale' || self.idCoppia; });
      var letture = nomi.map(function (n) { return self.motore.leggiTutti(self._percorsoRamo(n, tutti[n])); });
      var coppia = self.idCoppia ? self.motore.leggi('coppie', self.idCoppia) : Promise.resolve(null);
      return Promise.all([coppia, Promise.all(letture)]).then(function (letti) {
        var raccolte = {};
        var rami = {};
        nomi.forEach(function (n, i) { raccolte[n] = letti[1][i]; rami[n] = tutti[n]; });
        return { app: 'finanza-personale', formato: 1, esportato: self.orologio(), idCoppia: self.idCoppia, coppia: letti[0], rami: rami, raccolte: raccolte };
      });
    });
  };

  /** Se lo spazio di coppia manca, lo rimette com'era nella copia. */
  Archivio.prototype._ripristinaCoppia = function (copiaJson) {
    var self = this;
    var c = copiaJson.coppia;
    return self.apriCoppia().then(function (id) {
      if (id || !c || !idValido(c.id) || c.id !== copiaJson.idCoppia || !Array.isArray(c.membri)) return;
      return self.motore.scrivi('coppie', c.id, copia(c)).then(function () {
        self.idCoppia = c.id;
        var personali = copiaJson.raccolte.impostazioni;
        // Se il collegamento è nella copia, lo rimette il ripristino delle voci.
        if (Array.isArray(personali) && personali.some(function (v) { return v && v.id === ID_COPPIA; })) return;
        return self._collegaCoppia(c.id);
      });
    });
  };

  /**
   * Ripristino da copia. Non cancella niente: le voci che mancano nella copia restano.
   * Se una voce esiste ed è diversa, prende la versione della copia e mette in storia i valori sostituiti.
   */
  Archivio.prototype.ripristinaCopia = function (copiaJson) {
    var self = this;
    var esito = { nuove: 0, uguali: 0, sostituite: 0, scartate: 0 };
    if (!copiaJson || copiaJson.app !== 'finanza-personale' || typeof copiaJson.raccolte !== 'object') {
      return Promise.reject(ErroreDati('Il file non è una copia di Finanza personale.'));
    }
    var rami = copiaJson.rami || {};
    var annotate;
    var daAnnotare = {};
    function scrivi(percorso, voce) {
      return self.motore.leggi(percorso, voce.id).then(function (attuale) {
        if (!attuale) { esito.nuove++; return self.motore.scrivi(percorso, voce.id, copia(voce)); }
        if (uguali(attuale, voce)) { esito.uguali++; return; }
        var ora = self.orologio();
        var prima = {};
        Object.keys(Object.assign({}, attuale, voce)).forEach(function (k) {
          if (k === 'storia' || k === 'modificato') return;
          if (!uguali(attuale[k], voce[k])) prima[k] = copia(attuale[k]);
        });
        var nuova = copia(voce);
        var storia = (attuale.storia || []).length >= (voce.storia || []).length ? attuale.storia : voce.storia;
        nuova.storia = (storia || []).concat([{ quando: ora, cosa: 'ripristino-copia', prima: prima }]);
        nuova.modificato = ora;
        esito.sostituite++;
        return self.motore.scrivi(percorso, voce.id, nuova);
      });
    }
    return self._ripristinaCoppia(copiaJson).then(function () { return self._annotate(); }).then(function (a) {
      annotate = a;
      var lavori = [];
      Object.keys(copiaJson.raccolte).forEach(function (nome) {
        var voci = copiaJson.raccolte[nome];
        if (!Array.isArray(voci)) return;
        // Una raccolta sconosciuta (sezione non caricata) si ripristina senza controllarne il contenuto.
        var ramo = trova(nome) ? trova(nome).ramo : (rami[nome] === 'coppia' ? 'coppia' : annotate[nome] || 'personale');
        if (!nomeRaccoltaValido(nome) || (ramo === 'coppia' && !self.idCoppia)) { esito.scartate += voci.length; return; }
        voci.forEach(function (voce) {
          if (!voce || !idValido(voce.id) || !Number.isInteger(voce.schema)) { esito.scartate++; return; }
          daAnnotare[nome] = ramo;
          lavori.push(scrivi(self._percorsoRamo(nome, ramo), voce));
        });
      });
      return Promise.all(lavori);
    }).then(function () {
      // Dopo le voci: se la copia porta già l'annotazione, qui non se ne scrive un'altra.
      return Promise.all(Object.keys(daAnnotare).map(function (n) { return self._annota(n, daAnnotare[n]); }));
    }).then(function () { return esito; });
  };

  var Dati = {
    SCHEMA: SCHEMA,
    RACCOLTE: RACCOLTE,
    CATEGORIE_DI_PARTENZA: CATEGORIE_DI_PARTENZA,
    CONTI_DI_PARTENZA: CONTI_DI_PARTENZA,
    ErroreDati: ErroreDati,
    leggiImporto: leggiImporto,
    scriviImporto: scriviImporto,
    nuovoId: nuovoId,
    nuovaVoce: nuovaVoce,
    modifica: modifica,
    annulla: annulla,
    ripristina: ripristina,
    valida: valida,
    aggiungiRaccolta: aggiungiRaccolta,
    controlli: { testo: testo, centesimi: centesimi, data: data, scelta: scelta },
    Archivio: Archivio,
    MotoreMemoria: MotoreMemoria,
    MotoreLocale: MotoreLocale
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Dati;
  else radice.Dati = Dati;
})(typeof window !== 'undefined' ? window : this);
