// Écrans de connexion « app mobile » : ciel + logo, feuille blanche arrondie, grands champs et boutons (sans navigateur).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let n = 0; const t = (name, fn) => { fn(); n++; console.log('✓', name); };
const read = (f) => readFileSync(f, 'utf8');
const accounts = read('src/accounts.js'), native = read('src/native.js'), css = read('src/login.css'), ui = read('src/login-ui.js'), legal = read('src/legal.js');

t('connexion à comptes et connexion native partagent le même habillage (ciel, logo, feuille)', () => {
  assert.match(ui, /class="nl-hero"/);
  assert.match(ui, /class="hero-brand"/);
  assert.match(ui, /class="nl-sheet"/);
  assert.match(accounts, /loginShellHtml\(/);
  assert.match(native, /loginShellHtml\(/);
  assert.equal(/nl-card/.test(accounts + native + css), false);
});
t('chaque étape a son titre : connexion, inscription, code, oubli, nouveau mot de passe, lien e-mail', () => {
  for (const k of ['welcome', 'signin', 'signup', 'confirm', 'forgot', 'reset', 'email', 'code']) assert.match(accounts, new RegExp(`\\b${k}: \\['`));
  for (const step of ['signin', 'signup', 'confirm', 'forgot', 'reset', 'email', 'code']) assert.match(accounts, new RegExp(`data-step="${step}"`));
  assert.match(accounts, /setStep\('code'\)/);
  assert.match(accounts, /setStep\('email'\)/);
  assert.match(accounts, /setStep\(name\)/);
});
t('mode hors-ligne conservé sur tous les écrans', () => {
  assert.match(accounts, /data-offline/);
  assert.match(accounts, /querySelector\('\[data-offline\]'\)\.onclick = \(\) => done\(false\)/);
  assert.match(native, /data-offline/);
});
t('Google et Apple ont le même gabarit (grand bouton arrondi), Apple suit le thème de l’appli', () => {
  assert.match(css, /\.native-login \.al-providers \.btn \{[^}]*display: inline-flex/);
  assert.match(css, /\.native-login \.btn \{[^}]*min-height: 56px[^}]*border-radius: 999px/);
  assert.match(css, /\[data-theme='dark'\] \.native-login \.al-apple/);
  assert.equal(/prefers-color-scheme/.test(css + read('src/accounts.css')), false);
});
t('grands champs de saisie, 16 px minimum (pas de zoom iOS)', () => {
  assert.match(css, /\.native-login input \{[^}]*min-height: 56px/);
  assert.match(css, /\.native-login input \{[^}]*font-size: 16px/);
});
t('ordinateur : le ciel remplit la fenêtre et la feuille devient une carte centrée', () => {
  assert.match(css, /@media \(min-width: 760px\)[\s\S]*\.native-login \.nl-sheet[\s\S]*width: min\(460px, 100%\)/);
});
t('feuille et logo respectent les zones sûres (encoche, barre de gestes)', () => {
  assert.match(css, /var\(--safe-t\)/);
  assert.match(css, /var\(--safe-b\)/);
});
t('les conditions d’utilisation s’ouvrent par-dessus et bloquent l’écran dessous', () => {
  assert.match(legal, /querySelector\('\.nl-scroll, \.nl-card'\)/);
  assert.match(css, /\.native-login \.nl-scroll \{[^}]*position: absolute; inset: 0; overflow-y: auto/);
});

console.log(`\n${n} tests écrans de connexion`);
