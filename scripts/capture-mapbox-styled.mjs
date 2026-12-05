// Captures des variantes de style Mapbox (carte seule). Aucun jeton n'est affiché ni écrit.
// Usage : node scripts/capture-mapbox-styled.mjs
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
const PORT = +(process.env.CAPTURE_PORT || 8803);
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

function tripParis() {
  const NCE = { label: 'Nice-Côte d’Azur Airport, Nice, France', lat: 43.6584, lon: 7.2159, code: 'NCE', tz: 'Europe/Paris' };
  const ORY = { label: 'Paris-Orly Airport, Paris, France', lat: 48.7295, lon: 2.359, code: 'ORY', tz: 'Europe/Paris' };
  return {
    name: 'Week-end à Paris',
    destination: P('Paris, Île-de-France, France', 48.8566, 2.3522),
    start: '2026-12-12', end: '2026-12-14',
    items: [
      { id: id(), type: 'flight', name: 'Vol AF 6201', flightNo: 'AF 6201', place: NCE, place2: ORY, date: '2026-12-12', time: '07:10', arrTime: '08:35', price: 89, order: 0 },
      { id: id(), type: 'hotel', name: 'Hôtel du Marais', place: P('Rue de Rivoli, Le Marais, Paris, France', 48.8559, 2.3601), checkIn: '2026-12-12', checkOut: '2026-12-14', price: 320 },
      { id: id(), type: 'activity', name: 'Musée du Louvre', place: P('Musée du Louvre, Paris, France', 48.8606, 2.3376), date: '2026-12-12', time: '10:00', price: 22, order: 1 },
      { id: id(), type: 'activity', name: 'Tour Eiffel', place: P('Tour Eiffel, Paris, France', 48.8584, 2.2945), date: '2026-12-13', time: '09:30', price: 29, order: 0 },
      { id: id(), type: 'activity', name: 'Montmartre & Sacré-Cœur', place: P('Basilique du Sacré-Cœur, Paris, France', 48.8867, 2.3431), date: '2026-12-13', time: '17:00', order: 2 },
      { id: id(), type: 'flight', name: 'Vol AF 6214', flightNo: 'AF 6214', place: ORY, place2: NCE, date: '2026-12-14', time: '19:05', arrTime: '20:30', price: 76, order: 1 },
    ],
  };
}

function tripParisRome() {
  const CDG = { label: 'Paris Charles de Gaulle, France', lat: 49.0097, lon: 2.5479, code: 'CDG', tz: 'Europe/Paris' };
  const FCO = { label: 'Rome Fiumicino, Italy', lat: 41.8003, lon: 12.2389, code: 'FCO', tz: 'Europe/Rome' };
  return {
    name: 'Paris → Rome',
    destination: P('Rome, Italie', 41.9028, 12.4964),
    start: '2026-06-10', end: '2026-06-16',
    items: [
      { id: id(), type: 'hotel', name: 'Hôtel du Marais', place: P('Le Marais, Paris, France', 48.8559, 2.3601), checkIn: '2026-06-10', checkOut: '2026-06-12', price: 280 },
      { id: id(), type: 'activity', name: 'Tour Eiffel', place: P('Tour Eiffel, Paris, France', 48.8584, 2.2945), date: '2026-06-11', time: '10:00' },
      { id: id(), type: 'flight', name: 'Vol AZ 333', flightNo: 'AZ 333', place: CDG, place2: FCO, date: '2026-06-12', time: '11:15', arrTime: '13:20', price: 140, order: 0 },
      { id: id(), type: 'hotel', name: 'Hôtel Trastevere', place: P('Trastevere, Rome, Italie', 41.8892, 12.4697), checkIn: '2026-06-12', checkOut: '2026-06-16', price: 410 },
      { id: id(), type: 'activity', name: 'Colisée', place: P('Colisée, Rome, Italie', 41.8902, 12.4922), date: '2026-06-13', time: '09:30' },
      { id: id(), type: 'activity', name: 'Vatican', place: P('Cité du Vatican', 41.9022, 12.4539), date: '2026-06-14', time: '10:00' },
    ],
  };
}

function tripAlpes() {
  return {
    name: 'Week-end dans les Alpes',
    destination: P('Chamonix, France', 45.9237, 6.8694),
    start: '2026-02-06', end: '2026-02-08',
    items: [
      { id: id(), type: 'hotel', name: 'Chalet du Brévent', place: P('Chamonix-Mont-Blanc, France', 45.9237, 6.8694), checkIn: '2026-02-06', checkOut: '2026-02-08', price: 390 },
      { id: id(), type: 'activity', name: 'Aiguille du Midi', place: P('Aiguille du Midi, France', 45.8926, 6.8874), date: '2026-02-07', time: '09:00' },
      { id: id(), type: 'activity', name: 'Mer de Glace', place: P('Mer de Glace, Chamonix, France', 45.914, 6.936), date: '2026-02-07', time: '14:00' },
      { id: id(), type: 'activity', name: 'Annecy', place: P('Annecy, France', 45.8992, 6.1294), date: '2026-02-08', time: '11:00' },
    ],
  };
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-mapbox-styled-'));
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

async function createTrip(trip) {
  const r = await req(PORT, { method: 'POST', path: '/api/trips', headers: { Cookie: cookiePair }, body: { trip } });
  if (!r.json?.trip?.id) throw new Error('création voyage impossible (' + r.status + ')');
  return r.json.trip.id;
}

const ids = {
  paris: await createTrip(tripParis()),
  rome: await createTrip(tripParisRome()),
  alpes: await createTrip(tripAlpes()),
};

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
// préchauffe : charge les voyages en local avant d'ouvrir une carte
await page.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
await sleep(2500);

const shots = [];
async function shot({ file, theme, preset, tripId, camera, wait = 2800 }) {
  const url = `${base}/?mapbox=${encodeURIComponent(preset)}#/voyage/${tripId}`;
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
  if (camera) {
    await page.evaluate(async (cam) => {
      const t0 = Date.now();
      while (!window.__voyageMapbox?.map && Date.now() - t0 < 10000) await new Promise((r) => setTimeout(r, 80));
      const gl = window.__voyageMapbox?.map;
      if (!gl) return;
      gl.jumpTo(cam);
      await new Promise((r) => {
        const to = setTimeout(r, 9000);
        gl.once('idle', () => { clearTimeout(to); r(); });
      });
    }, camera);
  }
  await new Promise((r) => setTimeout(r, wait));
  const info = await page.evaluate(() => {
    const el = document.getElementById('map');
    return {
      theme: document.documentElement.dataset.theme,
      mapbox: el?.dataset.mapbox || '',
      preset: el?.dataset.mapboxPreset || '',
      native: !!el?.classList.contains('map-mapbox-native'),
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
  await shot({
    file: 'styled-standard-jour.png', theme: 'light', preset: 'standard', tripId: ids.paris,
    camera: { center: [2.332, 48.8605], zoom: 12.6, pitch: 0, bearing: 0 },
  });
  await shot({
    file: 'styled-standard-crepuscule.png', theme: 'dark', preset: 'standard', tripId: ids.paris,
    camera: { center: [2.332, 48.8605], zoom: 12.6, pitch: 0, bearing: 0 },
  });
  await shot({
    file: 'styled-standard-nuit.png', theme: 'dark', preset: 'standard-night', tripId: ids.paris,
    camera: { center: [2.332, 48.8605], zoom: 12.6, pitch: 0, bearing: 0 },
  });
  await shot({
    file: 'styled-standard-3d.png', theme: 'light', preset: 'standard-3d', tripId: ids.paris,
    camera: { center: [2.337, 48.8608], zoom: 15.2, pitch: 62, bearing: -40 },
    wait: 3500,
  });
  await shot({
    file: 'styled-globe-paris-rome.png', theme: 'light', preset: 'globe', tripId: ids.rome,
    camera: { center: [7.4, 44.6], zoom: 3.55, pitch: 18, bearing: -10 },
    wait: 4000,
  });
  await shot({
    file: 'styled-terrain-alpes.png', theme: 'light', preset: 'terrain', tripId: ids.alpes,
    camera: { center: [6.89, 45.90], zoom: 11.3, pitch: 62, bearing: 28 },
    wait: 4000,
  });
  await shot({
    file: 'styled-satellite-alpes.png', theme: 'light', preset: 'satellite', tripId: ids.alpes,
    camera: { center: [6.89, 45.90], zoom: 11.2, pitch: 58, bearing: -18 },
    wait: 4000,
  });
} finally {
  await browser.close().catch(() => {});
  stop();
}

const status = { shots };
fs.writeFileSync(path.join(OUT, 'styled-status.json'), JSON.stringify(status, null, 2));
console.log(JSON.stringify(status, null, 2));
