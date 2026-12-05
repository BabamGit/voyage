// Limite des voyages générés par IA (AI_TRIP_LIMIT). Les autres voyages restent illimités.
// Sans réseau externe. Lancer : npm run test:trips
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const tid = () => crypto.randomBytes(18).toString('base64url');
const iso = (d) => d.toISOString().slice(0, 10);
const inDays = (k) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + k); return iso(d); };
const planBody = { destination: 'Lisbonne', travelers: 2, start: inDays(30), end: inDays(34), budget: 'moyen', interests: ['culture'] };

function req(port, { method = 'GET', path: p = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request({
      host: '127.0.0.1', port, method, path: p,
      headers: { ...(data ? { 'Content-Type': 'application/json' } : {}), ...headers },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { /* */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

function startServer(env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-ailimit-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  let out = '';
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: {
      PATH: process.env.PATH, DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1',
      LOCAL_HTTPS: 'off', NO_OPEN: '1', PUSH: 'off', STATIC_DIR: path.join(dataDir, 'nodist'),
      AI_MOCK: '1', ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', (c) => { out += c; });
  return (async () => {
    for (let i = 0; i < 50; i++) {
      try { await req(port, { path: '/api/health' }); return { port, dataDir, out: () => out, stop: () => child.kill() }; }
      catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    child.kill();
    throw new Error('serveur non démarré\n' + out);
  })();
}

const PASSWORD = 'test-' + crypto.randomBytes(6).toString('hex');
function loginCookie(port, password = PASSWORD) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({ password });
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/auth/login', headers: { 'Content-Type': 'application/json' } }, (res) => {
      res.resume();
      res.on('end', () => resolve(String(res.headers['set-cookie']?.[0] || '').split(';')[0]));
    });
    r.on('error', reject);
    r.write(data);
    r.end();
  });
}
const createManual = (port, headers, id = tid()) => req(port, { method: 'POST', path: '/api/trips', headers, body: { trip: { id, name: 'À la main', items: [] } } });
const plan = (port, headers) => req(port, { method: 'POST', path: '/api/ai/plan', headers, body: planBody });

await t('le plafond ne bloque que la génération IA', () => {
  const main = readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
  assert.match(main, /function blockIfAiLimit/);
  assert.match(main, /function openAI\(\) \{\s*if \(blockIfAiLimit\(\)\) return;/);
  assert.doesNotMatch(main, /blockIfTripLimit/);
  const form = main.slice(main.indexOf('function openTripForm'));
  assert.doesNotMatch(form.slice(0, 400), /blockIfAiLimit/);
});

{
  const s = await startServer({ APP_PASSWORD: PASSWORD });
  try {
    const H = { Cookie: await loginCookie(s.port) };
    await t('défaut : 10 voyages IA, les voyages manuels ne comptent pas', async () => {
      const st = await req(s.port, { path: '/api/ai/status', headers: H });
      assert.equal(st.json.usage.limit, 10);
      assert.equal(st.json.usage.used, 0);
      for (let i = 0; i < 12; i++) assert.equal((await createManual(s.port, H)).status, 201);
      assert.equal((await req(s.port, { path: '/api/trips', headers: H })).json.usage.used, 0);
      const first = await plan(s.port, H);
      assert.equal(first.status, 200, first.text);
      assert.ok(first.json.aiTicket);
      assert.equal(first.json.usage.used, 1);
    });
  } finally { s.stop(); }
}

{
  const s = await startServer({ APP_PASSWORD: PASSWORD, AI_TRIP_LIMIT: '2' });
  try {
    const H = { Cookie: await loginCookie(s.port) };
    await t('plafond à 2 : ticket, enregistrement, annulation, suppression', async () => {
      const a = await plan(s.port, H);
      const b = await plan(s.port, H);
      assert.equal(a.status, 200); assert.equal(b.status, 200);
      const blocked = await plan(s.port, H);
      assert.equal(blocked.status, 403);
      assert.equal(blocked.json.code, 'ai_trip_limit');
      assert.match(blocked.json.error, /2 voyages générés par IA/);
      assert.equal((await createManual(s.port, H)).status, 201, 'un voyage manuel reste possible');
      const forged = await req(s.port, { method: 'POST', path: '/api/trips', headers: H, body: { trip: { id: tid(), name: 'Faux IA', items: [], ai: true } } });
      assert.equal(forged.status, 201);
      assert.equal(forged.json.trip.ai, undefined);
      const id = tid();
      const saved = await req(s.port, { method: 'POST', path: '/api/trips', headers: H, body: { trip: { id, name: 'Lisbonne', items: [] }, aiTicket: a.json.aiTicket } });
      assert.equal(saved.status, 201, saved.text);
      assert.equal(saved.json.trip.ai, true);
      assert.equal((await req(s.port, { path: '/api/trips', headers: H })).json.usage.used, 2, 'un ticket encore en attente + un voyage IA');
      const kept = await req(s.port, { method: 'PUT', path: `/api/trips/${id}`, headers: H, body: { trip: { id, name: 'Lisbonne modifié', items: [], version: 1 } } });
      assert.equal(kept.status, 200, kept.text);
      assert.equal(kept.json.trip.ai, true, 'la modification ne retire pas le marquage IA');
      assert.equal((await req(s.port, { method: 'POST', path: '/api/ai/cancel', headers: H, body: { aiTicket: b.json.aiTicket } })).status, 200);
      const again = await plan(s.port, H);
      assert.equal(again.status, 200, again.text);
      assert.equal((await req(s.port, { method: 'DELETE', path: `/api/trips/${id}`, headers: H })).status, 200);
      assert.equal((await plan(s.port, H)).status, 200, 'supprimer le voyage IA libère une place');
    });
  } finally { s.stop(); }
}

{
  const s = await startServer({ APP_PASSWORD: PASSWORD, AI_TRIP_LIMIT: '0' });
  try {
    const H = { Cookie: await loginCookie(s.port) };
    await t('AI_TRIP_LIMIT=0 : pas de plafond', async () => {
      for (let i = 0; i < 3; i++) {
        const r = await plan(s.port, H);
        assert.equal(r.status, 200, r.text);
        assert.equal(r.json.aiTicket, undefined);
      }
      const u = (await req(s.port, { path: '/api/ai/status', headers: H })).json.usage;
      assert.equal(u.limit, null);
      assert.equal(u.used, 0);
    });
  } finally { s.stop(); }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function loginEmail(srv, email) {
  const before = srv.out().length;
  const started = await req(srv.port, { method: 'POST', path: '/api/auth/email/start', body: { email } });
  assert.equal(started.status, 200, started.text);
  let mail = '';
  for (let i = 0; i < 30 && !/code dans l'application : \d{6}/.test(mail); i++) { await wait(40); mail = srv.out().slice(before); }
  const code = mail.match(/code dans l'application : (\d{6})/)?.[1];
  assert.ok(code, mail);
  const r = await req(srv.port, { method: 'POST', path: '/api/auth/email/code', body: { email, code, token: true } });
  assert.equal(r.status, 200, r.text);
  return { H: { Authorization: `Bearer ${r.json.token}` } };
}

{
  const s = await startServer({
    AUTH_MODE: 'accounts', NATIVE_APP: '1', MAIL_TRANSPORT: 'log', AUTH_PROVIDERS: 'email',
    PUBLIC_URL: 'https://voyage.test', AI_TRIP_LIMIT: '1',
  });
  try {
    const A = await loginEmail(s, 'alice@example.com');
    const B = await loginEmail(s, 'bob@example.com');
    await t('mode comptes : le plafond IA est par utilisateur, un ticket ne se transfère pas', async () => {
      const mine = await plan(s.port, A.H);
      assert.equal(mine.status, 200, mine.text);
      assert.equal((await plan(s.port, A.H)).status, 403);
      assert.equal((await plan(s.port, B.H)).status, 200, 'Bob a son propre plafond');
      const stolen = await req(s.port, { method: 'POST', path: '/api/trips', headers: B.H, body: { trip: { id: tid(), name: 'Volé', items: [] }, aiTicket: mine.json.aiTicket } });
      assert.equal(stolen.status, 201);
      assert.equal(stolen.json.trip.ai, undefined);
      const kept = await req(s.port, { method: 'POST', path: '/api/trips', headers: A.H, body: { trip: { id: tid(), name: 'Lisbonne', items: [] }, aiTicket: mine.json.aiTicket } });
      assert.equal(kept.status, 201, kept.text);
      assert.equal(kept.json.trip.ai, true);
      assert.equal((await req(s.port, { path: '/api/trips', headers: A.H })).json.usage.used, 1);
      assert.equal((await req(s.port, { path: '/api/trips', headers: B.H })).json.usage.used, 1);
    });
  } finally { s.stop(); }
}

{
  const s = await startServer({
    AUTH_MODE: 'accounts', NATIVE_APP: '1', MAIL_TRANSPORT: 'log', AUTH_PROVIDERS: 'email',
    PUBLIC_URL: 'https://voyage.test', AI_TRIP_LIMIT: '1',
    UNLIMITED_AI_EMAILS: 'unlimited@example.com',
  });
  try {
    const owner = await loginEmail(s, 'unlimited@example.com');
    const other = await loginEmail(s, 'autre@example.com');
    await t('compte listé dans UNLIMITED_AI_EMAILS : voyages IA illimités, les autres comptes gardent le plafond', async () => {
      const status = await req(s.port, { path: '/api/ai/status', headers: owner.H });
      assert.equal(status.json.usage.limit, null);
      for (let i = 0; i < 7; i++) {
        const r = await plan(s.port, owner.H);
        assert.equal(r.status, 200, `${i} ${r.text}`);
        assert.equal(r.json.aiTicket, undefined);
        assert.equal(r.json.usage.limit, null);
      }
      assert.equal((await plan(s.port, other.H)).status, 200);
      const blocked = await plan(s.port, other.H);
      assert.equal(blocked.status, 403);
      assert.equal(blocked.json.code, 'ai_trip_limit');
    });
  } finally { s.stop(); }
}

console.log(`\n${n} tests limite IA OK`);
