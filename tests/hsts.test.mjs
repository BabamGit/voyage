// HSTS : seulement en HTTPS (TLS direct ou X-Forwarded-Proto https d'un proxy de confiance), sans includeSubDomains/preload.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { isHttpsRequest, HSTS_VALUE } from '../server/auth.js';

const req = (remoteAddress, headers = {}, encrypted = false) => ({ socket: { remoteAddress, encrypted }, headers });

assert.equal(HSTS_VALUE, 'max-age=31536000');
assert.ok(!/includeSubDomains|preload/i.test(HSTS_VALUE));
assert.equal(isHttpsRequest(req('1.2.3.4', {}, true), ''), true, 'TLS direct');
assert.equal(isHttpsRequest(req('127.0.0.1', { 'x-forwarded-proto': 'https' }), '1'), true, 'Tailscale serve (loopback de confiance)');
assert.equal(isHttpsRequest(req('::ffff:127.0.0.1', { 'x-forwarded-proto': 'HTTPS, http' }), 'loopback'), true);
assert.equal(isHttpsRequest(req('127.0.0.1', {}), '1'), false, 'HTTP simple');
assert.equal(isHttpsRequest(req('127.0.0.1', { 'x-forwarded-proto': 'http' }), '1'), false);
assert.equal(isHttpsRequest(req('127.0.0.1', { 'x-forwarded-proto': 'https' }), ''), false, 'sans TRUST_PROXY, en-tête ignoré');
assert.equal(isHttpsRequest(req('203.0.113.9', { 'x-forwarded-proto': 'https' }), '1'), false, 'client direct non fiable');

// Bout en bout : le vrai serveur pose (ou non) l'en-tête.
const free = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const root = mkdtempSync(path.join(tmpdir(), 'hsts-'));
mkdirSync(path.join(root, 'dist'));
writeFileSync(path.join(root, 'dist', 'index.html'), '<!doctype html><title>t</title>');
const port = await free();
const child = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', STATIC_DIR: path.join(root, 'dist'), DATA_DIR: path.join(root, 'data'), AUTH_MODE: 'accounts', LOCAL_HTTPS: 'off', NO_OPEN: '1', TRUST_PROXY: '1', GOOGLE_CLIENT_ID_WEB: 'x.apps.googleusercontent.com' },
  stdio: 'ignore',
});
try {
  let ok = false;
  for (let i = 0; i < 50 && !ok; i++) { try { await fetch(`http://127.0.0.1:${port}/api/health`); ok = true; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  assert.ok(ok, 'serveur démarré');
  const plain = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(plain.headers.get('strict-transport-security'), null, 'pas de HSTS en HTTP');
  const viaProxy = await fetch(`http://127.0.0.1:${port}/`, { headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '198.51.100.7' } });
  assert.equal(viaProxy.headers.get('strict-transport-security'), 'max-age=31536000');
  const api = await fetch(`http://127.0.0.1:${port}/api/health`, { headers: { 'X-Forwarded-Proto': 'https' } });
  assert.equal(api.headers.get('strict-transport-security'), 'max-age=31536000', 'aussi sur l’API');
} finally { child.kill(); }
console.log('hsts: ok');
