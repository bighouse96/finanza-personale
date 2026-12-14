// Sezione Coppia (F5). Contratto: sessioni/dati.md («Sezioni»). Dati propri: sessioni/dati-coppia.md.
import './calcoli-coppia.js';

export default {
  avvia(contesto) {
    const riquadro = document.createElement('div');
    riquadro.className = 'vuoto';
    const titolo = document.createElement('p');
    titolo.textContent = 'In arrivo';
    const cosa = document.createElement('p');
    cosa.className = 'tenue';
    cosa.textContent = 'Spese di coppia.';
    riquadro.append(titolo, cosa);
    contesto.elemento.replaceChildren(riquadro);
  },
};
