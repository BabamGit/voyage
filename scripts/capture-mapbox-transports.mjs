// Captures Halo : routes en halo, vol (pointillés) et train (tirets) sans lueur.
// Voyage Nice → Paris (avion) puis Paris → Lyon (train). Aucun jeton n'est affiché ni écrit.
// Usage : node scripts/capture-mapbox-transports.mjs
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.CAPTURE_DIR || path.join(ROOT, 'map-voyage-captures');
const PORT = +(process.env.CAPTURE_PORT || 8809);
const PASSWORD = 'demo-' + crypto.randomBytes(6).toString('hex');
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const require = createRequire('/tmp/capture-tools/package.json');
const puppeteer = require('puppeteer-core');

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

function tripNiceParisLyon() {
  const NCE = { label: 'Nice-Côte d’Azur Airport, Nice, France', lat: 43.6584, lon: 7.2159, code: 'NCE', tz: 'Europe/Paris' };
  const ORY = { label: 'Paris-Orly Airport, Paris, France', lat: 48.7295, lon: 2.359, code: 'ORY', tz: 'Europe/Paris' };
  return {
    name: 'Nice, Paris et Lyon',
    destination: P('Paris, Île-de-France, France', 48.8566, 2.3522),
    start: '2026-12-12', end: '2026-12-15',
    items: [
      { id: id(), type: 'flight', name: 'Vol AF 6201', flightNo: 'AF 6201', place: NCE, place2: ORY, date: '2026-12-12', time: '07:10', arrTime: '08:35', price: 89, order: 0 },
      { id: id(), type: 'hotel', name: 'Hôtel du Marais', place: P('Rue de Rivoli, Le Marais, Paris, France', 48.8559, 2.3601), checkIn: '2026-12-12', checkOut: '2026-12-13', price: 180 },
      { id: id(), type: 'activity', name: 'Musée du Louvre', place: P('Musée du Louvre, Paris, France', 48.8606, 2.3376), date: '2026-12-12', time: '10:00', price: 22, order: 1 },
      { id: id(), type: 'activity', name: 'Tour Eiffel', place: P('Tour Eiffel, Paris, France', 48.8584, 2.2945), date: '2026-12-12', time: '16:00', price: 29, order: 2 },
      { id: id(), type: 'transport', mode: 'train', name: 'TGV 6611', flightNo: 'TGV 6611', place: P('Paris Gare de Lyon, Paris, France', 48.8448, 2.3735), place2: P('Lyon Part-Dieu, Lyon, France', 45.7606, 4.8594), date: '2026-12-13', time: '09:00', arrTime: '11:00', price: 64, order: 0 },
      { id: id(), type: 'hotel', name: 'Hôtel des Célestins', place: P('Vieux Lyon, Lyon, France', 45.7620, 4.8270), checkIn: '2026-12-13', checkOut: '2026-12-15', price: 210 },
      { id: id(), type: 'activity', name: 'Basilique de Fourvière', place: P('Basilique Notre-Dame de Fourvière, Lyon, France', 45.7623, 4.8226), date: '2026-12-13', time: '15:00', order: 1 },
    ],
  };
}

// Vue Leaflet d'ensemble (zoom Leaflet = zoom Mapbox + 1) : arc Nice→Paris, train Paris→Lyon, routes à Paris.
const FR_CAM = { lat: 46.28, lng: 4.05, zoom: 7.15 };

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-mapbox-transports-'));
const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
  env: {
    PATH: process.env.PATH,
    DATA_DIR: dataDir,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    LOCAL_HTTPS: 'off',
    NO_OPEN: '1',
    PUSH: 'off',
    STATIC_DIR: path.join(ROOT, 'dist'),
    APP_PASSWORD: PASSWORD,
    ...(process.env.MAPBOX_ACCESS_TOKEN ? { MAPBOX_ACCESS_TOKEN: process.env.MAPBOX_ACCESS_TOKEN } : {}),
  },
  stdio: ['ignore', 'ignore', 'pipe'],
});
const stop = () => { try { child.kill(); } catch { /* */ } };
process.on('exit', stop);

let started = false;
for (let i = 0; i < 60; i++) {
  try { await req(PORT, { path: '/api/health' }); started = true; break; } catch { await new Promise((r) => setTimeout(r, 100)); }
}
if (!started) { stop(); throw new Error('serveur local non démarré'); }

const base = `http://127.0.0.1:${PORT}`;
const login = await req(PORT, { method: 'POST', path: '/api/auth/login', body: { password: PASSWORD, remember: true } });
if (login.status !== 200 || !login.headers['set-cookie']) throw new Error('connexion locale impossible (' + login.status + ')');
const cookiePair = String(login.headers['set-cookie'][0]).split(';')[0];
const eq = cookiePair.indexOf('=');
const cookieName = cookiePair.slice(0, eq);
const cookieVal = decodeURIComponent(cookiePair.slice(eq + 1));

const created = await req(PORT, { method: 'POST', path: '/api/trips', headers: { Cookie: cookiePair }, body: { trip: tripNiceParisLyon() } });
if (!created.json?.trip?.id) throw new Error('création voyage impossible (' + created.status + ')');
const tripId = created.json.trip.id;

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: [
    '--no-sandbox', '--disable-setuid-sandbox',
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl',
    '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--window-size=1440,900',
  ],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
await page.setCookie({ name: cookieName, value: cookieVal, url: base, httpOnly: true, sameSite: 'Lax' });
try { await page.setBypassServiceWorker(true); } catch { /* */ }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
await sleep(2000);

const shots = [];
async function prepare(theme) {
  const url = `${base}/#/voyage/${tripId}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
  await sleep(1500);
  try {
    await page.evaluate((th) => { localStorage.setItem('voyage.theme', th); }, theme);
    const want = theme === 'dark' ? 'dark' : 'light';
    const cur = await page.evaluate(() => document.documentElement.dataset.theme);
    if (cur !== want) {
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {}),
        page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {}),
      ]);
      await sleep(1500);
    }
  } catch { await sleep(1500); }
  await page.waitForFunction(() => !document.getElementById('boot-loader'), { timeout: 20000 }).catch(() => {});
  if (!(await page.$('#map').catch(() => null))) {
    await sleep(1500);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
    await sleep(1500);
  }
  await page.waitForSelector('#map', { timeout: 25000 });
  await page.waitForFunction(() => document.getElementById('map')?.dataset.mapbox, { timeout: 25000 }).catch(() => {});
  await page.waitForFunction(() => document.querySelectorAll('#map .leaflet-overlay-pane path').length >= 4, { timeout: 20000 }).catch(() => {});
  await page.evaluate(async (cam) => {
    const t0 = Date.now();
    while (!window.__voyageSetView && Date.now() - t0 < 10000) await new Promise((r) => setTimeout(r, 80));
    window.__voyageSetView?.(cam.lat, cam.lng, cam.zoom);
    const gl = window.__voyageMapbox?.map;
    if (!gl) return;
    await new Promise((r) => {
      const to = setTimeout(r, 9000);
      gl.once('idle', () => { clearTimeout(to); r(); });
    });
  }, FR_CAM);
  await sleep(2800);
  await page.evaluate((cam) => { window.__voyageSetView?.(cam.lat, cam.lng, cam.zoom); }, FR_CAM);
  await sleep(600);
}

async function snap(file) {
  const info = await page.evaluate(() => {
    const el = document.getElementById('map');
    return {
      theme: document.documentElement.dataset.theme,
      mapbox: el?.dataset.mapbox || '',
      preset: el?.dataset.mapboxPreset || '',
      variant: document.documentElement.dataset.haloJump || 'dots',
      paths: document.querySelectorAll('#map .leaflet-overlay-pane path').length,
      size: el ? { w: el.clientWidth, h: el.clientHeight } : null,
    };
  });
  const dest = path.join(OUT, file);
  const el = await page.$('#map');
  if (el) await el.screenshot({ path: dest, type: 'png' });
  shots.push({ file, ...info });
  return info;
}

try {
  await prepare('light');
  await page.evaluate(() => { delete document.documentElement.dataset.haloJump; window.__voyageRedrawRoutes?.(); });
  await sleep(400);
  await snap('transports-clair.png');

  await page.evaluate(() => { document.documentElement.dataset.haloJump = 'rails'; window.__voyageRedrawRoutes?.(); });
  await sleep(400);
  await snap('transports-varianteB-clair.png');

  await prepare('dark');
  await page.evaluate(() => { delete document.documentElement.dataset.haloJump; window.__voyageRedrawRoutes?.(); });
  await sleep(400);
  await snap('transports-sombre.png');

  await page.evaluate(() => { document.documentElement.dataset.haloJump = 'rails'; window.__voyageRedrawRoutes?.(); });
  await sleep(400);
  await snap('transports-varianteB-sombre.png');
} finally {
  await browser.close().catch(() => {});
  stop();
}

const status = { shots };
fs.writeFileSync(path.join(OUT, 'transports-status.json'), JSON.stringify(status, null, 2));
console.log(JSON.stringify(status, null, 2));
