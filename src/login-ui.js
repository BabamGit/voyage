// Écrans de connexion « app mobile » : ciel + logo Voyage en haut, feuille blanche arrondie dessous (comme l'accueil).
// Partagé par la connexion à comptes (accounts.js) et la connexion par mot de passe de l'app native (native.js).
import { icon } from './icons.js';
import './login.css';

/** En-tête : ciel, avion et nom de l'application. */
export const loginHeroHtml = (tagline = 'Vos voyages, partout avec vous') => `
  <header class="nl-hero">
    <div class="hero-brand"><span class="hero-plane">${icon('send', 34)}</span><h1>Voyage</h1></div>
    <p class="nl-tag">${tagline}</p>
  </header>`;

/** Écran complet : `sheet` = contenu de la feuille blanche. */
export const loginShellHtml = (sheet, { tag } = {}) => `<div class="nl-scroll">${loginHeroHtml(tag)}<div class="nl-sheet">${sheet}</div></div>`;
