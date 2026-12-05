// Partage par code : génération, nettoyage des données privées, expiration, limites et accès (serveur réel).
// Lancer : npm run test:share
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ALPHABET, normalizeCode, formatCode, newCode, sanitizeForShare, createShareStore, SHARE_MAX_BYTES } from '../server/share.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PASSWORD = 'test-' + crypto.randomBytes(6).toString('hex');
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-share-'));

const TRIP = {
  id: 'AAAAAAAAAAAAAAAAAAAAAA', name: 'Lisbonne', start: '2027-05-01', end: '2027-05-06', travelers: 2, pending: [{ x: 1 }], shared: true, owner: 'sess-123',
  destination: { label: 'Lisbonne, Portugal', lat: 38.7, lng: -9.1 },
  items: [
    { id: 'it1aaaaaaaaaaaaaaaaaaa', type: 'hotel', name: 'Hôtel Alfama', price: 420, notes: 'Code porte 1234', booked: true, bookedRef: 'BK-998877',
      attachments: [{ id: 'f'.repeat(32), name: 'resa.pdf', type: 'application/pdf', size: 10 }],
      options: [{ name: 'Autre hôtel', price: 300, booked: true, bookedRef: 'ZZ-1' }], checkIn: '2027-05-01', checkOut: '2027-05-06' },
    { id: 'it2aaaaaaaaaaaaaaaaaaa', type: 'flight', name: 'CDG → LIS', flightNo: 'tp441', date: '2027-05-01', price: 180, bookedRef: 'PNR42X', booked: true, token: 'secret' },
  ],
};

/* ------------------------------- unitaires ------------------------------- */
await t('codes : 6 caractères de l’alphabet sans ambiguïté, saisie tolérante, format K7P-4QX', () => {
  assert.equal(ALPHABET.length, 31);
  assert.ok(!/[01IOL]/.test(ALPHABET));
  for (let i = 0; i < 500; i++) assert.match(newCode(), /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
  assert.equal(normalizeCode(' k7p-4qx '), 'K7P4QX');
  assert.equal(normalizeCode('K7P 4QX'), 'K7P4QX');
  for (const bad of ['K0P4QX', 'K7P4Q', 'K7P4QXX', '../etc', 'K7P4Q%', '', null, {}]) assert.equal(normalizeCode(bad), null);
  assert.equal(formatCode('K7P4QX'), 'K7P-4QX');
});
await t('instantané : sans numéros de confirmation, état réservé, pièces jointes ni champs internes', () => {
  const s = sanitizeForShare(TRIP);
  const txt = JSON.stringify(s);
  for (const secret of ['BK-998877', 'ZZ-1', 'PNR42X', 'resa.pdf', 'sess-123', 'pending', 'AAAAAAAAAAAAAAAAAAAAAA', '"token"', '"owner"', '"shared"']) assert.ok(!txt.includes(secret), secret);
  assert.equal(s.items[0].booked, false);
  assert.deepEqual(s.items[0].attachments, []);
  assert.equal(s.items[0].options[0].booked, false);
  assert.equal(s.items[1].flightNo, 'TP441');
  assert.equal(s.items[0].price, 420); // prix inclus par défaut
  assert.equal(s.items[0].notes, 'Code porte 1234');
});
await t('instantané : prix et notes retirés sur demande', () => {
  const s = sanitizeForShare(TRIP, { prices: false, notes: false });
  assert.ok(s.items.every((i) => i.price === '' && i.notes === '' && i.options.every((o) => o.price === '' && o.notes === '')));
  assert.throws(() => sanitizeForShare(null));
  assert.throws(() => sanitizeForShare({ items: [{ id: '../x' }] }));
});
await t('stockage : expiration, pas d’écrasement, taille maximale, fichiers 0600', () => {
  let now = 1_000_000;
  const st = createShareStore({ dataDir: tmp(), now: () => now, ttlMs: 1000 });
  const a = st.create(sanitizeForShare(TRIP));
  assert.equal(st.get(a.code).trip.name, 'Lisbonne');
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(st.dir, a.code + '.json')).mode & 0o777, 0o600);
  assert.equal(st.get('../../etc/passwd'), null);
  assert.equal(st.get(a.code.toLowerCase()), null); // canonique uniquement
  now += 1001;
  assert.equal(st.get(a.code), null);
  assert.ok(!fs.existsSync(path.join(st.dir, a.code + '.json'))); // supprimé à l'expiration
  const big = { ...TRIP, items: Array.from({ length: 200 }, (_, i) => ({ id: 'big' + String(i).padStart(19, 'x'), type: 'activity', name: 'x', notes: 'n'.repeat(4000) })) };
  assert.throws(() => st.create(sanitizeForShare(big)), (e) => e.code === 413);
  assert.ok(SHARE_MAX_BYTES < 512 * 1024);
});

/* ------------------------------ serveur réel ------------------------------ */
function req(port, { method = 'GET', path: p = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(data ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
      let text = ''; res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch { /* */ } resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
async function startServer(env) {
  const dataDir = tmp();
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { PATH: process.env.PATH, DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1', LOCAL_HTTPS: 'off', NO_OPEN: '1', PUSH: 'off', STATIC_DIR: path.join(dataDir, 'nodist'), APP_PASSWORD: PASSWORD, ...env },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  for (let i = 0; i < 50; i++) {
    try { await req(port, { path: '/api/health' }); return { port, dataDir, stop: () => child.kill() }; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  child.kill(); throw new Error('serveur non démarré');
}
async function login(port) {
  const r = await req(port, { method: 'POST', path: '/api/auth/login', body: { password: PASSWORD } });
  return String(r.headers['set-cookie'][0]).split(';')[0];
}

{
  const s = await startServer({});
  try {
    const cookie = await login(s.port);
    let code;
    await t('POST /api/share : session obligatoire, JSON obligatoire', async () => {
      assert.equal((await req(s.port, { method: 'POST', path: '/api/share', body: { trip: TRIP } })).status, 401);
      assert.equal((await req(s.port, { method: 'POST', path: '/api/share', headers: { Cookie: 'voyage_sid=__proto__' }, body: { trip: TRIP } })).status, 401);
      const r415 = await req(s.port, { method: 'POST', path: '/api/share', headers: { Cookie: cookie, 'Content-Type': 'text/plain' } });
      assert.equal(r415.status, 415);
      assert.equal((await req(s.port, { method: 'POST', path: '/api/share', headers: { Cookie: cookie }, body: { trip: 'x' } })).status, 400);
    });
    await t('POST /api/share → code K7P-4QX + /s/<code> ; GET public sans données privées', async () => {
      const r = await req(s.port, { method: 'POST', path: '/api/share', headers: { Cookie: cookie }, body: { trip: TRIP, prices: false } });
      assert.equal(r.status, 201);
      code = r.json.code;
      assert.match(code, /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
      assert.equal(r.json.display, formatCode(code));
      assert.equal(r.json.path, '/s/' + code);
      assert.ok(r.json.expiresAt - Date.now() > 29 * 864e5);
      const g = await req(s.port, { path: '/api/share/' + r.json.display.toLowerCase() });
      assert.equal(g.status, 200);
      assert.equal(g.headers['cache-control'], 'no-store');
      assert.equal(g.json.trip.name, 'Lisbonne');
      assert.equal(g.json.summary.count, 2);
      for (const secret of ['BK-998877', 'PNR42X', 'resa.pdf', 'sess-123', '"price":420', '"owner"', 'voyage_sid']) assert.ok(!g.text.includes(secret), secret);
      // le fichier stocké ne contient pas l'identifiant de session en clair
      const stored = fs.readFileSync(path.join(s.dataDir, 'shares', code + '.json'), 'utf8');
      assert.ok(!stored.includes(cookie.split('=')[1]));
    });
    await t('page /s/<code> publique : aperçu échappé, sans script, noindex ; autres pages toujours protégées', async () => {
      const evil = await req(s.port, { method: 'POST', path: '/api/share', headers: { Cookie: cookie }, body: { trip: { ...TRIP, name: '<script>alert(1)</script>' } } });
      const p = await req(s.port, { path: '/s/' + evil.json.code });
      assert.equal(p.status, 200);
      assert.ok(!p.text.includes('<script'));
      assert.ok(p.text.includes('&lt;script&gt;'));
      assert.match(p.headers['content-security-policy'], /default-src 'none'/);
      assert.equal(p.headers['x-robots-tag'], 'noindex');
      assert.ok(p.text.includes(`/?partage=${evil.json.code}`));
      assert.equal((await req(s.port, { path: '/s/ZZZZZZ' })).status, 404);
      assert.equal((await req(s.port, { path: '/api/trips' })).status, 401);
      assert.equal((await req(s.port, { path: '/api/share' })).status, 401); // liste : inexistante et protégée
      assert.equal((await req(s.port, { path: '/s/../api/trips' })).status, 401);
      assert.equal((await req(s.port, { method: 'DELETE', path: '/api/share/' + code })).status, 405);
    });
    await t('lecture : codes invalides refusés, énumération limitée (429)', async () => {
      assert.equal((await req(s.port, { path: '/api/share/..%2F..%2Fauth' })).status, 401); // hors motif → protégé
      assert.equal((await req(s.port, { path: '/api/share/K0P4QX' })).status, 404);
      let last;
      for (let i = 0; i < 12; i++) last = await req(s.port, { path: '/api/share/' + newCode() });
      assert.equal(last.status, 429);
    });
  } finally { s.stop(); }
}
{
  const s = await startServer({ SHARE_PUBLIC: '0' });
  try {
    await t('SHARE_PUBLIC=0 : la lecture exige aussi une session', async () => {
      const cookie = await login(s.port);
      const r = await req(s.port, { method: 'POST', path: '/api/share', headers: { Cookie: cookie }, body: { trip: TRIP } });
      assert.equal((await req(s.port, { path: '/api/share/' + r.json.code })).status, 401);
      assert.equal((await req(s.port, { path: '/api/share/' + r.json.code, headers: { Cookie: cookie } })).status, 200);
    });
    await t('création limitée en débit (20 par heure et par session)', async () => {
      const cookie = await login(s.port);
      let last;
      for (let i = 0; i < 21; i++) last = await req(s.port, { method: 'POST', path: '/api/share', headers: { Cookie: cookie }, body: { trip: { name: 'x', items: [] } } });
      assert.equal(last.status, 429);
    });
  } finally { s.stop(); }
}
console.log(`\n${n} tests partage OK`);
