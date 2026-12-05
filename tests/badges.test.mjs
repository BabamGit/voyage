// Badges : statistiques, paliers, passé / à venir, nouveautés. Lancer : npm run test:badges
import assert from 'node:assert/strict';
import { haversineKm, continentOf, countryOf, travelStats, computeBadges, newlyUnlocked, BADGES } from '../src/badges.js';
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('✓', name); };
const CDG = { label: 'Aéroport Charles-de-Gaulle, Roissy, France', lat: 49.0097, lon: 2.5479 };
const JFK = { label: 'JFK, New York, États-Unis', lat: 40.6413, lon: -73.7781 };
const LIS = { label: 'Lisbonne, Portugal', lat: 38.72, lon: -9.14 };
const TODAY = '2026-11-16';
const past = { name: 'New York', start: '2025-05-01', end: '2025-05-10', destination: { label: 'New York, États-Unis', lat: 40.7, lon: -74 }, items: [
  { type: 'flight', date: '2025-05-01', place: CDG, place2: JFK },
  { type: 'hotel', checkIn: '2025-05-01', checkOut: '2025-05-09', place: { label: 'Hôtel, New York, États-Unis', lat: 40.7, lon: -74 }, booked: true },
  { type: 'activity', date: '2025-05-02' },
  { type: 'transport', mode: 'ferry', date: '2025-05-03', place: { label: 'Battery Park', lat: 40.70, lon: -74.01 }, place2: { label: 'Staten Island', lat: 40.64, lon: -74.07 } },
] };
const future = { name: 'Lisbonne', start: '2027-01-01', end: '2027-01-05', destination: LIS, items: [
  { type: 'flight', date: '2027-01-01', place: CDG, place2: LIS }, { type: 'transport', mode: 'car', date: '2027-01-02' }, { type: 'activity', date: '2027-01-03', booked: true },
] };

t('distance et géographie', () => {
  const d = haversineKm(CDG, JFK);
  assert.ok(d > 5800 && d < 5900, String(d));
  assert.equal(haversineKm(null, JFK), 0);
  assert.equal(continentOf(CDG), 'Europe');
  assert.equal(continentOf(JFK), 'Amérique du Nord');
  assert.equal(continentOf({ lat: -33.9, lon: 151.2 }), 'Océanie');
  assert.equal(continentOf({ lat: 35.68, lon: 139.7 }), 'Asie');
  assert.equal(continentOf({ lat: -23.5, lon: -46.6 }), 'Amérique du Sud');
  assert.equal(continentOf({ lat: 31.6, lon: -8 }), 'Afrique');
  assert.equal(continentOf({ lat: 25.2, lon: 55.3 }), 'Asie');
  assert.equal(countryOf('Paris, Île-de-France, France'), 'France');
  assert.equal(countryOf('Paris'), '');
  assert.equal(countryOf('Rue X, 75001'), '');
});
t('seuls les voyages et éléments passés comptent pour les badges de voyage', () => {
  const s = travelStats([past, future], TODAY);
  assert.equal(s.trips, 1);
  assert.equal(s.planned, 2);
  assert.equal(s.flights, 1);
  assert.equal(s.longHaul, 1);
  assert.equal(s.ferries, 1);
  assert.equal(s.roadTrips, 0); // location future
  assert.equal(s.nights, 8);
  assert.equal(s.longestTrip, 10);
  assert.equal(s.activities, 1);
  assert.equal(s.countries, 1); // États-Unis (aéroport de départ non compté)
  assert.equal(s.continents, 2);
  assert.equal(s.booked, 2); // organisation : tous les voyages
  assert.ok(s.km > 5800);
});
t('paliers bronze / argent / or et progression', () => {
  const b = Object.fromEntries(computeBadges([past, future], TODAY).map((x) => [x.id, x]));
  assert.equal(b['premier-voyage'].tier, 'or');
  assert.equal(b['long-courrier'].unlocked, true);
  assert.equal(b['globe-trotteur'].unlocked, false);
  assert.equal(b['globe-trotteur'].next, 5);
  assert.equal(b['globe-trotteur'].progress, 0.2);
  assert.equal(b['nuits'].tier, 'bronze');
  assert.equal(b['long-sejour'].tier, 'bronze');
  assert.equal(b['kilometres'].tier, 'bronze');
  assert.equal(b['ferry'].tier, 'argent'); // 2 paliers : argent puis or
  assert.equal(b['organisateur'].tier, 'bronze');
  const many = Array.from({ length: 10 }, (_, i) => ({ ...past, name: 'v' + i }));
  const g = Object.fromEntries(computeBadges(many, TODAY).map((x) => [x.id, x]));
  assert.equal(g['globe-trotteur'].tier, 'argent');
  assert.equal(g['nuits'].tier, 'argent'); // 80 nuits : paliers 7/30/100
});
t('nouveaux badges : par niveau, déjà vus ignorés ; aucun voyage = rien', () => {
  const list = computeBadges([past], TODAY);
  const fresh = newlyUnlocked(list, []);
  assert.ok(fresh.length >= 5);
  assert.deepEqual(newlyUnlocked(list, fresh.map((x) => x.uid)), []);
  assert.ok(computeBadges([], TODAY).every((x) => !x.unlocked));
  assert.ok(computeBadges(undefined, TODAY).length === BADGES.length);
  assert.equal(new Set(BADGES.map((x) => x[0])).size, BADGES.length);
});
t('trains : comptés (passés), km inclus dans la distance, badge « Voyageur du rail »', () => {
  const PAR = { label: 'Paris Gare de Lyon, Paris, France', lat: 48.8443, lon: 2.3743 }, MRS = { label: 'Marseille Saint-Charles, Marseille, France', lat: 43.3026, lon: 5.3806 };
  const tr = { name: 'Marseille', start: '2025-06-01', end: '2025-06-03', destination: MRS, items: [{ type: 'transport', mode: 'train', date: '2025-06-01', place: PAR, place2: MRS }, { type: 'transport', mode: 'train', date: '2027-06-01', place: MRS, place2: PAR }] };
  const s = travelStats([tr], TODAY);
  assert.equal(s.trains, 1); assert.equal(s.ferries, 0);
  assert.ok(s.trainKm > 600 && s.trainKm < 700 && s.km === s.trainKm, String(s.km));
  const b = computeBadges([tr], TODAY).find((x) => x.id === 'rail');
  assert.equal(b.tier, 'bronze'); assert.equal(b.next, 10);
});
console.log(`\n${n} tests badges OK`);
