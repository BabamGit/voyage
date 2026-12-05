// Navigation par onglets : onglet actif, profondeur, sens des transitions, grand titre, bouton central.
import assert from 'node:assert/strict';
import { mapCompact, TABS, tabForHash, screenDepth, navDirection, collapseProgress, createAction, appNavHtml } from '../src/appnav.js';
import { pickNow, nowLabel } from '../src/home-now.js';
import { readFileSync } from 'node:fs';

// 5 onglets, « Créer » au centre
assert.deepEqual(TABS.map((t) => t.id), ['home', 'trips', 'create', 'reminders', 'profile']);
assert.equal(TABS[2].action, true);

// Onglet actif
for (const [h, tab] of [
  ['', 'home'], ['#', 'home'], ['#/', 'home'], ['#/voyages', 'trips'], ['#/archives', 'trips'], ['#/voyage/abc123', 'trips'],
  ['#/rappels', 'reminders'], ['#/profil', 'profile'], ['#/parametres', 'profile'], ['#/badges', 'profile'],
  ['#/mentions', 'profile'], ['#/mentions/confidentialite', 'profile'], ['#/connexion', 'profile'], ['#/inconnu', 'home'], ['#/voyages/', 'trips'],
]) assert.equal(tabForHash(h), tab, h);

// Profondeur
assert.equal(screenDepth('#/'), 0);
assert.equal(screenDepth('#/voyages'), 0);
assert.equal(screenDepth('#/rappels'), 0);
assert.equal(screenDepth('#/voyage/x'), 1);
assert.equal(screenDepth('#/parametres'), 1);
assert.equal(screenDepth('#/mentions/conditions'), 2);

// Transitions
assert.equal(navDirection('#/', '#/voyage/t1'), 'forward', 'accueil → voyage : écran poussé');
assert.equal(navDirection('#/voyage/t1', '#/'), 'back');
assert.equal(navDirection('#/voyages', '#/voyage/t1'), 'forward');
assert.equal(navDirection('#/voyage/t1', '#/voyages'), 'back');
assert.equal(navDirection('#/', '#/rappels'), 'fade', 'changement d’onglet');
assert.equal(navDirection('#/rappels', '#/profil'), 'fade');
assert.equal(navDirection('#/profil', '#/parametres'), 'forward');
assert.equal(navDirection('#/parametres', '#/mentions'), 'forward');
assert.equal(navDirection('#/mentions', '#/parametres'), 'back');
assert.equal(navDirection('#/voyages', '#/archives'), 'fade', 'segment En cours / Archivés');
assert.equal(navDirection('#/', '#/'), 'none');
assert.equal(navDirection('', '#/'), 'none');

// Grand titre
assert.equal(collapseProgress(0), 0);
assert.equal(collapseProgress(8), 0);
assert.equal(collapseProgress(40), 0.5);
assert.equal(collapseProgress(72), 1);
assert.equal(collapseProgress(5000), 1);
assert.equal(collapseProgress(-30), 0);
assert.equal(collapseProgress('abc'), 0);
assert.equal(collapseProgress(20, 0), 1);

// Bouton central
assert.deepEqual(createAction('#/'), { mode: 'trip', label: 'Créer' });
assert.deepEqual(createAction('#/rappels'), { mode: 'trip', label: 'Créer' });
assert.deepEqual(createAction('#/voyage/t1'), { mode: 'item', label: 'Ajouter' });
assert.equal(createAction('#/voyage/t1', { canEditTrip: false }).mode, 'none');
assert.equal(createAction('#/', { canCreate: false }).mode, 'none');

// HTML : un seul onglet actif, aria-current, badge plafonné, bouton désactivé si action impossible
const html = appNavHtml('trips', { badges: { reminders: 12 } });
assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
assert.match(html, /data-appnav="trips"[^>]*aria-current="page"/);
assert.match(html, />9\+</);
assert.match(appNavHtml('home', { create: { mode: 'none', label: 'Créer' } }), /data-appnav="create"[^>]*disabled/);
for (const t of TABS.filter((x) => !x.action)) assert.match(html, new RegExp(`href="${t.hash.replace('/', '\\/')}"`));

// Carte « Prochaine étape »
const T = (id, start, end, extra = {}) => ({ id, start, end, items: [], ...extra });
const today = '2026-12-04';
assert.equal(pickNow([], today), null);
assert.equal(pickNow([T('a', '2026-12-01', '2026-12-10')], 'pas une date'), null);
let n = pickNow([T('a', '2026-12-03', '2026-12-05'), T('b', '2027-01-13', '2027-01-15')], today);
assert.equal(n.kind, 'live'); assert.equal(n.trip.id, 'a'); assert.equal(n.day, 2); assert.equal(n.total, 3);
assert.equal(nowLabel(n), 'Jour 2 sur 3');
n = pickNow([T('a', '2026-12-03', '2026-12-05', { archived: true }), T('b', '2026-12-05'), T('c', '2026-12-20')], today);
assert.equal(n.kind, 'soon'); assert.equal(n.trip.id, 'b'); assert.equal(n.inDays, 1); assert.equal(nowLabel(n), 'Demain');
assert.equal(pickNow([T('c', '2027-12-20')], today), null, 'au-delà de l’horizon');
assert.equal(nowLabel(pickNow([T('d', '2026-12-04')], today)), 'Aujourd’hui');
assert.equal(pickNow([T('e', '2026-11-01', '2026-11-03')], today), null, 'voyage terminé');
// fin avant début : traité comme un jour
assert.equal(pickNow([T('f', '2026-12-04', '2026-12-01')], today).total, 1);

// Les anciens accès sont toujours câblés (menu latéral et icônes d'en-tête remplacés)
const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
for (const needle of ["'#/archives'", "'#/voyages'", "'#/rappels'", 'openNotifSettings()', "location.hash = '#/parametres'", 'confirmLogout(false)', 'openJoinSheet()', 'mountAppNav(']) assert.ok(main.includes(needle), needle);
assert.ok(!main.includes("querySelector('#menuBtn').onclick = () => openSideNav()"), 'menu hamburger retiré');
console.log('appnav: ok');

// CSS : barre au-dessus de la zone sûre, cibles ≥ 44 px, mouvement réduit respecté
{
  const { readFileSync: rf } = await import('node:fs');
  const css = rf(new URL('../src/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /\.appnav \{[^}]*var\(--safe-b\)/, 'barre : zone sûre du bas');
  assert.match(css, /\.appnav-tab, \.appnav-create \{[^}]*min-height: 48px; min-width: 44px/, 'onglets ≥ 44 px');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^]*#app\.screen-forward/, 'transitions coupées si mouvement réduit');
  assert.match(css, /@media \(min-width: 900px\) \{[^]*margin-left: var\(--rail-w\)/, 'bureau : rail latéral');
  console.log('appnav css: ok');
}

// Carte de la fiche voyage : se réduit au défilement, avec hystérésis
assert.equal(mapCompact(0, false), false);
assert.equal(mapCompact(70, false), false);
assert.equal(mapCompact(71, false), true);
assert.equal(mapCompact(40, true), true, 'reste réduite entre les deux seuils');
assert.equal(mapCompact(8, true), false);
assert.equal(mapCompact('x', false), false);
{
  const { readFileSync: rf2 } = await import('node:fs');
  const css2 = rf2(new URL('../src/mobile.css', import.meta.url), 'utf8');
  assert.match(css2, /\.trip-layout\.map-compact:not\(\.show-map\) \.map-pane \{ height: 112px/, 'carte réduite');
  assert.match(css2, /\.appnav \{[^}]*bottom: calc\(10px \+ var\(--safe-b\)\)[^}]*border-radius: 30px/, 'barre flottante arrondie');
  assert.match(css2, /--hero-photo: url\('\.\/assets\/sky-header\.webp'\)/, 'ciel photo de l’en-tête');
  console.log('appnav v2: ok');
}
