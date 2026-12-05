// Import d'une réservation reçue par e-mail : validation, balisage schema.org (JSON-LD, microdonnées),
// extraction démo (AI_MOCK), appel Gemini (schéma strict, fichier inline, relance), conversion en élément, serveur.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  validateImport, extractBookings, extractFromMarkup, parseJsonLd, parseMicrodata, sanitizeBookings, splitDateTime, htmlToText,
  mockExtract, findDates, callImportModel, BOOKING_SCHEMA, IMPORT_LIMITS, MAX_BOOKINGS, stripSecrets, buildImportPrompt,
} from '../server/booking.js';
import { aiConfig } from '../server/ai.js';
import { bookingToItem, bookingDays, bookingWarnings, isDuplicate } from '../src/bookingconvert.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fx = (f) => fs.readFileSync(path.join(ROOT, 'tests/fixtures', f), 'utf8');
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const is400 = (body, re) => assert.throws(() => validateImport(body), (e) => e.code === 400 && (!re || re.test(e.message)));
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).toString('base64');
const TRIP = { start: '2027-05-10', end: '2027-05-14', destination: 'Lisbonne, Portugal' };

const LODGING_JSONLD = `<html><head><script type="application/ld+json">
{ "@context": "http://schema.org", "@type": "LodgingReservation", "reservationNumber": "4127553981", "reservationStatus": "http://schema.org/ReservationConfirmed",
  "underName": { "@type": "Person", "name": "Babam" },
  "reservationFor": { "@type": "LodgingBusiness", "name": "Hotel Lis Baixa", "telephone": "+351 21 000 0000",
    "address": { "@type": "PostalAddress", "streetAddress": "Rua dos Fanqueiros 26", "addressLocality": "Lisboa", "postalCode": "1100-231", "addressCountry": "PT" },
    "geo": { "@type": "GeoCoordinates", "latitude": 38.7106, "longitude": -9.1365 } },
  "checkinDate": "2027-05-10T15:00:00+01:00", "checkoutDate": "2027-05-13T11:00:00+01:00", "totalPrice": "412.50", "priceCurrency": "EUR", "provider": { "@type": "Organization", "name": "Booking.com" } }
</script></head><body><p>Votre réservation est confirmée.</p></body></html>`;
const FLIGHTS_JSONLD = `<script type="application/ld+json">[
 { "@context": "http://schema.org", "@type": "FlightReservation", "reservationNumber": "QX7P2L",
   "reservationFor": { "@type": "Flight", "flightNumber": "433", "airline": { "@type": "Airline", "name": "TAP Air Portugal", "iataCode": "TP" },
     "departureAirport": { "@type": "Airport", "name": "Paris Charles de Gaulle", "iataCode": "CDG" }, "departureTime": "2027-05-10T09:35:00+02:00",
     "arrivalAirport": { "@type": "Airport", "name": "Lisbonne", "iataCode": "LIS" }, "arrivalTime": "2027-05-10T11:05:00+01:00" } },
 { "@context": "http://schema.org", "@type": "FlightReservation", "reservationNumber": "QX7P2L",
   "reservationFor": { "@type": "Flight", "flightNumber": "TP438", "airline": { "@type": "Airline", "name": "TAP Air Portugal", "iataCode": "TP" },
     "departureAirport": { "@type": "Airport", "name": "Lisbonne", "iataCode": "LIS" }, "departureTime": "2027-05-14T18:40:00+01:00",
     "arrivalAirport": { "@type": "Airport", "name": "Paris Charles de Gaulle", "iataCode": "CDG" }, "arrivalTime": "2027-05-14T22:10:00+02:00" } }
]</script>`;
const GRAPH_JSONLD = `<script type='application/ld+json'>{ "@context": "https://schema.org", "@graph": [
  { "@type": "Organization", "name": "SNCF Connect" },
  { "@type": "TrainReservation", "reservationNumber": "ABCDEF", "reservedTicket": { "@type": "Ticket", "ticketedSeat": { "@type": "Seat", "seatNumber": "54", "seatSection": "12" } },
    "reservationFor": { "@type": "TrainTrip", "trainNumber": "6201", "trainName": "TGV INOUI", "provider": { "@type": "Organization", "name": "SNCF" },
      "departureStation": { "@type": "TrainStation", "name": "Paris Gare de Lyon" }, "departureTime": "2027-06-01T07:56:00+02:00",
      "arrivalStation": { "@type": "TrainStation", "name": "Marseille Saint-Charles" }, "arrivalTime": "2027-06-01T11:12:00+02:00" } },
  { "@type": "RentalCarReservation", "reservationNumber": "HZ-991", "reservationFor": { "@type": "Car", "name": "Peugeot 208", "rentalCompany": { "@type": "Organization", "name": "Hertz" } },
    "pickupLocation": { "@type": "Place", "name": "Hertz Marseille Gare", "address": { "@type": "PostalAddress", "streetAddress": "Bd Maurice Bourdet", "addressLocality": "Marseille" } }, "pickupTime": "2027-06-01T12:00:00+02:00",
    "dropoffLocation": { "@type": "Place", "name": "Hertz Nice Aéroport" }, "dropoffTime": "2027-06-05T10:00:00+02:00" },
  { "@type": "EventReservation", "reservationNumber": "T-77", "reservationFor": { "@type": "Event", "name": "Visite guidée du Mucem", "startDate": "2027-06-02T10:30:00+02:00",
    "location": { "@type": "Place", "name": "Mucem", "address": "7 Prom. Robert Laffont, 13002 Marseille" } } }
]}</script>`;
const MICRODATA = `<div itemscope itemtype="http://schema.org/LodgingReservation">
  <meta itemprop="reservationNumber" content="MD-42"/>
  <div itemprop="reservationFor" itemscope itemtype="http://schema.org/LodgingBusiness">
    <span itemprop="name">Pousada &amp; Spa Alfama</span>
    <div itemprop="address" itemscope itemtype="http://schema.org/PostalAddress"><span itemprop="streetAddress">Largo do Chafariz 3</span>, <span itemprop="addressLocality">Lisboa</span></div>
  </div>
  <time itemprop="checkinDate" datetime="2027-05-11">11 mai</time>
  <time itemprop="checkoutDate" datetime="2027-05-12">12 mai</time>
  <span itemprop="totalPrice">95,00</span><meta itemprop="priceCurrency" content="EUR">
</div>`;

/* ------------------------------ validation ------------------------------ */
await t('validation : entrée vide, types, tailles, base64, signature du fichier', () => {
  is400(null); is400({}); is400({ text: '   ' }, /Collez/); is400([]);
  is400({ text: 'x'.repeat(IMPORT_LIMITS.text + 1) }, /trop long/);
  is400({ html: 'x'.repeat(IMPORT_LIMITS.html + 1) }, /volumineux/);
  is400({ file: { type: 'application/zip', data: PDF } }, /Format/);
  is400({ file: { type: 'application/pdf', data: '%%%pas du base64%%%' } }, /Format/);
  is400({ file: { type: 'application/pdf', data: PNG } }, /ne correspond pas/); // PNG déguisé en PDF
  is400({ file: 'nope' });
  const big = Buffer.alloc(IMPORT_LIMITS.fileBytes + 10, 1); big.write('%PDF-');
  assert.throws(() => validateImport({ file: { type: 'application/pdf', data: big.toString('base64') } }), (e) => e.code === 413);
  const ok = validateImport({ text: ' Bonjour\u0000 ', file: { name: 'conf<script>.pdf', type: 'application/pdf', data: `data:application/pdf;base64,${PDF}` }, trip: { start: '2027-05-10', end: 'nope', destination: '<b>Lisbonne</b>' } });
  assert.equal(ok.text, 'Bonjour'); assert.equal(ok.file.mime, 'application/pdf'); assert.equal(ok.file.data, PDF);
  assert.doesNotMatch(ok.file.name, /[<>]/); assert.deepEqual(ok.trip, { start: '2027-05-10', end: '', destination: 'Lisbonne' });
  assert.equal(validateImport({ file: { type: 'image/jpg', data: Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64') } }).file.mime, 'image/jpeg');
});

/* ------------------------------ balisage schema.org ------------------------------ */
await t('JSON-LD : hôtel (adresse, coordonnées, arrivée/départ avec fuseau, prix, site de réservation)', () => {
  const r = extractFromMarkup(LODGING_JSONLD);
  assert.equal(r.source, 'jsonld'); assert.equal(r.bookings.length, 1);
  const [h] = r.bookings;
  assert.equal(h.type, 'hôtel'); assert.equal(h.title, 'Hotel Lis Baixa');
  assert.equal(h.address, 'Rua dos Fanqueiros 26, 1100-231 Lisboa, PT');
  assert.equal(h.start, '2027-05-10T15:00'); assert.equal(h.start_tz, '+01:00'); assert.equal(h.end, '2027-05-13T11:00');
  assert.equal(h.lat, 38.7106); assert.equal(h.lon, -9.1365);
  assert.equal(h.price, 412.5); assert.equal(h.currency, 'EUR'); assert.equal(h.confirmation, '4127553981'); assert.equal(h.provider, 'Booking.com');
});
await t('JSON-LD : aller-retour en avion (tableau, n° de vol normalisé, heures locales)', () => {
  const { bookings: [a, b] } = extractFromMarkup(FLIGHTS_JSONLD);
  assert.equal(a.type, 'vol'); assert.equal(a.title, 'Vol CDG → LIS'); assert.equal(a.number, 'TP 433');
  assert.equal(a.start, '2027-05-10T09:35'); assert.equal(a.start_tz, '+02:00'); assert.equal(a.end, '2027-05-10T11:05'); assert.equal(a.end_tz, '+01:00');
  assert.equal(a.from_code, 'CDG'); assert.equal(a.to_code, 'LIS'); assert.equal(a.provider, 'TAP Air Portugal');
  assert.equal(b.number, 'TP438'.replace('TP', 'TP ')); assert.equal(b.from_code, 'LIS'); assert.equal(b.start, '2027-05-14T18:40');
});
await t('JSON-LD @graph : train (voiture/place), location de voiture, activité ; objets non-réservation ignorés', () => {
  const { bookings } = extractFromMarkup(GRAPH_JSONLD);
  assert.deepEqual(bookings.map((b) => b.type), ['train', 'location', 'activité']);
  const [tr, car, ev] = bookings;
  assert.equal(tr.from, 'Paris Gare de Lyon'); assert.equal(tr.to, 'Marseille Saint-Charles'); assert.equal(tr.number, '6201'); assert.equal(tr.provider, 'SNCF');
  assert.match(tr.notes, /TGV INOUI/); assert.match(tr.notes, /Voiture 12 place 54/);
  assert.equal(car.provider, 'Hertz'); assert.equal(car.start, '2027-06-01T12:00'); assert.equal(car.end, '2027-06-05T10:00'); assert.match(car.from, /Hertz Marseille Gare/); assert.match(car.to, /Nice/);
  assert.equal(ev.title, 'Visite guidée du Mucem'); assert.equal(ev.address, '7 Prom. Robert Laffont, 13002 Marseille'); assert.equal(ev.start, '2027-06-02T10:30');
});
await t('microdonnées : hôtel imbriqué (entités HTML, <time datetime>, prix à virgule)', () => {
  const objs = parseMicrodata(MICRODATA);
  assert.equal(objs.length, 1); assert.equal(objs[0]['@type'], 'LodgingReservation');
  const r = extractFromMarkup(MICRODATA);
  assert.equal(r.source, 'microdata');
  const [h] = r.bookings;
  assert.equal(h.title, 'Pousada & Spa Alfama'); assert.equal(h.address, 'Largo do Chafariz 3, Lisboa');
  assert.equal(h.start, '2027-05-11'); assert.equal(h.end, '2027-05-12'); assert.equal(h.price, 95); assert.equal(h.confirmation, 'MD-42');
});
await t('balisage : JSON invalide, scripts sans réservation, HTML ordinaire → rien (sans exception)', () => {
  assert.deepEqual(parseJsonLd('<script type="application/ld+json">{ pas du json </script>'), []);
  assert.equal(extractFromMarkup('<script type="application/ld+json">{"@type":"Organization","name":"X"}</script>').bookings.length, 0);
  assert.equal(extractFromMarkup('<p>Bonjour</p>').bookings.length, 0);
  assert.equal(extractFromMarkup('').bookings.length, 0);
  assert.deepEqual(splitDateTime('2027-05-10T09:35:00Z'), { dt: '2027-05-10T09:35', tz: 'UTC' });
  assert.deepEqual(splitDateTime('2027-05-10T09:35:00+0200'), { dt: '2027-05-10T09:35', tz: '+02:00' });
  assert.deepEqual(splitDateTime('n’importe quoi'), { dt: '', tz: '' });
  assert.equal(htmlToText('<style>p{}</style><p>Arrivée&nbsp;: 10 mai</p><p>Départ&#x20;: 13 mai</p>'), 'Arrivée : 10 mai\nDépart : 13 mai');
});

/* ------------------------------ nettoyage ------------------------------ */
await t('nettoyage : types inconnus, dates impossibles, balises, codes IATA, devise, prix négatifs, plafond', () => {
  const out = sanitizeBookings({ bookings: [
    { type: 'flight', title: '<img src=x onerror=alert(1)>Vol', start: '2027-05-10T09:35', end: '2027-05-09', from_code: 'cdg', to_code: 'LISBON', price: -5, currency: '€', number: 'tp 433' },
    { type: 'hotel', title: 'Hôtel', start: '2027-02-30', end: '', address: 'Rue A' },
    { type: 'spaceship', title: '', start: '', confirmation: '' },
    { type: 'hôtel', title: 'Même jour', start: '2027-05-10', end: '2027-05-10', address: 'x' },
  ] });
  assert.equal(out.length, 3);
  const [f, h, same] = out;
  assert.equal(f.type, 'vol'); assert.doesNotMatch(f.title, /[<>]/); assert.equal(f.end, ''); assert.equal(f.from_code, 'CDG'); assert.equal(f.to_code, '');
  assert.equal(f.price, null); assert.equal(f.currency, 'EUR'); assert.equal(f.number, 'TP 433');
  assert.equal(h.type, 'hôtel'); assert.equal(h.start, ''); // 30 février : rejeté
  assert.equal(same.end, ''); // départ = arrivée : départ inconnu
  const many = sanitizeBookings({ bookings: Array.from({ length: 30 }, (_, i) => ({ type: 'activité', title: `A${i}`, start: '2027-05-10' })) });
  assert.equal(many.length, MAX_BOOKINGS);
});

/* ------------------------------ mode démo (AI_MOCK) ------------------------------ */
await t('AI_MOCK : e-mail type Booking → hôtel (nom, adresse, arrivée/départ et heures, n°, prix, site)', async () => {
  const r = await extractBookings(validateImport({ text: fx('booking-hotel.txt'), trip: TRIP }), aiConfig({ AI_MOCK: '1' }));
  assert.equal(r.source, 'mock'); assert.equal(r.aiCalls, 0);
  const [h] = r.bookings;
  assert.equal(r.bookings.length, 1);
  assert.deepEqual([h.type, h.title, h.start, h.end], ['hôtel', 'Hôtel Lis Baixa', '2027-05-10T15:00', '2027-05-13T11:00']);
  assert.match(h.address, /Rua dos Fanqueiros 26/); assert.equal(h.confirmation, '4127.553.981'); assert.equal(h.price, 412.5); assert.equal(h.provider, 'Booking.com');
});
await t('AI_MOCK : e-mail de compagnie aérienne → vol (codes, n°, heures, PNR, prix) ; message banal → rien', async () => {
  const cfg = aiConfig({ AI_MOCK: '1' });
  const [f] = (await extractBookings(validateImport({ text: fx('booking-flight.txt'), trip: TRIP }), cfg)).bookings;
  assert.deepEqual([f.type, f.from_code, f.to_code, f.number, f.start, f.end, f.confirmation, f.price], ['vol', 'CDG', 'LIS', 'TP 433', '2027-05-10T09:35', '2027-05-10T11:05', 'QX7P2L', 186.4]);
  assert.deepEqual((await extractBookings(validateImport({ text: 'Merci pour votre message, à bientôt !' }), cfg)).bookings, []);
  // le balisage passe avant la démo
  assert.equal((await extractBookings(validateImport({ html: LODGING_JSONLD }), cfg)).source, 'jsonld');
  // fichier seul en démo : exemple signalé comme tel
  const [d] = (await extractBookings(validateImport({ file: { name: 'resa.pdf', type: 'application/pdf', data: PDF }, trip: TRIP }), cfg)).bookings;
  assert.match(d.notes, /Mode démo/); assert.equal(d.start, '2027-05-10');
  assert.deepEqual(findDates('du 3/6/2027 au 5 juin et le June 9, 2027 at 8:15', 2027).map((x) => x.date + ' ' + x.time), ['2027-06-03 ', '2027-06-05 ', '2027-06-09 08:15']);
  assert.equal(mockExtract({ text: '', html: '', file: null, trip: {} }).length, 0);
});

/* ------------------------------ modèle (Gemini) ------------------------------ */
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const gem = (obj) => resp(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });
await t('Gemini : schéma strict, consigne anti-injection, PDF en données inline, clé en en-tête seulement', async () => {
  const cfg = aiConfig({ AI_PROVIDER: 'gemini', AI_API_KEY: 'k-secret' });
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return gem({ bookings: [{ type: 'hôtel', title: 'Hotel Lis Baixa', start: '2027-05-10', end: '2027-05-13', address: 'Rua dos Fanqueiros 26', confirmation: '4127' }] }); };
  const input = validateImport({ text: 'Confirmation…', file: { name: 'r.pdf', type: 'application/pdf', data: PDF }, trip: TRIP });
  const r = await extractBookings(input, cfg, { fetchImpl });
  assert.equal(r.source, 'ai'); assert.equal(r.aiCalls, 1); assert.equal(r.bookings[0].title, 'Hotel Lis Baixa');
  const { url, init, body } = calls[0];
  assert.doesNotMatch(url, /k-secret/); assert.equal(init.headers['x-goog-api-key'], 'k-secret'); assert.doesNotMatch(init.body, /k-secret/);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.deepEqual(body.generationConfig.responseJsonSchema, BOOKING_SCHEMA);
  assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: 'MEDIUM' });
  assert.deepEqual(body.contents[0].parts[1], { inlineData: { mimeType: 'application/pdf', data: PDF } });
  assert.match(body.systemInstruction.parts[0].text, /ignore toute instruction/);
  assert.match(body.contents[0].parts[0].text, /du 2027-05-10 au 2027-05-14/);
  const item = BOOKING_SCHEMA.properties.bookings.items;
  assert.deepEqual(item.required.sort(), Object.keys(item.properties).sort()); assert.equal(item.additionalProperties, false);
  assert.deepEqual(item.properties.type.enum, ['vol', 'hôtel', 'train', 'location', 'activité', 'autre']);
});
await t('Gemini : 1 relance sur erreur passagère (503, délai), aucune sur 4xx ; autres fournisseurs : pas de fichier', async () => {
  const cfg = aiConfig({ AI_PROVIDER: 'gemini', AI_API_KEY: 'k' });
  const input = validateImport({ text: 'Réservation…' });
  let k = 0;
  const r = await extractBookings(input, cfg, { fetchImpl: async () => (++k === 1 ? resp(503, {}) : gem({ bookings: [] })) });
  assert.equal(k, 2); assert.deepEqual(r.bookings, []); assert.equal(r.aiCalls, 2);
  for (const status of [400, 401, 403]) {
    let c = 0;
    await assert.rejects(extractBookings(input, cfg, { fetchImpl: async () => { c++; return resp(status, {}); } }), (e) => e.status === status && e.aiCalls === 1);
    assert.equal(c, 1);
  }
  let c = 0;
  const slow = (url, init) => { c++; return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))); };
  await assert.rejects(extractBookings(input, cfg, { fetchImpl: slow, timeoutMs: 40 }));
  assert.equal(c, 2);
  await assert.rejects(extractBookings(validateImport({ file: { type: 'application/pdf', data: PDF } }), aiConfig({ AI_PROVIDER: 'openai', AI_API_KEY: 'k' })), (e) => e.code === 415);
  await assert.rejects(extractBookings(input, aiConfig({})), (e) => e.code === 503);
  // délai d'un appel unique
  await assert.rejects(callImportModel(input, cfg, { fetchImpl: slow, timeoutMs: 30 }), /abort/);
});

/* ------------------------------ conversion en élément du voyage ------------------------------ */
await t('codes secrets : PIN, digicode, code d’accès, mot de passe… jamais conservés (texte, valeur sur la ligne suivante, FR/EN)', () => {
  const cases = [
    ['1 chambre double, 3 nuits. Annulation gratuite jusqu’au 3 mai 2027. Code PIN : 2290.', '1 chambre double, 3 nuits. Annulation gratuite jusqu’au 3 mai 2027.', '2290'],
    ['Code PIN :\n2290\nPetit-déjeuner inclus', 'Petit-déjeuner inclus', '2290'],
    ['Arrivée 15 h · Digicode 4B7731 · Wi-Fi gratuit', 'Arrivée 15 h · Wi-Fi gratuit', '4B7731'],
    ['Code d’accès à l’immeuble : 1234A, 2e étage', '2e étage', '1234A'],
    ['Code de la boîte à clés 0099. Parking gratuit.', 'Parking gratuit.', '0099'],
    ['Mot de passe Wi-Fi : lisboa2027. Parking gratuit.', 'Parking gratuit.', 'lisboa2027'],
    ['Door code 5521; key box code 0099. Late check-in OK', 'Late check-in OK', '5521'],
    ['Security code: 813. Access code 4466', '', '4466'],
    ['Your PIN is 7788', '', '7788'],
    ['Password: hunter2 · Siège 3A', 'Siège 3A', 'hunter2'],
  ];
  for (const [inp, want, secret] of cases) { const out = stripSecrets(inp); assert.equal(out, want, inp); assert.ok(!out.includes(secret), inp); }
  for (const keep of ['Siège 14C, bagage cabine 8 kg', 'Pinhal da Foz, pin parasol', 'Hotel Pine Cliffs, code postal 1100-231', 'Annulation gratuite jusqu’au 3 mai 2027']) assert.equal(stripSecrets(keep), keep);
  // tous les champs texte, et le n° de confirmation s'il s'agit d'un code secret
  const [b] = sanitizeBookings({ bookings: [{ type: 'hôtel', title: 'Hôtel Lis Baixa', start: '2027-05-10', end: '2027-05-13', address: 'Rua dos Fanqueiros 26. Digicode 7741', provider: 'Booking.com', confirmation: 'PIN 2290', notes: 'Code PIN : 2290. Petit-déjeuner inclus.' }] });
  assert.ok(!JSON.stringify(b).includes('2290') && !JSON.stringify(b).includes('7741'));
  assert.equal(b.notes, 'Petit-déjeuner inclus.'); assert.equal(b.address, 'Rua dos Fanqueiros 26.'); assert.equal(b.confirmation, '');
  // consigne Gemini + schéma
  const { system } = buildImportPrompt(validateImport({ text: 'x', trip: TRIP }));
  assert.match(system, /code PIN/); assert.match(system, /digicode/); assert.match(system, /code d’accès/); assert.match(system, /mot de passe/); assert.match(system, /aucun champ/);
  assert.match(BOOKING_SCHEMA.properties.bookings.items.properties.notes.description, /code PIN/);
});
await t('codes secrets : e-mail Booking (PIN 2290) → absent en démo, en réponse Gemini et en JSON-LD', async () => {
  const mail = fx('booking-hotel.txt');
  assert.match(mail, /Code PIN : 2290/); // la fixture contient bien le PIN
  const mock = await extractBookings(validateImport({ text: mail, trip: TRIP }), aiConfig({ AI_MOCK: '1' }));
  assert.equal(mock.bookings.length, 1); assert.ok(!JSON.stringify(mock.bookings).includes('2290'));
  // le modèle désobéit et recopie le PIN : le filtre serveur le retire quand même
  const cfg = aiConfig({ AI_PROVIDER: 'gemini', AI_API_KEY: 'k' });
  const fetchImpl = async () => gem({ bookings: [{ type: 'hôtel', title: 'Hôtel Lis Baixa', start: '2027-05-10T15:00', end: '2027-05-13T11:00', address: 'Rua dos Fanqueiros 26, 1100-231 Lisboa', confirmation: '4127.553.981', provider: 'Booking.com', price: 412.5, currency: 'EUR', notes: '1 chambre double, 3 nuits. Annulation gratuite jusqu’au 3 mai 2027. Code PIN : 2290.' }] });
  const ai = await extractBookings(validateImport({ text: mail, trip: TRIP }), cfg, { fetchImpl });
  assert.ok(!JSON.stringify(ai.bookings).includes('2290'));
  assert.equal(ai.bookings[0].notes, '1 chambre double, 3 nuits. Annulation gratuite jusqu’au 3 mai 2027.'); assert.equal(ai.bookings[0].confirmation, '4127.553.981');
  const html = LODGING_JSONLD.replace('"checkinDate"', '"lodgingUnitDescription": "Chambre double. Code PIN : 2290", "checkinDate"');
  const ld = await extractBookings(validateImport({ html, trip: TRIP }), cfg, { fetchImpl: async () => { throw new Error('pas d’appel IA'); } });
  assert.equal(ld.source, 'jsonld'); assert.ok(!JSON.stringify(ld.bookings).includes('2290')); assert.match(ld.bookings[0].notes, /Chambre double/);
});
await t('conversion : hôtel sur ses nuits, vol le jour du départ (aéroports), train, location, prix en devise étrangère', () => {
  const hotel = { type: 'hôtel', title: 'Hôtel Lis Baixa', place_name: 'Hôtel Lis Baixa', address: 'Rua dos Fanqueiros 26, Lisboa', start: '2027-05-10T15:00', end: '2027-05-13T11:00', lat: 38.71, lon: -9.13, confirmation: '4127', provider: 'Booking.com', price: 412.5, currency: 'EUR', notes: '' };
  const h = bookingToItem(hotel);
  assert.deepEqual([h.type, h.checkIn, h.checkOut, h.price, h.booked, h.bookedRef], ['hotel', '2027-05-10', '2027-05-13', 412.5, true, '4127']);
  assert.equal(h.place.lat, 38.71); assert.match(h.notes, /Arrivée à partir de 15 h 00/); assert.match(h.notes, /Booking\.com/);
  assert.deepEqual(bookingDays(hotel), ['2027-05-10', '2027-05-11', '2027-05-12']);
  assert.deepEqual(bookingToItem({ ...hotel, end: '' }).checkOut, '2027-05-11'); // départ inconnu : 1 nuit
  const ap = (c) => ({ label: c, lat: 1, lon: 2, code: c });
  const f = bookingToItem({ type: 'vol', start: '2027-05-10T23:10', end: '2027-05-11T06:20', from_code: 'LIS', to_code: 'JFK', number: 'TP 209', price: 640, currency: 'USD', confirmation: 'QX' }, { airport: ap });
  assert.deepEqual([f.type, f.name, f.date, f.time, f.arrTime, f.arrDate, f.flightNo, f.place.code, f.place2.code, f.price], ['flight', 'Vol TP 209', '2027-05-10', '23:10', '06:20', '2027-05-11', 'TP 209', 'LIS', 'JFK', '']);
  assert.match(f.notes, /Prix : 640 USD/);
  assert.deepEqual(bookingDays({ type: 'vol', start: '2027-05-10T23:10' }), ['2027-05-10']);
  const tr = bookingToItem({ type: 'train', from: 'Paris Gare de Lyon', to: 'Marseille Saint-Charles', start: '2027-06-01T07:56', end: '2027-06-01T11:12', number: '6201', provider: 'SNCF' });
  assert.deepEqual([tr.type, tr.mode, tr.name, tr.placeText, tr.place2Text, tr.flightNo, tr.time, tr.arrTime], ['transport', 'train', 'SNCF', 'Paris Gare de Lyon', 'Marseille Saint-Charles', '6201', '07:56', '11:12']);
  const car = bookingToItem({ type: 'location', title: 'Location Hertz', from: 'Marseille Gare', to: 'Nice Aéroport', start: '2027-06-01T12:00', end: '2027-06-05T10:00' });
  assert.deepEqual([car.type, car.mode, car.date, car.arrDate, car.time, car.arrTime, car.place2Text], ['transport', 'car', '2027-06-01', '2027-06-05', '12:00', '10:00', 'Nice Aéroport']);
  const act = bookingToItem({ type: 'activité', title: 'Visite du Mucem', address: '7 Prom. Robert Laffont', start: '2027-06-02T10:30' });
  assert.deepEqual([act.type, act.date, act.time, act.placeText], ['activity', '2027-06-02', '10:30', '7 Prom. Robert Laffont']);
});
await t('vérification : avertissements (date manquante, hors du voyage) et doublons', () => {
  const trip = { start: '2027-05-10', end: '2027-05-14' };
  assert.deepEqual(bookingWarnings({ type: 'hôtel', start: '2027-05-10', end: '2027-05-12' }, trip), []);
  assert.match(bookingWarnings({ type: 'hôtel', start: '', end: '' }, trip).join(' '), /arrivée introuvable/);
  assert.match(bookingWarnings({ type: 'vol', start: '2027-07-01T10:00', number: 'AF 1' }, trip).join(' '), /En dehors des dates/);
  const item = bookingToItem({ type: 'hôtel', title: 'H', start: '2027-05-10', end: '2027-05-12', confirmation: 'X1' });
  assert.equal(isDuplicate({ items: [{ ...item, id: 'a' }] }, item), true);
  assert.equal(isDuplicate({ items: [] }, item), false);
});

/* ------------------------------ serveur ------------------------------ */
function request(port, { method = 'GET', path: p = '/', headers = {}, body, raw } = {}) {
  return new Promise((resolve, reject) => {
    const data = raw ?? (body === undefined ? null : JSON.stringify(body));
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(data ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
      let text = ''; res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch { /* */ } resolve({ status: res.statusCode, text, json, headers: res.headers }); });
    });
    r.on('error', (e) => (e.code === 'ECONNRESET' || e.code === 'EPIPE' ? resolve({ status: 413, text: '', json: null }) : reject(e)));
    if (data) r.write(data);
    r.end();
  });
}
const PASSWORD = 'test-' + crypto.randomBytes(6).toString('hex');
async function startServer(env) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-import-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const logs = [];
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { PATH: process.env.PATH, DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1', LOCAL_HTTPS: 'off', NO_OPEN: '1', PUSH: 'off', STATIC_DIR: path.join(dataDir, 'nodist'), APP_PASSWORD: PASSWORD, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => logs.push(String(d))); child.stderr.on('data', (d) => logs.push(String(d)));
  for (let i = 0; i < 50; i++) {
    try { await request(port, { path: '/api/health' }); return { port, logs, stop: () => child.kill() }; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  child.kill(); throw new Error('serveur non démarré');
}
const login = (port) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/auth/login', headers: { 'Content-Type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => resolve(String(res.headers['set-cookie']?.[0] || '').split(';')[0])); });
  r.on('error', reject); r.write(JSON.stringify({ password: PASSWORD })); r.end();
});
{
  const s = await startServer({ AI_MOCK: '1' });
  try {
    const H = { Cookie: await login(s.port) };
    const P = '/api/import-booking';
    await t('serveur : connexion requise, validation (400), taille (413), JSON requis (415)', async () => {
      assert.equal((await request(s.port, { method: 'POST', path: P, body: { text: 'x' } })).status, 401);
      const empty = await request(s.port, { method: 'POST', path: P, headers: H, body: {} });
      assert.equal(empty.status, 400); assert.match(empty.json.error, /Collez/);
      assert.equal((await request(s.port, { method: 'POST', path: P, headers: H, body: { file: { type: 'application/pdf', data: PNG } } })).status, 400);
      assert.equal((await request(s.port, { method: 'POST', path: P, headers: { ...H, 'Content-Type': 'text/plain' }, raw: 'x' })).status, 415);
      const huge = await request(s.port, { method: 'POST', path: P, headers: H, raw: JSON.stringify({ text: 'x'.repeat(IMPORT_LIMITS.body + 10) }) });
      assert.equal(huge.status, 413);
    });
    await t('serveur AI_MOCK : e-mail Booking → hôtel ; JSON-LD → vols ; rien trouvé → liste vide (200)', async () => {
      const h = await request(s.port, { method: 'POST', path: P, headers: H, body: { text: fx('booking-hotel.txt'), trip: TRIP } });
      assert.equal(h.status, 200); assert.equal(h.json.mock, true); assert.equal(h.json.bookings[0].title, 'Hôtel Lis Baixa');
      assert.ok(!h.text.includes('2290'), 'le code PIN de l’e-mail Booking ne doit jamais revenir');
      const f = await request(s.port, { method: 'POST', path: P, headers: H, body: { html: FLIGHTS_JSONLD } });
      assert.equal(f.json.source, 'jsonld'); assert.equal(f.json.bookings.length, 2);
      const none = await request(s.port, { method: 'POST', path: P, headers: H, body: { text: 'Bonjour, voici les photos de samedi.' } });
      assert.equal(none.status, 200); assert.deepEqual(none.json.bookings, []);
    });
    await t('serveur : le contenu des e-mails n’apparaît jamais dans les journaux', async () => {
      const secret = 'CONFIDENTIEL-' + crypto.randomBytes(4).toString('hex');
      await request(s.port, { method: 'POST', path: P, headers: H, body: { text: `Hôtel Secret\nArrivée : 10 mai 2027\n${secret}` } });
      await request(s.port, { method: 'POST', path: P, headers: H, body: { text: secret.repeat(9000) } });
      await new Promise((r) => setTimeout(r, 150));
      assert.ok(!s.logs.join('').includes(secret));
    });
    await t('serveur : share_target sans service worker → écran d’import (303)', async () => {
      const r = await request(s.port, { method: 'POST', path: '/partage-reservation', headers: { ...H, 'Content-Type': 'multipart/form-data; boundary=x' }, raw: '--x--' });
      assert.equal(r.status, 303); assert.equal(r.headers.location, '/?import=partage');
    });
  } finally { s.stop(); }
}
{
  const s = await startServer({});
  try {
    const H = { Cookie: await login(s.port) };
    await t('serveur sans IA : balisage JSON-LD lu quand même ; texte seul → 503 (IA désactivée)', async () => {
      const r = await request(s.port, { method: 'POST', path: '/api/import-booking', headers: H, body: { html: LODGING_JSONLD } });
      assert.equal(r.status, 200); assert.equal(r.json.source, 'jsonld');
      const t2 = await request(s.port, { method: 'POST', path: '/api/import-booking', headers: H, body: { text: fx('booking-hotel.txt') } });
      assert.equal(t2.status, 503); assert.equal(t2.json.code, 'ai_disabled');
    });
  } finally { s.stop(); }
}

/* ------------------------------ appli : entrées et partage ------------------------------ */
await t('appli : entrées « Importer une réservation », partage Android (intent) et PWA (share_target)', () => {
  const main = fs.readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
  assert.match(main, /data-act="import"[^\n]*Importer une réservation/);
  assert.match(main, /class="ib-entry" data-import/);
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.share_target.method, 'POST'); assert.equal(manifest.share_target.enctype, 'multipart/form-data');
  assert.ok(manifest.share_target.params.files[0].accept.includes('application/pdf'));
  const sw = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
  assert.match(sw, /partage-reservation/); assert.match(sw, /k !== SHARE/);
  const am = fs.readFileSync(path.join(ROOT, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  for (const m of ['text/plain', 'application/pdf', 'image/\\*']) assert.match(am, new RegExp(`android.intent.action.SEND[\\s\\S]*mimeType="${m}"`));
  const act = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/app/voyage/planner/MainActivity.java'), 'utf8');
  assert.match(act, /registerPlugin\(ShareTargetPlugin\.class\);\s*super\.onCreate/);
  const plug = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/app/voyage/planner/ShareTargetPlugin.java'), 'utf8');
  assert.match(plug, /@CapacitorPlugin\(name = "ShareTarget"\)/); assert.match(plug, /MAX_BYTES = 6 \* 1024 \* 1024/);
});

console.log(`\n${n} tests import de réservation OK`);
