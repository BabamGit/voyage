// Mesure FPS / long tasks au déplacement et au zoom (proxy Android : CPU 6×, viewport mobile).
// Variantes : Mapbox ou OSM, itinéraires visibles ou masqués. Aucun jeton n'est affiché.
// Usage : node scripts/bench-map-perf.mjs
//   PHASE=before|after  BASMAPS=mapbox,osm  OUT=./map-voyage-captures/perf
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.OUT || path.join(ROOT, 'map-voyage-captures', 'perf');
const PHASE = process.env.PHASE || 'before';
const PORT0 = +(process.env.CAPTURE_PORT || 8811);
const PASSWORD = 'demo-' + crypto.randomBytes(6).toString('hex');
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const CPU = +(process.env.CPU_THROTTLE || 6);
const require = createRequire('/tmp/capture-tools/package.json');
const { chromium } = require('playwright-core');

fs.mkdirSync(OUT, { recursive: true });
const id = () => crypto.randomBytes(8).toString('base64url');
const P = (label, lat, lon) => ({ label, lat, lon });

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

function denseParisTrip() {
  const NCE = { label: 'Nice-Côte d’Azur Airport, Nice, France', lat: 43.6584, lon: 7.2159, code: 'NCE', tz: 'Europe/Paris' };
  const ORY = { label: 'Paris-Orly Airport, Paris, France', lat: 48.7295, lon: 2.359, code: 'ORY', tz: 'Europe/Paris' };
  const acts = [
    ['Musée du Louvre', 48.8606, 2.3376],
    ['Jardin des Tuileries', 48.8636, 2.3271],
    ['Musée d’Orsay', 48.8600, 2.3266],
    ['Tour Eiffel', 48.8584, 2.2945],
    ['Trocadéro', 48.8616, 2.2893],
    ['Arc de Triomphe', 48.8738, 2.2950],
    ['Petit Palais', 48.8660, 2.3146],
    ['Opéra Garnier', 48.8719, 2.3316],
    ['Centre Pompidou', 48.8606, 2.3522],
    ['Notre-Dame de Paris', 48.8530, 2.3499],
    ['Île Saint-Louis', 48.8517, 2.3567],
    ['Place des Vosges', 48.8556, 2.3655],
    ['Bastille', 48.8531, 2.3692],
    ['Cimetière du Père-Lachaise', 48.8614, 2.3933],
    ['Canal Saint-Martin', 48.8708, 2.3658],
    ['Sacré-Cœur', 48.8867, 2.3431],
    ['Moulin Rouge', 48.8841, 2.3322],
    ['Parc des Buttes-Chaumont', 48.8800, 2.3831],
    ['Parc de la Villette', 48.8939, 2.3900],
    ['Marché des Enfants Rouges', 48.8628, 2.3620],
    ['Panthéon', 48.8462, 2.3460],
    ['Jardin du Luxembourg', 48.8462, 2.3372],
    ['Musée Rodin', 48.8553, 2.3158],
    ['Les Invalides', 48.8565, 2.3126],
    ['Pont Alexandre III', 48.8638, 2.3135],
    ['Shakespeare and Company', 48.8526, 2.3471],
    ['Rue Mouffetard', 48.8416, 2.3496],
    ['Gare de Lyon', 48.8448, 2.3735],
  ];
  const items = [
    { id: id(), type: 'flight', name: 'Vol AF 6201', flightNo: 'AF 6201', place: NCE, place2: ORY, date: '2026-12-12', time: '07:10', arrTime: '08:35', price: 89, order: 0 },
    { id: id(), type: 'hotel', name: 'Hôtel du Marais', place: P('Rue de Rivoli, Le Marais, Paris, France', 48.8559, 2.3601), checkIn: '2026-12-12', checkOut: '2026-12-16', price: 180 },
  ];
  // 3 journées bien remplies pour des tracés denses
  const days = [
    { date: '2026-12-12', slice: acts.slice(0, 10) },
    { date: '2026-12-13', slice: acts.slice(10, 19) },
    { date: '2026-12-14', slice: acts.slice(19) },
  ];
  for (const day of days) {
    day.slice.forEach((a, i) => {
      items.push({ id: id(), type: 'activity', name: a[0], place: P(a[0] + ', Paris, France', a[1], a[2]), date: day.date, time: `${9 + i}:00`, order: i + 1 });
    });
  }
  items.push({
    id: id(), type: 'transport', mode: 'train', name: 'TGV 6611', flightNo: 'TGV 6611',
    place: P('Paris Gare de Lyon, Paris, France', 48.8448, 2.3735),
    place2: P('Lyon Part-Dieu, Lyon, France', 45.7606, 4.8594),
    date: '2026-12-15', time: '09:00', arrTime: '11:00', price: 64, order: 0,
  });
  return { name: 'Paris chargé', destination: P('Paris, Île-de-France, France', 48.8566, 2.3522), start: '2026-12-12', end: '2026-12-15', items };
}

const PARIS_CAM = { lat: 48.861, lng: 2.341, zoom: 13.2 };

async function startServer(port, { withMapbox }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-perf-'));
  const env = {
    PATH: process.env.PATH,
    DATA_DIR: dataDir,
    PORT: String(port),
    HOST: '127.0.0.1',
    LOCAL_HTTPS: 'off',
    NO_OPEN: '1',
    PUSH: 'off',
    STATIC_DIR: path.join(ROOT, 'dist'),
    APP_PASSWORD: PASSWORD,
  };
  if (withMapbox && process.env.MAPBOX_ACCESS_TOKEN) env.MAPBOX_ACCESS_TOKEN = process.env.MAPBOX_ACCESS_TOKEN;
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  let started = false;
  for (let i = 0; i < 60; i++) {
    try { await req(port, { path: '/api/health' }); started = true; break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  if (!started) { try { child.kill(); } catch { /* */ } throw new Error('serveur local non démarré sur ' + port); }
  return child;
}

function cookieFrom(login) {
  const cookiePair = String(login.headers['set-cookie'][0]).split(';')[0];
  const eq = cookiePair.indexOf('=');
  return { cookiePair, cookieName: cookiePair.slice(0, eq), cookieVal: decodeURIComponent(cookiePair.slice(eq + 1)) };
}

async function collectOverlayStats(page) {
  return page.evaluate(() => {
    const paths = [...document.querySelectorAll('#map .leaflet-overlay-pane path')];
    const canvases = [...document.querySelectorAll('#map .leaflet-overlay-pane canvas, #map .leaflet-overlay-pane .leaflet-zoom-animated canvas')];
    let dLen = 0, cmd = 0;
    for (const p of paths) {
      const d = p.getAttribute('d') || '';
      dLen += d.length;
      const m = d.match(/[ML]/gi);
      if (m) cmd += m.length;
    }
    const el = document.getElementById('map');
    return {
      svgPaths: paths.length,
      canvasCount: canvases.length,
      svgCommands: cmd,
      svgDLen: dLen,
      mapbox: el?.dataset.mapbox || '',
      preset: el?.dataset.mapboxPreset || '',
      markers: document.querySelectorAll('#map .leaflet-marker-pane img, #map .leaflet-marker-pane > *').length,
    };
  });
}

function paneTransform(page) {
  return page.evaluate(() => document.querySelector('#map .leaflet-map-pane')?.style.transform || '');
}

async function startMeter(page) {
  await page.evaluate(() => {
    const m = { frames: [], long: [], t0: performance.now(), running: true, obs: null };
    window.__meter = m;
    try {
      const obs = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (e.startTime >= m.t0 - 16) m.long.push(Math.round(e.duration));
        }
      });
      obs.observe({ type: 'longtask' });
      m.obs = obs;
    } catch { /* */ }
    const loop = (t) => { if (!m.running) return; m.frames.push(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  });
}

async function stopMeter(page, kind) {
  return page.evaluate((kind) => {
    const m = window.__meter;
    m.running = false;
    try { m.obs?.disconnect(); } catch { /* */ }
    const dur = performance.now() - m.t0;
    const fps = m.frames.length / dur * 1000;
    const deltas = m.frames.slice(1).map((t, i) => t - m.frames[i]).sort((a, b) => a - b);
    const pct = (p) => deltas.length ? deltas[Math.min(deltas.length - 1, Math.floor(p / 100 * (deltas.length - 1)))] : 0;
    const dropped = deltas.filter((d) => d > 25).length;
    return {
      kind,
      ms: Math.round(dur),
      frames: m.frames.length,
      fps: Math.round(fps * 10) / 10,
      longTasks: m.long.length,
      longTaskMax: m.long.length ? Math.max(...m.long) : 0,
      longTaskSum: m.long.reduce((a, b) => a + b, 0),
      p50: Math.round(pct(50) * 10) / 10,
      p95: Math.round(pct(95) * 10) / 10,
      dropped,
      moved: window.__meterMoved || '',
    };
  }, kind);
}

async function measureGesture(page, kind) {
  const before = await paneTransform(page);
  const box = await page.locator('#map').boundingBox();
  if (!box) throw new Error('#map sans boîte');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height * 0.45;
  await startMeter(page);
  if (kind === 'pan') {
    const dirs = [[180, 40], [-160, -50], [110, 140], [-50, -160]];
    for (const [dx, dy] of dirs) {
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      const steps = 16;
      for (let i = 1; i <= steps; i++) {
        await page.mouse.move(cx + (dx * i) / steps, cy + (dy * i) / steps, { steps: 1 });
      }
      await page.mouse.up();
      await page.waitForTimeout(80);
    }
  } else {
    const clickZoom = async (dir) => {
      const btn = page.locator(dir === 'in' ? '[data-z="in"]' : '[data-z="out"]');
      await btn.click();
      await page.waitForTimeout(520);
    };
    await clickZoom('in');
    await clickZoom('in');
    await clickZoom('out');
    await clickZoom('out');
  }
  await page.waitForTimeout(200);
  const after = await paneTransform(page);
  const result = await stopMeter(page, kind);
  result.moved = before !== after;
  result.transformBefore = before;
  result.transformAfter = after;
  return result;
}

async function runVariant(browser, { port, cookie, tripId, basemap, routes, phase }) {
  const page = await browser.newPage();
  const client = await page.context().newCDPSession(page);
  await client.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // DPR Android typique
  await client.send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 2.5, mobile: true,
  });
  const base = `http://127.0.0.1:${port}`;
  await page.context().addCookies([{ name: cookie.cookieName, value: cookie.cookieVal, url: base, httpOnly: true, sameSite: 'Lax' }]);
  try { await page.route('**/*', (r) => r.continue()); } catch { /* */ }

  await page.goto(`${base}/#/voyage/${tripId}`, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
  await page.waitForFunction(() => !document.getElementById('boot-loader'), { timeout: 25000 }).catch(() => {});
  await page.waitForSelector('#map', { state: 'attached', timeout: 25000 });
  // Sur mobile le programme est l'onglet par défaut : la carte est dans le DOM mais hidden.
  const mapVisible = await page.evaluate(() => {
    const el = document.getElementById('map');
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 40 && r.height > 40 && getComputedStyle(el).visibility !== 'hidden';
  });
  if (!mapVisible) {
    const tab = page.locator('[data-tab="map"]');
    if (await tab.count()) await tab.first().click();
    await page.waitForTimeout(400);
  }
  await page.waitForFunction(() => {
    const el = document.getElementById('map');
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 40 && r.height > 40;
  }, { timeout: 20000 });
  if (basemap === 'mapbox') {
    await page.waitForFunction(() => document.getElementById('map')?.dataset.mapbox === 'on', { timeout: 25000 }).catch(() => {});
  } else {
    await page.waitForFunction(() => document.getElementById('map')?.dataset.mapbox !== 'on', { timeout: 15000 }).catch(() => {});
  }
  // Attendre les tracés OSRM
  const tWait = Date.now();
  let stats = { svgPaths: 0 };
  while (Date.now() - tWait < 25000) {
    await page.waitForTimeout(800);
    stats = await collectOverlayStats(page);
    if (stats.svgPaths + stats.canvasCount >= 6) {
      await page.waitForTimeout(2000);
      const s2 = await collectOverlayStats(page);
      if (s2.svgCommands === stats.svgCommands && s2.svgPaths === stats.svgPaths) { stats = s2; break; }
      stats = s2;
    }
  }
  await page.evaluate(async (cam) => {
    const t0 = Date.now();
    while (!window.__voyageSetView && Date.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 50));
    window.__voyageSetView?.(cam.lat, cam.lng, cam.zoom);
  }, PARIS_CAM);
  await page.waitForTimeout(1500);
  await page.evaluate((cam) => { window.__voyageSetView?.(cam.lat, cam.lng, cam.zoom); }, PARIS_CAM);
  await page.waitForTimeout(600);

  if (!routes) {
    await page.evaluate(() => {
      const pane = document.querySelector('#map .leaflet-overlay-pane');
      if (pane) pane.style.display = 'none';
    });
    await page.waitForTimeout(200);
  }

  const shotName = `${phase}-${basemap}-${routes ? 'routes' : 'noroutes'}.png`;
  const el = await page.$('#map');
  if (el && routes) await el.screenshot({ path: path.join(OUT, shotName), type: 'png' });

  const beforeStats = await collectOverlayStats(page);
  const pan = await measureGesture(page, 'pan');
  const zoom = await measureGesture(page, 'zoom');
  const afterStats = await collectOverlayStats(page);

  await page.close();
  return {
    phase, basemap, routes, cpu: CPU, viewport: '390x844@2.5',
    shot: routes ? shotName : null,
    stats: beforeStats,
    statsAfter: afterStats,
    pan, zoom,
  };
}

const wantMapbox = (process.env.BASMAPS || 'mapbox,osm').split(',').map((s) => s.trim());
const childBox = wantMapbox.includes('mapbox') ? await startServer(PORT0, { withMapbox: true }) : null;
const childOsm = wantMapbox.includes('osm') ? await startServer(PORT0 + 1, { withMapbox: false }) : null;
const stop = () => { try { childBox?.kill(); } catch { /* */ } try { childOsm?.kill(); } catch { /* */ } };
process.on('exit', stop);

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: [
    '--no-sandbox', '--disable-setuid-sandbox',
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl',
    '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader',
    '--hide-scrollbars',
  ],
});

const results = [];
try {
  for (const [basemap, port, child] of [
    wantMapbox.includes('mapbox') ? ['mapbox', PORT0, childBox] : null,
    wantMapbox.includes('osm') ? ['osm', PORT0 + 1, childOsm] : null,
  ].filter(Boolean)) {
    const login = await req(port, { method: 'POST', path: '/api/auth/login', body: { password: PASSWORD, remember: true } });
    if (login.status !== 200 || !login.headers['set-cookie']) throw new Error('login ' + basemap + ' ' + login.status);
    const cookie = cookieFrom(login);
    const created = await req(port, { method: 'POST', path: '/api/trips', headers: { Cookie: cookie.cookiePair }, body: { trip: denseParisTrip() } });
    if (!created.json?.trip?.id) throw new Error('trip ' + basemap + ' ' + created.status);
    const tripId = created.json.trip.id;
    // d'abord AVEC routes (écrans + mesure), puis sans (même session serait mieux ; on rouvre)
    results.push(await runVariant(browser, { port, cookie, tripId, basemap, routes: true, phase: PHASE }));
    results.push(await runVariant(browser, { port, cookie, tripId, basemap, routes: false, phase: PHASE }));
  }
} finally {
  await browser.close().catch(() => {});
  stop();
}

const outFile = path.join(OUT, `perf-${PHASE}.json`);
fs.writeFileSync(outFile, JSON.stringify({ phase: PHASE, at: new Date().toISOString(), cpu: CPU, results }, null, 2));
console.log(JSON.stringify({ outFile, results: results.map((r) => ({
  variant: `${r.basemap}/${r.routes ? 'routes' : 'noroutes'}`,
  mapbox: r.stats.mapbox,
  svgPaths: r.stats.svgPaths,
  canvas: r.stats.canvasCount,
  svgCommands: r.stats.svgCommands,
  panFps: r.pan.fps,
  panLong: r.pan.longTasks,
  panMax: r.pan.longTaskMax,
  zoomFps: r.zoom.fps,
  zoomLong: r.zoom.longTasks,
  zoomMax: r.zoom.longTaskMax,
})) }, null, 2));
