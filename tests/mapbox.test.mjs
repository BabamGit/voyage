// Endpoint /api/config/maps (jeton Mapbox) et règles de repli du fond de carte.
// Aucun jeton réel : uniquement des valeurs fictives. Lancer : npm run test:mapbox
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isPublicMapboxToken, parseMapsConfig, shouldUseMapbox, mapboxStyleUrl, leafletToMapboxZoom, MAPBOX_STYLE_LIGHT, MAPBOX_STYLE_DARK, MAPBOX_STYLE_STANDARD, MAPBOX_STYLE_STANDARD_SATELLITE, DEFAULT_MAPBOX_PRESET, isMapboxPresetId, resolveMapboxPreset, readMapboxPresetId, lightPresetFor, styleUrlForPreset, presetNeedsNativeOverlays, fogForPreset, mapboxToLeafletZoom, basemapConfigFor, isNumericBasemapLabelLayer, hideNumericBasemapLabels, isMinorSettlementLabelLayer, quietMinorSettlementLabels, allowsMinorSettlementAtZoom, minorSettlementRankFilter, MINOR_SETTLEMENT_CLOSE_ZOOM } from '../src/mapbox-config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PASSWORD = 'test-' + crypto.randomBytes(6).toString('hex');
const FAKE_PK = 'pk.' + 'a'.repeat(40);
const FAKE_SK = 'sk.' + 'a'.repeat(40);
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('✓', name); };

function req(port, { method = 'GET', path: p = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(data ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
      let text = ''; res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch { /* */ } resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

async function startServer(env, dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-mapbox-'))) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  // Ne pas transmettre process.env : le jeton réel de la machine ne doit jamais entrer dans ces tests.
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { PATH: process.env.PATH, DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1', LOCAL_HTTPS: 'off', NO_OPEN: '1', PUSH: 'off', STATIC_DIR: path.join(dataDir, 'nodist'), APP_PASSWORD: PASSWORD, ...env },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  for (let i = 0; i < 50; i++) {
    try { await req(port, { path: '/api/health' }); return { port, dataDir, stop: () => child.kill() }; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  child.kill(); throw new Error('serveur non démarré');
}

async function loginCookie(port) {
  const r = await req(port, { method: 'POST', path: '/api/auth/login', body: { password: PASSWORD } });
  assert.equal(r.status, 200, 'connexion');
  return String(r.headers['set-cookie'][0]).split(';')[0];
}

/* ------------------------------ helpers client ------------------------------ */
await t('isPublicMapboxToken : accepte pk. assez long, refuse sk. et le reste', () => {
  assert.equal(isPublicMapboxToken(FAKE_PK), true);
  assert.equal(isPublicMapboxToken('  ' + FAKE_PK + '  '), true);
  assert.equal(isPublicMapboxToken(FAKE_SK), false);
  assert.equal(isPublicMapboxToken('pk.short'), false);
  assert.equal(isPublicMapboxToken(''), false);
  assert.equal(isPublicMapboxToken(null), false);
  assert.equal(isPublicMapboxToken('pk.aaa bbb cccccccccccccccccc'), false);
});

await t('parseMapsConfig : jeton public uniquement, jamais un sk.', () => {
  assert.deepEqual(parseMapsConfig({ mapbox: FAKE_PK }), { mapbox: FAKE_PK });
  assert.deepEqual(parseMapsConfig({ mapbox: FAKE_SK }), { mapbox: null });
  assert.deepEqual(parseMapsConfig({ mapbox: '' }), { mapbox: null });
  assert.deepEqual(parseMapsConfig({ key: 'google' }), { mapbox: null });
  assert.deepEqual(parseMapsConfig(null), { mapbox: null });
});

await t('shouldUseMapbox : repli sans jeton, hors-ligne ou sans WebGL', () => {
  assert.equal(shouldUseMapbox({ token: FAKE_PK, online: true, webgl: true }), true);
  assert.equal(shouldUseMapbox({ token: null, online: true, webgl: true }), false);
  assert.equal(shouldUseMapbox({ token: FAKE_PK, online: false, webgl: true }), false);
  assert.equal(shouldUseMapbox({ token: FAKE_PK, online: true, webgl: false }), false);
  assert.equal(shouldUseMapbox({}), false);
});

await t('styles clair / sombre et conversion de zoom (tuiles 512 px)', () => {
  assert.equal(mapboxStyleUrl(false), MAPBOX_STYLE_LIGHT);
  assert.equal(mapboxStyleUrl(true), MAPBOX_STYLE_DARK);
  assert.equal(leafletToMapboxZoom(5), 4);
  assert.equal(leafletToMapboxZoom(0), 0);
  assert.equal(leafletToMapboxZoom(1), 0);
});

await t('préréglages : ids, défaut Voyage, URL seulement en dev, pas de localStorage', () => {
  assert.equal(DEFAULT_MAPBOX_PRESET, 'voyage');
  assert.equal(isMapboxPresetId('standard-3d'), true);
  assert.equal(isMapboxPresetId('voyage'), true);
  assert.equal(isMapboxPresetId('inconnu'), false);
  assert.equal(resolveMapboxPreset('globe').projection, 'globe');
  assert.equal(resolveMapboxPreset('nope').id, 'voyage');
  // Production : toujours le défaut, y compris si un ?mapbox= ou un localStorage traîne.
  assert.equal(readMapboxPresetId({ search: '?mapbox=globe', storage: { getItem: () => 'terrain' }, dev: false }), 'voyage');
  assert.equal(readMapboxPresetId({ search: '', storage: { getItem: () => 'satellite' }, dev: false }), 'voyage');
  // Dev : l'URL peut forcer une variante ; le localStorage reste ignoré.
  assert.equal(readMapboxPresetId({ search: '?mapbox=globe', storage: { getItem: () => 'terrain' }, dev: true }), 'globe');
  assert.equal(readMapboxPresetId({ search: '', storage: { getItem: () => 'satellite' }, dev: true }), 'voyage');
  assert.equal(readMapboxPresetId({ search: '?mapbox=evil', storage: { getItem: () => '' }, dev: true }), 'voyage');
});

await t('préréglages : styles, lumière, overlays natifs, brouillard', () => {
  const std = resolveMapboxPreset('standard');
  assert.equal(styleUrlForPreset(std, false), MAPBOX_STYLE_STANDARD);
  assert.equal(lightPresetFor(std, false), 'day');
  assert.equal(lightPresetFor(std, true), 'dusk');
  assert.equal(presetNeedsNativeOverlays(std), false);
  assert.equal(lightPresetFor(resolveMapboxPreset('standard-night'), false), 'night');
  assert.equal(presetNeedsNativeOverlays(resolveMapboxPreset('standard-3d')), true);
  assert.equal(presetNeedsNativeOverlays(resolveMapboxPreset('globe')), true);
  assert.equal(presetNeedsNativeOverlays(resolveMapboxPreset('terrain')), true);
  assert.equal(presetNeedsNativeOverlays(resolveMapboxPreset('streets')), false);
  assert.equal(styleUrlForPreset(resolveMapboxPreset('streets'), true), MAPBOX_STYLE_DARK);
  assert.equal(styleUrlForPreset(resolveMapboxPreset('satellite'), false), MAPBOX_STYLE_STANDARD_SATELLITE);
  assert.ok(fogForPreset(resolveMapboxPreset('globe'), true).color);
  assert.equal(fogForPreset(resolveMapboxPreset('standard'), false), null);
  assert.equal(mapboxToLeafletZoom(4), 5);
});

await t('ambiances Standard : Voyage / Pastel / Minimal / Carnet, overlays Leaflet', () => {
  for (const id of ['voyage', 'pastel', 'minimal', 'carnet']) {
    const p = resolveMapboxPreset(id);
    assert.equal(p.id, id);
    assert.equal(styleUrlForPreset(p, false), MAPBOX_STYLE_STANDARD);
    assert.equal(p.pitch, 0);
    assert.equal(presetNeedsNativeOverlays(p), false);
  }
  const voyL = basemapConfigFor(resolveMapboxPreset('voyage'), false);
  const voyD = basemapConfigFor(resolveMapboxPreset('voyage'), true);
  assert.equal(voyL.theme, 'default');
  assert.equal(voyL.font, 'Inter');
  assert.equal(voyL.lightPreset, 'day');
  assert.equal(voyD.lightPreset, 'dusk');
  assert.equal(voyL.colorLand, '#f4f5fb');
  assert.ok(voyL.colorWater && voyL.colorGreenspace && voyL.colorMotorways && voyL.colorRoads);
  assert.ok(voyD.colorLand && voyD.colorWater);
  assert.equal(voyL.showPointOfInterestLabels, false);
  assert.equal(voyL.showTransitLabels, false);
  assert.equal(voyL.showPlaceLabels, true);
  assert.equal(basemapConfigFor(resolveMapboxPreset('pastel'), false).theme, 'faded');
  assert.equal(basemapConfigFor(resolveMapboxPreset('pastel'), false).font, 'Manrope');
  const minL = basemapConfigFor(resolveMapboxPreset('minimal'), false);
  const minD = basemapConfigFor(resolveMapboxPreset('minimal'), true);
  assert.equal(minL.theme, 'monochrome');
  assert.equal(minD.lightPreset, 'night');
  assert.equal(basemapConfigFor(resolveMapboxPreset('carnet'), false).font, 'EB Garamond');
  assert.equal(basemapConfigFor(resolveMapboxPreset('carnet'), false).colorLand, '#f4efe4');
  const std = basemapConfigFor(resolveMapboxPreset('standard'), false);
  assert.equal(std.lightPreset, 'day');
  assert.equal(std.colorLand, undefined);
  assert.equal(lightPresetFor(resolveMapboxPreset('voyage'), false), 'day');
  assert.equal(lightPresetFor(resolveMapboxPreset('voyage'), true), 'dusk');
  // On ne coupe pas tous les libellés de route : les noms de rues doivent rester.
  assert.equal(voyL.showRoadLabels, true);
  assert.equal(voyD.showRoadLabels, true);
});

await t('numéros de rue et blasons : masqués, noms de rues et de lieux conservés', () => {
  // Calques réels du style Mapbox Standard (GL JS 3.36)
  assert.equal(isNumericBasemapLabelLayer({ id: 'building-number-label', type: 'symbol', 'source-layer': 'housenum_label', layout: { 'text-field': ['get', 'house_num'] } }), true);
  assert.equal(isNumericBasemapLabelLayer({ id: 'block-number-label', type: 'symbol', 'source-layer': 'place_label', layout: { 'text-field': ['get', 'name'] } }), true);
  assert.equal(isNumericBasemapLabelLayer({ id: 'road-number-shield', type: 'symbol', 'source-layer': 'road', layout: { 'text-field': ['get', 'ref'] } }), true);
  assert.equal(isNumericBasemapLabelLayer({ id: 'road-exit-shield', type: 'symbol', 'source-layer': 'motorway_junction', layout: { 'text-field': ['get', 'ref'] } }), true);
  assert.equal(isNumericBasemapLabelLayer({ id: 'road-label', type: 'symbol', 'source-layer': 'road', layout: { 'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']] } }), false);
  assert.equal(isNumericBasemapLabelLayer({ id: 'settlement-major-label', type: 'symbol', 'source-layer': 'place_label', layout: { 'text-field': ['get', 'name'] } }), false);
  assert.equal(isNumericBasemapLabelLayer({ id: 'housenum-label', type: 'symbol', 'source-layer': 'housenum_label' }), true);
  assert.equal(isNumericBasemapLabelLayer({ id: 'road-number-shield', type: 'symbol' }), true);
  assert.equal(isNumericBasemapLabelLayer({ id: 'motorway-shield', type: 'symbol', layout: { 'icon-image': 'motorway-shield' } }), true);
  assert.equal(isNumericBasemapLabelLayer({ id: 'road-ref', type: 'symbol', layout: { 'text-field': ['get', 'ref'] } }), true);
  assert.equal(isNumericBasemapLabelLayer({ id: 'road-label', type: 'symbol', layout: { 'text-field': ['get', 'name'] } }), false);
  assert.equal(isNumericBasemapLabelLayer({ id: 'place-label', type: 'symbol', layout: { 'text-field': ['get', 'name'] } }), false);
  assert.equal(isNumericBasemapLabelLayer({ id: 'road-line', type: 'line' }), false);
  const style = {
    version: 8,
    imports: [{
      id: 'basemap',
      url: 'mapbox://styles/mapbox/standard',
      data: {
        version: 8,
        sources: {},
        layers: [
          { id: 'land', type: 'background' },
          { id: 'road-label', type: 'symbol', layout: { 'text-field': ['get', 'name'], visibility: 'visible' } },
          { id: 'housenum-label', type: 'symbol', 'source-layer': 'housenum_label', layout: { 'text-field': ['get', 'house_num'] } },
          { id: 'road-shield', type: 'symbol', layout: { 'icon-image': 'road-shield', 'text-field': ['get', 'ref'] } },
          { id: 'place-city', type: 'symbol', layout: { 'text-field': ['get', 'name'] } },
        ],
      },
    }],
  };
  const out = hideNumericBasemapLabels(style);
  assert.deepEqual(out.hiddenIds.sort(), ['housenum-label', 'road-shield']);
  assert.equal(out.importId, 'basemap');
  const layers = Object.fromEntries(out.importData.layers.map((l) => [l.id, l]));
  assert.equal(layers['housenum-label'].layout.visibility, 'none');
  assert.equal(layers['road-shield'].layout.visibility, 'none');
  assert.equal(layers['road-label'].layout.visibility, 'visible');
  assert.equal(layers['place-city'].layout.visibility, undefined);
  assert.equal(style.imports[0].data.layers[2].layout.visibility, undefined); // style d'entrée non muté
});


await t('petites villes : filtre de rang, grandes villes et quartiers conservés', () => {
  assert.equal(isMinorSettlementLabelLayer({ id: 'settlement-minor-label', type: 'symbol', 'source-layer': 'place_label' }), true);
  assert.equal(isMinorSettlementLabelLayer({ id: 'place-village-label', type: 'symbol' }), true);
  assert.equal(isMinorSettlementLabelLayer({ id: 'place-hamlet-label', type: 'symbol' }), true);
  assert.equal(isMinorSettlementLabelLayer({ id: 'place-town-label', type: 'symbol' }), true);
  assert.equal(isMinorSettlementLabelLayer({ id: 'settlement-major-label', type: 'symbol', 'source-layer': 'place_label' }), false);
  assert.equal(isMinorSettlementLabelLayer({ id: 'settlement-subdivision-label', type: 'symbol', 'source-layer': 'place_label' }), false);
  assert.equal(isMinorSettlementLabelLayer({ id: 'country-label', type: 'symbol' }), false);
  assert.equal(isMinorSettlementLabelLayer({ id: 'road-label', type: 'symbol' }), false);
  assert.equal(isMinorSettlementLabelLayer({ id: 'block-number-label', type: 'symbol' }), false);
  // Valeurs réelles place_label (streets-v8-lite) autour de l'Île-de-France.
  assert.equal(allowsMinorSettlementAtZoom({ symbolrank: 10, filterrank: 2 }, 8), true);  // Versailles
  assert.equal(allowsMinorSettlementAtZoom({ symbolrank: 10, filterrank: 1 }, 8), true);  // Chartres
  assert.equal(allowsMinorSettlementAtZoom({ symbolrank: 10, filterrank: 3 }, 8), true);  // Melun
  assert.equal(allowsMinorSettlementAtZoom({ symbolrank: 11, filterrank: 1 }, 8), true);  // Meaux
  assert.equal(allowsMinorSettlementAtZoom({ symbolrank: 12, filterrank: 1 }, 8), true);  // Fontainebleau
  assert.equal(allowsMinorSettlementAtZoom({ symbolrank: 12, filterrank: 2 }, 8), false); // Massy
  assert.equal(allowsMinorSettlementAtZoom({ symbolrank: 12, filterrank: 3 }, 8), false); // Draveil
  assert.equal(allowsMinorSettlementAtZoom({ symbolrank: 14, filterrank: 3 }, 8), false); // Linas
  assert.equal(allowsMinorSettlementAtZoom({ symbolrank: 11, filterrank: 2 }, 10), false); // Antony à z10
  assert.equal(allowsMinorSettlementAtZoom({ symbolrank: 12, filterrank: 2 }, 10), false);
  assert.equal(allowsMinorSettlementAtZoom({ symbolrank: 14, filterrank: 3 }, 10), false);
  assert.equal(allowsMinorSettlementAtZoom({ symbolrank: 14, filterrank: 3 }, 12), true); // de près
  assert.equal(MINOR_SETTLEMENT_CLOSE_ZOOM, 12);
  const baseFilter = ['all', ['<=', ['get', 'filterrank'], 3]];
  const style = {
    version: 8,
    imports: [{
      id: 'basemap',
      url: 'mapbox://styles/mapbox/standard',
      data: {
        version: 8,
        sources: {},
        layers: [
          { id: 'settlement-minor-label', type: 'symbol', 'source-layer': 'place_label', minzoom: 2, maxzoom: 13, filter: baseFilter, layout: { 'text-field': ['get', 'name'] } },
          { id: 'settlement-major-label', type: 'symbol', 'source-layer': 'place_label', minzoom: 2, maxzoom: 15, layout: { 'text-field': ['get', 'name'] } },
          { id: 'settlement-subdivision-label', type: 'symbol', 'source-layer': 'place_label', minzoom: 10, maxzoom: 15, layout: { 'text-field': ['get', 'name'] } },
          { id: 'road-label', type: 'symbol', minzoom: 10, layout: { 'text-field': ['get', 'name'] } },
        ],
      },
    }],
  };
  const out = quietMinorSettlementLabels(style);
  assert.deepEqual(out.tunedIds, ['settlement-minor-label']);
  assert.equal(out.importId, 'basemap');
  const layers = Object.fromEntries(out.importData.layers.map((l) => [l.id, l]));
  assert.equal(layers['settlement-minor-label'].minzoom, 2);
  assert.equal(layers['settlement-minor-label'].maxzoom, 13);
  assert.deepEqual(layers['settlement-minor-label'].filter, [...baseFilter, minorSettlementRankFilter()]);
  assert.equal(layers['settlement-major-label'].filter, undefined);
  assert.equal(layers['settlement-subdivision-label'].minzoom, 10);
  assert.equal(layers['road-label'].minzoom, 10);
  assert.deepEqual(style.imports[0].data.layers[0].filter, baseFilter); // style d'entrée non muté
  const again = quietMinorSettlementLabels(out.style);
  assert.deepEqual(again.tunedIds, []); // idempotent
});

/* ------------------------------ serveur ------------------------------ */
{
  const s = await startServer({ MAPBOX_ACCESS_TOKEN: FAKE_PK });
  try {
    const cookie = await loginCookie(s.port);
    await t('/api/config/maps : 401 sans session', async () => {
      assert.equal((await req(s.port, { path: '/api/config/maps' })).status, 401);
    });
    await t('/api/config/maps : après connexion, renvoie le jeton public (pas la clé Google ici)', async () => {
      const r = await req(s.port, { path: '/api/config/maps', headers: { Cookie: cookie } });
      assert.equal(r.status, 200);
      assert.equal(r.json.mapbox, FAKE_PK);
      assert.equal(r.json.key, null);
    });
    await t('/api/config/maps : ?access_token= ignoré (401)', async () => {
      const login = await req(s.port, { method: 'POST', path: '/api/auth/login', body: { password: PASSWORD, token: true } });
      // mode web : pas de jeton Bearer ; on vérifie juste qu'un paramètre d'URL ne suffit pas
      assert.equal((await req(s.port, { path: '/api/config/maps?access_token=fakelongtokenvalue0123456789' })).status, 401);
      void login;
    });
  } finally { s.stop(); }
}

{
  const s = await startServer({}); // pas de MAPBOX_ACCESS_TOKEN
  try {
    const cookie = await loginCookie(s.port);
    await t('sans MAPBOX_ACCESS_TOKEN : mapbox est null après connexion', async () => {
      const r = await req(s.port, { path: '/api/config/maps', headers: { Cookie: cookie } });
      assert.equal(r.status, 200);
      assert.equal(r.json.mapbox, null);
    });
  } finally { s.stop(); }
}

{
  const s = await startServer({ MAPBOX_ACCESS_TOKEN: FAKE_SK });
  try {
    const cookie = await loginCookie(s.port);
    await t('un jeton secret sk. n\'est jamais servi au client', async () => {
      const r = await req(s.port, { path: '/api/config/maps', headers: { Cookie: cookie } });
      assert.equal(r.status, 200);
      assert.equal(r.json.mapbox, null);
      assert.ok(!r.text.includes('sk.'), 'la réponse ne contient pas de préfixe sk.');
      assert.ok(!r.text.includes(FAKE_SK));
    });
  } finally { s.stop(); }
}

{
  const s = await startServer({ MAPBOX_ACCESS_TOKEN: 'pk.tropcourt' });
  try {
    const cookie = await loginCookie(s.port);
    await t('un jeton pk. trop court ou invalide est rejeté', async () => {
      const r = await req(s.port, { path: '/api/config/maps', headers: { Cookie: cookie } });
      assert.equal(r.status, 200);
      assert.equal(r.json.mapbox, null);
    });
  } finally { s.stop(); }
}

console.log(`\n${n} tests Mapbox OK`);
