// Connexion Google : le serveur doit joindre les certificats de Google en IPv4 (403 en IPv6 depuis le VPS),
// et le journal doit dire POURQUOI un jeton est refusé (sans jamais écrire le jeton).
import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { preferIPv4, shortCause } from '../server/net.js';
import { createGoogleVerifier } from '../server/accounts/verify.js';

let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const fakeDns = () => { const d = { order: null, setDefaultResultOrder(o) { d.order = o; } }; return d; };

await t('IPv4 d’abord par défaut ; DNS_RESULT_ORDER=verbatim ou ipv6first rend la main à Node', () => {
  let d = fakeDns(); assert.equal(preferIPv4({}, d), 'ipv4first'); assert.equal(d.order, 'ipv4first');
  d = fakeDns(); assert.equal(preferIPv4({ DNS_RESULT_ORDER: 'verbatim' }, d), 'verbatim'); assert.equal(d.order, 'verbatim');
  d = fakeDns(); assert.equal(preferIPv4({ DNS_RESULT_ORDER: 'ipv6first' }, d), 'verbatim');
  d = fakeDns(); assert.equal(preferIPv4({ DNS_RESULT_ORDER: 'n’importe quoi' }, d), 'ipv4first');
  assert.doesNotThrow(() => preferIPv4({}, { setDefaultResultOrder() { throw new Error('Node ancien'); } }));
});

await t('le serveur appelle preferIPv4 avant ses fichiers statiques et ses connexions sortantes', () => {
  const src = readFileSync('server/index.js', 'utf8');
  const i = src.indexOf('preferIPv4();');
  assert.ok(i > 0, 'preferIPv4() absent de server/index.js');
  assert.ok(i < src.indexOf('createStatic({'), 'preferIPv4() doit passer avant le reste');
});

await t('effet réel : le résolveur de Node prend l’IPv4 d’abord', () => {
  const before = dns.getDefaultResultOrder?.();
  try { assert.equal(preferIPv4(), 'ipv4first'); assert.equal(dns.getDefaultResultOrder(), 'ipv4first'); }
  finally { if (before) dns.setDefaultResultOrder(before); }
});

await t('une adresse IPv6 refusée (403) n’empêche plus la connexion : l’IPv4 répond', async () => {
  const both = await dns.promises.lookup('localhost', { all: true, verbatim: true }).catch(() => []);
  if (!(both.some((a) => a.family === 6) && both.some((a) => a.family === 4))) { console.log('  (localhost sans IPv6 ici : cas ignoré)'); return; }
  const srv4 = http.createServer((q, r) => { r.writeHead(200); r.end('ok4'); });
  await new Promise((ok) => srv4.listen(0, '127.0.0.1', ok));
  const port = srv4.address().port;
  const srv6 = http.createServer((q, r) => { r.writeHead(403); r.end('<html>403</html>'); });
  const six = await new Promise((ok) => { srv6.once('error', () => ok(false)); srv6.listen(port, '::1', () => ok(true)); });
  const before = dns.getDefaultResultOrder?.();
  try {
    if (six) {
      dns.setDefaultResultOrder('verbatim');
      const first = await fetch(`http://localhost:${port}/`).then((r) => r.status).catch(() => 0);
      assert.ok(first === 403 || first === 0 || first === 200); // le comportement d’avant dépendait de l’ordre
    }
    preferIPv4();
    const r = await fetch(`http://localhost:${port}/`);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), 'ok4');
  } finally { if (before) dns.setDefaultResultOrder(before); srv4.close(); if (six) srv6.close(); }
});

await t('jeton refusé : le journal reçoit la cause (HTTP 403 des certificats), pas la page HTML ni le jeton', async () => {
  const secret = 'eyJhbGciOi.SECRET-PAYLOAD.SIGNATURE';
  const gaxiosLike = Object.assign(new Error('Failed to retrieve verification certificates: <!DOCTYPE html><html><title>Error 403 (Forbidden)</title>'), { code: 403 });
  const seen = [];
  const v = createGoogleVerifier({ clientIds: ['web.apps.googleusercontent.com'], client: { verifyIdToken: async () => { throw gaxiosLike; } }, onError: (e) => seen.push(shortCause(e)) });
  await assert.rejects(v.verify(secret), (e) => e.code === 401 && e.message === 'Jeton Google invalide ou expiré'); // message client inchangé
  assert.equal(seen.length, 1);
  assert.match(seen[0], /Failed to retrieve verification certificates/);
  assert.match(seen[0], /\[403\]/);
  assert.equal(/<|DOCTYPE|SECRET/.test(seen[0]), false);
  // un onError qui plante ne change pas la réponse
  const v2 = createGoogleVerifier({ clientIds: ['w.apps.googleusercontent.com'], client: { verifyIdToken: async () => { throw new Error('x'); } }, onError: () => { throw new Error('boum'); } });
  await assert.rejects(v2.verify('a.b.c'), (e) => e.code === 401);
});

await t('le journal du serveur passe par ce rappel', () => {
  const src = readFileSync('server/accounts/auth.js', 'utf8');
  assert.match(src, /onError: \(e\) => log\(`\[comptes\] Google : jeton refusé \(\$\{shortCause\(e\)\}\)`\)/);
});

console.log(`\n${n} tests connexion Google`);
