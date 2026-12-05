// Capture locale de la carte (clair / sombre). Aucun jeton n'est affiché ni écrit.
// Usage : NODE_PATH=/tmp/capture-tools/node_modules node scripts/capture-mapbox.mjs
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.CAPTURE_DIR || path.join(ROOT, 'map-voyage-captures');
const PORT = +(process.env.CAPTURE_PORT || 8799);
const PASSWORD = 'demo-' + crypto.randomBytes(6).toString('hex');
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';

fs.mkdirSync(OUT, { recursive: true });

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

function demoTrip() {
  const id = () => crypto.randomBytes(8).toString('base64url');
  const P = (label, lat, lon) => ({ label, lat, lon });
  const NCE = { label: 'Nice-Côte d’Azur Airport, Nice, France', lat: 43.6584, lon: 7.2159, code: 'NCE', tz: 'Europe/Paris' };
  const ORY = { label: 'Paris-Orly Airport, Paris, France', lat: 48.7295, lon: 2.359, code: 'ORY', tz: 'Europe/Paris' };
  return {
    name: 'Week-end à Paris',
    destination: P('Paris, Île-de-France, France', 48.8566, 2.3522),
    start: '2026-12-12',
    end: '2026-12-14',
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

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-mapbox-demo-'));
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
    // transmis depuis l'environnement de la machine, jamais affiché
    ...(process.env.MAPBOX_ACCESS_TOKEN ? { MAPBOX_ACCESS_TOKEN: process.env.MAPBOX_ACCESS_TOKEN } : {}),
  },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let started = false;
for (let i = 0; i < 60; i++) {
  try { await req(PORT, { path: '/api/health' }); started = true; break; } catch { await new Promise((r) => setTimeout(r, 100)); }
}
if (!started) { child.kill(); throw new Error('serveur local non démarré'); }
const stop = () => { try { child.kill(); } catch { /* */ } };
process.on('exit', stop);
process.on('SIGINT', () => { stop(); process.exit(1); });
process.on('uncaughtException', (e) => { console.error(e); stop(); process.exit(1); });


import { createRequire } from 'node:module';
const require = createRequire('/tmp/capture-tools/package.json');
const puppeteer = require('puppeteer-core');
const network = []; // { urlHost, status } — pas de jeton
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--hide-scrollbars',
    '--window-size=1440,900',
  ],
});

const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
page.on('response', async (res) => {
  try {
    const u = new URL(res.url());
    if (u.hostname.endsWith('mapbox.com') || u.hostname.endsWith('mapbox.cn')) {
      network.push({ host: u.hostname, path: u.pathname.slice(0, 80), status: res.status() });
    }
  } catch { /* */ }
});

const base = `http://127.0.0.1:${PORT}`;
const login = await req(PORT, { method: 'POST', path: '/api/auth/login', body: { password: PASSWORD, remember: true } });
if (login.status !== 200 || !login.headers['set-cookie']) {
  throw new Error('connexion locale impossible (' + login.status + ')');
}
const cookiePair = String(login.headers['set-cookie'][0]).split(';')[0];
const eq = cookiePair.indexOf('=');
const cookieName = cookiePair.slice(0, eq);
const cookieVal = decodeURIComponent(cookiePair.slice(eq + 1));
await page.setCookie({ name: cookieName, value: cookieVal, url: base, httpOnly: true, sameSite: 'Lax' });

const createdHttp = await req(PORT, { method: 'POST', path: '/api/trips', headers: { Cookie: cookiePair }, body: { trip: demoTrip() } });
const created = { status: createdHttp.status, id: createdHttp.json?.trip?.id || null };
if (!created.id) throw new Error('création du voyage de test impossible (' + created.status + ')');

async function shot(theme, file) {
  await page.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.evaluate((th) => { localStorage.setItem('voyage.theme', th); }, theme);
  await page.goto(base + '/#/voyage/' + created.id, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForFunction(() => !document.getElementById('boot-loader'), { timeout: 20000 }).catch(() => {});
  await page.waitForSelector('#map', { timeout: 20000 });
  // laisse le fond Mapbox (ou le repli) se décider
  await page.waitForFunction(() => {
    const el = document.getElementById('map');
    return el && el.dataset.mapbox;
  }, { timeout: 25000 }).catch(() => {});
  // tuiles / canvas
  await page.waitForFunction(() => {
    const el = document.getElementById('map');
    if (!el) return false;
    if (el.dataset.mapbox === 'on') return !!el.querySelector('canvas.mapboxgl-canvas, .mapbox-basemap canvas');
    return !!el.querySelector('.leaflet-tile-pane img, .leaflet-tile');
  }, { timeout: 20000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 2500));
  const info = await page.evaluate(() => {
    const el = document.getElementById('map');
    const canvas = el?.querySelector('canvas.mapboxgl-canvas, .mapbox-basemap canvas');
    let pixels = 0;
    if (canvas && canvas.width && canvas.height) {
      try {
        const c = document.createElement('canvas');
        c.width = 32; c.height = 32;
        const g = c.getContext('2d');
        g.drawImage(canvas, 0, 0, 32, 32);
        const d = g.getImageData(0, 0, 32, 32).data;
        for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 12 && d[i + 3] > 8) pixels++;
      } catch { pixels = -1; }
    }
    return {
      theme: document.documentElement.dataset.theme,
      mapbox: el?.dataset.mapbox || '',
      hasClass: !!el?.classList.contains('map-mapbox'),
      canvas: !!(canvas && canvas.width > 0),
      canvasPixels: pixels,
      size: el ? { w: el.clientWidth, h: el.clientHeight } : null,
    };
  });
  const dest = path.join(OUT, file);
  await page.screenshot({ path: dest, type: 'png', fullPage: false });
  const mapDest = path.join(OUT, file.replace('.png', '-carte.png'));
  const mapEl = await page.$('#map');
  if (mapEl) await mapEl.screenshot({ path: mapDest, type: 'png' });
  return { file, mapFile: file.replace('.png', '-carte.png'), ...info };
}

const results = [];
try {
  results.push(await shot('light', 'carte-clair.png'));
  results.push(await shot('dark', 'carte-sombre.png'));
} finally {
  await browser.close().catch(() => {});
  child.kill();
}

const mapboxStatuses = network.map((x) => x.status);
const failed = network.filter((x) => x.status >= 400);
const status = {
  themeShots: results,
  mapboxRequests: network.length,
  mapboxStatusCounts: mapboxStatuses.reduce((a, s) => { a[s] = (a[s] || 0) + 1; return a; }, {}),
  mapboxErrorHosts: [...new Set(failed.map((x) => x.host + ' ' + x.status))],
  urlRestrictionLikely: results.some((r) => r.mapbox === 'url-restriction' || r.mapbox === 'token')
    || failed.some((x) => x.status === 401 || x.status === 403),
};
fs.writeFileSync(path.join(OUT, 'status.json'), JSON.stringify(status, null, 2));
console.log(JSON.stringify(status, null, 2));
