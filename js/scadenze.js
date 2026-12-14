// Sezione Scadenze (F2). Contratto: sessioni/dati.md («Sezioni»). Dati propri: sessioni/dati-scadenze.md.
import './calcoli-scadenze.js';

export default {
  avvia(contesto) {
    const riquadro = document.createElement('div');
    riquadro.className = 'vuoto';
    const titolo = document.createElement('p');
    titolo.textContent = 'In arrivo';
    const cosa = document.createElement('p');
    cosa.className = 'tenue';
    cosa.textContent = 'Abbonamenti, rate e scadenze.';
    riquadro.append(titolo, cosa);
    contesto.elemento.replaceChildren(riquadro);
  },
};
