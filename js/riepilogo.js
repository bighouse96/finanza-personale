// Sezione Riepilogo (F3). Contratto: sessioni/dati.md («Sezioni»). Dati propri: sessioni/dati-riepilogo.md.
import './calcoli-riepilogo.js';

export default {
  avvia(contesto) {
    const riquadro = document.createElement('div');
    riquadro.className = 'vuoto';
    const titolo = document.createElement('p');
    titolo.textContent = 'In arrivo';
    const cosa = document.createElement('p');
    cosa.className = 'tenue';
    cosa.textContent = 'Riepiloghi del mese e budget.';
    riquadro.append(titolo, cosa);
    contesto.elemento.replaceChildren(riquadro);
  },
};
