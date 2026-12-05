// Calendrier maison : logique de sélection, mois affichés, formats français, et aucun sélecteur de date natif dans l'app.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { pickDate, calendarWindow, fmtDateField, fmtDateSpoken, rangeSummary, startInMonth, monthsAhead, lastDayOfMonth } from '../src/calendar.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('✓', name); };

test('mode simple : chaque appui remplace la date, pas de date de fin', () => {
  let s = pickDate({ start: '', end: '' }, '2026-12-03', { min: '', single: true });
  assert.deepEqual(s, { start: '2026-12-03', end: '' });
  s = pickDate(s, '2026-11-20', { min: '', single: true });
  assert.deepEqual(s, { start: '2026-11-20', end: '' });
});

test('dates passées : bloquées si min fixé (nouveau voyage), permises sinon (éléments existants)', () => {
  assert.deepEqual(pickDate({ start: '', end: '' }, '2020-01-05', { min: '2026-11-16' }), { start: '', end: '' });
  assert.deepEqual(pickDate({ start: '', end: '' }, '2020-01-05', { min: '' }), { start: '2020-01-05', end: '' });
  assert.deepEqual(pickDate({ start: '', end: '' }, '2020-01-05', { min: '', single: true }), { start: '2020-01-05', end: '' });
});

test('période : hôtel (même jour refusé), voyage (même jour permis), durée max', () => {
  assert.deepEqual(pickDate({ start: '2026-12-01', end: '' }, '2026-12-01', { min: '', allowSame: false }), { start: '2026-12-01', end: '' });
  assert.deepEqual(pickDate({ start: '2026-12-01', end: '' }, '2026-12-04', { min: '', allowSame: false }), { start: '2026-12-01', end: '2026-12-04' });
  assert.deepEqual(pickDate({ start: '2026-12-01', end: '' }, '2026-12-01', { min: '' }), { start: '2026-12-01', end: '2026-12-01' });
  assert.deepEqual(pickDate({ start: '2026-01-01', end: '' }, '2027-01-02', { min: '', maxDays: 366 }), { start: '2026-01-01', end: '' });
  assert.deepEqual(pickDate({ start: '2026-01-01', end: '' }, '2027-01-01', { min: '', maxDays: 366 }), { start: '2026-01-01', end: '2027-01-01' });
});

test('mois affichés : couvrent la valeur, le voyage et aujourd’hui ; bornés', () => {
  assert.deepEqual(calendarWindow(['2026-11-16'], {}), { from: '2026-11-01', months: 13 });
  // voyage passé + aujourd'hui : du début du voyage jusqu'à aujourd'hui
  assert.deepEqual(calendarWindow(['2025-06-10', '2025-06-20', '2026-11-16'], {}), { from: '2025-06-01', months: 20 });
  // min (nouveau voyage) : rien avant
  assert.deepEqual(calendarWindow(['2026-11-16'], { min: '2026-11-16' }).from, '2026-11-01');
  assert.equal(calendarWindow(['2010-01-01', '2026-11-16'], {}).months, 60);
  assert.deepEqual(calendarWindow(['', null, 'abc'], { min: '2026-02-10' }), { from: '2026-02-01', months: 13 });
});

test('formats français : champ, lecteur d’écran, résumés jours / nuits', () => {
  assert.equal(fmtDateField('2026-11-19'), 'jeu. 19 nov. 2026');
  assert.equal(fmtDateField('2027-02-01'), 'lun. 1 févr. 2027');
  assert.equal(fmtDateField(''), '');
  assert.equal(fmtDateField('n/a'), '');
  assert.equal(fmtDateSpoken('2026-11-01'), 'dimanche 1er novembre 2026');
  assert.equal(rangeSummary('2026-11-19', '2026-11-27'), '19 nov. → 27 nov. · 9 jours');
  assert.equal(rangeSummary('2026-11-19', '2026-11-22', { nights: true }), '19 nov. → 22 nov. · 3 nuits');
  assert.equal(rangeSummary('2026-11-19', '', { nights: true }), '19 nov. → choisissez la date de départ');
});

test('mois entier : samedi dans le mois, mois terminé vide, horizon de 800 jours', () => {
  assert.equal(lastDayOfMonth('2026-06'), '2026-06-30');
  assert.equal(lastDayOfMonth('2026-02'), '2026-02-28');
  assert.equal(lastDayOfMonth('2028-02'), '2028-02-29');
  assert.equal(startInMonth('2026-06', '2026-05-01'), '2026-06-06'); // 1er juin = lundi → samedi 6
  assert.equal(startInMonth('2026-06', '2026-06-06'), '2026-06-06');
  assert.equal(startInMonth('2026-06', '2026-06-28'), '2026-06-28'); // dimanche, plus de samedi dans le mois
  assert.equal(startInMonth('2026-11', '2026-11-23'), '2026-11-28');
  assert.equal(startInMonth('2026-05', '2026-06-01'), '');
  const list = monthsAhead('2026-11-23', { maxAhead: 800 });
  assert.equal(list[0].ym, '2026-11');
  assert.equal(list[0].label, 'novembre');
  assert.ok(list.every((m) => startInMonth(m.ym, '2026-11-23')));
  assert.ok(list.length >= 18 && list.length <= 28);
  assert.equal(monthsAhead('pas-une-date').length, 0);
});

test('aucun sélecteur de date natif dans le code de l’app (date, datetime-local, month, week)', () => {
  const files = readdirSync('src').filter((f) => /\.(js|html)$/.test(f)).map((f) => 'src/' + f).concat('index.html');
  for (const f of files) {
    const src = readFileSync(f, 'utf8').replace(/\/\*\*?[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.doesNotMatch(src, /type\s*=\s*["']?(date|datetime-local|month|week)\b/i, f);
    assert.doesNotMatch(src, /\.type\s*=\s*["'](date|datetime-local)["']/, f);
    assert.doesNotMatch(src, /showPicker\s*\(/, f);
  }
});

console.log(`\n${n} tests calendrier OK`);
