/*
 * Calcoli del blocco (F9): impostazioni, quando bloccare, lettura della risposta del Face ID.
 * Dati descritti in sessioni/dati-blocco.md. Puro JavaScript, senza DOM.
 */
(function (radice) {
  'use strict';

  var MINUTI = [0, 1, 5, 15, 30]; // 0 = appena l'app va in secondo piano
  var MINUTI_PARTENZA = 5;

  /** Impostazioni lette da localStorage (testo JSON o null). Acceso solo se c'è una passkey. */
  function leggiImpostazioni(testo) {
    var d = {};
    try { d = JSON.parse(testo || '{}') || {}; } catch (e) { d = {}; }
    var id = typeof d.idPasskey === 'string' && d.idPasskey ? d.idPasskey : null;
    var utente = typeof d.idUtente === 'string' && d.idUtente ? d.idUtente : null;
    var minuti = MINUTI.indexOf(d.minuti) >= 0 ? d.minuti : MINUTI_PARTENZA;
    return { attivo: !!(d.attivo && id), idPasskey: id, idUtente: utente, minuti: minuti };
  }

  /**
   * Va chiesto lo sblocco al ritorno? `nascostoDa` è l'ora (ms) in cui l'app è andata in secondo piano.
   * Un orologio tornato indietro blocca: nel dubbio si chiede lo sblocco.
   */
  function deveBloccare(imp, nascostoDa, ora) {
    if (!imp || !imp.attivo) return false;
    if (typeof nascostoDa !== 'number') return false;
    if (ora < nascostoDa) return true;
    return ora - nascostoDa >= imp.minuti * 60000;
  }

  /** All'apertura dell'app si blocca sempre, se il blocco è acceso. */
  function bloccaAllApertura(imp) { return !!(imp && imp.attivo); }

  /**
   * authenticatorData di WebAuthn: 32 byte di impronta del sito, poi un byte di bandierine.
   * Bit 0 (UP) = utente presente, bit 2 (UV) = utente verificato (Face ID, impronta o codice).
   */
  function utenteVerificato(dati) {
    if (!dati || dati.length < 37) return false;
    return (dati[32] & 0x05) === 0x05;
  }

  function aBase64url(byte) {
    var s = '';
    for (var i = 0; i < byte.length; i++) s += String.fromCharCode(byte[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function daBase64url(testo) {
    var b = String(testo).replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    var s = atob(b);
    var byte = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) byte[i] = s.charCodeAt(i);
    return byte;
  }

  function etichettaMinuti(m) {
    if (m === 0) return 'Subito';
    return m === 1 ? '1 minuto' : m + ' minuti';
  }

  var CalcoliBlocco = {
    MINUTI: MINUTI,
    MINUTI_PARTENZA: MINUTI_PARTENZA,
    leggiImpostazioni: leggiImpostazioni,
    deveBloccare: deveBloccare,
    bloccaAllApertura: bloccaAllApertura,
    utenteVerificato: utenteVerificato,
    aBase64url: aBase64url,
    daBase64url: daBase64url,
    etichettaMinuti: etichettaMinuti,
  };

  if (typeof module === 'object' && module.exports) module.exports = CalcoliBlocco;
  radice.CalcoliBlocco = CalcoliBlocco;
})(typeof window !== 'undefined' ? window : globalThis);
