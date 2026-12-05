// Parcours animé : étapes / départ / choix d'hôtel (module pur) + hôtels et photos Google relayés par le serveur.
// Aucun appel réseau externe : faux Google local (tests/places-mock.mjs). Lancer : npm run test:hotels
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createPlaces, parseQuery, cleanHotel, HOTEL_FIELDS, PlacesError } from '../server/places.js';
import { startPlacesMock, HOTELS, JPEG } from './places-mock.mjs';
import { routeStops, departureLeg, cityOf, chooseHotelFields, estimateNightly, aiNightlyOf, pathPoints, legDuration, priceLevelText, starsOf, hotelNote } from '../src/hotelroute.js';
import { flightEase, groundEase, flightCamera, planeScale, planeScaleFor, lightJourney, lerpAngle, carPose } from '../src/journey-motion.js';
import { cleanItem } from '../shared/ops.js';
import { planToTrip } from '../src/aiconvert.js';
import { mockPlan } from '../server/ai.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const KEY = 'AIzaFakeKey_' + crypto.randomBytes(8).toString('hex');

/* ------------------------------ module pur ------------------------------ */
const CDG = { label: 'Paris-Charles de Gaulle (CDG)', lat: 49.0097, lon: 2.5479, code: 'CDG' };
const LIS = { label: 'Lisbonne Humberto Delgado (LIS)', lat: 38.7742, lon: -9.1342, code: 'LIS' };
function demoTrip() {
  const req = { destination: 'Lisbonne', travelers: 2, start: '2027-03-01', end: '2027-03-20', days: 20, from: 'CDG', budget: 'moyen', pace: 'equilibre', interests: [], accommodation: 'hotel', transport: 'auto' };
  const plan = mockPlan(req);
  const raw = planToTrip(plan, { airport: (c) => ({ CDG, LIS }[c] || null) });
  raw.items.forEach((it, i) => { it.id = 'it' + i; });
  return raw;
}

await t('cityOf : ville lisible depuis une adresse (code postal et pays retirés)', () => {
  assert.equal(cityOf('R. da Misericórdia 31, 1200-123 Lisboa'), 'Lisboa');
  assert.equal(cityOf('20 Pl. de la Gare, 67000 Strasbourg, France'), 'Strasbourg');
  assert.equal(cityOf('Av. Dom Carlos I, 2750-310 Cascais'), 'Cascais');
  assert.equal(cityOf('', 'Lisbonne, Portugal'), 'Lisbonne');
});

await t('routeStops : une étape par hébergement (ordre des dates), nuits, ville ; departureLeg : vol aller', () => {
  const trip = demoTrip();
  const stops = routeStops(trip);
  assert.deepEqual(stops.map((s) => s.city), ['Lisboa', 'Cascais']);
  assert.equal(stops[0].checkIn, '2027-03-01'); assert.ok(stops[0].nights >= 1);
  assert.ok(stops.every((s) => trip.items.find((i) => i.id === s.itemId)?.type === 'hotel'));
  const dep = departureLeg(trip);
  assert.equal(dep.mode, 'plane'); assert.equal(dep.from.code, 'CDG'); assert.equal(dep.to.code, 'LIS');
  assert.equal(dep.from.name, 'Paris-Charles de Gaulle (CDG)');
  assert.equal(departureLeg({ items: [{ id: 'f', type: 'flight', date: '2027-01-01', place: { ...CDG, label: 'Charles de Gaulle International Airport, Paris, France (CDG)' }, place2: LIS }] }).from.name, 'Paris (CDG)');
});

await t('departureLeg : train si pas de vol, rien sinon ; hébergements voisins regroupés', () => {
  const trip = { destination: { label: 'Lyon', lat: 45.76, lon: 4.83 }, items: [
    { id: 'a', type: 'transport', mode: 'train', date: '2027-01-01', place: { label: 'Paris Gare de Lyon', lat: 48.844, lon: 2.374 }, place2: { label: 'Lyon Part-Dieu', lat: 45.76, lon: 4.86 } },
    { id: 'h1', type: 'hotel', name: 'H1', checkIn: '2027-01-01', checkOut: '2027-01-03', place: { label: 'Rue X, 69002 Lyon', lat: 45.76, lon: 4.83 } },
    { id: 'h2', type: 'hotel', name: 'H2', checkIn: '2027-01-03', checkOut: '2027-01-05', place: { label: 'Rue Y, 69002 Lyon', lat: 45.761, lon: 4.832 } },
    { id: 'h3', type: 'hotel', name: 'Sans lieu', checkIn: '2027-01-05', checkOut: '2027-01-06', place: null },
  ] };
  assert.equal(departureLeg(trip).mode, 'train');
  const stops = routeStops(trip);
  assert.equal(stops.length, 1); assert.equal(stops[0].checkOut, '2027-01-05'); assert.equal(stops[0].nights, 4);
  assert.equal(departureLeg({ items: [] }), null);
  assert.deepEqual(routeStops({ items: [] }), []);
});

await t('rythme du vol : décollage, croisière, atterrissage, caméra en trois temps', () => {
  assert.equal(flightEase(0), 0);
  assert.ok(Math.abs(flightEase(1) - 1) < 1e-9);
  assert.ok(flightEase(0.05) < 0.03, 'le décollage est plus lent qu’une ligne droite');
  assert.ok(flightEase(0.95) > 0.97, 'l’atterrissage ralentit en fin de vol');
  let prev = -1;
  for (let i = 0; i <= 40; i++) {
    const v = flightEase(i / 40);
    assert.ok(v + 1e-9 >= prev, `flightEase non monotone à ${i}`);
    prev = v;
  }
  assert.equal(groundEase(0), 0);
  assert.ok(Math.abs(groundEase(1) - 1) < 1e-9);
  assert.ok(groundEase(0.04) < 0.02);
  const a = flightCamera(0), mid = flightCamera(0.45), z = flightCamera(0.97);
  assert.ok(a.start > 0.85 && a.end < 0.05, JSON.stringify(a));
  assert.ok(mid.wide > mid.start && mid.wide > mid.end, JSON.stringify(mid));
  assert.ok(z.end > 0.85 && z.start < 0.05, JSON.stringify(z));
  for (const p of [0, 0.15, 0.4, 0.75, 1]) {
    const c = flightCamera(p);
    assert.ok(Math.abs(c.start + c.wide + c.end - 1) < 1e-6, JSON.stringify(c));
    assert.ok(c.start >= 0 && c.wide >= 0 && c.end >= 0);
  }
  assert.equal(planeScale(0), 1);
  assert.ok(planeScale(0.5) > 1.4);
  assert.ok(Math.abs(planeScale(1) - 1) < 1e-9);
  const cruise = planeScale(0.5);
  const lightCruise = planeScaleFor(0.5, true);
  assert.ok(lightCruise > 1 && lightCruise < cruise, 'l’avion reste plus petit sur téléphone');
  assert.equal(planeScaleFor(0.5, false), cruise);
  assert.equal(lightJourney({ width: 390, coarse: true }), true);
  assert.equal(lightJourney({ width: 1280, coarse: false, cores: 8 }), false);
  assert.equal(lightJourney({ width: 1280, coarse: false, cores: 4 }), true);
  assert.equal(lightJourney({ width: 1280, coarse: false, saveData: true, cores: 8 }), true);
  assert.equal(lightJourney({ width: 700 }), true);
  assert.ok(Math.abs(lerpAngle(10, 350, 0.5)) < 1e-6);
  assert.ok(Math.abs(lerpAngle(10, 30, 0.5) - 20) < 1e-6);
});

await t('voiture : jamais à l’envers, retournée vers l’ouest, inclinaison légère', () => {
  const east = carPose(90), west = carPose(270), sw = carPose(225), se = carPose(135), nw = carPose(315);
  assert.equal(east.flip, false); assert.equal(west.flip, true);
  assert.equal(sw.flip, true); assert.equal(nw.flip, true); assert.equal(se.flip, false);
  for (let h = -360; h <= 720; h += 5) {
    const p = carPose(h);
    assert.ok(Math.abs(p.tilt) <= 14 + 1e-9, `inclinaison trop forte à ${h}° : ${p.tilt}`);
  }
  assert.ok(Math.abs(west.tilt) < 1e-6 && Math.abs(east.tilt) < 1e-6);
  assert.ok(sw.tilt < 0, 'vers le sud-ouest l’avant descend'); assert.ok(nw.tilt > 0); assert.ok(se.tilt > 0);
  assert.equal(carPose(0, true).flip, true, 'hystérésis plein nord'); assert.equal(carPose(0, false).flip, false);
  assert.equal(carPose(180, true).flip, true);
});

await t('chemins et durées : arc d’avion, durées modérées et bornées', () => {
  const pts = pathPoints({ lat: 49, lon: 2.5 }, { lat: 38.8, lon: -9.1 }, 60, 0.12);
  assert.equal(pts.length, 61); assert.deepEqual(pts[0], [49, 2.5]);
  assert.ok(Math.abs(pts[60][0] - 38.8) < 1e-9 && Math.abs(pts[60][1] + 9.1) < 1e-9);
  const plane = legDuration(CDG, LIS, 'plane'), car = legDuration({ lat: 38.71, lon: -9.14 }, { lat: 38.69, lon: -9.42 }, 'car');
  assert.ok(plane >= 3200 && plane <= 6000, plane); assert.ok(car >= 4500 && car <= 9000, car);
});

await t('affichage : niveau de prix et étoiles uniquement d’après Google (rien d’inventé)', () => {
  assert.equal(priceLevelText(3), '€€€'); assert.equal(priceLevelText(null), ''); assert.equal(priceLevelText(9), '');
  assert.equal(starsOf(4.6), '★★★★★'); assert.equal(starsOf(4.2), '★★★★☆'); assert.equal(starsOf(null), '');
  assert.equal(hotelNote({ rating: 4.6, ratings: 3120, priceLevel: 3 }), '★ 4,6 (3\u202f120 avis Google) · Prix €€€');
  assert.equal(hotelNote({ rating: null, priceLevel: null }), '');
});

await t('estimateNightly : base IA ajustée par le niveau de prix Google, barème par budget sinon, arrondi à 5 €', () => {
  assert.equal(estimateNightly({ aiNightly: 100, priceLevel: 2, style: 'moyen' }), 100);
  assert.equal(estimateNightly({ aiNightly: 100, priceLevel: 3, style: 'moyen' }), 160);
  assert.equal(estimateNightly({ aiNightly: 100, priceLevel: null, style: 'moyen' }), 100);
  assert.equal(estimateNightly({ aiNightly: 230, priceLevel: 3, style: 'confort' }), 230);
  assert.equal(estimateNightly({ priceLevel: null, style: 'petit' }), 70);
  assert.equal(estimateNightly({ priceLevel: 4, style: 'petit' }) > estimateNightly({ priceLevel: 1, style: 'petit' }), true);
  assert.ok(estimateNightly({ aiNightly: 1, priceLevel: 1 }) >= 20);
  assert.equal(aiNightlyOf({ price: 600, priceEstimated: true, checkIn: '2027-01-01', checkOut: '2027-01-05' }), 150);
  assert.equal(aiNightlyOf({ price: 600, priceEstimated: false }), null); // un vrai prix saisi n'est pas une base d'estimation
});

await t('chooseHotelFields : hôtel choisi enregistré dans l’étape avec un prix estimé, autres suggestions + hôtel IA en options', () => {
  const trip = demoTrip();
  const item = trip.items.find((i) => i.type === 'hotel');
  assert.ok(item.price !== '' && item.priceEstimated);
  const [a, , , d] = HOTELS.map((h) => cleanHotel(h, { lat: 38.71, lon: -9.14 }));
  const f = chooseHotelFields(item, a, [d]);
  assert.equal(f.name, 'Hotel Avenida Palace');
  assert.deepEqual(f.place, { label: a.address, lat: a.lat, lon: a.lon });
  const n = Math.round((Date.parse(item.checkOut) - Date.parse(item.checkIn)) / 864e5);
  const nightly = estimateNightly({ aiNightly: item.price / n, priceLevel: a.priceLevel, style: 'moyen' });
  assert.equal(f.priceEstimated, true); assert.equal(f.price, Math.round(nightly * n));
  assert.match(f.notes, /≈ .* \/ nuit \(prix estimé/);
  assert.equal(f.link, 'https://maps.google.com/?cid=1');
  assert.match(f.notes, /★ 4,6/); assert.match(f.notes, /à vérifier/);
  assert.deepEqual(f.options.map((o) => o.name), [d.name, 'Lisboa Pessoa Hotel']);
  assert.equal(f.options[1].tag, 'Suggestion IA'); assert.ok(f.options[1].priceEstimated);
  // passe la validation partagée (serveur et client) sans perte
  const clean = cleanItem({ ...item, ...f });
  assert.equal(clean.name, f.name); assert.equal(clean.options.length, 2); assert.equal(clean.place.lat, a.lat);
  // re-choisir sur la même étape ne duplique pas les options
  const g = chooseHotelFields({ ...item, ...f }, d, [a]);
  assert.deepEqual(g.options.map((o) => o.name), [a.name, 'Lisboa Pessoa Hotel']);
  // la base reste le prix IA d'origine (pas d'estimation d'estimation)
  assert.equal(g.price, Math.round(estimateNightly({ aiNightly: item.price / n, priceLevel: d.priceLevel, style: 'moyen' }) * n));
  assert.ok(g.options[0].priceEstimated && g.options[0].price > 0);
});

/* ------------------------------ serveur : module places (hôtels, photos) ------------------------------ */
await t('parseQuery hotels/photo : position requise, nom de photo strict, largeur arrondie', () => {
  const bad = (kind, p, code) => assert.throws(() => parseQuery(kind, p), (e) => e instanceof PlacesError && e.status === 400 && e.code === code);
  bad('hotels', { lat: '91', lon: '2' }, 'bad_position');
  bad('hotels', { city: 'Lisboa' }, 'bad_position');
  bad('photo', { name: 'places/x/../../etc' }, 'bad_photo');
  bad('photo', { name: 'https://evil.example/a.jpg' }, 'bad_photo');
  assert.deepEqual(parseQuery('hotels', { lat: '38.7', lon: '-9.1', city: 'Lisboa\u202e', style: 'luxe!' }), { near: { lat: 38.7, lon: -9.1 }, city: 'Lisboa', style: 'moyen' });
  const name = HOTELS[0].photos[0].name;
  assert.equal(parseQuery('photo', { name, w: '650' }).w, 640);
  assert.equal(parseQuery('photo', { name }).w, 640);
});

{
  const mock = await startPlacesMock(0, { key: KEY });
  const base = `http://127.0.0.1:${mock.port}/v1`;
  await t('hotels : un seul Text Search « lodging » (masque Enterprise), loin/sans photo relégués, cache 24 h', async () => {
    const p = createPlaces({ key: KEY, base });
    const before = mock.log.length;
    const out = await p.hotels({ near: { lat: 38.7139, lon: -9.1394 }, city: 'Lisboa', style: 'moyen' });
    const call = mock.log.at(-1);
    assert.equal(call.headers['x-goog-fieldmask'], HOTEL_FIELDS);
    assert.equal(call.body.includedType, 'lodging'); assert.equal(call.body.strictTypeFiltering, true);
    assert.equal(call.body.textQuery, 'hôtel Lisboa'); assert.equal(call.body.languageCode, 'fr');
    assert.deepEqual(out.map((h) => h.name), ['Hotel Avenida Palace', 'My Story Hotel Rossio, un nom assez long pour passer à la ligne', 'Pensão sans photo']);
    assert.equal(out[0].priceLevel, 3); assert.equal(out[0].rating, 4.6); assert.equal(out[0].photos.length, 4);
    assert.equal(out[0].photos[0].author, 'Auteur 1');
    assert.equal(out[1].mapsUri, ''); // lien non Google écarté
    assert.equal(out[2].photos.length, 0);
    assert.ok(out.every((h) => !('price' in h)));
    await p.hotels({ near: { lat: 38.71391, lon: -9.13941 }, city: 'Lisboa', style: 'moyen' });
    assert.equal(mock.log.length, before + 1); // servi par le cache
    await p.hotels({ near: { lat: 38.7, lon: -9.1 }, city: 'Lisboa', style: 'petit' });
    assert.equal(mock.log.at(-1).body.textQuery, 'hôtel pas cher Lisboa');
  });
  await t('photo : media (skipHttpRedirect) puis octets de l’image, cache mémoire ; URL d’image non Google refusée', async () => {
    const p = createPlaces({ key: KEY, base });
    const name = HOTELS[0].photos[1].name;
    const before = mock.log.length;
    const ph = await p.photo({ name, w: 640 });
    assert.equal(ph.type, 'image/jpeg'); assert.deepEqual(ph.buf, JPEG);
    const media = mock.log.find((e, i) => i >= before && e.url.includes('/media?'));
    assert.match(media.url, /maxWidthPx=640&skipHttpRedirect=true/); assert.equal(media.headers['x-goog-api-key'], KEY);
    const img = mock.log.find((e, i) => i >= before && e.url.startsWith('/img/'));
    assert.equal(img.headers['x-goog-api-key'], undefined); // la clé ne part jamais vers l'URL d'image
    await p.photo({ name, w: 640 });
    assert.equal(mock.log.length, before + 2);
    const evil = createPlaces({ key: KEY, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ photoUri: 'http://evil.example/x.jpg' }) }) });
    await assert.rejects(evil.photo({ name, w: 640 }), (e) => e.status === 404);
    const notImg = createPlaces({ key: KEY, fetchImpl: async (u) => (String(u).includes('/media') ? { ok: true, status: 200, json: async () => ({ photoUri: 'https://lh3.googleusercontent.com/p/x' }) } : { ok: true, status: 200, headers: { get: () => 'text/html' }, arrayBuffer: async () => new ArrayBuffer(4) }) });
    await assert.rejects(notImg.photo({ name, w: 640 }), (e) => e.status === 503);
  });

  /* ------------------------------ serveur complet ------------------------------ */
  const PASSWORD = 'test-' + crypto.randomBytes(6).toString('hex');
  function request(port, { path: p = '/', headers = {}, method = 'GET', body } = {}) {
    return new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
        const chunks = []; res.on('data', (c) => chunks.push(c));
        res.on('end', () => { const buf = Buffer.concat(chunks); const text = buf.toString('utf8'); let json = null; try { json = JSON.parse(text); } catch { /* */ } resolve({ status: res.statusCode, headers: res.headers, buf, text, json }); });
      });
      r.on('error', reject); if (body) r.write(body); r.end();
    });
  }
  async function startServer(env) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-hotels-'));
    const port = 20000 + Math.floor(Math.random() * 20000);
    const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
      env: { PATH: process.env.PATH, DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1', LOCAL_HTTPS: 'off', NO_OPEN: '1', PUSH: 'off', STATIC_DIR: path.join(dataDir, 'nodist'), APP_PASSWORD: PASSWORD, ...env },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    for (let i = 0; i < 50; i++) {
      try { await request(port, { path: '/api/health' }); return { port, stop: () => child.kill() }; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    child.kill(); throw new Error('serveur non démarré');
  }
  const login = async (port) => {
    const r = await request(port, { path: '/api/auth/login', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
    return { Cookie: String(r.headers['set-cookie']?.[0] || '').split(';')[0] };
  };
  const s = await startServer({ GOOGLE_MAPS_API_KEY: KEY, PLACES_BASE_URL: base });
  const off = await startServer({});
  try {
    const H = await login(s.port);
    await t('serveur : /api/places/hotels et /api/places/photo exigent une session (401) et GET (405)', async () => {
      const before = mock.log.length;
      assert.equal((await request(s.port, { path: '/api/places/hotels?lat=38.7&lon=-9.1' })).status, 401);
      assert.equal((await request(s.port, { path: `/api/places/photo?name=${encodeURIComponent(HOTELS[0].photos[0].name)}` })).status, 401);
      assert.equal((await request(s.port, { path: '/api/places/photo', method: 'POST', headers: H })).status, 405);
      assert.equal(mock.log.length, before);
    });
    await t('serveur : hôtels réels (Google) sans clé dans la réponse ; photo relayée en octets, sans clé', async () => {
      const r = await request(s.port, { path: '/api/places/hotels?lat=38.7139&lon=-9.1394&city=Lisboa&style=confort', headers: H });
      assert.equal(r.status, 200); assert.equal(r.json.source, 'google'); assert.equal(r.json.hotels.length, 3);
      assert.ok(!r.text.includes(KEY));
      assert.equal(mock.log.at(-1).body.textQuery, 'hôtel de charme 4 étoiles Lisboa');
      const ph = await request(s.port, { path: `/api/places/photo?name=${encodeURIComponent(r.json.hotels[0].photos[0].name)}&w=640`, headers: H });
      assert.equal(ph.status, 200); assert.equal(ph.headers['content-type'], 'image/jpeg'); assert.deepEqual(ph.buf, JPEG);
      assert.match(ph.headers['cache-control'], /private/); assert.equal(ph.headers['x-content-type-options'], 'nosniff');
      assert.ok(!ph.text.includes(KEY));
      assert.equal((await request(s.port, { path: '/api/places/photo?name=..%2F..%2Fetc%2Fpasswd', headers: H })).status, 400);
      assert.equal((await request(s.port, { path: '/api/places/hotels?lat=abc&lon=2', headers: H })).status, 400);
    });
    await t('serveur sans clé : 503 places_disabled (le parcours continue sans suggestions)', async () => {
      const H2 = await login(off.port);
      const r = await request(off.port, { path: '/api/places/hotels?lat=38.7&lon=-9.1', headers: H2 });
      assert.equal(r.status, 503); assert.equal(r.json.code, 'places_disabled');
      const p = await request(off.port, { path: `/api/places/photo?name=${encodeURIComponent(HOTELS[0].photos[0].name)}`, headers: H2 });
      assert.equal(p.status, 503);
    });
  } finally { s.stop(); off.stop(); mock.stop(); }
}

/* ------------------------------ client : le questionnaire propose le parcours ------------------------------ */
await t('questionnaire : « Décoller » sur la page de chargement, transition, puis la carte démarre seule', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/onboarding.js'), 'utf8');
  assert.match(src, /hooks\.journey && routeStops\(created\)\.length\) return renderReady\(created/);
  assert.match(src, /plane: 'Décoller', train: 'Partir en train', car: 'Prendre la route'/);
  assert.match(src, /Voir mon voyage sans le parcours/);
  assert.match(src, /startDelay/);
  const j = fs.readFileSync(path.join(ROOT, 'src/journey.js'), 'utf8');
  assert.ok(!/rj-start|data-go/.test(j), 'plus d’écran « Décoller » intermédiaire sur la carte');
  assert.match(j, /hooks\.startDelay/); assert.match(j, /Étape suivante/);
  assert.match(j, /flightEase/); assert.match(j, /camera: plane && !quick \? 'flight'/);
  assert.match(j, /carPose\(heading/); assert.ok(!/rotate\(\$\{\(heading - 90\)/.test(j), 'la voiture ne pivote plus selon le cap (icône vue de côté)');
  assert.match(j, /classList\.add\('pre'\)/); assert.match(j, /classList\.remove\('pre'\)/);
  const ob = fs.readFileSync(path.join(ROOT, 'src/onboarding.js'), 'utf8');
  assert.match(ob, /if \(starting \|\| mode === 'loading'\) return;/, 'double appui sur Créer mon voyage ignoré');
  assert.match(j, /planeScaleFor/); assert.match(j, /lightJourney/); assert.match(j, /rj-lite/); assert.match(j, /showStops/);
  const rs = fs.readFileSync(path.join(ROOT, 'src/route-style.js'), 'utf8');
  const trailFn = rs.slice(rs.indexOf('export function createJourneyTrail'), rs.indexOf('export function hookRouteStyleZoom'));
  assert.match(trailFn, /setLatLngs/);
  assert.ok(!/clearLayers/.test(trailFn), 'le trait du parcours ne se reconstruit plus à chaque image');
  assert.ok(!/key=|AIza/.test(j), 'aucune clé côté client');
  assert.match(j, /hooks\.baseLayers/); assert.ok(!/rj-tiles/.test(j), 'fond Google Maps de l’app, pas de tuiles OSM codées en dur');
  assert.match(j, /attachSwipe\(ph/); assert.match(j, /attachSwipe\(\$\('\.rj-modal'\)/);
  assert.match(j, /loadHotels\(idx \+ 1\)/); assert.match(j, /prix estimé/);
  const m = fs.readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
  assert.ok(!/takeoff-btn|startTakeoffAnimation|planeAnim/.test(m), 'plus de bouton « Décoller » sur la carte du voyage');
  assert.ok(!fs.existsSync(path.join(ROOT, 'src/planeAnim.js')));
  const css = fs.readFileSync(path.join(ROOT, 'src/style.css'), 'utf8');
  const rj = css.slice(css.indexOf('Parcours animé (après la création IA)'));
  assert.ok(!/:hover/.test(rj), 'pas d’effet au survol sur le parcours ni la transition');
  assert.match(rj, /@keyframes obLaunch/); assert.match(rj, /\.ob-dissolve/);
  assert.match(rj, /pointer: coarse/); assert.match(rj, /\.rj-pin\.stop\.pre/); assert.match(rj, /\.rj-lite \.rj-veh-plane/);
});

console.log(`\n${n} tests OK (parcours animé : étapes, hôtels et photos Google relayés)`);
process.exit(0);
