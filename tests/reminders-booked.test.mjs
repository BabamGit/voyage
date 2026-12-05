// Rappels : uniquement pour les étapes cochées « Réservé » (vol, hôtel, activité, transport).
// Notifications locales, Web Push (liste envoyée au serveur), récap de la veille, onglet Rappels (+ pastille), alarmes .ics.
// Les alertes de modification d'un voyage partagé ne passent pas par ces fonctions et ne changent pas.
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const bundle = async (entry, name) => {
  const out = path.join(os.tmpdir(), `voyage-${name}.test-bundle.mjs`);
  await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral', outfile: out, define: { 'import.meta.env': '{}' }, logLevel: 'error', mainFields: ['module', 'main'] });
  return import(pathToFileURL(out).href + '?' + Date.now());
};
const R = await bundle('src/reminders.js', 'reminders-booked');
const L = await bundle('src/localnotif.js', 'localnotif-booked');
const { upcomingReminders, recapEntries, setReminder, getReminder, waitingReminders, buildIcs, isBooked } = R;
const { planLocal } = L;

let n = 0; const t = (name, fn) => { fn(); n++; console.log('✓', name); };
const H = 3600e3;
const now = Date.parse('2026-06-10T08:00:00Z');
const day = (offset) => new Date(now + offset * 864e5).toISOString().slice(0, 10);
const hotelPlace = { label: 'Hôtel, Lisbonne', lat: 38.7, lon: -9.1, tz: 'Europe/Lisbon' };
const mk = (type, id, extra = {}) => ({ id, type, name: `${type} ${id}`, date: day(3), time: '10:00', ...extra });
const trip = (items, extra = {}) => ({ id: 't1', name: 'Lisbonne', start: day(3), end: day(6), archived: false, items, ...extra });
const reset = () => store.clear();

t('étape non réservée : aucun rappel programmé, même avec un rappel réglé', () => {
  reset();
  const items = [mk('flight', 'f1', { flightNo: 'AF1', place: { label: 'Orly, Paris', code: 'ORY', lat: 48.7, lon: 2.3, tz: 'Europe/Paris' } }), mk('activity', 'a1')];
  setReminder('t1', 'f1', 180); setReminder('t1', 'a1', 60);
  const list = upcomingReminders([trip(items)], now).filter((r) => !r.id.startsWith('recap|'));
  assert.deepEqual(list, []);
  assert.deepEqual(waitingReminders([trip(items)]).map((w) => w.itemId).sort(), ['a1', 'f1']);
});

t('cocher « Réservé » programme le rappel déjà réglé, décocher l’annule', () => {
  reset();
  const f = mk('flight', 'f1', { flightNo: 'AF1', place: { label: 'Orly, Paris', code: 'ORY', lat: 48.7, lon: 2.3, tz: 'Europe/Paris' } });
  setReminder('t1', 'f1', 180);
  const ids = (items) => upcomingReminders([trip(items)], now).filter((r) => !r.id.startsWith('recap|')).map((r) => r.id);
  assert.deepEqual(ids([f]), []);
  assert.deepEqual(ids([{ ...f, booked: true }]), ['f1']);
  assert.equal(upcomingReminders([trip([{ ...f, booked: true }])], now).find((r) => r.id === 'f1').booked, true);
  assert.deepEqual(ids([{ ...f, booked: false }]), []);
  assert.equal(getReminder('f1').lead, 180); // réglage conservé
  assert.equal(waitingReminders([trip([f])]).length, 1);
  assert.equal(waitingReminders([trip([{ ...f, booked: true }])]).length, 0);
});

t('activité et transport réservés : rappel ; non réservés : rien', () => {
  reset();
  const a = mk('activity', 'a1'), tr = mk('transport', 'x1', { mode: 'train' });
  setReminder('t1', 'a1', 60); setReminder('t1', 'x1', 60);
  const only = (items) => upcomingReminders([trip(items)], now).filter((r) => !r.id.startsWith('recap|')).map((r) => r.id).sort();
  assert.deepEqual(only([a, tr]), []);
  assert.deepEqual(only([{ ...a, booked: true }, tr]), ['a1']);
  assert.deepEqual(only([{ ...a, booked: true }, { ...tr, booked: true }]), ['a1', 'x1']);
});

t('récap de la veille : seulement les étapes réservées (rien si aucune)', () => {
  reset();
  const f = mk('flight', 'f1', { flightNo: 'AF1', place: { label: 'Orly, Paris', code: 'ORY', lat: 48.7, lon: 2.3, tz: 'Europe/Paris' }, place2: { label: 'Lisbonne', code: 'LIS', lat: 38.7, lon: -9.1, tz: 'Europe/Lisbon' } });
  const h = { id: 'h1', type: 'hotel', name: 'Hôtel Baixa', place: hotelPlace, checkIn: day(3), checkOut: day(6) };
  const a = mk('activity', 'a1', { name: 'Tour' });
  assert.deepEqual(recapEntries([trip([f, h, a])], now), []);
  const r1 = recapEntries([trip([{ ...f, booked: true }, h, a])], now);
  assert.equal(r1.length, 1);
  assert.match(r1[0].body, /AF1/);
  assert.doesNotMatch(r1[0].body, /Hôtel Baixa|activité/);
  const r2 = recapEntries([trip([f, { ...h, booked: true }, { ...a, booked: true }])], now);
  assert.equal(r2.length, 1);
  assert.match(r2[0].body, /Hôtel Baixa/);
  assert.match(r2[0].body, /1 activité/);
  assert.doesNotMatch(r2[0].body, /AF1/);
  assert.equal(r2[0].booked, true);
});

t('onglet Rappels et pastille : upcomingReminders ne liste que du réservé', () => {
  reset();
  const f = mk('flight', 'f1', { flightNo: 'AF1', place: { label: 'Orly, Paris', code: 'ORY', lat: 48.7, lon: 2.3, tz: 'Europe/Paris' } });
  const a = mk('activity', 'a1', { booked: true });
  setReminder('t1', 'f1', 180); setReminder('t1', 'a1', 60);
  const soon = upcomingReminders([trip([f, a])], now).filter((r) => r.at - now < 7 * 864e5 && !r.id.startsWith('recap|'));
  assert.deepEqual(soon.map((r) => r.id), ['a1']);
});

t('notifications locales : une étape décochée est annulée, cochée elle est programmée', () => {
  const booked = { id: 'f1', key: 'k1', at: now + 5 * H, until: now + 8 * H, title: 'T', body: 'B', url: './#/voyage/t1/element/f1', booked: true };
  const p1 = planLocal([booked], { now });
  assert.equal(p1.schedule.length, 1);
  const pending = p1.schedule.map((d) => d.n.id);
  // décochée : l'entrée disparaît (ou arrive avec booked:false) → la notification en attente est annulée
  const p2 = planLocal([], { now, known: p1.nextKnown, pendingIds: pending });
  assert.deepEqual(p2.cancel, pending);
  const p3 = planLocal([{ ...booked, booked: false }], { now, known: p1.nextKnown, pendingIds: pending });
  assert.deepEqual(p3.cancel, pending);
  assert.equal(p3.schedule.length, 0);
  // recochée : reprogrammée
  const p4 = planLocal([booked], { now });
  assert.equal(p4.schedule.length, 1);
});

t('.ics : l’événement est exporté, mais l’alarme seulement si l’étape est réservée', () => {
  const f = mk('flight', 'f1', { flightNo: 'AF1', place: { label: 'Orly, Paris', code: 'ORY', lat: 48.7, lon: 2.3, tz: 'Europe/Paris' } });
  const lead = () => 120;
  const off = buildIcs(trip([f]), [f], lead);
  assert.match(off, /BEGIN:VEVENT/);
  assert.doesNotMatch(off, /BEGIN:VALARM/);
  const on = buildIcs(trip([f]), [{ ...f, booked: true }], lead);
  assert.match(on, /BEGIN:VALARM/);
  assert.match(on, /TRIGGER:-PT120M/);
});

t('isBooked : seul booked === true compte', () => {
  assert.equal(isBooked({ booked: true }), true);
  assert.equal(isBooked({ booked: false }), false);
  assert.equal(isBooked({}), false);
  assert.equal(isBooked(null), false);
});

console.log(`\n${n} tests rappels réservés`);
