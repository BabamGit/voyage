// Thème clair par défaut : nouvelle installation ou aucune préférence enregistrée = clair.
// Le choix « Automatique » ou « Sombre » (Profil › Paramètres › Apparence) reste possible et mémorisé.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { THEMES, DEFAULT_THEME, THEME_KEY, readTheme, isDarkTheme } from '../src/theme.js';

let n = 0; const t = (name, fn) => { fn(); n++; console.log('✓', name); };
const mem = (v) => ({ getItem: (k) => (k === THEME_KEY && v !== undefined ? v : null) });

t('aucune préférence : clair, même si le téléphone est en sombre', () => {
  assert.equal(DEFAULT_THEME, 'light');
  assert.equal(readTheme(mem(undefined)), 'light');
  assert.equal(isDarkTheme(readTheme(mem(undefined)), true), false);
  assert.equal(isDarkTheme(readTheme(mem(undefined)), false), false);
});
t('valeur inconnue ou stockage illisible : clair', () => {
  assert.equal(readTheme(mem('violet')), 'light');
  assert.equal(readTheme(mem('')), 'light');
  assert.equal(readTheme({ getItem() { throw new Error('refusé'); } }), 'light');
});
t('choix de l’utilisateur conservés : clair, sombre, automatique', () => {
  assert.equal(readTheme(mem('light')), 'light');
  assert.equal(readTheme(mem('dark')), 'dark');
  assert.equal(readTheme(mem('auto')), 'auto');
  assert.equal(isDarkTheme('dark', false), true);
  assert.equal(isDarkTheme('auto', true), true);
  assert.equal(isDarkTheme('auto', false), false);
  assert.equal(isDarkTheme('light', true), false);
});
t('les trois choix restent proposés dans les paramètres', () => {
  assert.deepEqual(THEMES, ['auto', 'light', 'dark']);
  const main = readFileSync('src/main.js', 'utf8');
  assert.match(main, /let theme = readTheme\(\)/);
  assert.match(main, /THEMES\.map\(\(t\) => `<button[^`]*data-set-theme/);
  assert.match(main, /localStorage\.setItem\(THEME_KEY, t\)/);
  assert.equal(/THEMES\.includes\(localStorage\.getItem\('voyage\.theme'\)\) \? [^;]*: 'auto'/.test(main), false);
});
t('écran de démarrage (index.html) et barre d’état : même règle, pas de sombre « par défaut du téléphone »', () => {
  const html = readFileSync('index.html', 'utf8');
  assert.match(html, /t === 'dark' \|\| \(t === 'auto' && matchMedia/);
  assert.equal(/t !== 'light'/.test(html), false);
  const native = readFileSync('src/native.js', 'utf8');
  assert.match(native, /isDarkTheme\(readTheme\(\)/);
});

console.log(`\n${n} tests thème par défaut`);
