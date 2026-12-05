// Carte « Prochaine étape » (ex « Maintenant ») : logique pure (heure + voyages), sans géolocalisation.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nowCard, routeHref, NOW_REFRESH_MS, nowTitle, soonLabel } from '../src/now-card.js';
import { zoned } from '../src/plan.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('✓', name); };
const at = (date, time, tz = '') => zoned(date, time, tz);
const plus = (d, ms) => new Date(d.getTime() + ms);
const H = 3600e3;

const ORY = { label: 'Paris-Orly Airport, Paris, France', lat: 48.7295, lon: 2.359, code: 'ORY', tz: 'Europe/Paris' };
const LIS = { label: 'Aéroport de Lisbonne, Lisbonne, Portugal', lat: 38.774, lon: -9.134, code: 'LIS', tz: 'Europe/Lisbon' };
const hotelPlace = { label: 'Rua dos Fanqueiros 26, Lisboa', lat: 38.71, lon: -9.14, tz: 'Europe/Lisbon' };

const trip = (items, extra = {}) => ({
  id: 't1', name: 'Lisbonne', start: '2020-01-01', end: '2035-01-01', archived: false, items, ...extra,
});
const flight = (extra = {}) => ({
  id: 'f1', type: 'flight', name: 'Vol AF 6201', flightNo: 'AF 6201',
  place: ORY, place2: LIS, date: '2026-06-11', time: '07:10', arrTime: '08:40', ...extra,
});
const hotel = (extra = {}) => ({
  id: 'h1', type: 'hotel', name: 'Hôtel Lis Baixa', place: hotelPlace,
  checkIn: '2026-06-11', checkOut: '2026-06-14',
  notes: 'Arrivée à partir de 15 h 00, départ avant 11 h 00 · Téléphone : +351 21 000 0000 · Au nom de Babam',
  bookedRef: '4127.553.981', ...extra,
});
const blob = (card) => JSON.stringify(card);
const noBlanks = (card) => {
  assert.doesNotMatch(blob(card), /undefined|null/);
  assert.equal(blob(card).includes('""'), false);
};

t('vol : de 4 h avant le décollage jusqu’au décollage, avec terminal, porte et carte', () => {
  const dep = at('2026-06-11', '07:10', 'Europe/Paris');
  const item = flight({ notes: 'Terminal 2 · Porte B12', attachments: [{ id: 'boardingpassboarding1', kind: 'boarding', name: 'carte.pdf' }] });
  const open = nowCard([trip([item])], plus(dep, -4 * H));
  const mid = nowCard([trip([item])], plus(dep, -30 * 60e3));
  const exact = nowCard([trip([item])], dep);
  for (const card of [open, mid, exact]) {
    assert.equal(card.kind, 'flight');
    assert.equal(card.tripId, 't1');
    assert.equal(card.itemId, 'f1');
    assert.equal(card.kicker, 'Prochaine étape');
    assert.equal(card.heading, 'AF 6201');
    assert.equal(card.flightNo, 'AF 6201');
    assert.equal(card.timeLabel, '7 h 10');
    assert.equal(card.airport, 'Paris-Orly (ORY)');
    assert.equal(card.terminal, '2');
    assert.equal(card.gate, 'B12');
    assert.equal(card.boarding, true);
    assert.ok(card.lines.includes('Aéroport Paris-Orly (ORY)'));
    assert.ok(card.lines.includes('Terminal 2'));
    assert.ok(card.lines.includes('Porte B12'));
    assert.ok(card.lines.includes('Départ 7 h 10'));
    assert.equal(card.actions.some((a) => a.type === 'boarding' && a.label === 'Carte d’embarquement'), true);
    noBlanks(card);
  }
  const before = nowCard([trip([item])], plus(dep, -4 * H - 1));
  assert.notEqual(before?.kind, 'flight');
  const after = nowCard([trip([item])], plus(dep, 1));
  assert.notEqual(after?.kind, 'flight');
});

t('arrivée hôtel : 3 h avant le check-in, ou dès l’atterrissage si plus tôt, jusqu’à 23 h', () => {
  const h = hotel();
  const inbound = flight({
    id: 'fIn', date: '2026-06-11', time: '06:00', arrTime: '08:00',
    place: ORY, place2: LIS,
  });
  const early = nowCard([trip([h, inbound])], at('2026-06-11', '08:00', 'Europe/Lisbon'));
  assert.equal(early.kind, 'hotel-in');
  assert.equal(early.heading, 'Hôtel Lis Baixa');
  assert.equal(early.address, 'Rua dos Fanqueiros 26, Lisboa');
  assert.equal(early.checkInLabel, '15 h');
  assert.equal(early.phone, '+351 21 000 0000');
  assert.equal(early.phoneHref, 'tel:+351210000000');
  assert.equal(early.guest, 'Babam');
  assert.equal(early.confirmation, '4127.553.981');
  assert.deepEqual(early.route, { lat: 38.71, lon: -9.14 });
  assert.ok(early.lines.includes('Arrivée 15 h'));
  assert.ok(early.lines.includes('Au nom de Babam'));
  assert.ok(early.lines.includes('Confirmation 4127.553.981'));
  assert.equal(early.actions.some((a) => a.type === 'route' && a.label === 'Itinéraire'), true);
  assert.equal(early.actions.some((a) => a.type === 'phone' && a.href === 'tel:+351210000000'), true);
  noBlanks(early);

  const beforeLanding = nowCard([trip([h, inbound])], plus(at('2026-06-11', '08:00', 'Europe/Lisbon'), -1));
  assert.notEqual(beforeLanding?.kind, 'hotel-in');

  const lateLanding = flight({ id: 'fLate', date: '2026-06-11', time: '12:30', arrTime: '14:00', place: ORY, place2: LIS });
  const fromThreeHours = nowCard([trip([h, lateLanding])], at('2026-06-11', '12:00', 'Europe/Lisbon'));
  assert.equal(fromThreeHours.kind, 'hotel-in');
  assert.notEqual(nowCard([trip([h, lateLanding])], plus(at('2026-06-11', '12:00', 'Europe/Lisbon'), -1))?.kind, 'hotel-in');

  const until = nowCard([trip([h])], at('2026-06-11', '23:00', 'Europe/Lisbon'));
  assert.equal(until.kind, 'hotel-in');
  assert.notEqual(nowCard([trip([h])], plus(at('2026-06-11', '23:00', 'Europe/Lisbon'), 60e3))?.kind, 'hotel-in');
});

t('départ hôtel : de 6 h jusqu’à l’heure limite, avec la prochaine étape', () => {
  const h = hotel();
  const out = flight({
    id: 'fOut', date: '2026-06-14', time: '16:40', arrTime: '19:10',
    place: LIS, place2: ORY,
  });
  const card = nowCard([trip([h, out])], at('2026-06-14', '08:00', 'Europe/Lisbon'));
  assert.equal(card.kind, 'hotel-out');
  assert.equal(card.heading, 'Hôtel Lis Baixa');
  assert.equal(card.checkoutLabel, '11 h');
  assert.equal(card.nextLabel, '16 h 40 · vol vers Paris');
  assert.ok(card.lines.includes('Check-out 11 h'));
  noBlanks(card);

  assert.equal(nowCard([trip([h, out])], at('2026-06-14', '06:00', 'Europe/Lisbon')).kind, 'hotel-out');
  assert.notEqual(nowCard([trip([h, out])], plus(at('2026-06-14', '06:00', 'Europe/Lisbon'), -60e3))?.kind, 'hotel-out');
  assert.equal(nowCard([trip([h, out])], at('2026-06-14', '11:00', 'Europe/Lisbon')).kind, 'hotel-out');
  assert.notEqual(nowCard([trip([h, out])], plus(at('2026-06-14', '11:00', 'Europe/Lisbon'), 1))?.kind, 'hotel-out');

  const alone = nowCard([trip([hotel({ notes: 'départ avant 11 h 00' })])], at('2026-06-14', '08:00', 'Europe/Lisbon'));
  assert.equal(alone.kind, 'hotel-out');
  assert.equal(alone.checkoutLabel, '11 h');
  assert.equal(alone.nextLabel, undefined);
});

t('activité à heure fixe : de 2 h avant jusqu’au début, adresse et billet', () => {
  const item = {
    id: 'a1', type: 'activity', name: 'Tour de Belém',
    place: { label: 'Av. Brasília, Lisbonne', lat: 38.69, lon: -9.22, tz: 'Europe/Lisbon' },
    date: '2026-06-12', time: '10:30',
    attachments: [{ id: 'ticketidticketidticketid1', kind: 'ticket', name: 'billet.pdf' }],
  };
  const start = at('2026-06-12', '10:30', 'Europe/Lisbon');
  const card = nowCard([trip([item])], plus(start, -90 * 60e3));
  assert.equal(card.kind, 'activity');
  assert.equal(card.heading, 'Tour de Belém');
  assert.equal(card.timeLabel, '10 h 30');
  assert.equal(card.address, 'Av. Brasília, Lisbonne');
  assert.equal(card.ticket, true);
  assert.deepEqual(card.route, { lat: 38.69, lon: -9.22 });
  assert.equal(card.actions.some((a) => a.type === 'ticket' && a.label === 'Billet'), true);
  assert.equal(card.actions.some((a) => a.type === 'route'), true);
  noBlanks(card);
  assert.equal(nowCard([trip([item])], plus(start, -2 * H)).kind, 'activity');
  assert.equal(nowCard([trip([item])], start).kind, 'activity');
  assert.notEqual(nowCard([trip([item])], plus(start, -2 * H - 1))?.kind, 'activity');
  assert.equal(nowCard([trip([item])], plus(start, 1))?.kind, 'activity', 'en cours : encore visible (1 h par défaut)');
  assert.notEqual(nowCard([trip([item])], plus(start, H + 1))?.kind, 'activity');
  const long = { ...item, id: 'a3', duration: '2 h 30' };
  assert.equal(nowCard([trip([long])], plus(start, 2 * H))?.kind, 'activity');
  assert.notEqual(nowCard([trip([long])], plus(start, 2.5 * H + 1))?.kind, 'activity');
  const untimed = { ...item, id: 'a2', time: '' };
  assert.notEqual(nowCard([trip([untimed])], plus(start, -30 * 60e3))?.kind, 'activity');
});

t('sinon : prochaine étape, ou rien si aucun voyage proche', () => {
  const item = flight({ date: '2026-06-11', time: '09:40', place: ORY, place2: LIS });
  const soon = nowCard([trip([item])], at('2026-06-10', '18:00', 'Europe/Lisbon'));
  assert.equal(soon.kind, 'next');
  assert.equal(soon.summary, 'Demain 9 h 40 · vol vers Lisbonne');
  assert.equal(soon.kicker, 'Prochaine étape');
  noBlanks(soon);

  const today = nowCard([trip([item])], at('2026-06-11', '04:00', 'Europe/Paris'));
  assert.equal(today.kind, 'next');
  assert.equal(today.summary, 'Aujourd’hui 9 h 40 · vol vers Lisbonne');

  assert.equal(nowCard([trip([item], { start: '2030-01-01', end: '2030-01-08' })], at('2026-06-10', '18:00', 'Europe/Lisbon')), null);
  assert.equal(nowCard([trip([item], { archived: true })], at('2026-06-10', '18:00', 'Europe/Lisbon')), null);
  assert.equal(nowCard([], at('2026-06-10', '18:00', 'Europe/Lisbon')), null);

  const start = '2027-03-01';
  const startAt = at(start, '00:00');
  const edgeTrip = {
    id: 'tEdge', name: 'Edge', start, end: start,
    items: [{ ...flight({ date: start, time: '09:40', place: { ...LIS, tz: '' }, place2: { label: 'Porto', code: 'OPO' } }), place: { label: 'Lisbonne', code: 'LIS' } }],
  };
  // Le vol du jour de départ est dans les 24 h qui précèdent minuit local : on l’annonce.
  const onEdge = nowCard([edgeTrip], plus(startAt, -24 * H));
  assert.equal(onEdge.kind, 'next');
  assert.match(onEdge.summary, /9 h 40/);
  assert.equal(nowCard([edgeTrip], plus(startAt, -24 * H - 60e3)), null);
});

t('si plusieurs cartes sont possibles, la plus proche dans le temps gagne', () => {
  const dep = at('2026-06-12', '16:00', 'Europe/Lisbon');
  const f = flight({ date: '2026-06-12', time: '16:00', place: LIS, place2: ORY });
  const act = {
    id: 'a1', type: 'activity', name: 'Miradouro', place: { label: 'Santa Catarina, Lisbonne', lat: 38.71, lon: -9.15, tz: 'Europe/Lisbon' },
    date: '2026-06-12', time: '15:00',
  };
  const nearerActivity = nowCard([trip([f, act])], plus(dep, -90 * 60e3));
  assert.equal(nearerActivity.kind, 'activity');
  assert.equal(nearerActivity.itemId, 'a1');
  const nearerFlight = nowCard([trip([f, act])], plus(dep, -30 * 60e3));
  assert.equal(nearerFlight.kind, 'flight');
  assert.equal(nearerFlight.itemId, 'f1');
});

t('voyage sans hôtel : vol et prochaine étape restent justes', () => {
  const item = flight({ date: '2026-06-11', time: '09:40' });
  const next = nowCard([trip([item])], at('2026-06-10', '12:00', 'Europe/Paris'));
  assert.equal(next.kind, 'next');
  assert.match(next.summary, /vol vers Lisbonne/);
  const dep = at('2026-06-11', '09:40', 'Europe/Paris');
  const live = nowCard([trip([item])], plus(dep, -2 * H));
  assert.equal(live.kind, 'flight');
  assert.equal(live.heading, 'AF 6201');
  assert.equal(live.checkoutLabel, undefined);
  assert.equal(live.address, undefined);
});

t('informations absentes : aucun champ vide, et aucun code secret', () => {
  const bare = flight({ flightNo: '', notes: '', gate: '', terminal: '', attachments: [] });
  const card = nowCard([trip([bare])], plus(at('2026-06-11', '07:10', 'Europe/Paris'), -H));
  assert.equal(card.kind, 'flight');
  assert.equal(card.airport, 'Paris-Orly (ORY)');
  assert.equal(card.timeLabel, '7 h 10');
  assert.equal(card.flightNo, undefined);
  assert.equal(card.terminal, undefined);
  assert.equal(card.gate, undefined);
  assert.equal(card.boarding, undefined);
  assert.equal(card.actions, undefined);
  noBlanks(card);

  const quietHotel = hotel({
    place: { tz: 'Europe/Lisbon' }, placeText: '', notes: 'Arrivée à partir de 15 h 00',
    bookedRef: '', phone: '', guest: '',
  });
  const stay = nowCard([trip([quietHotel])], at('2026-06-11', '14:00', 'Europe/Lisbon'));
  assert.equal(stay.kind, 'hotel-in');
  assert.equal(stay.checkInLabel, '15 h');
  assert.equal(stay.address, undefined);
  assert.equal(stay.phone, undefined);
  assert.equal(stay.guest, undefined);
  assert.equal(stay.confirmation, undefined);
  assert.equal(stay.route, undefined);
  assert.equal(stay.actions, undefined);
  noBlanks(stay);

  const secret = hotel({
    notes: 'Arrivée à partir de 15 h 00, départ avant 11 h 00 · PIN 2290 · Digicode 9033 · Code d’accès 2211',
    bookedRef: 'PIN 4821',
    guest: 'Code d’accès 7788',
    phone: 'PIN 1122',
  });
  const hidden = nowCard([trip([secret])], at('2026-06-11', '14:00', 'Europe/Lisbon'));
  assert.equal(hidden.kind, 'hotel-in');
  assert.equal(hidden.checkInLabel, '15 h');
  const raw = blob(hidden);
  for (const pin of ['2290', '9033', '2211', '4821', '7788', '1122']) assert.equal(raw.includes(pin), false);
  assert.doesNotMatch(raw, /PIN|digicode|accès/i);
  const out = nowCard([trip([secret])], at('2026-06-14', '08:00', 'Europe/Lisbon'));
  assert.equal(out.kind, 'hotel-out');
  assert.equal(out.checkoutLabel, '11 h');
  for (const pin of ['2290', '9033', '2211', '4821']) assert.equal(blob(out).includes(pin), false);
});

t('fuseau du lieu : la fenêtre et l’heure suivent l’aéroport ou l’hôtel, pas un autre fuseau', () => {
  const dep = at('2026-06-15', '09:40', 'Europe/Lisbon');
  const item = flight({ date: '2026-06-15', time: '09:40', place: { ...ORY, tz: 'Europe/Lisbon' }, place2: LIS });
  const card = nowCard([trip([item])], plus(dep, -3 * H));
  assert.equal(card.kind, 'flight');
  assert.equal(card.timeLabel, '9 h 40');
  const elsewhere = new Intl.DateTimeFormat('en-GB', { timeZone: 'Pacific/Auckland', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(dep);
  assert.notEqual(elsewhere, '09:40');

  const akl = flight({
    id: 'fAkl', date: '2026-06-15', time: '09:40',
    place: { label: 'Auckland Airport, Auckland, New Zealand', code: 'AKL', tz: 'Pacific/Auckland', lat: -37.01, lon: 174.79 },
    place2: LIS,
  });
  assert.notEqual(at('2026-06-15', '09:40', 'Pacific/Auckland').getTime(), dep.getTime());
  assert.notEqual(nowCard([trip([akl])], plus(dep, -3 * H))?.kind, 'flight');
  assert.equal(nowCard([trip([akl])], plus(at('2026-06-15', '09:40', 'Pacific/Auckland'), -3 * H)).timeLabel, '9 h 40');

  const ny = hotel({
    place: { label: '5th Avenue, New York', lat: 40.76, lon: -73.98, tz: 'America/New_York' },
    checkIn: '2026-06-15', checkOut: '2026-06-18',
    notes: 'Check-in 15:00',
  });
  assert.equal(nowCard([trip([ny])], at('2026-06-15', '12:00', 'America/New_York')).kind, 'hotel-in');
  assert.notEqual(nowCard([trip([ny])], at('2026-06-15', '12:00', 'Europe/Paris'))?.kind, 'hotel-in');
  assert.notEqual(nowCard([trip([ny])], at('2026-06-14', '23:00', 'America/New_York'))?.kind, 'hotel-in');
});

t('autres langues déjà proposées par l’application', () => {
  const item = flight({ date: '2026-06-11', time: '09:40' });
  const now = at('2026-06-10', '18:00', 'Europe/Lisbon');
  const en = nowCard([trip([item])], now, 'en');
  assert.equal(en.kicker, 'Next up');
  assert.match(en.summary, /Tomorrow/);
  assert.match(en.summary, /flight to Lisbonne/);
  assert.equal(nowCard([trip([item])], now, 'es').kicker, 'Siguiente paso');
  assert.equal(nowCard([trip([item])], now, 'pt').kicker, 'Próximo passo');
  assert.equal(nowCard([trip([item])], now, 'zh').kicker, '下一步');
});

t('lien d’itinéraire : Apple Plans sur iOS, Google Maps sinon', () => {
  assert.equal(routeHref({ lat: 38.71, lon: -9.14 }, 'ios'), 'https://maps.apple.com/?daddr=38.71%2C-9.14');
  assert.equal(routeHref({ lat: 38.71, lon: -9.14 }, 'android'), 'https://www.google.com/maps/dir/?api=1&destination=38.71%2C-9.14&travelmode=driving');
  assert.match(routeHref({ query: 'Rua dos Fanqueiros 26, Lisboa' }, 'web'), /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=/);
  assert.equal(routeHref({}, 'ios'), '');
});

t('rafraîchissement : 5 minutes, ouverture et retour au premier plan', () => {
  assert.equal(NOW_REFRESH_MS, 5 * 60 * 1000);
  const main = readFileSync('src/main.js', 'utf8');
  assert.match(main, /nowCard\(/);
  assert.match(main, /NOW_REFRESH_MS/);
  assert.match(main, /visibilitychange/);
  assert.match(main, /appStateChange/);
  // un seul style de carte (refonte) : fond --now-bg, texte en encre de la carte ; plus de petit titre en var(--primary)
  const base = readFileSync('src/style.css', 'utf8');
  const mob = readFileSync('src/mobile.css', 'utf8');
  assert.equal(/\.now-card\s*\{/.test(base), false);
  assert.match(mob, /\.next-flight, \.now-card\s*\{[^}]*var\(--now-bg\)/);
  assert.match(mob, /\.now-lines\s*\{[^}]*color:\s*var\(--feature-ink\)/);
  assert.equal(/\.now-kicker|\.now-heading|var\(--now,/.test(base + mob), false);
});

t('correctif : un digicode ou un code porte dans l’adresse ne s’affiche jamais (lignes, lien d’itinéraire)', () => {
  const gite = { id: 'g1', type: 'hotel', name: 'Gîte des Pins', place: { label: 'Chemin des Pins, Biot (digicode 4521)', lat: 43.62, lon: 7.09 }, checkIn: '2026-06-11', checkInTime: '15:00' };
  const card = nowCard([trip([gite])], at('2026-06-11', '13:00', ''));
  assert.equal(card.kind, 'hotel-in');
  assert.doesNotMatch(blob(card), /4521|digicode/i);
  assert.deepEqual(card.route, { lat: 43.62, lon: 7.09 });
  const noGeo = { ...gite, id: 'g2', place: { label: 'Chemin des Pins, Biot (code porte 4521)' } };
  const c2 = nowCard([trip([noGeo])], at('2026-06-11', '13:00', ''));
  assert.doesNotMatch(blob(c2), /4521|code porte/i);
});
t('correctif : hôtel sans heure d’arrivée = carte le jour J à partir de 12 h (15 h supposées), sans heure affichée', () => {
  const h = hotel({ id: 'h9', notes: '', place: { ...hotelPlace, tz: '' } });
  const card = nowCard([trip([h])], at('2026-06-11', '16:00', ''));
  assert.equal(card?.kind, 'hotel-in');
  assert.equal(card.checkInLabel, undefined);
  assert.equal(nowCard([trip([h])], at('2026-06-11', '11:00', ''))?.kind === 'hotel-in', false);
  noBlanks(card);
});
t('fuites mineures : « pin 4521 » en minuscules et « Code: 1234 » dans le nom du client ne s’affichent jamais', () => {
  const h = hotel({ id: 'hp', notes: 'Arrivée 15h. pin 4521. Merci', guest: 'Code: 1234', place: { ...hotelPlace, tz: '' } });
  const card = nowCard([trip([h])], at('2026-06-11', '14:00', ''));
  assert.equal(card.kind, 'hotel-in');
  assert.doesNotMatch(blob(card), /4521|1234|pin|Code:/i);
  const g2 = hotel({ id: 'hq', notes: 'code: 9876 à l’entrée', place: { ...hotelPlace, tz: '' } });
  assert.doesNotMatch(blob(nowCard([trip([g2])], at('2026-06-11', '14:00', ''))), /9876/);
  // pas de faux positif : « Gîte des Pins », « rue du Pin 75012 »
  const ok = hotel({ id: 'hr', name: 'Gîte des Pins', place: { ...hotelPlace, label: '3 rue du Pin 75012 Paris', tz: '' } });
  const c3 = nowCard([trip([ok])], at('2026-06-11', '14:00', ''));
  assert.match(blob(c3), /Gîte des Pins/);
  assert.match(blob(c3), /75012/);
});
t('étiquette du type de carte (fr / en) pour l’affichage de la carte', () => {
  const f = flight({ date: '2026-06-12', time: '16:00', place: LIS, place2: ORY });
  const dep = at('2026-06-12', '16:00', 'Europe/Lisbon');
  assert.equal(nowCard([trip([f])], plus(dep, -H)).label, 'Votre vol');
  assert.equal(nowCard([trip([f])], plus(dep, -H), 'en').label, 'Your flight');
});
t('accueil : une seule carte .now-card, plus de carte « Prochain vol » en double, rafraîchie sur place', () => {
  const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.equal(/function nextFlightCard|Prochain vol</.test(src), false);
  assert.match(src, /nowCard\(tripsForNow\(\)/);
  assert.match(src, /pickNow\(/);
  assert.match(src, /setInterval\(refreshNowCard, NOW_REFRESH_MS\)/);
  assert.match(src, /visibilitychange/);
  assert.match(src, /slot\.innerHTML = nowInnerHtml\(m, true\)/); // pas de renderHome() : pas d'animation rejouée
});
t('renommage : « Prochaine étape » (fr) / « Next up » (en), plus de « Maintenant » à l’écran, sous-titres sans doublon', () => {
  assert.equal(nowTitle('fr'), 'Prochaine étape');
  assert.equal(nowTitle('en'), 'Next up');
  assert.equal(nowTitle('xx'), 'Prochaine étape');
  assert.equal(soonLabel('fr'), 'À venir');
  const item = flight({ date: '2026-06-11', time: '09:40' });
  const soon = nowCard([trip([item])], at('2026-06-10', '18:00', 'Europe/Lisbon'));
  assert.equal(soon.kicker, 'Prochaine étape');
  assert.equal(soon.label, 'À venir'); // le sous-titre ne répète pas le titre
  const src = readFileSync('src/main.js', 'utf8') + readFileSync('src/home-now.js', 'utf8') + readFileSync('src/now-card.js', 'utf8');
  const shown = src.split('\n').filter((l) => /Maintenant/.test(l) && !/^\s*(\/\/|\*)/.test(l) && !/« Maintenant »/.test(l));
  assert.deepEqual(shown, []);
  assert.equal(/Prochain départ/.test(readFileSync('src/main.js', 'utf8')), false); // repli : « À venir » à la place
});
console.log(`\n${n} tests carte Prochaine étape`);
