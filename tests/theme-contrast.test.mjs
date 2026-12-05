// Thème pastel : vérifie les contrastes WCAG AA (≥ 4,5:1 pour le texte courant) des paires de couleurs des jetons CSS,
// clair et sombre. Lit directement src/style.css (:root et [data-theme='dark']).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const cssMobile = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8'); // jetons de la refonte mobile (--now-bg…)
function block(src, sel) {
  const i = src.indexOf(sel + ' {'); assert.ok(i >= 0, sel);
  return src.slice(i, src.indexOf('\n}', i));
}
function tokens(sel) {
  const t = {};
  for (const src of [css, cssMobile]) for (const m of block(src, sel).matchAll(/(--[\w-]+):\s*([^;]+);/g)) t[m[1]] = m[2].trim();
  return t;
}
const light = tokens(':root');
const dark = { ...light, ...tokens("[data-theme='dark']") };

const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = (h) => { const n = parseInt(h.slice(1), 16); return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

function resolve(T, v, depth = 0) {
  if (v == null) return null;
  const m = /^var\((--[\w-]+)\)$/.exec(v.trim());
  if (m && depth < 5) return resolve(T, T[m[1]], depth + 1);
  return v;
}
/** Toutes les couleurs hexadécimales d'un jeton (un dégradé donne plusieurs arrêts). */
function hexes(T, name) {
  const v = resolve(T, T[name]); assert.ok(v, name);
  const found = v.match(/#[0-9a-fA-F]{6}\b/g);
  assert.ok(found?.length, `${name} : couleur introuvable dans « ${v} »`);
  return found;
}
let n = 0;
function check(T, label, fg, bg, min = 4.5) {
  for (const f of (fg.startsWith("#") ? [fg] : hexes(T, fg))) for (const b of (bg.startsWith('#') ? [bg] : hexes(T, bg))) {
    const r = ratio(f, b); n++;
    assert.ok(r >= min, `${label} : ${fg} (${f}) sur ${bg} (${b}) = ${r.toFixed(2)}:1 < ${min}`);
  }
}

const days = /const DAY_COLORS = \[([^\]]+)\]/.exec(readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'))[1].match(/#[0-9a-fA-F]{6}/g);
const mix = (a, b, w) => '#' + [16, 8, 0].map((sh) => Math.round(((parseInt(a.slice(1), 16) >> sh) & 255) * w + ((parseInt(b.slice(1), 16) >> sh) & 255) * (1 - w)).toString(16).padStart(2, '0')).join('');
for (const [name, T] of [['clair', light], ['sombre', dark]]) {
  const L = (s) => `${name} · ${s}`;
  // Texte courant sur les surfaces
  for (const bg of ['--bg', '--surface', '--surface-2', '--surface-3']) {
    check(T, L('texte'), '--text', bg); check(T, L('texte 2'), '--text-2', bg); check(T, L('atténué'), '--muted', bg);
  }
  check(T, L('texte sur ciel'), '--text-2', '--sky');
  // Accent : fond d'accent + texte foncé ; texte d'accent sur fonds clairs
  for (const bg of ['--primary', '--primary-2', '--primary-3', '--primary-grad', '--primary-grad-hover', '--primary-grad-active']) check(T, L('bouton'), '--on-primary', bg);
  for (const bg of ['--bg', '--surface', '--surface-2', '--primary-soft']) check(T, L('texte d’accent'), '--primary-ink', bg);
  // Cartes mises en avant (Sunrise / nuit)
  check(T, L('carte mise en avant'), '--feature-ink', '--feature-bg');
  check(T, L('carte mise en avant 2'), '--feature-ink-2', '--feature-bg');
  // Types d'étapes : texte sur pastille douce et sur surface
  for (const k of ['flight', 'hotel', 'activity', 'transport', 'train', 'xfer']) {
    check(T, L(k), `--${k}`, `--${k}-soft`); check(T, L(k), `--${k}`, '--surface');
  }
  for (const k of ['ok', 'warn', 'danger']) check(T, L(k), `--${k}`, '--surface');
  check(T, L('danger doux'), '--danger', '--danger-soft');
  // Refonte mobile : barre d’onglets, pastilles de la liste, compteur de rappels
  check(T, L('onglet inactif'), '--muted', '--surface');
  check(T, L('onglet actif'), '--primary-ink', '--primary-soft');
  check(T, L('pastille « En cours »'), '--text', '--activity-soft');
  check(T, L('pastille passée'), '--muted', '--surface-2');
  check(T, L('compteur de rappels'), name === 'clair' ? '#ffffff' : '--bg', '--danger'); // sombre : texte nuit (mobile.css)
  // Passe 2 : carte « Prochaine étape », pastille de voyage (les icônes de frise utilisent --k sur --k-soft, déjà testés plus haut)
  check(T, L('carte Prochaine étape'), '--feature-ink', '--now-bg'); check(T, L('carte Prochaine étape 2'), '--feature-ink-2', '--now-bg');
  check(T, L('pastille de voyage'), '--on-primary', '--primary-grad');
  // Frise : numéro (texte) sur la teinte du jour mélangée à 22 % avec la surface
  for (const c of days) for (const sf of hexes(T, '--surface')) for (const tx of hexes(T, '--text')) {
    const r = ratio(tx, mix(c, sf, 0.22)); n++; assert.ok(r >= 4.5, `${L('pastille de frise')} ${c} : ${r.toFixed(2)}:1`);
  }
}
// Clair : texte foncé sur chaque couleur pastel brute ; texte blanc sur les pastilles pleines (vol, hôtel, activité, jours)
for (const c of ['--cloud-1', '--cloud-2', '--cloud-3', '--cloud-4', '--sun-1', '--sun-2', '--sun-3', '--sun-4']) check(light, 'clair · pastel', '--ink', c);
for (const c of ['--flight', '--hotel', '--activity']) check(light, 'clair · pastille pleine', '#ffffff', c);
assert.equal(days.length, 8);
for (const c of days) { const r = ratio('#ffffff', c); n++; assert.ok(r >= 4.5, `couleur de jour ${c} : ${r.toFixed(2)}:1`); }
// Couvertures pastel de l'accueil : texte foncé lisible sur chaque paire
const grads = /const GRADIENTS = \[([\s\S]*?)\n\];/.exec(readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'))[1].match(/#[0-9a-fA-F]{6}/g);
for (const c of grads) { const r = ratio('#1f2a44', c); n++; assert.ok(r >= 4.5, `couverture ${c} : ${r.toFixed(2)}:1`); }
console.log(`theme-contrast: ${n} paires ≥ AA`);
