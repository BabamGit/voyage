// Navigation « application mobile » : barre d'onglets fixe en bas (latérale sur grand écran),
// sens des transitions d'écran et en-tête à grand titre qui se réduit au défilement.
// Les fonctions pures (tabForHash, screenDepth, navDirection, collapseProgress, createAction) sont testées
// dans tests/appnav.test.mjs ; le montage DOM (mountAppNav) ne contient aucune logique métier.
import { icon } from './icons.js';

/** Onglets, dans l'ordre d'affichage. « create » est une action (bouton central), pas un écran. */
export const TABS = [
  { id: 'home', label: 'Accueil', icon: 'home', hash: '#/' },
  { id: 'trips', label: 'Voyages', icon: 'luggage', hash: '#/voyages' },
  { id: 'create', label: 'Créer', icon: 'plus', action: true },
  { id: 'reminders', label: 'Rappels', icon: 'bell', hash: '#/rappels' },
  { id: 'profile', label: 'Profil', icon: 'user', hash: '#/profil' },
];

const norm = (hash) => (!hash || hash === '#' || hash === '#/' ? '#/' : String(hash).replace(/\/+$/, ''));

/** Onglet actif pour une adresse (#/…). Tout écran appartient à un onglet. */
export function tabForHash(hash) {
  const h = norm(hash);
  if (h === '#/') return 'home';
  if (h === '#/voyages' || h === '#/archives' || h.startsWith('#/voyage/')) return 'trips';
  if (h === '#/rappels') return 'reminders';
  if (/^#\/(profil|parametres|badges|connexion|mentions)(\/|$)/.test(h)) return 'profile';
  return 'home';
}

/** Profondeur dans la pile de l'onglet : 0 = racine d'onglet, 1 = écran poussé, 2 = sous-écran. */
export function screenDepth(hash) {
  const h = norm(hash);
  if (['#/', '#/voyages', '#/archives', '#/rappels', '#/profil'].includes(h)) return 0;
  if (h.startsWith('#/voyage/')) return 1;
  if (/^#\/mentions(\/|$)/.test(h)) return 2;
  if (/^#\/(parametres|badges|connexion)$/.test(h)) return 1;
  return 0;
}

/**
 * Transition entre deux écrans : changement d'onglet → fondu ; même onglet, plus profond → glissement
 * depuis la droite (« forward ») ; moins profond → retour (« back ») ; sinon aucune.
 * Exception : ouvrir un voyage depuis l'Accueil est un écran poussé (forward), comme depuis Voyages.
 */
export function navDirection(from, to) {
  const a = norm(from), b = norm(to);
  if (a === b) return 'none';
  const da = screenDepth(a), db = screenDepth(b);
  const ta = tabForHash(a), tb = tabForHash(b);
  if (ta !== tb) {
    if (db > da) return 'forward';
    if (db < da && da > 0) return 'back';
    return 'fade';
  }
  if (db > da) return 'forward';
  if (db < da) return 'back';
  return 'fade';
}

/** Avancement 0 → 1 de la réduction du grand titre selon le défilement (bornes incluses). */
export function collapseProgress(scrollY, range = 64, start = 8) {
  const y = Number(scrollY) || 0;
  if (range <= 0) return y > start ? 1 : 0;
  return Math.min(1, Math.max(0, (y - start) / range));
}

/** Bouton central : dans un voyage il ajoute une étape, ailleurs il crée un voyage. */
export function createAction(hash, { canCreate = true, canEditTrip = true } = {}) {
  const h = norm(hash);
  if (h.startsWith('#/voyage/')) return canEditTrip ? { mode: 'item', label: 'Ajouter' } : { mode: 'none', label: 'Ajouter' };
  return canCreate ? { mode: 'trip', label: 'Créer' } : { mode: 'none', label: 'Créer' };
}

/** HTML de la barre (sans état global). */
export function appNavHtml(active, { create = { mode: 'trip', label: 'Créer' }, badges = {} } = {}) {
  return TABS.map((t) => {
    if (t.action) {
      const off = create.mode === 'none';
      return `<button type="button" class="appnav-create" data-appnav="create" aria-label="${create.label}"${off ? ' disabled' : ''}>
        <span class="appnav-create-btn">${icon('plus', 26)}</span><span class="appnav-label">${create.label}</span></button>`;
    }
    const on = t.id === active;
    const n = badges[t.id];
    return `<a class="appnav-tab${on ? ' active' : ''}" href="${t.hash}" data-appnav="${t.id}"${on ? ' aria-current="page"' : ''}>
      <span class="appnav-ico">${icon(t.icon, 24)}${n ? `<em class="appnav-badge" aria-label="${n} à venir">${n > 9 ? '9+' : n}</em>` : ''}</span><span class="appnav-label">${t.label}</span></a>`;
  }).join('');
}

/**
 * Monte la barre d'onglets une seule fois (hors de #app, donc conservée entre les écrans).
 * - onCreate(mode) : bouton central ; - getContext() : { canCreate, canEditTrip, badges }.
 * Re-taper l'onglet actif ramène en haut de l'écran (comportement iOS/Android).
 */
export function mountAppNav({ onCreate, getContext = () => ({}), onReselect } = {}) {
  const nav = document.createElement('nav');
  nav.className = 'appnav';
  nav.id = 'appnav';
  nav.setAttribute('aria-label', 'Navigation principale');
  document.body.appendChild(nav);
  const update = () => {
    const ctx = getContext() || {};
    const hash = location.hash || '#/';
    nav.innerHTML = appNavHtml(tabForHash(hash), { create: createAction(hash, ctx), badges: ctx.badges || {} });
  };
  nav.addEventListener('click', (e) => {
    const el = e.target.closest('[data-appnav]');
    if (!el) return;
    const id = el.dataset.appnav;
    if (id === 'create') { e.preventDefault(); const a = createAction(location.hash, getContext() || {}); if (a.mode !== 'none') onCreate?.(a.mode); return; }
    const tab = TABS.find((t) => t.id === id);
    if (tab && tabForHash(location.hash) === id) {
      e.preventDefault();
      if (norm(location.hash) !== tab.hash) location.hash = tab.hash; // remonte à la racine de l'onglet
      else onReselect?.(id);
    }
  });
  update();
  return { el: nav, update };
}

/** Grand titre : ajoute .collapsed à l'en-tête quand on a défilé (rAF, passif). */
export function bindLargeTitle(header, { scroller = window, range = 64 } = {}) {
  if (!header) return () => {};
  let raf = 0;
  const read = () => (scroller === window ? window.scrollY : scroller.scrollTop);
  const apply = () => {
    raf = 0;
    const p = collapseProgress(read(), range);
    header.style.setProperty('--collapse', p.toFixed(3));
    header.classList.toggle('collapsed', p >= 1);
  };
  const on = () => { if (!raf) raf = requestAnimationFrame(apply); };
  scroller.addEventListener('scroll', on, { passive: true });
  apply();
  return () => scroller.removeEventListener('scroll', on);
}

/** Transition d'écran sur #app (classe retirée après l'animation ; désactivée par prefers-reduced-motion en CSS). */
export function animateScreen(el, dir) {
  if (!el || !dir || dir === 'none') return;
  el.classList.remove('screen-forward', 'screen-back', 'screen-fade');
  void el.offsetWidth; // relance l'animation
  el.classList.add(`screen-${dir}`);
  clearTimeout(el._screenT);
  el._screenT = setTimeout(() => el.classList.remove(`screen-${dir}`), 420);
}

// Fiche voyage (téléphone) : la carte se réduit quand on fait défiler le programme.
// Hystérésis (réduit au-delà de 70 px, redéployé près du haut) pour éviter tout clignotement.
export function mapCompact(scrollTop, wasCompact = false, { enter = 70, leave = 8 } = {}) {
  const y = Number(scrollTop) || 0;
  return wasCompact ? y > leave : y > enter;
}
