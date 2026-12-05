// Recherche Google Places (New) relayée par le serveur + repli Nominatim côté client.
// Aucun appel réseau externe : faux Google local (tests/places-mock.mjs) et fetch simulé. Lancer : npm run test:places
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createPlaces, parseQuery, placesBase, kindOf, DETAILS_FIELDS, SEARCH_FIELDS, PlacesError } from '../server/places.js';
import { startPlacesMock, PLACES } from './places-mock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const KEY = 'AIzaFakeKey_' + crypto.randomBytes(8).toString('hex');

/* ------------------------------ module serveur (fetch simulé) ------------------------------ */
function fakeFetch(handler) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    const { status = 200, json } = await handler(url, init);
    return { ok: status >= 200 && status < 300, status, json: async () => json };
  };
  f.calls = calls;
  return f;
}

await t('validation des paramètres (400) : requête courte, types, identifiant, session', () => {
  const bad = (kind, p, code) => assert.throws(() => parseQuery(kind, p), (e) => e instanceof PlacesError && e.status === 400 && e.code === code);
  bad('autocomplete', { q: 'a' }, 'bad_query');
  bad('autocomplete', { q: '   ' }, 'bad_query');
  bad('autocomplete', { q: 'Alsace', types: 'train_station,DROP TABLE' }, 'bad_types');
  bad('autocomplete', { q: 'Alsace', types: 'aa,bb,cc,dd,ee,ff' }, 'bad_types');
  bad('details', { id: '../../etc/passwd' }, 'bad_id');
  bad('details', { id: 'abc' }, 'bad_id');
  bad('autocomplete', { q: 'Alsace', session: 'x y' }, 'bad_session');
  const ok = parseQuery('autocomplete', new URLSearchParams('q=%20Alsace\u202e%20&lat=48.5&lon=7.7&session=abcdef12-3456'));
  assert.deepEqual(ok, { q: 'Alsace', near: { lat: 48.5, lon: 7.7 }, session: 'abcdef12-3456' });
  assert.equal(parseQuery('search', { q: 'x'.repeat(500) }).q.length, 120);
  assert.equal(parseQuery('search', { q: 'Paris', lat: '999', lon: '2' }).near, undefined); // coordonnées hors bornes ignorées
});

await t('base d’API : https ou localhost seulement', () => {
  assert.equal(placesBase(''), 'https://places.googleapis.com/v1');
  assert.equal(placesBase('http://evil.example/v1'), 'https://places.googleapis.com/v1');
  assert.equal(placesBase('http://127.0.0.1:9/v1/'), 'http://127.0.0.1:9/v1');
  assert.equal(kindOf(['administrative_area_level_1', 'political']), 'region');
  assert.equal(kindOf(['train_station']), 'station');
});

await t('sans clé : 503 places_disabled, aucun appel à Google', async () => {
  const f = fakeFetch(() => ({ json: {} }));
  const p = createPlaces({ key: () => null, fetchImpl: f });
  assert.equal(p.enabled(), false);
  await assert.rejects(p.autocomplete({ q: 'Alsace' }), (e) => e.status === 503 && e.code === 'places_disabled');
  assert.equal(f.calls.length, 0);
});

await t('autocomplete : clé en en-tête, langue fr, biais de position, session, types ; résultats nettoyés', async () => {
  const f = fakeFetch(() => ({ json: { suggestions: [
    { placePrediction: { placeId: 'ChIJ_alsace_region_FR01', text: { text: 'Alsace, France' }, structuredFormat: { mainText: { text: 'Alsace' }, secondaryText: { text: 'France' } }, types: ['administrative_area_level_1', 'political'] } },
    { queryPrediction: { text: { text: 'alsace restaurants' } } },
    { placePrediction: { placeId: 'bad id!', text: { text: 'x' } } },
  ] } }));
  const p = createPlaces({ key: KEY, fetchImpl: f });
  const r = await p.autocomplete({ q: 'Alsace', near: { lat: 48, lon: 7 }, session: 'sess-123456', types: ['locality'] });
  assert.deepEqual(r, [{ placeId: 'ChIJ_alsace_region_FR01', title: 'Alsace', subtitle: 'France', label: 'Alsace, France', types: ['administrative_area_level_1', 'political'] }]);
  const c = f.calls[0];
  assert.equal(c.url, 'https://places.googleapis.com/v1/places:autocomplete');
  assert.equal(c.init.method, 'POST');
  assert.equal(c.init.headers['X-Goog-Api-Key'], KEY);
  assert.ok(!c.url.includes(KEY));
  assert.deepEqual(c.body, { input: 'Alsace', languageCode: 'fr', locationBias: { circle: { center: { latitude: 48, longitude: 7 }, radius: 50000 } }, includedPrimaryTypes: ['locality'], sessionToken: 'sess-123456' });
  await p.autocomplete({ q: 'alsace', near: { lat: 48.01, lon: 7.02 }, session: 'other-12345', types: ['locality'] });
  assert.equal(f.calls.length, 1); // cache mémoire
});

await t('details : masque de champs Essentials (sans displayName), session transmise', async () => {
  const f = fakeFetch(() => ({ json: { id: 'ChIJ_alsace_region_FR01', formattedAddress: 'Alsace, France', location: { latitude: 48.3, longitude: 7.4 }, types: ['administrative_area_level_1'] } }));
  const p = createPlaces({ key: KEY, fetchImpl: f });
  const d = await p.details({ id: 'ChIJ_alsace_region_FR01', session: 'sess-123456' });
  assert.deepEqual(d, { placeId: 'ChIJ_alsace_region_FR01', label: 'Alsace, France', lat: 48.3, lon: 7.4, types: ['administrative_area_level_1'], kind: 'region', type: 'administrative_area_level_1' });
  const c = f.calls[0];
  assert.equal(c.init.headers['X-Goog-FieldMask'], DETAILS_FIELDS);
  assert.ok(!/displayName/.test(DETAILS_FIELDS));
  assert.match(c.url, /\/places\/ChIJ_alsace_region_FR01\?languageCode=fr&sessionToken=sess-123456$/);
});

await t('search : Text Search IDs seulement (gratuit) puis Details Essentials du meilleur résultat', async () => {
  const f = fakeFetch((url) => (url.endsWith(':searchText') ? { json: { places: [{ id: 'ChIJ_colmar_city_FR0002' }] } }
    : { json: { formattedAddress: '68000 Colmar, France', location: { latitude: 48.08, longitude: 7.36 }, types: ['locality'] } }));
  const p = createPlaces({ key: KEY, fetchImpl: f });
  const [r] = await p.search({ q: 'Colmar', near: { lat: 48, lon: 7 } });
  assert.equal(f.calls[0].init.headers['X-Goog-FieldMask'], SEARCH_FIELDS);
  assert.equal(SEARCH_FIELDS, 'places.id');
  assert.equal(f.calls[0].body.textQuery, 'Colmar'); assert.equal(f.calls[0].body.pageSize, 1);
  assert.equal(f.calls[1].init.headers['X-Goog-FieldMask'], DETAILS_FIELDS);
  assert.equal(r.lat, 48.08); assert.equal(r.title, 'Colmar'); assert.equal(r.label, 'Colmar, 68000 Colmar, France');
  const empty = createPlaces({ key: KEY, fetchImpl: fakeFetch(() => ({ json: {} })) });
  assert.deepEqual(await empty.search({ q: 'zzzz' }), []);
});

await t('erreurs Google (403, panne réseau) → 503 sans détail ni clé dans le message', async () => {
  const warn = console.warn; console.warn = () => {};
  try {
    const p = createPlaces({ key: KEY, fetchImpl: fakeFetch(() => ({ status: 403, json: { error: { status: 'PERMISSION_DENIED', message: `API key ${KEY} not valid for project 42` } } })) });
    await assert.rejects(p.autocomplete({ q: 'Alsace' }), (e) => e.status === 503 && !e.message.includes(KEY) && !/project/.test(e.message));
    const q = createPlaces({ key: KEY, fetchImpl: async () => { throw new Error('ECONNRESET ' + KEY); } });
    await assert.rejects(q.details({ id: 'ChIJ_alsace_region_FR01' }), (e) => e.status === 503 && !e.message.includes(KEY));
  } finally { console.warn = warn; }
});

/* ------------------------------ serveur complet + faux Google ------------------------------ */
function request(port, { path: p = '/', headers = {}, method = 'GET' } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      let text = ''; res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch { /* */ } resolve({ status: res.statusCode, text, json }); });
    });
    r.on('error', reject); r.end();
  });
}
async function startServer(env) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-places-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { PATH: process.env.PATH, DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1', LOCAL_HTTPS: 'off', NO_OPEN: '1', PUSH: 'off', STATIC_DIR: path.join(dataDir, 'nodist'), ...env },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  for (let i = 0; i < 50; i++) {
    try { await request(port, { path: '/api/health' }); return { port, stop: () => child.kill() }; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  child.kill(); throw new Error('serveur non démarré');
}
const PASSWORD = 'test-' + crypto.randomBytes(6).toString('hex');
function loginCookie(port) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/auth/login', headers: { 'Content-Type': 'application/json' } }, (res) => {
      res.resume(); res.on('end', () => resolve(String(res.headers['set-cookie']?.[0] || '').split(';')[0]));
    });
    r.on('error', reject); r.write(JSON.stringify({ password: PASSWORD })); r.end();
  });
}

{
  const mock = await startPlacesMock(0, { key: KEY });
  const s = await startServer({ APP_PASSWORD: PASSWORD, GOOGLE_MAPS_API_KEY: KEY, PLACES_BASE_URL: `http://127.0.0.1:${mock.port}/v1` });
  const off = await startServer({ APP_PASSWORD: PASSWORD });
  try {
    const H = { Cookie: await loginCookie(s.port) };
    await t('serveur : connexion requise (401), GET uniquement (405)', async () => {
      assert.equal((await request(s.port, { path: '/api/places/autocomplete?q=Alsace' })).status, 401);
      assert.equal((await request(s.port, { path: '/api/places/autocomplete?q=Alsace', method: 'POST', headers: H })).status, 405);
      assert.equal(mock.log.length, 0);
    });
    await t('serveur : « Alsace » → la région Alsace (France) en premier, clé jamais renvoyée', async () => {
      const r = await request(s.port, { path: '/api/places/autocomplete?q=Alsace&session=abcdef123456', headers: H });
      assert.equal(r.status, 200); assert.equal(r.json.source, 'google');
      assert.equal(r.json.results[0].title, 'Alsace'); assert.equal(r.json.results[0].subtitle, 'France');
      assert.ok(!r.text.includes(KEY));
      assert.equal(mock.log.at(-1).headers['x-goog-api-key'], KEY);
      assert.equal(mock.log.at(-1).body.sessionToken, 'abcdef123456');
      const d = await request(s.port, { path: `/api/places/details?id=${PLACES.alsace.id}&session=abcdef123456`, headers: H });
      assert.equal(d.status, 200); assert.equal(d.json.place.lat, PLACES.alsace.lat); assert.equal(d.json.place.kind, 'region');
      assert.equal(mock.log.at(-1).headers['x-goog-fieldmask'], DETAILS_FIELDS);
      assert.ok(!d.text.includes(KEY) && !d.text.includes('displayName'));
    });
    await t('serveur : gares (types) et géocodage direct (search)', async () => {
      const g = await request(s.port, { path: '/api/places/autocomplete?q=Strasbourg&types=train_station,transit_station', headers: H });
      assert.equal(g.json.results[0].title, 'Gare de Strasbourg');
      const sr = await request(s.port, { path: '/api/places/search?q=Colmar&lat=48.3&lon=7.4', headers: H });
      assert.equal(sr.status, 200); assert.equal(sr.json.results[0].lat, PLACES.colmar.lat);
    });
    await t('serveur : saisie invalide → 400, sans appel à Google', async () => {
      const before = mock.log.length;
      assert.equal((await request(s.port, { path: '/api/places/autocomplete?q=a', headers: H })).status, 400);
      assert.equal((await request(s.port, { path: '/api/places/details?id=..%2F..%2Fx', headers: H })).status, 400);
      assert.equal(mock.log.length, before);
    });
    await t('serveur sans clé : 503 places_disabled (le client repasse sur OpenStreetMap)', async () => {
      const H2 = { Cookie: await loginCookie(off.port) };
      const r = await request(off.port, { path: '/api/places/autocomplete?q=Alsace', headers: H2 });
      assert.equal(r.status, 503); assert.equal(r.json.code, 'places_disabled');
    });
    await t('serveur : limite de débit (429)', async () => {
      const codes = [];
      for (let i = 0; i < 70; i++) codes.push((await request(s.port, { path: '/api/places/autocomplete?q=Colmar', headers: H })).status);
      assert.ok(codes.includes(429), codes.join(','));
    });
  } finally { s.stop(); off.stop(); mock.stop(); }
}

/* ------------------------------ client : Google d'abord, Nominatim en secours ------------------------------ */
{
  const calls = [];
  let googleUp = true;
  globalThis.fetch = async (url) => {
    url = String(url); calls.push(url);
    const ok = (json) => ({ ok: true, status: 200, json: async () => json });
    if (url.startsWith('./api/places/')) {
      if (!googleUp) return { ok: false, status: 503, json: async () => ({ code: 'places_disabled' }) };
      if (url.includes('/autocomplete') && url.includes('q=gare')) return ok({ results: [
        { placeId: PLACES.gare.id, title: 'Gare de Strasbourg', subtitle: 'Strasbourg, France', label: 'Gare de Strasbourg, Strasbourg, France', types: ['transit_station', 'point_of_interest', 'bus_stop'] },
        { placeId: 'ChIJ_ibis_gare_strasb_05', title: 'ibis Strasbourg Centre Gare', subtitle: 'Strasbourg', label: 'ibis', types: ['lodging', 'establishment'] },
        { placeId: 'ChIJ_place_gare_strasb_6', title: 'Place de la Gare', subtitle: 'Strasbourg', label: 'Place', types: ['route', 'geocode'] },
      ] });
      if (url.includes('/autocomplete')) return ok({ results: [{ placeId: PLACES.alsace.id, title: 'Alsace', subtitle: 'France', label: 'Alsace, France', types: ['administrative_area_level_1'] }] });
      if (url.includes('/details')) return ok({ place: { lat: 48.3, lon: 7.4, label: 'Alsace, France', types: ['administrative_area_level_1'] } });
      if (url.includes('/search')) return ok({ results: [{ placeId: PLACES.colmar.id, title: 'Colmar', subtitle: '', label: 'Colmar, France', lat: 48.08, lon: 7.36, types: ['locality'] }] });
    }
    if (url.startsWith('https://nominatim.openstreetmap.org/search')) return ok([{ display_name: 'Alsace, France', name: 'Alsace', lat: '48.3', lon: '7.4', address: { country: 'France' }, category: 'boundary', type: 'administrative' }]);
    throw new Error('URL inattendue ' + url);
  };
  const geo = await import('../src/geocode.js');
  await t('client : searchPlaces passe par Google, coordonnées résolues au choix (même session)', async () => {
    const [r] = await geo.searchPlaces('Alsace', { session: 'sess-abcdef12' });
    assert.equal(r.source, 'google'); assert.equal(r.placeId, PLACES.alsace.id); assert.ok(Number.isNaN(r.lat));
    assert.match(calls.at(-1), /^\.\/api\/places\/autocomplete\?q=Alsace&session=sess-abcdef12$/);
    const full = await geo.resolvePlace(r, { session: 'sess-abcdef12' });
    assert.equal(full.lat, 48.3); assert.equal(full.label, 'Alsace, France');
    assert.match(calls.at(-1), /details\?id=.*&session=sess-abcdef12/);
    const [g] = await geo.geocodePlace('Colmar');
    assert.equal(g.lat, 48.08); assert.match(calls.at(-1), /^\.\/api\/places\/search\?q=Colmar$/);
    assert.ok(geo.newSearchSession().length >= 8);
  });
  await t('client : gares Google (« gare <saisie> »), hôtels et rues écartés', async () => {
    const r = await geo.searchStations('Strasbourg');
    assert.match(calls.at(-1), /autocomplete\?q=gare\+Strasbourg/);
    assert.deepEqual(r.map((x) => x.title), ['Gare de Strasbourg']);
    assert.equal(r[0].type, 'train_station'); assert.equal(r[0].source, 'google');
    assert.equal(geo.isGoogleStation({ title: 'Milano Porta Garibaldi', types: ['train_station'] }), true);
    assert.equal(geo.isGoogleStation({ title: 'Gare routière', types: ['transit_station'] }), false);
  });
  await t('client : Google refusé (503) → Nominatim automatiquement, puis Google laissé de côté', async () => {
    googleUp = false;
    const [r] = await geo.searchPlaces('Bretagne');
    assert.equal(r.source, 'osm'); assert.equal(r.lat, 48.3);
    assert.ok(calls.some((u) => u.includes('/api/places/autocomplete?q=Bretagne')));
    const before = calls.filter((u) => u.startsWith('./api/places/')).length;
    await geo.searchPlaces('Toscane');
    assert.equal(calls.filter((u) => u.startsWith('./api/places/')).length, before); // pas de nouvel essai Google tout de suite
  });
}
console.log(`\n${n} tests OK (recherche de lieux Google + repli Nominatim)`);
process.exit(0);
