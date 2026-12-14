// Sezione Detrazioni 730 (F6), un riquadro dentro Altro.
// Contratto: sessioni/dati.md («Sezioni»). Dati propri: sessioni/dati-detrazioni.md.
import './calcoli-detrazioni.js';

export default {
  avvia(contesto) {
    const scheda = document.createElement('div');
    scheda.className = 'scheda';
    const titolo = document.createElement('h2');
    titolo.textContent = 'Detrazioni 730';
    const testo = document.createElement('p');
    testo.className = 'tenue';
    testo.textContent = 'In arrivo';
    scheda.append(titolo, testo);
    contesto.elemento.replaceChildren(scheda);
  },
};
