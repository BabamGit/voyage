// Tests de non-régression sécurité (serveur + page de connexion). Sans dépendance, sans réseau externe.
// Lancer : npm run test:security
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { clientIp, isLocalhost, parseTrustProxy } from '../server/auth.js';
import { checkApiBase } from '../vite.config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PASSWORD = 'test-' + crypto.randomBytes(6).toString('hex');
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('✓', name); };

/* ------------------------------ utilitaires ------------------------------ */
function req(port, { method = 'GET', path: p = '/', headers = {}, body, sse = false } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(data ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
      if (sse) { resolve({ status: res.statusCode, headers: res.headers, text: '' }); res.destroy(); return; }
      let text = ''; res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch { /* */ } resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
async function startServer(env, dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-sec-'))) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { PATH: process.env.PATH, DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1', LOCAL_HTTPS: 'off', NO_OPEN: '1', PUSH: 'off', STATIC_DIR: path.join(dataDir, 'nodist'), ...env },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  for (let i = 0; i < 50; i++) {
    try { await req(port, { path: '/api/health' }); return { port, dataDir, stop: () => child.kill() }; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  child.kill(); throw new Error('serveur non démarré');
}
const fakeReq = (remote, headers = {}) => ({ socket: { remoteAddress: remote }, headers });

/* ------------------------- IP client / proxy de confiance ------------------------- */
await t('X-Forwarded-For ignoré sans proxy de confiance', () => {
  assert.equal(clientIp(fakeReq('203.0.113.9', { 'x-forwarded-for': '1.1.1.1' }), false), '203.0.113.9');
  assert.equal(clientIp(fakeReq('203.0.113.9', { 'x-forwarded-for': '1.1.1.1' }), '1'), '203.0.113.9'); // proxy distant non déclaré
});
await t('X-Forwarded-For lu de droite à gauche derrière un proxy local (valeur falsifiée à gauche ignorée)', () => {
  const tp = parseTrustProxy('1');
  assert.equal(clientIp(fakeReq('127.0.0.1', { 'x-forwarded-for': '6.6.6.6, 198.51.100.7' }), tp), '198.51.100.7');
  assert.equal(clientIp(fakeReq('::ffff:127.0.0.1', { 'x-forwarded-for': '127.0.0.1, 198.51.100.7' }), tp), '198.51.100.7');
  assert.equal(clientIp(fakeReq('10.0.0.2', { 'x-forwarded-for': '6.6.6.6, 198.51.100.7, 10.0.0.1' }), parseTrustProxy('10.0.0.2,10.0.0.1')), '198.51.100.7');
  assert.equal(clientIp(fakeReq('172.17.0.1', { 'x-forwarded-for': '6.6.6.6, 198.51.100.7' }), tp), '198.51.100.7'); // proxy d'hébergeur (réseau privé)
  // TRUST_PROXY=loopback : un appareil du réseau (ou du tailnet 100.x) ne peut pas injecter d'IP
  assert.equal(clientIp(fakeReq('192.168.1.20', { 'x-forwarded-for': '1.2.3.4' }), parseTrustProxy('loopback')), '192.168.1.20');
  assert.equal(clientIp(fakeReq('100.101.102.103', { 'x-forwarded-for': '1.2.3.4' }), tp), '100.101.102.103');
});
await t('localhost = connexion directe uniquement (jamais via proxy / XFF / Funnel)', () => {
  assert.equal(isLocalhost(fakeReq('127.0.0.1')), true);
  assert.equal(isLocalhost(fakeReq('::1')), true);
  assert.equal(isLocalhost(fakeReq('127.0.0.1', { 'x-forwarded-for': '127.0.0.1' })), false);
  assert.equal(isLocalhost(fakeReq('127.0.0.1', { 'tailscale-funnel-request': '?1' })), false);
  assert.equal(isLocalhost(fakeReq('192.168.1.5')), false);
});

/* ------------------------------ URL serveur de l'app native ------------------------------ */
await t('build natif : VITE_API_BASE en https obligatoire (http seulement en dev local)', () => {
  assert.equal(checkApiBase('https://voyage.example.com:8443/'), 'https://voyage.example.com:8443');
  assert.equal(checkApiBase('http://10.0.2.2:8787'), 'http://10.0.2.2:8787');
  for (const bad of ['', 'http://voyage.example', 'ftp://x', 'https://user:pw@voyage.example', 'https://voyage.example/api', 'https://voyage.example?x=1', 'javascript:alert(1)']) {
    assert.throws(() => checkApiBase(bad), undefined, bad);
  }
});

/* ------------------------------ ?next= (login.html) ------------------------------ */
{
  const html = fs.readFileSync(path.join(ROOT, 'server/pages/login.html'), 'utf8');
  const src = html.match(/function safeNext[\s\S]*?\n}\r?\n/)[0];
  const safeNext = new Function(`${src}; return safeNext;`)();
  const O = 'https://voyage.example';
  await t('?next= : seuls les chemins relatifs du même site sont suivis', () => {
    assert.equal(safeNext('/?trip=abc#/voyage/x', O), '/?trip=abc#/voyage/x');
    assert.equal(safeNext('/api/x', O), '/api/x');
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', '//evil.example', '/\\evil.example', '\\\\evil.example', 'https://evil.example/',
      'data:text/html,<script>alert(1)</script>', '/\t/evil.example', ' /x', '', null, undefined]) {
      assert.equal(safeNext(bad, O), '/', String(bad));
    }
  });
  await t('login.html utilise safeNext pour la redirection', () => {
    assert.match(html, /location\.replace\(safeNext\(/);
    assert.doesNotMatch(html, /get\('next'\) \|\|/);
  });
}

/* ------------------------------ serveur : mode app native ------------------------------ */
{
  const s = await startServer({ NATIVE_APP: '1', TRUST_PROXY: '1', APP_PASSWORD: PASSWORD });
  try {
    await t('cookie / jeton « __proto__ », « constructor »… refusés (contournement d’authentification)', async () => {
      for (const v of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
        assert.equal((await req(s.port, { path: '/api/trips', headers: { Cookie: `voyage_sid=${v}` } })).status, 401, v);
        assert.equal((await req(s.port, { path: '/api/trips', headers: { Authorization: `Bearer ${v}` } })).status, 401, v);
      }
    });
    const login = await req(s.port, { method: 'POST', path: '/api/auth/login', body: { password: PASSWORD, token: true, label: 'test' } });
    const tok = login.json?.token;
    await t('connexion app native : jeton délivré, accès par Bearer', async () => {
      assert.equal(login.status, 200);
      assert.ok(tok && tok.length >= 40);
      assert.equal((await req(s.port, { path: '/api/trips', headers: { Authorization: `Bearer ${tok}` } })).status, 200);
      assert.equal((await req(s.port, { path: '/api/trips', headers: { Authorization: `Bearer ${tok}x` } })).status, 401);
    });
    await t('?access_token= accepté uniquement sur les flux SSE /events', async () => {
      assert.equal((await req(s.port, { path: `/api/trips?access_token=${tok}` })).status, 401);
      assert.equal((await req(s.port, { path: `/api/config/maps?access_token=${tok}` })).status, 401);
      assert.equal((await req(s.port, { path: `/api/trips/events?access_token=${tok}`, sse: true })).status, 200);
    });
    await t('auth.json ne contient aucun jeton en clair', async () => {
      const raw = fs.readFileSync(path.join(s.dataDir, 'auth.json'), 'utf8');
      assert.ok(!raw.includes(tok));
      assert.equal(JSON.parse(raw).v, 2);
    });
    await t('/api/auth/settings ne divulgue pas les jetons des autres appareils', async () => {
      const r = await req(s.port, { path: '/api/auth/settings', headers: { Authorization: `Bearer ${tok}` } });
      assert.equal(r.status, 200);
      assert.ok(!r.text.includes(tok));
      for (const x of r.json.sessions) assert.ok(x.id.length <= 12);
    });
    await t('CORS : origines de l’app autorisées, sans cookies ; autres origines refusées', async () => {
      for (const origin of ['capacitor://localhost', 'https://localhost']) {
        const r = await req(s.port, { method: 'OPTIONS', path: '/api/trips', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' } });
        assert.equal(r.status, 204);
        assert.equal(r.headers['access-control-allow-origin'], origin);
        assert.equal(r.headers['access-control-allow-credentials'], undefined);
        assert.match(r.headers['access-control-allow-headers'], /Authorization/);
      }
      for (const origin of ['https://evil.example', 'null', 'capacitor://evil', 'https://localhost.evil.example']) {
        const r = await req(s.port, { method: 'OPTIONS', path: '/api/trips', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' } });
        assert.equal(r.headers['access-control-allow-origin'], undefined, origin);
        const g = await req(s.port, { path: '/api/trips', headers: { Origin: origin, Authorization: `Bearer ${tok}` } });
        assert.equal(g.headers['access-control-allow-origin'], undefined, origin);
      }
    });
    await t('/api/lan (nom de machine, IP locales) : réservé au PC ou à un appareil connecté', async () => {
      assert.equal((await req(s.port, { path: '/api/lan', headers: { 'X-Forwarded-For': '127.0.0.1' } })).status, 401);
      assert.equal((await req(s.port, { path: '/api/lan', headers: { 'X-Forwarded-For': '198.51.100.7', Authorization: `Bearer ${tok}` } })).status, 200);
      assert.equal((await req(s.port, { path: '/api/lan' })).status, 200); // connexion directe locale
    });
    await t('déconnexion : jeton révoqué côté serveur', async () => {
      assert.equal((await req(s.port, { method: 'POST', path: '/api/auth/logout', headers: { Authorization: `Bearer ${tok}` } })).status, 200);
      assert.equal((await req(s.port, { path: '/api/trips', headers: { Authorization: `Bearer ${tok}` } })).status, 401);
    });
    await t('verrouillage anti-force brute par IP réelle (X-Forwarded-For tournant ignoré)', async () => {
      // 8 échecs depuis la même IP réelle (ajoutée à droite par le proxy) avec une IP falsifiée différente à chaque fois
      const results = await Promise.all(Array.from({ length: 8 }, (_, i) => req(s.port, {
        method: 'POST', path: '/api/auth/login', headers: { 'X-Forwarded-For': `10.9.9.${i}, 198.51.100.66` }, body: { password: 'mauvais' } })));
      assert.ok(results.some((r) => r.status === 429));
      const after = await req(s.port, { method: 'POST', path: '/api/auth/login', headers: { 'X-Forwarded-For': '10.8.8.8, 198.51.100.66' }, body: { password: PASSWORD } });
      assert.equal(after.status, 429);
    });
  } finally { s.stop(); }
}

/* ------------------------------ serveur : mode web (NATIVE_APP absent) ------------------------------ */
{
  const s = await startServer({ APP_PASSWORD: PASSWORD });
  try {
    await t('mode web : jeton Bearer ignoré, pas d’en-têtes CORS, pas de jeton à la connexion', async () => {
      const login = await req(s.port, { method: 'POST', path: '/api/auth/login', body: { password: PASSWORD, token: true } });
      assert.equal(login.status, 200);
      assert.equal(login.json.token, undefined);
      const cookie = String(login.headers['set-cookie'][0]).split(';')[0];
      const sid = cookie.split('=')[1];
      assert.equal((await req(s.port, { path: '/api/trips', headers: { Cookie: cookie } })).status, 200);
      assert.equal((await req(s.port, { path: '/api/trips', headers: { Authorization: `Bearer ${decodeURIComponent(sid)}` } })).status, 401);
      const o = await req(s.port, { method: 'OPTIONS', path: '/api/trips', headers: { Origin: 'capacitor://localhost' } });
      assert.equal(o.headers['access-control-allow-origin'], undefined);
    });
  } finally { s.stop(); }
}

/* ------------------------------ configuration initiale ------------------------------ */
{
  const s = await startServer({ TRUST_PROXY: '1' });
  try {
    await t('configuration initiale impossible à travers un proxy (XFF 127.0.0.1 falsifié / Funnel)', async () => {
      const body = { password: PASSWORD, confirm: PASSWORD };
      assert.equal((await req(s.port, { method: 'POST', path: '/api/auth/setup', headers: { 'X-Forwarded-For': '127.0.0.1' }, body })).status, 403);
      assert.equal((await req(s.port, { method: 'POST', path: '/api/auth/setup', headers: { 'Tailscale-Funnel-Request': '?1' }, body })).status, 403);
      assert.equal((await req(s.port, { path: '/api/trips', headers: { 'X-Forwarded-For': '127.0.0.1' } })).status, 403);
      assert.equal((await req(s.port, { method: 'POST', path: '/api/auth/setup', body })).status, 200); // depuis le PC
    });
  } finally { s.stop(); }
}

/* ------------------------------ migration auth.json ------------------------------ */
{
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-sec-'));
  const old = crypto.randomBytes(24).toString('base64url');
  const salt = crypto.randomBytes(16);
  fs.writeFileSync(path.join(dataDir, 'auth.json'), JSON.stringify({
    hash: crypto.scryptSync(PASSWORD, salt, 64, { N: 16384, r: 8, p: 1 }).toString('base64url'), salt: salt.toString('base64url'),
    secret: crypto.randomBytes(32).toString('base64url'), createdAt: 1,
    sessions: { [old]: { createdAt: Date.now(), expiresAt: Date.now() + 864e5, label: 'ancien', ip: '', lastSeen: Date.now() } },
  }));
  const s = await startServer({}, dataDir);
  try {
    await t('migration : anciennes sessions toujours valides, mais plus stockées en clair', async () => {
      assert.equal((await req(s.port, { path: '/api/trips', headers: { Cookie: `voyage_sid=${old}` } })).status, 200);
      const raw = fs.readFileSync(path.join(dataDir, 'auth.json'), 'utf8');
      assert.ok(!raw.includes(old));
    });
  } finally { s.stop(); }
}

console.log(`\n${n} tests sécurité OK`);
