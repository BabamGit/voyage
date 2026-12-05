// Paramètres : préférence de retour haptique respectée ; plus aucune fonction d'import.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const buzz = [];
Object.defineProperty(globalThis, 'navigator', { value: { vibrate: (ms) => { buzz.push(ms); return true; }, userAgent: 'node' }, configurable: true });
const out = join(tmpdir(), `native-${process.pid}.mjs`);
await build({ entryPoints: ['src/native.js'], bundle: true, format: 'esm', platform: 'neutral', outfile: out, define: { 'import.meta.env': '{}' }, logLevel: 'error', mainFields: ['module', 'main'] });
const { haptic, hapticsEnabled, setHapticsEnabled } = await import(pathToFileURL(out).href + '?' + Date.now());

await test('retour haptique : activé par défaut, vibre sur le web', () => {
  assert.equal(hapticsEnabled(), true);
  haptic(10);
  assert.deepEqual(buzz, [10]);
});
await test('retour haptique désactivé : aucune vibration ; réactivé : vibre de nouveau (préférence voyage.haptics)', () => {
  setHapticsEnabled(false);
  assert.equal(store.get('voyage.haptics'), 'off');
  haptic(12); haptic(6);
  assert.deepEqual(buzz, [10]);
  setHapticsEnabled(true);
  assert.equal(store.get('voyage.haptics'), 'on');
  haptic(8);
  assert.deepEqual(buzz, [10, 8]);
});
await test('import supprimé : plus de bouton, de fonction ni de code de restauration', () => {
  const main = readFileSync('src/main.js', 'utf8'), backup = readFileSync('src/backup.js', 'utf8');
  assert.doesNotMatch(main, /importFile|importVoyageFile|Importer un voyage/);
  assert.doesNotMatch(backup, /importVoyageFile|fromB64/);
  assert.match(main, /#\/parametres/);
  // barre d’onglets : Paramètres depuis Profil, Voyages en cours / archivés dans l’onglet Voyages
  assert.match(main, /prefsRow\('profSettings'/);
  assert.match(main, /href="#\/voyages"/);
  assert.match(main, /href="#\/archives"/);
  assert.match(main, /mountAppNav\(/);
  assert.match(main, /id="displayName"/);
  assert.match(main, /Nom d’utilisateur/);
  assert.doesNotMatch(main, /id="themeBtn"/);
});
await test('créer un voyage demande ensuite nous-mêmes ou l’agent', () => {
  const main = readFileSync('src/main.js', 'utf8');
  const ob = readFileSync('src/onboarding.js', 'utf8');
  assert.doesNotMatch(main, /id="emptyAI"/);
  assert.match(main, /id="emptyNew"/);
  assert.match(main, /#emptyNew'\)\?\.addEventListener\('click', askCreate\)/);
  assert.match(main, /#newTrip'\)\?\.addEventListener\('click', askCreate\)/);
  assert.match(ob, /Nous-mêmes/);
  assert.match(ob, /Par l’agent/);
  const choice = ob.slice(ob.indexOf('function openNewTripChoice'), ob.indexOf('/* ------------------------------ Questionnaire'));
  assert.doesNotMatch(choice, /onJoin|Rejoindre/);
});
await test('le calendrier de l’agent garde Dates, Mois et Durée, et la dernière question est une phrase', () => {
  const ob = readFileSync('src/onboarding.js', 'utf8');
  const css = readFileSync('src/style.css', 'utf8');
  const step = ob.slice(ob.indexOf('function stepHtml'), ob.indexOf('function render'));
  const render = ob.slice(ob.indexOf('function render()'), ob.indexOf('const refreshNext'));
  assert.doesNotMatch(step, /ob-seg/);
  assert.match(render, /ob-seg-pin[\s\S]*class="ob-body"/);
  assert.match(ob, /data-dmode="dates"/);
  assert.match(ob, /data-dmode="month"/);
  assert.match(ob, /data-dmode="days"/);
  assert.match(ob, /wrap\.querySelectorAll\('\[data-dmode\]'\)/);
  assert.match(css, /\.ob-seg-pin \{[^}]*flex:\s*none/);
  assert.match(ob, /Décris-moi en une phrase ce que tu aimerais/);
  assert.doesNotMatch(ob, /Des souhaits particuliers/);
  assert.match(ob, /id="obWishes"/);
  assert.match(ob, /s\.wishes = wishes\.value/);
});
await test('profil et paramètres sont deux écrans, la déconnexion est dans Profil', () => {
  const main = readFileSync('src/main.js', 'utf8');
  assert.doesNotMatch(main, /function openSideNav/);
  const profilAll = main.slice(main.indexOf('function renderProfile'), main.indexOf('function renderSettings'));
  assert.match(profilAll, /id="profLogout"/);
  assert.match(profilAll, /Se déconnecter/);
  assert.match(profilAll, /confirmLogout\(false\)/);
  assert.match(profilAll, /#\/parametres/);
  const security = main.slice(main.indexOf('async function openSecuritySettings'), main.indexOf('/* ============================ Formulaire voyage'));
  assert.doesNotMatch(security, /logoutBtn|Se déconnecter/);
  assert.match(security, /id="logoutAllBtn"/);
  const profil = main.slice(main.indexOf('function renderProfile'), main.indexOf('function renderSettings'));
  const settings = main.slice(main.indexOf('function renderSettings'), main.indexOf('async function renderConnexion'));
  assert.match(profil, /renderPrefsShell\('Profil'/);
  assert.match(profil, /id="displayName"/);
  assert.match(profil, /Mes goûts/);
  assert.match(profil, /setAccount/);
  assert.match(profil, /badgesHtml\(\)/);
  assert.match(profil, /class="badges-embed"/);
  assert.doesNotMatch(profil, /setLang|setHaptics|setNotif|setFlight|setLegal/); // raccourcis Profil : ids prof*
  assert.match(settings, /renderPrefsShell\('Paramètres'/);
  assert.match(settings, /setLang/);
  assert.match(settings, /id="setHaptics"/);
  assert.match(settings, /setNotif/);
  assert.match(settings, /setLegal/);
  assert.doesNotMatch(settings, /displayName|Mes goûts|setAccount|setBadges|badgesHtml/);
});
console.log(`\n${n} tests paramètres OK`);
