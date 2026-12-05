// Lecture des textes légaux par-dessus l’écran de connexion, sans quitter cet écran.
import { icon } from './icons.js';
import { LEGAL_TITLE, LEGAL_SECTIONS, escLegal, legalBodyHtml } from '../shared/legal.js';

const known = new Set(LEGAL_SECTIONS.map((s) => s.id));

/** Affiche les textes par-dessus `parent` (l’écran de connexion). Retour ferme seulement cette lecture. */
export function showLegalReader(parent, sectionId = '') {
  const sid = known.has(sectionId) ? sectionId : '';
  const panel = document.createElement('div');
  panel.className = 'legal-reader';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', LEGAL_TITLE);
  panel.innerHTML = `
    <header class="topbar">
      <button type="button" class="icon-btn" data-back aria-label="Retour">${icon('back')}</button>
      <div class="brand"><h1 class="set-title">${escLegal(LEGAL_TITLE)}</h1></div>
    </header>
    <main class="legal-page">${legalBodyHtml()}</main>`;
  const card = parent.querySelector('.nl-scroll, .nl-card');
  if (card) card.inert = true;
  const close = () => {
    document.removeEventListener('keydown', onKey);
    if (card) card.inert = false;
    panel.remove();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const jump = (id) => {
    if (!known.has(id)) { panel.scrollTop = 0; return; }
    panel.querySelector(`#${id}`)?.scrollIntoView({ block: 'start' });
  };
  panel.querySelector('[data-back]').onclick = close;
  panel.querySelectorAll('[data-legal-link]').forEach((a) => {
    a.addEventListener('click', (e) => { e.preventDefault(); jump(a.dataset.legalLink || ''); });
  });
  document.addEventListener('keydown', onKey);
  parent.appendChild(panel);
  panel.querySelector('[data-back]').focus();
  if (sid) jump(sid);
}
