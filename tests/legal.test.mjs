// Page Conditions et confidentialité : texte remplaçable, échappement, adresses publiques sans connexion.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LEGAL_SECTIONS, paragraphsHtml, legalDocumentHtml } from '../shared/legal.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log('✓', name); };

await test('les deux textes sont prévus, le HTML collé est affiché comme du texte', () => {
  assert.deepEqual(LEGAL_SECTIONS.map((s) => s.id), ['conditions', 'confidentialite']);
  const html = legalDocumentHtml();
  for (const s of LEGAL_SECTIONS) {
    assert.ok(html.includes(`id="${s.id}"`), s.id);
    assert.ok(html.includes(s.title), s.title);
    assert.ok(html.includes(paragraphsHtml(s.text)), s.id);
  }
  const body = paragraphsHtml('Bonjour <script>alert(1)</script>\n\nSuite & fin');
  assert.match(body, /<p>Bonjour &lt;script&gt;alert\(1\)&lt;\/script&gt;<\/p><p>Suite &amp; fin<\/p>/);
  assert.doesNotMatch(body, /<script>/);
  const privacy = LEGAL_SECTIONS.find((s) => s.id === 'confidentialite').text;
  assert.match(privacy, /empreinte de votre mot de passe/);
  assert.match(privacy, /e-mail de confirmation/);
  assert.match(privacy, /réinitialisation du mot de passe/);
  assert.match(privacy, /Resend/);
  assert.match(privacy, /Brevo ou Mailjet/);
  assert.doesNotMatch(privacy, /Nous ne recevons jamais votre mot de passe/);
  assert.deepEqual(LEGAL_SECTIONS.map((s) => s.id), ['conditions', 'confidentialite']);
});

await test('l’appli ouvre #/mentions depuis Paramètres, et le service worker ne met pas cette page en cache à la place de l’appli', () => {
  const main = fs.readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
  const settings = main.slice(main.indexOf('function renderSettings'), main.indexOf('async function renderConnexion'));
  assert.match(settings, /setLegal/);
  assert.match(settings, /#\/mentions/);
  assert.match(main, /Conditions et confidentialité/);
  const auth = fs.readFileSync(path.join(ROOT, 'server/auth.js'), 'utf8');
  assert.match(auth, /pathname === '\/mentions'/);
  assert.match(auth, /pathname === '\/conditions'/);
  assert.match(auth, /pathname === '\/confidentialite'/);
  const sw = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
  assert.match(sw, /mentions\|conditions\|confidentialite/);
  const login = fs.readFileSync(path.join(ROOT, 'server/pages/login.html'), 'utf8');
  assert.match(login, /href="\/mentions#conditions"/);
  assert.match(login, /href="\/mentions#confidentialite"/);
});

function req(port, { method = 'GET', path: p = '/' } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    r.on('error', reject);
    r.end();
  });
}

async function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-legal-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const password = 'test-' + crypto.randomBytes(6).toString('hex');
  let err = '';
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: {
      PATH: process.env.PATH, DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1',
      LOCAL_HTTPS: 'off', NO_OPEN: '1', PUSH: 'off', APP_PASSWORD: password,
      STATIC_DIR: path.join(dataDir, 'nodist'),
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr.on('data', (c) => { err += c; });
  for (let i = 0; i < 50; i++) {
    try { await req(port, { path: '/api/health' }); return { port, stop: () => child.kill() }; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  child.kill();
  throw new Error(err || 'serveur non démarré');
}

{
  const s = await startServer();
  try {
    await test('sans connexion : /mentions est lisible, le reste de l’appli reste fermé', async () => {
      const page = await req(s.port, { path: '/mentions' });
      assert.equal(page.status, 200);
      assert.match(page.headers['content-type'], /text\/html/);
      assert.equal(page.headers['cache-control'], 'no-store');
      assert.ok(page.text.includes('Conditions d’utilisation'));
      assert.ok(page.text.includes('Politique de confidentialité'));
      assert.ok(page.text.includes('Voyage ne vend aucun voyage'));
      assert.ok(page.text.includes('CJ Affiliate'));
      assert.ok(page.text.includes('empreinte de votre mot de passe'));
      assert.ok(page.text.includes('Resend'));
      const home = await req(s.port, { path: '/' });
      assert.equal(home.status, 302);
      assert.match(home.headers.location, /^\/login/);
      assert.equal((await req(s.port, { path: '/api/trips' })).status, 401);
    });
    await test('/conditions et /confidentialite renvoient vers le bon texte', async () => {
      const c = await req(s.port, { path: '/conditions' });
      assert.equal(c.status, 302);
      assert.equal(c.headers.location, '/mentions#conditions');
      const p = await req(s.port, { path: '/confidentialite' });
      assert.equal(p.status, 302);
      assert.equal(p.headers.location, '/mentions#confidentialite');
    });
  } finally { s.stop(); }
}

console.log(`\n${n} tests conditions et confidentialité OK`);
