// Sezione Risparmi (F4). Contratto: sessioni/dati.md («Sezioni»). Dati propri: sessioni/dati-risparmi.md.
import './calcoli-risparmi.js';

export default {
  avvia(contesto) {
    const riquadro = document.createElement('div');
    riquadro.className = 'vuoto';
    const titolo = document.createElement('p');
    titolo.textContent = 'In arrivo';
    const cosa = document.createElement('p');
    cosa.className = 'tenue';
    cosa.textContent = 'Obiettivi e patrimonio.';
    riquadro.append(titolo, cosa);
    contesto.elemento.replaceChildren(riquadro);
  },
};
