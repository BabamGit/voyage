// Tests du mode comptes (AUTH_MODE=accounts) : vérification des jetons Google/Apple (JWKS simulés),
// lien magique et code e-mail (usage unique, expiration), liaison de comptes, migration,
// isolation des données entre deux utilisateurs, invitations, export et suppression RGPD,
// filtrage des fournisseurs (AUTH_PROVIDERS, défaut google).
// Sans réseau externe. Lancer : npm run test:accounts
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SignJWT, generateKeyPair, exportJWK, exportSPKI, createLocalJWKSet } from 'jose';
import { OAuth2Client } from 'google-auth-library';
import { createGoogleVerifier, createAppleVerifier } from '../server/accounts/verify.js';
import { openAccountStore } from '../server/accounts/store.js';
import { migrateTrips } from '../scripts/migrate-accounts.mjs';
import { parseAuthProviders, accountsConfigFromEnv, createAccountsAuth } from '../server/accounts/auth.js';
import { hashPassword, verifyPassword } from '../server/accounts/password.js';
import { loginEmail as loginMail, resetEmail, verifyAddressEmail, alreadyRegisteredEmail } from '../server/accounts/mailer.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('✓', name); };
const tmp = (p = 'voyage-acc-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
const nowS = () => Math.floor(Date.now() / 1000);

await t('E-mails : le code à 6 chiffres est dans le texte, pas dans l’objet', () => {
  const login = loginMail({ link: 'https://voyage.test/connexion-email#abc', code: '123456', minutes: 15 });
  const reset = resetEmail({ code: '654321', minutes: 15 });
  const verify = verifyAddressEmail({ code: '111222', minutes: 15 });
  const notice = alreadyRegisteredEmail();
  for (const mail of [login, reset, verify, notice]) assert.doesNotMatch(mail.subject, /\d{6}/);
  assert.match(login.text, /123456/);
  assert.match(login.html, /123456/);
  assert.match(reset.text, /654321/);
  assert.match(reset.html, /654321/);
  assert.match(verify.text, /111222/);
  assert.match(verify.html, /111222/);
  assert.doesNotMatch(notice.text, /\d{6}/);
});

/* =============================== Google =============================== */
const WEB = '111-web.apps.googleusercontent.com', IOS = '111-ios.apps.googleusercontent.com', ANDROID = '111-android.apps.googleusercontent.com';
const gKeys = await generateKeyPair('RS256');
const gPem = await exportSPKI(gKeys.publicKey);
const gClient = new OAuth2Client();
gClient.getFederatedSignonCertsAsync = async () => ({ certs: { 'kid-g': gPem }, format: 'PEM' }); // certificats Google simulés
const google = createGoogleVerifier({ clientIds: [WEB, ANDROID, IOS], client: gClient });
const gToken = (claims = {}, key = gKeys.privateKey) => new SignJWT({ email: 'alice@example.com', email_verified: true, name: 'Alice', azp: WEB, ...claims })
  .setProtectedHeader({ alg: 'RS256', kid: 'kid-g', typ: 'JWT' }).setIssuer(claims.iss || 'https://accounts.google.com')
  .setAudience(claims.aud || WEB).setSubject(claims.sub || 'g-123').setIssuedAt(nowS() - 10).setExpirationTime(claims.exp || nowS() + 3600).sign(key);

await t('Google : jeton valide (aud web) accepté, e-mail vérifié', async () => {
  const r = await google.verify(await gToken());
  assert.equal(r.provider, 'google'); assert.equal(r.subject, 'g-123'); assert.equal(r.email, 'alice@example.com'); assert.equal(r.emailVerified, true);
});
await t('Google : jeton iOS (aud iOS) accepté ; Android (aud web, azp Android) accepté', async () => {
  assert.equal((await google.verify(await gToken({ aud: IOS, azp: IOS }))).subject, 'g-123');
  assert.equal((await google.verify(await gToken({ aud: WEB, azp: ANDROID }))).subject, 'g-123');
});
await t('Google : mauvais aud, azp inconnu, émetteur faux, expiré, signature étrangère → refusés', async () => {
  await assert.rejects(google.verify(await gToken({ aud: 'autre-appli.apps.googleusercontent.com' })));
  await assert.rejects(google.verify(await gToken({ azp: 'autre-appli.apps.googleusercontent.com' })));
  await assert.rejects(google.verify(await gToken({ iss: 'https://evil.example.com' })));
  await assert.rejects(google.verify(await gToken({ exp: nowS() - 600 })));
  const other = await generateKeyPair('RS256');
  await assert.rejects(google.verify(await gToken({}, other.privateKey)));
  await assert.rejects(google.verify('pas-un-jwt'));
});
await t('Google : email_verified=false → e-mail non attesté', async () => {
  assert.equal((await google.verify(await gToken({ email_verified: false }))).emailVerified, false);
});
await t('Google : non configuré → 503', async () => {
  await assert.rejects(createGoogleVerifier({ clientIds: [] }).verify('x'), (e) => e.code === 503);
});

/* =============================== Apple =============================== */
const BUNDLE = 'app.voyage.planner', SERVICE = 'app.voyage.planner.web';
const aKeys = await generateKeyPair('RS256');
const aJwk = { ...(await exportJWK(aKeys.publicKey)), kid: 'kid-a', alg: 'RS256', use: 'sig' };
const apple = createAppleVerifier({ audiences: [BUNDLE, SERVICE], jwks: createLocalJWKSet({ keys: [aJwk] }) }); // JWKS Apple simulé
const aToken = (claims = {}, key = aKeys.privateKey) => new SignJWT({ email: 'x1@privaterelay.appleid.com', email_verified: 'true', is_private_email: 'true', ...claims })
  .setProtectedHeader({ alg: 'RS256', kid: 'kid-a' }).setIssuer(claims.iss || 'https://appleid.apple.com')
  .setAudience(claims.aud || BUNDLE).setSubject('a-001.xyz').setIssuedAt(nowS() - 5).setExpirationTime(claims.exp || nowS() + 600).sign(key);

await t('Apple : jeton valide (nonce brut puis nonce haché SHA-256) accepté', async () => {
  const r = await apple.verify(await aToken({ nonce: 'N1' }), { nonce: 'N1' });
  assert.equal(r.subject, 'a-001.xyz'); assert.equal(r.emailVerified, true); assert.equal(r.privateEmail, true);
  const h = crypto.createHash('sha256').update('N2').digest('hex');
  assert.equal((await apple.verify(await aToken({ nonce: h, aud: SERVICE }), { nonce: 'N2' })).aud, SERVICE);
});
await t('Apple : nonce absent/faux, mauvais aud, émetteur faux, expiré, clé inconnue → refusés', async () => {
  await assert.rejects(apple.verify(await aToken({ nonce: 'N1' }), {}));
  await assert.rejects(apple.verify(await aToken({ nonce: 'N1' }), { nonce: 'AUTRE' }));
  await assert.rejects(apple.verify(await aToken({}), { nonce: 'N1' }));
  await assert.rejects(apple.verify(await aToken({ nonce: 'N1', aud: 'com.autre.app' }), { nonce: 'N1' }));
  await assert.rejects(apple.verify(await aToken({ nonce: 'N1', iss: 'https://evil.example.com' }), { nonce: 'N1' }));
  await assert.rejects(apple.verify(await aToken({ nonce: 'N1', exp: nowS() - 600 }), { nonce: 'N1' }));
  const other = await generateKeyPair('RS256');
  await assert.rejects(apple.verify(await aToken({ nonce: 'N1' }, other.privateKey), { nonce: 'N1' }));
});

/* =============================== Stockage =============================== */
{
  let clock = Date.now();
  const store = openAccountStore({ dataDir: tmp(), now: () => clock });

  await t('Lien magique : usage unique, invalide les autres codes, expire après 15 min', () => {
    const a = store.createEmailToken('Bob@Example.com');
    const b = store.createEmailToken('bob@example.com');
    assert.equal(store.consumeEmailLink(a.link), 'bob@example.com');
    assert.equal(store.consumeEmailLink(a.link), null, 'réutilisation refusée');
    assert.equal(store.consumeEmailLink(b.link), null, 'les autres liens en cours sont invalidés');
    assert.equal(store.consumeEmailCode('bob@example.com', b.code), null);
    const c = store.createEmailToken('bob@example.com');
    clock += 15 * 60e3 + 1;
    assert.equal(store.consumeEmailLink(c.link), null, 'lien expiré');
    assert.equal(store.consumeEmailLink('inconnu'), null);
  });
  await t('Code e-mail : 5 essais maximum, puis le bon code est refusé ; usage unique', () => {
    const a = store.createEmailToken('carol@example.com');
    const wrong = a.code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) assert.equal(store.consumeEmailCode('carol@example.com', wrong), null);
    assert.equal(store.consumeEmailCode('carol@example.com', a.code), null, 'bloqué après 5 essais');
    const b = store.createEmailToken('carol@example.com');
    assert.equal(store.consumeEmailCode('carol@example.com', b.code), 'carol@example.com');
    assert.equal(store.consumeEmailCode('carol@example.com', b.code), null);
    assert.equal(store.consumeEmailCode('dave@example.com', b.code), null);
  });
  await t('Liaison de comptes : Google + Apple + e-mail vérifiés avec la même adresse → un seul compte', () => {
    const g = store.resolveIdentity({ provider: 'google', subject: 'g1', email: 'Eve@example.com', emailVerified: true, name: 'Eve' });
    assert.equal(g.created, true);
    const m = store.resolveIdentity({ provider: 'email', subject: 'eve@example.com', email: 'eve@example.com', emailVerified: true });
    assert.equal(m.user.id, g.user.id); assert.equal(m.linked, true);
    const a = store.resolveIdentity({ provider: 'apple', subject: 'a1', email: 'eve@example.com', emailVerified: true });
    assert.equal(a.user.id, g.user.id);
    assert.equal(store.identities(g.user.id).length, 3);
  });
  await t('Liaison de comptes : e-mail NON vérifié → jamais relié (nouveau compte sans e-mail)', () => {
    const x = store.resolveIdentity({ provider: 'google', subject: 'g-attaquant', email: 'eve@example.com', emailVerified: false });
    const eve = store.userByEmail('eve@example.com');
    assert.notEqual(x.user.id, eve.id); assert.equal(x.user.email, null);
  });
  await t('Compte mot de passe : doublon refusé, Google ne relie pas tant que l’adresse n’est pas confirmée', () => {
    const { hash, salt } = hashPassword('motdepasse-ok');
    assert.equal(verifyPassword('motdepasse-ok', hash, salt), true);
    assert.equal(verifyPassword('autre-chose', hash, salt), false);
    const a = store.createPasswordUser({ email: 'Pia@Example.com', name: 'Pia', hash, salt });
    assert.equal(a.created, true);
    assert.equal(a.user.email, 'pia@example.com');
    assert.equal(a.user.emailVerified, false);
    assert.equal(a.user.hasPassword, true);
    assert.equal(store.createPasswordUser({ email: 'pia@example.com', name: 'X', hash, salt }).status, 409);
    const before = store.resolveIdentity({ provider: 'google', subject: 'g-pia', email: 'pia@example.com', emailVerified: true, name: 'Pia Google' });
    assert.notEqual(before.user.id, a.user.id, 'Google ne prend pas le compte mot de passe non confirmé');
    assert.equal(before.user.email, null);
    assert.equal(store.markEmailVerified(a.user.id).emailVerified, true);
    const after = store.resolveIdentity({ provider: 'google', subject: 'g-pia-2', email: 'pia@example.com', emailVerified: true });
    assert.equal(after.user.id, a.user.id, 'après confirmation, Google rejoint le compte');
    assert.equal(store.identities(a.user.id).some((i) => i.provider === 'password'), true);
  });
  await t('Inscription en attente : aucun compte ni session tant que le code n’est pas confirmé', () => {
    const { hash, salt } = hashPassword('motdepasse-ok');
    const saved = store.savePendingSignup({ email: 'Wait@Example.com', name: 'Wait', hash, salt });
    assert.equal(saved.email, 'wait@example.com');
    assert.equal(store.userByEmail('wait@example.com') || null, null);
    const g = store.resolveIdentity({ provider: 'google', subject: 'g-wait', email: 'wait@example.com', emailVerified: true, name: 'G' });
    assert.equal(g.user.email, 'wait@example.com');
    assert.equal(g.user.hasPassword, false);
    const blocked = store.confirmPendingSignup('wait@example.com');
    assert.equal(blocked.status, 409);
    assert.equal(store.userSecretsByEmail('wait@example.com').password_hash, null);
    assert.equal(store.identities(g.user.id).some((i) => i.provider === 'password'), false);
    const { hash: h2, salt: s2 } = hashPassword('autre-mot-de-passe');
    store.savePendingSignup({ email: 'fresh@example.com', name: 'F', hash: h2, salt: s2 });
    const { hash: h3, salt: s3 } = hashPassword('dernier-mot');
    const again = store.savePendingSignup({ email: 'fresh@example.com', name: 'F2', hash: h3, salt: s3 });
    assert.equal(again.email, 'fresh@example.com');
    const ok = store.confirmPendingSignup('fresh@example.com');
    assert.equal(ok.created, true);
    assert.equal(ok.user.emailVerified, true);
    assert.equal(ok.user.hasPassword, true);
    assert.equal(ok.user.name, 'F2');
    const secrets = store.userSecretsByEmail('fresh@example.com');
    assert.equal(verifyPassword('dernier-mot', secrets.password_hash, secrets.password_salt), true);
    assert.equal(verifyPassword('autre-mot-de-passe', secrets.password_hash, secrets.password_salt), false);
    assert.equal(store.confirmPendingSignup('fresh@example.com').status, 401);
    assert.equal(store.savePendingSignup({ email: 'fresh@example.com', name: '', hash: h2, salt: s2 }).status, 409);
    store.savePendingSignup({ email: 'vieux@example.com', name: '', hash, salt });
    clock += 24 * 3600e3 + 1;
    store.purge();
    assert.equal(store.confirmPendingSignup('vieux@example.com').status, 401);
    assert.equal(store.userByEmail('vieux@example.com') || null, null);
  });
  await t('Compte réservé sans mot de passe : l’inscription est refusée, Google le récupère', () => {
    const reserved = store.ensureUserByEmail('reserve@example.com', 'Réservé');
    const { hash, salt } = hashPassword('motdepasse-ok');
    assert.equal(store.createPasswordUser({ email: 'reserve@example.com', name: '', hash, salt }).status, 409);
    assert.equal(store.savePendingSignup({ email: 'reserve@example.com', name: '', hash, salt }).status, 409);
    const g = store.resolveIdentity({ provider: 'google', subject: 'g-res', email: 'reserve@example.com', emailVerified: true });
    assert.equal(g.user.id, reserved.user.id);
    assert.equal(g.user.email, 'reserve@example.com');
  });
  await t('Code de réinitialisation : inutilisable comme lien de connexion', () => {
    const tok = store.createEmailToken('reset@example.com', { purpose: 'reset' });
    assert.equal(store.consumeEmailCode('reset@example.com', tok.code), null);
    assert.equal(store.consumeEmailLink(tok.link), null);
    assert.equal(store.consumeEmailCode('reset@example.com', tok.code, 'reset'), 'reset@example.com');
    assert.equal(store.consumeEmailCode('reset@example.com', tok.code, 'reset'), null);
  });
  store.close();
}

/* =============================== Migration =============================== */
await t('Migration : voyages existants attribués au propriétaire, idempotente, reliée à la 1re connexion vérifiée', () => {
  const dataDir = tmp();
  fs.mkdirSync(path.join(dataDir, 'trips'), { recursive: true });
  const ids = ['a'.repeat(24), 'b'.repeat(24)];
  for (const id of ids) fs.writeFileSync(path.join(dataDir, 'trips', id + '.json'), JSON.stringify({ id, name: 'V ' + id[0], items: [], version: 1 }));
  fs.writeFileSync(path.join(dataDir, 'trips', 'pas-un-voyage.txt'), 'x');
  const dry = migrateTrips({ dataDir, ownerEmail: 'babam@example.com', dryRun: true });
  assert.equal(dry.assigned.length, 2); assert.equal(dry.userId, null);
  const r1 = migrateTrips({ dataDir, ownerEmail: 'Babam@Example.com' });
  assert.deepEqual(r1.assigned.sort(), ids); assert.equal(r1.created, true);
  const r2 = migrateTrips({ dataDir, ownerEmail: 'babam@example.com' });
  assert.equal(r2.assigned.length, 0); assert.equal(r2.skipped.length, 2);
  assert.throws(() => migrateTrips({ dataDir, ownerEmail: 'pas un email' }));
  const store = openAccountStore({ dataDir });
  const g = store.resolveIdentity({ provider: 'google', subject: 'g-babam', email: 'babam@example.com', emailVerified: true });
  assert.equal(g.user.id, r1.userId, 'connexion Google vérifiée → compte migré');
  assert.deepEqual(store.tripsOf(g.user.id).map((x) => x.role), ['owner', 'owner']);
  store.close();
});

/* ======================== AUTH_PROVIDERS ======================== */
await t('AUTH_PROVIDERS : défaut google uniquement ; liste, casse, espaces, drapeaux off', () => {
  assert.deepEqual(parseAuthProviders({}), { google: true, apple: false, email: false });
  assert.deepEqual(parseAuthProviders({ AUTH_PROVIDERS: '' }), { google: true, apple: false, email: false });
  assert.deepEqual(parseAuthProviders({ AUTH_PROVIDERS: '  ' }), { google: true, apple: false, email: false });
  assert.deepEqual(parseAuthProviders({ AUTH_PROVIDERS: ' google ,APPLE ' }), { google: true, apple: true, email: false });
  assert.deepEqual(parseAuthProviders({ AUTH_PROVIDERS: 'google,apple,email' }), { google: true, apple: true, email: true });
  assert.deepEqual(parseAuthProviders({ AUTH_PROVIDERS: 'google,apple', APPLE_SIGNIN: 'off' }), { google: true, apple: false, email: false });
  assert.deepEqual(parseAuthProviders({ AUTH_PROVIDERS: 'google,email', EMAIL_LOGIN: 'off' }), { google: true, apple: false, email: false });
  assert.deepEqual(parseAuthProviders({ AUTH_PROVIDERS: 'foo,email,bar' }), { google: false, apple: false, email: true });
  const cfg = accountsConfigFromEnv({ AUTH_PROVIDERS: 'google', GOOGLE_CLIENT_ID_WEB: 'x.apps.googleusercontent.com' });
  assert.equal(cfg.google.enabled, true); assert.equal(cfg.apple.enabled, false); assert.equal(cfg.email.enabled, false);
  assert.equal(cfg.google.web, 'x.apps.googleusercontent.com');
  assert.equal(accountsConfigFromEnv({}).password.enabled, false, 'sans MAIL_TRANSPORT, le défaut est log : pas de compte Voyage');
  assert.equal(accountsConfigFromEnv({ MAIL_TRANSPORT: 'log' }).password.enabled, false);
  assert.equal(accountsConfigFromEnv({ MAIL_TRANSPORT: ' Log ' }).password.enabled, false);
  assert.equal(accountsConfigFromEnv({ MAIL_TRANSPORT: 'resend' }).password.enabled, true);
  assert.equal(accountsConfigFromEnv({ MAIL_TRANSPORT: 'webhook' }).password.enabled, true);
  assert.equal(accountsConfigFromEnv({ MAIL_TRANSPORT: 'resend', PASSWORD_LOGIN: 'off' }).password.enabled, false);
});

await t('Démarrage : erreur si Google activé sans identifiant ; avertissement App Store si Google sans Apple', () => {
  const logs = [];
  const auth = createAccountsAuth({
    dataDir: tmp(), log: (m) => logs.push(String(m)),
    config: accountsConfigFromEnv({ AUTH_PROVIDERS: 'google' }),
    googleVerifier: { enabled: false, verify: async () => { throw Object.assign(new Error('non configuré'), { code: 503 }); } },
    appleVerifier: { enabled: false, verify: async () => {} },
    mailer: { transport: 'test', send: async () => {} },
  });
  const out = logs.join('\n');
  assert.match(out, /ERREUR : Google est activé/);
  assert.match(out, /Avertissement : Google est activé sans Apple/);
  auth.stop(); auth.store.close();
});

/* ============ Routes /api/auth/google et /apple (vérificateurs simulés, en mémoire) ============ */
{
  const auth = createAccountsAuth({ dataDir: tmp(), nativeApp: true, googleVerifier: google, appleVerifier: apple, log: () => {},
    mailer: { transport: 'test', send: async () => {} },
    config: { google: { web: WEB }, apple: { enabled: true, bundleId: BUNDLE, serviceId: SERVICE }, email: { enabled: true }, publicUrl: 'https://voyage.test' } });
  const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const readBody = (r) => new Promise((ok) => { let d = ''; r.on('data', (c) => { d += c; }); r.on('end', () => ok(JSON.parse(d || '{}'))); });
  const server = http.createServer((rq, rs) => auth.route(rq, rs, new URL(rq.url, 'http://x').pathname.replace('/api/auth', ''), { json, readBody }));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const P = server.address().port;
  const post = (p, body) => new Promise((resolve) => {
    const data = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port: P, method: 'POST', path: p, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(t || '{}'), cookie: res.headers['set-cookie'] })); });
    r.end(data);
  });
  try {
    await t('POST /api/auth/google : jeton vérifié → session (jeton Bearer pour l’app, cookie HttpOnly pour le web)', async () => {
      const app = await post('/api/auth/google', { idToken: await gToken(), token: true });
      assert.equal(app.status, 200); assert.ok(app.json.token); assert.equal(app.cookie, undefined); assert.equal(app.json.user.email, 'alice@example.com');
      const web = await post('/api/auth/google', { idToken: await gToken() });
      assert.equal(web.json.token, undefined); assert.match(String(web.cookie), /voyage_sid=.*HttpOnly/);
      assert.equal(web.json.user.id, app.json.user.id);
      assert.equal((await post('/api/auth/google', { idToken: await gToken({ aud: 'autre' }) })).status, 401);
    });
    await t('POST /api/auth/google : nonce présent dans le jeton → doit être émis par le serveur, usage unique', async () => {
      const { json: { nonce } } = await post('/api/auth/nonce', {});
      const tok = await gToken({ nonce });
      assert.equal((await post('/api/auth/google', { idToken: tok, nonce, token: true })).status, 200);
      assert.equal((await post('/api/auth/google', { idToken: tok, nonce, token: true })).status, 401, 'rejeu refusé');
      assert.equal((await post('/api/auth/google', { idToken: await gToken({ nonce: 'inventé' }), nonce: 'inventé' })).status, 401);
    });
    await t('POST /api/auth/apple : nonce serveur + jeton Apple → même compte que Google (e-mail vérifié identique)', async () => {
      const { json: { nonce } } = await post('/api/auth/nonce', {});
      const r = await post('/api/auth/apple', { idToken: await aToken({ nonce, email: 'alice@example.com' }), nonce, token: true, givenName: 'Alice' });
      assert.equal(r.status, 200); assert.equal(r.json.user.email, 'alice@example.com');
      const again = await post('/api/auth/apple', { idToken: await aToken({ nonce, email: 'alice@example.com' }), nonce, token: true });
      assert.equal(again.status, 401, 'nonce à usage unique');
    });
  } finally { server.close(); auth.stop(); auth.store.close(); }
}

{
  const logs = [];
  const auth = createAccountsAuth({
    dataDir: tmp(), nativeApp: true, googleVerifier: google, appleVerifier: apple, log: (m) => logs.push(String(m)),
    mailer: { transport: 'test', send: async () => {} },
    config: {
      providers: { google: true, apple: false, email: false },
      google: { enabled: true, web: WEB },
      apple: { enabled: false, bundleId: BUNDLE, serviceId: SERVICE },
      email: { enabled: false },
      publicUrl: 'https://voyage.test',
    },
  });
  const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const readBody = (r) => new Promise((ok) => { let d = ''; r.on('data', (c) => { d += c; }); r.on('end', () => ok(JSON.parse(d || '{}'))); });
  const server = http.createServer((rq, rs) => auth.route(rq, rs, new URL(rq.url, 'http://x').pathname.replace('/api/auth', ''), { json, readBody }));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const P = server.address().port;
  const call = (method, p, body) => new Promise((resolve) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port: P, method, path: p, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {} }, (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(t || '{}') })); });
    if (data) r.write(data);
    r.end();
  });
  try {
    await t('AUTH_PROVIDERS=google : statut et /providers n’exposent que Google ; Apple et e-mail répondent 403', async () => {
      const s = await call('GET', '/api/auth/status');
      assert.equal(s.status, 200);
      assert.equal(s.json.providers.google.enabled, true);
      assert.equal(s.json.providers.apple.enabled, false);
      assert.equal(s.json.providers.email.enabled, false);
      assert.equal(s.json.providers.password.enabled, true);
      const p = await call('GET', '/api/auth/providers');
      assert.equal(p.status, 200);
      assert.equal(p.json.mode, 'accounts');
      assert.equal(p.json.providers.google.enabled, true);
      assert.equal(p.json.providers.apple.enabled, false);
      assert.equal(p.json.providers.email.enabled, false);
      assert.equal(p.json.providers.password.enabled, true);
      const apple = await call('POST', '/api/auth/apple', { idToken: 'x', nonce: 'n' });
      assert.equal(apple.status, 403); assert.match(apple.json.error, /Apple/);
      const email = await call('POST', '/api/auth/email/start', { email: 'alice@example.com' });
      assert.equal(email.status, 403); assert.match(email.json.error, /e-mail/i);
      const verify = await call('POST', '/api/auth/email/verify', { link: 'x' });
      assert.equal(verify.status, 403);
      const g = await call('POST', '/api/auth/google', { idToken: await gToken(), token: true });
      assert.equal(g.status, 200, g.json.error); assert.equal(g.json.user.email, 'alice@example.com');
      assert.match(logs.join('\n'), /Avertissement : Google est activé sans Apple/);
      assert.doesNotMatch(logs.join('\n'), /ERREUR : Google est activé/);
    });
  } finally { server.close(); auth.stop(); auth.store.close(); }
}

await t('PASSWORD_LOGIN=off : création de compte et connexion refusées', async () => {
  const auth = createAccountsAuth({
    dataDir: tmp(), nativeApp: true, log: () => {},
    mailer: { transport: 'test', send: async () => {} },
    config: accountsConfigFromEnv({ PASSWORD_LOGIN: 'off', AUTH_PROVIDERS: 'google', GOOGLE_CLIENT_ID_WEB: WEB }),
    googleVerifier: google, appleVerifier: apple,
  });
  const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const readBody = (r) => new Promise((ok) => { let d = ''; r.on('data', (c) => { d += c; }); r.on('end', () => ok(JSON.parse(d || '{}'))); });
  const server = http.createServer((rq, rs) => auth.route(rq, rs, new URL(rq.url, 'http://x').pathname.replace('/api/auth', ''), { json, readBody }));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  const post = (p, body) => new Promise((resolve) => {
    const data = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text || '{}') }));
    });
    r.end(data);
  });
  try {
    const st = await new Promise((resolve) => {
      http.get({ host: '127.0.0.1', port, path: '/api/auth/status' }, (res) => {
        let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve(JSON.parse(text)));
      });
    });
    assert.equal(st.providers.password.enabled, false);
    assert.equal(st.providers.google.enabled, true);
    assert.equal((await post('/api/auth/signup', { email: 'a@example.com', password: 'motdepasse-ok', token: true })).status, 403);
    assert.equal((await post('/api/auth/signin', { email: 'a@example.com', password: 'motdepasse-ok' })).status, 403);
  } finally { server.close(); auth.stop(); auth.store.close(); }
});

await t('Inscription : même réponse et même délai, que l’adresse existe ou non', async () => {
  const sent = [];
  const logs = [];
  let fail = false;
  const auth = createAccountsAuth({
    dataDir: tmp(), nativeApp: true, log: (m) => logs.push(String(m)),
    mailer: { transport: 'test', send: async (m) => { if (fail) throw new Error('smtp down'); sent.push(m); } },
    config: accountsConfigFromEnv({ MAIL_TRANSPORT: 'webhook', AUTH_PROVIDERS: 'google', GOOGLE_CLIENT_ID_WEB: WEB }),
    googleVerifier: google, appleVerifier: apple,
  });
  const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const readBody = (r) => new Promise((ok) => { let d = ''; r.on('data', (c) => { d += c; }); r.on('end', () => ok(JSON.parse(d || '{}'))); });
  const server = http.createServer((rq, rs) => auth.route(rq, rs, new URL(rq.url, 'http://x').pathname.replace('/api/auth', ''), { json, readBody }));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  const post = (p, body) => new Promise((resolve) => {
    const data = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text || '{}') }));
    });
    r.end(data);
  });
  const signup = (email, password = 'un-mot-de-passe') => post('/api/auth/signup', { email, password, name: 'N' });
  try {
    const first = await signup('same@example.com');
    assert.equal(first.status, 200, first.json.error);
    assert.deepEqual(first.json, { ok: true });
    const code = sent.at(-1).text.match(/(\d{6})/)[1];
    assert.equal((await post('/api/auth/signup/confirm', { email: 'same@example.com', code, token: true })).status, 200);
    const h0 = process.hrtime.bigint();
    hashPassword('echauffement-mot');
    const hashMs = Number(process.hrtime.bigint() - h0) / 1e6;
    const tKnown = process.hrtime.bigint();
    const known = await signup('same@example.com', 'autre-mot-de-passe');
    const knownMs = Number(process.hrtime.bigint() - tKnown) / 1e6;
    const tFresh = process.hrtime.bigint();
    const fresh = await signup('fresh-enum@example.com');
    const freshMs = Number(process.hrtime.bigint() - tFresh) / 1e6;
    assert.equal(known.status, 200, known.json.error);
    assert.deepEqual(known.json, fresh.json);
    assert.deepEqual(known.json, { ok: true });
    assert.equal(JSON.stringify(known.json).includes('existe'), false);
    assert.ok(knownMs >= hashMs * 0.6, `adresse connue trop rapide (${knownMs.toFixed(0)} ms, empreinte ${hashMs.toFixed(0)} ms)`);
    assert.ok(freshMs >= hashMs * 0.6, `adresse neuve trop rapide (${freshMs.toFixed(0)} ms, empreinte ${hashMs.toFixed(0)} ms)`);
    const notice = sent.find((m) => m.to === 'same@example.com' && m.subject === 'Votre compte Voyage');
    assert.ok(notice, 'la boîte mail est prévenue, pas l’appelant');
    assert.doesNotMatch(`${notice.subject}\n${notice.text}`, /\d{6}/);
    assert.equal((await post('/api/auth/signin', { email: 'same@example.com', password: 'autre-mot-de-passe' })).status, 401);
    assert.equal((await post('/api/auth/signin', { email: 'same@example.com', password: 'un-mot-de-passe', token: true })).status, 200);
    fail = true;
    const brokenKnown = await signup('same@example.com');
    const brokenFresh = await signup('encore@example.com');
    assert.equal(brokenKnown.status, 200, brokenKnown.json.error);
    assert.deepEqual(brokenKnown.json, brokenFresh.json);
    assert.match(logs.join('\n'), /avis de compte existant non envoyé/);
  } finally { server.close(); auth.stop(); auth.store.close(); }
});

await t('Mot de passe oublié : 200 même si l’envoi échoue, échec seulement dans le journal', async () => {
  const logs = [];
  const auth = createAccountsAuth({
    dataDir: tmp(), nativeApp: true, log: (m) => logs.push(String(m)),
    mailer: { transport: 'test', send: async () => { throw new Error('smtp down'); } },
    config: accountsConfigFromEnv({ MAIL_TRANSPORT: 'webhook', AUTH_PROVIDERS: 'google', GOOGLE_CLIENT_ID_WEB: WEB }),
    googleVerifier: google, appleVerifier: apple,
  });
  const { hash, salt } = hashPassword('un-mot-de-passe');
  auth.store.createPasswordUser({ email: 'oublie@example.com', name: 'O', hash, salt });
  const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const readBody = (r) => new Promise((ok) => { let d = ''; r.on('data', (c) => { d += c; }); r.on('end', () => ok(JSON.parse(d || '{}'))); });
  const server = http.createServer((rq, rs) => auth.route(rq, rs, new URL(rq.url, 'http://x').pathname.replace('/api/auth', ''), { json, readBody }));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  const post = (body) => new Promise((resolve) => {
    const data = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/auth/password/forgot', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text || '{}') }));
    });
    r.end(data);
  });
  try {
    const known = await post({ email: 'oublie@example.com' });
    const unknown = await post({ email: 'personne@example.com' });
    const bad = await post({ email: 'pas-un-email' });
    assert.equal(known.status, 200, JSON.stringify(known.json));
    assert.deepEqual(known.json, { ok: true });
    assert.deepEqual(unknown.json, known.json);
    assert.equal(unknown.status, 200);
    assert.equal(bad.status, 400);
    assert.match(logs.join('\n'), /e-mail de mot de passe impossible : smtp down/);
    assert.equal(logs.join('\n').includes('un-mot-de-passe'), false);
  } finally { server.close(); auth.stop(); auth.store.close(); }
});

/* ======================= Serveur HTTP (AUTH_MODE=accounts) ======================= */
function req(port, { method = 'GET', path: p = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}), ...headers } }, (res) => {
      let text = ''; res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch { /* */ } resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
async function startServer(env = {}, dataDir = tmp()) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  let out = '';
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { PATH: process.env.PATH, DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1', LOCAL_HTTPS: 'off', NO_OPEN: '1', PUSH: 'off',
      STATIC_DIR: path.join(dataDir, 'nodist'), AUTH_MODE: 'accounts', NATIVE_APP: '1', MAIL_TRANSPORT: 'log', PUBLIC_URL: 'https://voyage.test', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', (c) => { out += c; });
  for (let i = 0; i < 60; i++) {
    try { await req(port, { path: '/api/health' }); return { port, dataDir, out: () => out, stop: () => child.kill() }; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  child.kill(); throw new Error('serveur non démarré :\n' + out);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function startMailSink() {
  const mails = [];
  const server = http.createServer((rq, rs) => {
    let d = '';
    rq.setEncoding('utf8');
    rq.on('data', (c) => { d += c; });
    rq.on('end', () => {
      try { mails.push(JSON.parse(d || '{}')); } catch { mails.push({ subject: '', text: d }); }
      rs.writeHead(204); rs.end();
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${server.address().port}/hook`,
    mails,
    stop: () => server.close(),
  })));
}
async function sinkCode(sink, from, pattern) {
  let text = '';
  for (let i = 0; i < 40 && !pattern.test(text); i++) {
    await wait(40);
    text = sink.mails.slice(from).map((m) => `${m.subject || ''}\n${m.text || ''}`).join('\n');
  }
  const m = text.match(pattern);
  assert.ok(m, 'e-mail attendu introuvable :\n' + text);
  return m[1];
}
/** Connexion par e-mail : le transport « log » écrit le code dans la console du serveur. */
async function loginEmail(srv, email, { useLink = false } = {}) {
  const before = srv.out().length;
  const s = await req(srv.port, { method: 'POST', path: '/api/auth/email/start', body: { email } });
  assert.equal(s.status, 200, s.text);
  let mail = '';
  for (let i = 0; i < 30 && !/code dans l'application : \d{6}/.test(mail); i++) { await wait(30); mail = srv.out().slice(before); }
  const code = mail.match(/code dans l'application : (\d{6})/)[1];
  const link = mail.match(/https:\/\/voyage\.test\/connexion-email#([A-Za-z0-9_-]+)/)[1];
  const r = useLink
    ? await req(srv.port, { method: 'POST', path: '/api/auth/email/verify', body: { link, token: true } })
    : await req(srv.port, { method: 'POST', path: '/api/auth/email/code', body: { email, code, token: true } });
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.token, 'jeton Bearer délivré à l’app');
  return { token: r.json.token, user: r.json.user, link, code, H: { Authorization: `Bearer ${r.json.token}` } };
}

const srv = await startServer({ AUTH_PROVIDERS: 'google,apple,email' });
try {
  const P = srv.port;
  await t('Mode comptes : statut public expose les fournisseurs ; l’ancien mot de passe partagé reste refusé', async () => {
    const s = await req(P, { path: '/api/auth/status' });
    assert.equal(s.json.mode, 'accounts'); assert.equal(s.json.authenticated, false); assert.equal(s.json.providers.email.enabled, true);
    assert.equal(s.json.providers.password.enabled, false, 'MAIL_TRANSPORT=log : le compte Voyage est masqué');
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/signup', body: { email: 'a@example.com', name: 'A', password: 'motdepasse-ok' } })).status, 403);
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/password/forgot', body: { email: 'a@example.com' } })).status, 403);
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/signin', body: { email: 'a@example.com', password: 'motdepasse-ok' } })).status, 403);
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/login', body: { password: 'x' } })).status, 410);
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/google', body: { idToken: 'x' } })).status, 503, 'Google non configuré');
    assert.equal((await req(P, { path: '/api/trips' })).status, 401);
  });

  await t('Compte Voyage : inscription, connexion, confirmation, mot de passe oublié', async () => {
    const sink = await startMailSink();
    const pw = await startServer({ MAIL_TRANSPORT: 'webhook', MAIL_WEBHOOK_URL: sink.url, AUTH_PROVIDERS: 'google,apple,email' });
    const P = pw.port;
    try {
    assert.equal((await req(P, { path: '/api/auth/status' })).json.providers.password.enabled, true);
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/signup', body: { email: 'pas-un-email', password: 'motdepasse-ok' } })).status, 400);
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/signup', body: { email: 'nouveau@example.com', password: 'court' } })).status, 400);
    const before = sink.mails.length;
    const up = await req(P, { method: 'POST', path: '/api/auth/signup', body: { email: 'Nouveau@Example.com', name: 'Nono', password: 'un-mot-de-passe', token: true } });
    assert.equal(up.status, 200, up.text);
    assert.deepEqual(up.json, { ok: true });
    assert.equal(up.headers['set-cookie'], undefined, 'pas de cookie de session à l’inscription');
    assert.equal((await req(P, { path: '/api/trips' })).status, 401, 'pas de session après l’inscription');
    const pendingSign = await req(P, { method: 'POST', path: '/api/auth/signin', body: { email: 'nouveau@example.com', password: 'un-mot-de-passe', token: true } });
    const unknown = await req(P, { method: 'POST', path: '/api/auth/signin', body: { email: 'personne@example.com', password: 'un-mot-de-passe' } });
    assert.equal(pendingSign.status, 401, 'le compte en attente ne se connecte pas');
    assert.equal(unknown.status, 401);
    assert.equal(unknown.json.error, pendingSign.json.error);
    const verifyCode = await sinkCode(sink, before, /Pour confirmer votre adresse Voyage, saisissez ce code \(valable \d+ minutes, une seule fois\) : (\d{6})/);
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/email/code', body: { email: 'nouveau@example.com', code: verifyCode, token: true } })).status, 401, 'le code de confirmation n’ouvre pas une session lien');
    const wrongCode = verifyCode === '000000' ? '111111' : '000000';
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/signup/confirm', body: { email: 'nouveau@example.com', code: wrongCode, token: true } })).status, 401);
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/signin', body: { email: 'nouveau@example.com', password: 'un-mot-de-passe' } })).status, 401, 'un mauvais code ne crée pas le compte');
    const confirmed = await req(P, { method: 'POST', path: '/api/auth/signup/confirm', body: { email: 'NOUVEAU@example.com', code: verifyCode, token: true } });
    assert.equal(confirmed.status, 200, confirmed.text);
    assert.ok(confirmed.json.token);
    assert.equal(confirmed.json.user.email, 'nouveau@example.com');
    assert.equal(confirmed.json.user.emailVerified, true);
    assert.equal(confirmed.json.user.hasPassword, true);
    assert.equal(confirmed.json.user.name, 'Nono');
    const H = { Authorization: `Bearer ${confirmed.json.token}` };
    assert.equal((await req(P, { path: '/api/trips', headers: H })).status, 200);
    const dup = await req(P, { method: 'POST', path: '/api/auth/signup', body: { email: 'nouveau@example.com', password: 'un-mot-de-passe-2' } });
    assert.equal(dup.status, 200, dup.text);
    assert.deepEqual(dup.json, { ok: true });
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/signin', body: { email: 'nouveau@example.com', password: 'un-mot-de-passe-2' } })).status, 401, 'l’inscription ne remplace pas le mot de passe');
    const wrong = await req(P, { method: 'POST', path: '/api/auth/signin', body: { email: 'nouveau@example.com', password: 'mauvais-mot' } });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.json.error, unknown.json.error);
    const ok = await req(P, { method: 'POST', path: '/api/auth/signin', body: { email: 'NOUVEAU@example.com', password: 'un-mot-de-passe', token: true } });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.user.id, confirmed.json.user.id);
    const forgottenAt = sink.mails.length;
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/password/forgot', body: { email: 'inconnu@example.com' } })).status, 200);
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/password/forgot', body: { email: 'nouveau@example.com' } })).status, 200);
    const resetCode = await sinkCode(sink, forgottenAt, /Pour choisir un nouveau mot de passe Voyage, saisissez ce code \(valable \d+ minutes, une seule fois\) : (\d{6})/);
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/email/code', body: { email: 'nouveau@example.com', code: resetCode, token: true } })).status, 401);
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/password/reset', body: { email: 'nouveau@example.com', code: resetCode, password: 'court' } })).status, 400, 'un mot de passe trop court ne brûle pas le code');
    const rst = await req(P, { method: 'POST', path: '/api/auth/password/reset', body: { email: 'nouveau@example.com', code: resetCode, password: 'autre-mot-de-passe', token: true } });
    assert.equal(rst.status, 200, rst.text);
    assert.equal(rst.json.user.id, confirmed.json.user.id);
    assert.equal(rst.json.user.emailVerified, true);
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/signin', body: { email: 'nouveau@example.com', password: 'un-mot-de-passe' } })).status, 401);
    const back = await req(P, { method: 'POST', path: '/api/auth/signin', body: { email: 'nouveau@example.com', password: 'autre-mot-de-passe', token: true } });
    assert.equal(back.status, 200, back.text);
    const other = await req(P, { method: 'POST', path: '/api/auth/signin', body: { email: 'nouveau@example.com', password: 'autre-mot-de-passe', token: true } });
    assert.equal(other.status, 200, other.text);
    const BH = { Authorization: `Bearer ${back.json.token}` };
    const OH = { Authorization: `Bearer ${other.json.token}` };
    assert.equal((await req(P, { method: 'POST', path: '/api/account/password', headers: BH, body: { password: 'troisieme-mot' } })).status, 401, 'le mot de passe actuel est exigé');
    const changed = await req(P, { method: 'POST', path: '/api/account/password', headers: BH, body: { current: 'autre-mot-de-passe', password: 'troisieme-mot' } });
    assert.equal(changed.status, 200, changed.text);
    assert.equal(changed.json.user.hasPassword, true);
    assert.equal((await req(P, { path: '/api/account', headers: OH })).status, 401, 'les autres sessions sont révoquées');
    assert.equal((await req(P, { path: '/api/account', headers: BH })).status, 200, 'la session qui change le mot de passe reste ouverte');
    const ex = await req(P, { path: '/api/account/export', headers: BH });
    assert.equal(ex.status, 200);
    assert.equal(ex.json.user.hasPassword, true);
    const dumped = JSON.stringify(ex.json);
    assert.equal(dumped.includes('password_hash'), false);
    assert.equal(dumped.includes('troisieme-mot'), false);
    assert.equal(dumped.includes('autre-mot-de-passe'), false);
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/signin', body: { email: 'nouveau@example.com', password: 'troisieme-mot', token: true } })).status, 200);
    } finally { pw.stop(); sink.stop(); }
  });

  await t('Lien magique par HTTP : connexion puis lien réutilisé refusé', async () => {
    const a = await loginEmail(srv, 'linky@example.com', { useLink: true });
    const again = await req(P, { method: 'POST', path: '/api/auth/email/verify', body: { link: a.link, token: true } });
    assert.equal(again.status, 401);
    const bad = await req(P, { method: 'POST', path: '/api/auth/email/code', body: { email: 'linky@example.com', code: a.code, token: true } });
    assert.equal(bad.status, 401, 'le code du même e-mail est invalidé après usage du lien');
  });

  const A = await loginEmail(srv, 'alice@example.com');
  const B = await loginEmail(srv, 'bob@example.com');
  const tripId = crypto.randomBytes(18).toString('base64url');
  const fileId = crypto.randomBytes(12).toString('hex');

  await t('Isolation : le voyage d’Alice est invisible et intouchable pour Bob', async () => {
    const c = await req(P, { method: 'POST', path: '/api/trips', headers: A.H, body: { trip: { id: tripId, name: 'Nouvelle-Zélande', items: [
      { id: 'hotel1', type: 'hotel', name: 'Hôtel' },
      { id: 'vol1', type: 'flight', name: 'Vol' },
      { id: 'train1', type: 'transport', mode: 'train', name: 'Train' },
      { id: 'act1', type: 'activity', name: 'Balade' },
    ] } } });
    assert.equal(c.status, 201); assert.equal(c.json.trip.id, tripId);
    // PDF minimal (carte d'embarquement) pour tester les pièces jointes
    const pdf = Buffer.from('%PDF-1.4\n%test\n');
    const up = await new Promise((resolve) => { const r = http.request({ host: '127.0.0.1', port: P, method: 'PUT', path: `/api/trips/${tripId}/files/${fileId}`, headers: { ...A.H, 'Content-Type': 'application/pdf' } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); }); r.end(pdf); });
    assert.equal(up, 201);
    const listed = (await req(P, { path: '/api/trips', headers: A.H })).json.trips;
    assert.deepEqual(listed.map((x) => [x.id, x.role]), [[tripId, 'owner']]);
    assert.deepEqual(listed[0].counts, { hotels: 1, flights: 1, trains: 1, activities: 1 });
    assert.deepEqual((await req(P, { path: '/api/trips', headers: B.H })).json.trips, []);
    assert.equal((await req(P, { path: `/api/trips/${tripId}`, headers: B.H })).status, 404);
    assert.equal((await req(P, { path: `/api/trips/${tripId}/files/${fileId}`, headers: B.H })).status, 404);
    assert.equal((await req(P, { method: 'POST', path: `/api/trips/${tripId}/ops`, headers: B.H, body: { ops: [{ op: 'setName', name: 'piraté' }] } })).status, 404);
    assert.equal((await req(P, { method: 'PUT', path: `/api/trips/${tripId}`, headers: B.H, body: { trip: { id: tripId, name: 'piraté', items: [] }, force: true } })).status, 404);
    assert.equal((await req(P, { method: 'DELETE', path: `/api/trips/${tripId}`, headers: B.H })).status, 404);
    assert.equal((await req(P, { path: `/api/trips/${tripId}/members`, headers: B.H })).status, 404);
    assert.equal((await req(P, { method: 'POST', path: `/api/trips/${tripId}/invites`, headers: B.H, body: { role: 'editor' } })).status, 404);
    // connaître l'id ne donne rien : un POST avec le même id crée un AUTRE voyage pour Bob
    const steal = await req(P, { method: 'POST', path: '/api/trips', headers: B.H, body: { trip: { id: tripId, name: 'copie', items: [] } } });
    assert.equal(steal.status, 201); assert.notEqual(steal.json.trip.id, tripId);
    assert.equal((await req(P, { path: `/api/trips/${tripId}`, headers: A.H })).json.trip.name, 'Nouvelle-Zélande');
  });

  let viewerInvite;
  await t('Invitation : lien qui exige une connexion, rôle lecteur respecté, usage unique', async () => {
    const inv = await req(P, { method: 'POST', path: `/api/trips/${tripId}/invites`, headers: A.H, body: { role: 'viewer' } });
    assert.equal(inv.status, 201); assert.match(inv.json.url, /^https:\/\/voyage\.test\/invitation#/);
    viewerInvite = inv.json.token;
    assert.equal((await req(P, { method: 'POST', path: '/api/invites/accept', body: { token: viewerInvite } })).status, 401, 'connexion requise');
    const acc = await req(P, { method: 'POST', path: '/api/invites/accept', headers: B.H, body: { token: viewerInvite } });
    assert.equal(acc.status, 200); assert.equal(acc.json.role, 'viewer'); assert.equal(acc.json.tripId, tripId);
    assert.equal((await req(P, { path: `/api/trips/${tripId}`, headers: B.H })).status, 200);
    assert.equal((await req(P, { path: `/api/trips/${tripId}/files/${fileId}`, headers: B.H })).status, 200);
    assert.equal((await req(P, { method: 'POST', path: `/api/trips/${tripId}/ops`, headers: B.H, body: { ops: [] } })).status, 403, 'lecteur : pas d’édition');
    assert.equal((await req(P, { method: 'POST', path: `/api/trips/${tripId}/invites`, headers: B.H, body: { role: 'editor' } })).status, 403, 'seul le propriétaire invite');
    const C = await loginEmail(srv, 'carol@example.com');
    assert.equal((await req(P, { method: 'POST', path: '/api/invites/accept', headers: C.H, body: { token: viewerInvite } })).status, 410, 'invitation déjà utilisée');
    assert.equal((await req(P, { path: `/api/trips/${tripId}`, headers: C.H })).status, 404);
    assert.equal((await req(P, { method: 'POST', path: '/api/invites/accept', headers: C.H, body: { token: 'faux-jeton' } })).status, 404);
  });

  await t('Invitation éditeur : Bob peut modifier ; retiré par Alice, il perd l’accès', async () => {
    const inv = await req(P, { method: 'POST', path: `/api/trips/${tripId}/invites`, headers: A.H, body: { role: 'editor' } });
    assert.equal((await req(P, { method: 'POST', path: '/api/invites/accept', headers: B.H, body: { token: inv.json.token } })).json.role, 'editor');
    const ops = await req(P, { method: 'POST', path: `/api/trips/${tripId}/ops`, headers: B.H, body: { ops: [] } });
    assert.equal(ops.status, 200);
    const mem = await req(P, { path: `/api/trips/${tripId}/members`, headers: A.H });
    assert.deepEqual(mem.json.members.map((m) => m.role).sort(), ['editor', 'owner']);
    assert.equal((await req(P, { method: 'DELETE', path: `/api/trips/${tripId}`, headers: B.H })).json.left, true, 'un éditeur « supprime » = quitte le voyage');
    assert.equal((await req(P, { path: `/api/trips/${tripId}`, headers: A.H })).status, 200, 'le voyage existe toujours pour Alice');
    assert.equal((await req(P, { path: `/api/trips/${tripId}`, headers: B.H })).status, 404);
  });

  await t('Nom d’utilisateur : enregistré sur le compte et visible par les participants', async () => {
    assert.equal((await req(P, { method: 'PATCH', path: '/api/account', body: { name: 'Alice' } })).status, 401);
    assert.equal((await req(P, { method: 'PATCH', path: '/api/account', headers: A.H, body: { name: 12 } })).status, 400);
    assert.equal((await req(P, { method: 'PATCH', path: '/api/account', headers: A.H, body: { name: 'x'.repeat(121) } })).status, 400);
    const up = await req(P, { method: 'PATCH', path: '/api/account', headers: A.H, body: { name: '  Alice\nMartin  ' } });
    assert.equal(up.status, 200, up.text);
    assert.equal(up.json.user.name, 'Alice Martin');
    assert.equal(up.json.user.email, 'alice@example.com');
    assert.equal((await req(P, { path: '/api/account', headers: A.H })).json.user.name, 'Alice Martin');
    const mem = await req(P, { path: `/api/trips/${tripId}/members`, headers: A.H });
    assert.equal(mem.json.members.find((m) => m.me).name, 'Alice Martin');
    const again = await loginEmail(srv, 'alice@example.com');
    assert.equal(again.user.name, 'Alice Martin');
    const clr = await req(P, { method: 'PATCH', path: '/api/account', headers: A.H, body: { name: '   ' } });
    assert.equal(clr.status, 200);
    assert.equal(clr.json.user.name, '');
  });

  await t('RGPD : export des données puis suppression du compte (voyages sans autre membre supprimés, sessions révoquées)', async () => {
    const ex = await req(P, { path: '/api/account/export', headers: A.H });
    assert.equal(ex.status, 200); assert.match(ex.headers['content-disposition'], /attachment/);
    assert.equal(ex.json.user.email, 'alice@example.com'); assert.equal(ex.json.trips[0].trip.id, tripId); assert.equal(ex.json.trips[0].attachments.length, 1);
    assert.equal((await req(P, { method: 'DELETE', path: '/api/account', headers: A.H, body: { confirm: 'mauvais@example.com' } })).status, 400);
    const del = await req(P, { method: 'DELETE', path: '/api/account', headers: A.H, body: { confirm: 'Alice@Example.com' } });
    assert.equal(del.status, 200, del.text || 'réponse vide'); assert.equal(del.json.deletedTrips, 1);
    assert.equal((await req(P, { path: '/api/trips', headers: A.H })).status, 401, 'session révoquée');
    assert.ok(!fs.existsSync(path.join(srv.dataDir, 'trips', tripId + '.json')), 'fichier du voyage supprimé');
    assert.ok(!fs.existsSync(path.join(srv.dataDir, 'files', tripId)), 'pièces jointes supprimées');
  });

  await t('Suppression de compte : un voyage partagé est transmis à un autre membre', async () => {
    const D = await loginEmail(srv, 'dan@example.com');
    const E = await loginEmail(srv, 'erin@example.com');
    const id = crypto.randomBytes(18).toString('base64url');
    await req(P, { method: 'POST', path: '/api/trips', headers: D.H, body: { trip: { id, name: 'Japon', items: [] } } });
    const inv = await req(P, { method: 'POST', path: `/api/trips/${id}/invites`, headers: D.H, body: { role: 'editor' } });
    await req(P, { method: 'POST', path: '/api/invites/accept', headers: E.H, body: { token: inv.json.token } });
    const del = await req(P, { method: 'DELETE', path: '/api/account', headers: D.H, body: { confirm: 'dan@example.com' } });
    assert.equal(del.json.transferredTrips, 1);
    const l = await req(P, { path: '/api/trips', headers: E.H });
    assert.deepEqual(l.json.trips.map((x) => [x.id, x.role]), [[id, 'owner']]);
  });

  await t('Nonce Apple : obligatoire, émis par le serveur, usage unique', async () => {
    assert.equal((await req(P, { method: 'POST', path: '/api/auth/apple', body: { idToken: 'x', nonce: 'inventé' } })).status, 401);
    const nn = await req(P, { method: 'POST', path: '/api/auth/nonce' });
    assert.equal(nn.status, 200); assert.ok(nn.json.nonce.length >= 32);
  });
} finally { srv.stop(); }

/* ========== AUTH_PROVIDERS par défaut (Google uniquement) sur le serveur HTTP ========== */
const googleOnly = await startServer(); // pas de AUTH_PROVIDERS → défaut google
try {
  await t('Défaut AUTH_PROVIDERS=google sur le serveur : endpoint public, routes Apple/e-mail en 403, journal d’avertissement', async () => {
    const s = await req(googleOnly.port, { path: '/api/auth/status' });
    assert.equal(s.status, 200);
    assert.equal(s.json.providers.google.enabled, true);
    assert.equal(s.json.providers.apple.enabled, false);
    assert.equal(s.json.providers.email.enabled, false);
    assert.equal(s.json.providers.password.enabled, false);
    assert.equal((await req(googleOnly.port, { method: 'POST', path: '/api/auth/signup', body: { email: 'a@b.c', password: 'court' } })).status, 403);
    assert.equal((await req(googleOnly.port, { method: 'POST', path: '/api/auth/password/forgot', body: { email: 'a@b.c' } })).status, 403);
    const p = await req(googleOnly.port, { path: '/api/auth/providers' });
    assert.equal(p.status, 200);
    assert.equal(p.json.providers.google.enabled, true);
    assert.equal(p.json.providers.apple.enabled, false);
    assert.equal(p.json.providers.password.enabled, false);
    const apple = await req(googleOnly.port, { method: 'POST', path: '/api/auth/apple', body: { idToken: 'x', nonce: 'inventé' } });
    assert.equal(apple.status, 403); assert.match(apple.json.error, /Apple/);
    const email = await req(googleOnly.port, { method: 'POST', path: '/api/auth/email/start', body: { email: 'alice@example.com' } });
    assert.equal(email.status, 403); assert.match(email.json.error, /e-mail/i);
    const g = await req(googleOnly.port, { method: 'POST', path: '/api/auth/google', body: { idToken: 'pas-un-jwt' } });
    assert.notEqual(g.status, 403);
    const out = googleOnly.out();
    assert.match(out, /Avertissement : Google est activé sans Apple/);
    assert.match(out, /ERREUR : Google est activé/);
  });
} finally { googleOnly.stop(); }

/* ================= Mode mot de passe inchangé (AUTH_MODE absent) ================= */
const legacy = await startServer({ AUTH_MODE: '' });
try {
  await t('AUTH_MODE=password (défaut) : ancienne connexion par mot de passe toujours active, routes comptes absentes', async () => {
    const h = await req(legacy.port, { path: '/api/health' });
    assert.equal(h.json.authMode, 'password');
    const s = await req(legacy.port, { path: '/api/auth/status' });
    assert.equal(s.json.mode, undefined); assert.equal(s.json.setupRequired, true);
    assert.ok(!fs.existsSync(path.join(legacy.dataDir, 'accounts.db')), 'aucune base comptes créée');
  });
} finally { legacy.stop(); }

await t('Écran de connexion : créer un compte et se connecter, à côté de Google', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/accounts.js'), 'utf8');
  assert.match(src, /Créer un compte/);
  assert.match(src, /Créer mon compte/);
  assert.match(src, /auth\/signup/);
  assert.match(src, /auth\/signup\/confirm/);
  assert.match(src, /data-step="confirm"/);
  assert.doesNotMatch(src, /openSession\('auth\/signup'/);
  assert.doesNotMatch(src, /409/);
  assert.doesNotMatch(src, /existe déjà/);
  assert.match(src, /auth\/signin/);
  assert.match(src, /providers\.password/);
  assert.match(src, /\$\{passwordOn \? `[\s\S]*Créer un compte[\s\S]*Mot de passe oublié/);
  assert.match(src, /Continuer avec Google/);
});

await t('Android : Google s’arrête au jeton d’identité (BridgeActivity, pas d’autorisation supplémentaire)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/accounts.js'), 'utf8');
  assert.match(src, /skipAuthOnlyAuthorizationAfterSignIn:\s*true/);
  assert.match(src, /SocialLogin\.login\(\{ provider: 'google', options: \{ nonce: n \} \}\)/);
});

await t('Changement de compte : Google est oublié à la déconnexion, l’accueil n’attend pas chaque voyage', () => {
  const accounts = fs.readFileSync(path.join(ROOT, 'src/accounts.js'), 'utf8');
  const main = fs.readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
  assert.match(accounts, /SocialLogin\.logout\(\{ provider: 'google' \}\)/);
  assert.match(main, /forgetGoogleSession\(authState\.providers\)/);
  const boot = main.slice(main.indexOf('async function boot'), main.indexOf('boot().catch'));
  assert.match(boot, /const job = syncAccountTrips\(\);\r?\n\s*await accountTripsListed\(\)/);
  assert.match(main, /pullMissing\(/);
  assert.match(main, /k !== 'voyage-tiles-v1'/);
});

console.log(`\n${n} tests comptes OK`);
