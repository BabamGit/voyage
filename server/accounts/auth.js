// Authentification par comptes individuels (AUTH_MODE=accounts) : Google, Apple, lien/code par e-mail,
// et compte Voyage (adresse + mot de passe, actif sauf PASSWORD_LOGIN=off).
// Même interface que createAuth() (server/auth.js) pour que server/index.js n'ait presque rien à changer,
// et même format de session : jeton aléatoire de 256 bits (cookie HttpOnly sur le web, Bearer dans l'app),
// seule son empreinte SHA-256 est stockée.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { parseCookies, setCookie, secureCookie, parseTrustProxy, clientIp, isLocalhost } from '../auth.js';
import { openAccountStore, normEmail, sha256 } from './store.js';
import { shortCause } from '../net.js';
import { createGoogleVerifier, createAppleVerifier, createAppleTokens } from './verify.js';
import { createMailer, loginEmail, resetEmail, verifyAddressEmail, alreadyRegisteredEmail } from './mailer.js';
import { passwordError, hashPassword, verifyPassword, dummyVerify } from './password.js';

const COOKIE = 'voyage_sid';
const SESSION_DAYS = 90;
const NONCE_TTL = 10 * 60e3;
const EMAIL_TTL_MIN = 15;

const ALLOWED_PROVIDERS = ['google', 'apple', 'email'];

/**
 * AUTH_PROVIDERS : liste séparée par des virgules (google, apple, email).
 * Absent ou vide → google uniquement. Les noms inconnus sont ignorés.
 * APPLE_SIGNIN=off et EMAIL_LOGIN=off désactivent le fournisseur même s'il est listé.
 */
export function parseAuthProviders(env = process.env) {
  const raw = env.AUTH_PROVIDERS;
  const fallback = raw == null || String(raw).trim() === '';
  const listed = [...new Set(String(fallback ? 'google' : raw).split(',').map((s) => s.trim().toLowerCase()).filter((s) => ALLOWED_PROVIDERS.includes(s)))];
  return {
    google: listed.includes('google'),
    apple: listed.includes('apple') && env.APPLE_SIGNIN !== 'off',
    email: listed.includes('email') && env.EMAIL_LOGIN !== 'off',
  };
}

export function accountsConfigFromEnv(env = process.env) {
  const providers = parseAuthProviders(env);
  return {
    providers,
    google: { enabled: providers.google, web: env.GOOGLE_CLIENT_ID_WEB || '', android: env.GOOGLE_CLIENT_ID_ANDROID || '', ios: env.GOOGLE_CLIENT_ID_IOS || '' },
    apple: {
      serviceId: env.APPLE_SERVICE_ID || '', bundleId: env.APPLE_BUNDLE_ID || 'app.voyage.planner', redirectUri: env.APPLE_REDIRECT_URI || '',
      teamId: env.APPLE_TEAM_ID || '', keyId: env.APPLE_KEY_ID || '', privateKey: env.APPLE_PRIVATE_KEY || '', privateKeyFile: env.APPLE_PRIVATE_KEY_FILE || '',
      enabled: providers.apple,
    },
    email: { enabled: providers.email },
    // Compte Voyage : en plus de Google, sans clé. Inutile tant que les codes ne partent pas vraiment :
    // MAIL_TRANSPORT=log (le défaut) masque l'inscription et le mot de passe oublié. PASSWORD_LOGIN=off le coupe aussi.
    password: { enabled: env.PASSWORD_LOGIN !== 'off' && String(env.MAIL_TRANSPORT || 'log').trim().toLowerCase() !== 'log' },
    publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
  };
}

/**
 * opts : dataDir, trustProxy, nativeApp, config (accountsConfigFromEnv), et pour les tests :
 * store, googleVerifier, appleVerifier, appleTokens, mailer, now.
 */
export function createAccountsAuth(opts = {}) {
  const { dataDir, nativeApp = false, now = () => Date.now(), log = console.log } = opts;
  const trustProxy = parseTrustProxy(opts.trustProxy || false);
  const cfg = opts.config || accountsConfigFromEnv();
  const store = opts.store || openAccountStore({ dataDir, now });
  function providerEnabled(name) {
    if (cfg.providers && Object.prototype.hasOwnProperty.call(cfg.providers, name)) return !!cfg.providers[name];
    if (name === 'google') return cfg.google?.enabled !== false;
    if (name === 'apple') return cfg.apple?.enabled !== false;
    if (name === 'email') return cfg.email?.enabled !== false;
    return false;
  }
  function passwordEnabled() {
    if (cfg.password && Object.prototype.hasOwnProperty.call(cfg.password, 'enabled')) return !!cfg.password.enabled;
    return true;
  }
  function cleanName(v) {
    if (v == null || v === '') return '';
    if (typeof v !== 'string') return null;
    const name = v.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
    return name.length > 120 ? null : name;
  }
  const google = opts.googleVerifier || createGoogleVerifier({
    clientIds: [cfg.google.web, cfg.google.android, cfg.google.ios],
    onError: (e) => log(`[comptes] Google : jeton refusé (${shortCause(e)})`),
  });
  const appleAudiences = providerEnabled('apple') ? [cfg.apple.bundleId, cfg.apple.serviceId] : [];
  const apple = opts.appleVerifier || createAppleVerifier({ audiences: appleAudiences });
  const appleTokens = opts.appleTokens || createAppleTokens({ teamId: cfg.apple.teamId, keyId: cfg.apple.keyId, privateKey: cfg.apple.privateKey || readKey(cfg.apple.privateKeyFile) });
  const mailer = opts.mailer || createMailer({ log });
  const publicUrl = cfg.publicUrl || `http://localhost:${process.env.PORT || 8787}`;
  if (!cfg.publicUrl) log('[comptes] PUBLIC_URL non défini : les liens envoyés par e-mail pointeront vers ' + publicUrl);
  if (mailer.transport === 'log' && process.env.NODE_ENV === 'production') log('[comptes] MAIL_TRANSPORT=log en production : les e-mails ne partent pas (liens écrits dans la console).');
  if (providerEnabled('google') && !(cfg.google?.web || cfg.google?.android || cfg.google?.ios)) {
    log('[comptes] ERREUR : Google est activé (AUTH_PROVIDERS) mais aucun GOOGLE_CLIENT_ID_WEB, GOOGLE_CLIENT_ID_ANDROID ou GOOGLE_CLIENT_ID_IOS n’est configuré. La connexion Google ne fonctionnera pas. Voir docs/AUTH-SETUP.md.');
  }
  if (providerEnabled('google') && !providerEnabled('apple')) {
    log('[comptes] Avertissement : Google est activé sans Apple. Avant une publication sur l’App Store, réactivez Apple (règle 4.8 : une appli qui propose Google doit aussi proposer « Se connecter avec Apple »). AUTH_PROVIDERS=google,apple le moment venu. Voir docs/AUTH-SETUP.md.');
  }

  /* ---------------- Limitation de débit (mémoire) ---------------- */
  const buckets = new Map();
  function allow(key, cap, perSec) {
    const t = now() / 1000;
    const b = buckets.get(key) || { tokens: cap, t };
    b.tokens = Math.min(cap, b.tokens + (t - b.t) * perSec); b.t = t;
    buckets.set(key, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1; return true;
  }
  const sweep = setInterval(() => { buckets.clear(); store.purge(); purgeNonces(); }, 3600e3);
  sweep.unref?.();

  /* ---------------- Nonces (Apple, Google facultatif) : usage unique, 10 min ---------------- */
  const nonces = new Map();
  function purgeNonces() { const t = now(); for (const [k, exp] of nonces) if (exp < t) nonces.delete(k); }
  function issueNonce() {
    if (nonces.size > 20000) purgeNonces();
    const n = crypto.randomBytes(24).toString('base64url');
    nonces.set(n, now() + NONCE_TTL);
    return n;
  }
  function takeNonce(n) {
    if (typeof n !== 'string' || !nonces.has(n)) return false;
    const exp = nonces.get(n); nonces.delete(n);
    return exp >= now();
  }

  /* ---------------- Sessions ---------------- */
  function bearerToken(req) {
    const h = String(req.headers.authorization || '');
    if (/^Bearer\s+/i.test(h)) return h.replace(/^Bearer\s+/i, '').trim();
    const u = new URL(req.url, 'http://x');
    if (/\/events$/.test(u.pathname)) return u.searchParams.get('access_token') || '';
    return '';
  }
  function getSession(req) {
    const token = parseCookies(req)[COOKIE] || (nativeApp ? bearerToken(req) : '');
    const s = store.sessionByToken(token);
    if (!s) return null;
    const user = store.getUser(s.user_id);
    if (!user) return null;
    return { id: s.id, userId: s.user_id, user, expiresAt: s.expires_at, label: s.label };
  }
  function authorize(req) {
    const session = getSession(req);
    return session ? { ok: true, session, user: session.user, full: true } : { ok: false };
  }
  function clearAuthCookies(res, req) { setCookie(res, COOKIE, '', { maxAge: 0, secure: secureCookie(req) }); }

  function startSession(req, res, user, body, ip) {
    const s = store.createSession(user.id, { ttlMs: SESSION_DAYS * 864e5, label: String(body.label || '').slice(0, 80), ip });
    const wantsToken = nativeApp && body.token === true;
    // web (même origine) : cookie HttpOnly ; app native : jeton Bearer (pas de cookie)
    if (!wantsToken) setCookie(res, COOKIE, s.token, { maxAge: SESSION_DAYS * 86400, secure: secureCookie(req), httpOnly: true });
    return { ok: true, authenticated: true, user, ...(wantsToken ? { token: s.token, expiresAt: s.expiresAt } : {}) };
  }

  function loginMethodsLabel() {
    const names = [];
    if (providerEnabled('google')) names.push('Google');
    if (providerEnabled('apple')) names.push('Apple');
    if (providerEnabled('email')) names.push('votre e-mail');
    if (passwordEnabled()) names.push('un compte Voyage');
    if (!names.length) return 'aucun moyen de connexion n’est configuré';
    if (names.length === 1) return names[0];
    if (names.length === 2) return names.join(' ou ');
    return names.slice(0, -1).join(', ') + ' ou ' + names[names.length - 1];
  }
  function providers() {
    return {
      google: { enabled: providerEnabled('google'), webClientId: cfg.google.web || null, iosClientId: cfg.google.ios || null },
      apple: { enabled: providerEnabled('apple'), serviceId: cfg.apple.serviceId || null, redirectUri: cfg.apple.redirectUri || null },
      email: { enabled: providerEnabled('email') },
      password: { enabled: passwordEnabled() },
    };
  }
  function status(req) {
    const s = getSession(req);
    return {
      mode: 'accounts', configured: true, setupRequired: false, authenticated: !!s, tripOnly: null,
      user: s ? s.user : null, providers: providers(), local: isLocalhost(req), secure: secureCookie(req),
    };
  }

  function publicPath(pathname) {
    if (pathname === '/api/health') return true;
    if (pathname.startsWith('/api/auth/')) return true;
    if (/^\/api\/share\/[A-Za-z0-9-]{1,16}$/.test(pathname)) return true;
    // tout ce qui n'est pas l'API est la coquille de l'application (aucune donnée) : l'écran de connexion est dans l'app
    return !pathname.startsWith('/api/');
  }

  async function login(req, res, json, ident, body, ip) {
    const { user } = store.resolveIdentity(ident);
    return json(res, 200, startSession(req, res, user, body, ip));
  }

  async function route(req, res, sub, { json, readBody }) {
    const ip = clientIp(req, trustProxy);
    if (sub === '/status' && req.method === 'GET') return json(res, 200, status(req));
    if (sub === '/providers' && req.method === 'GET') return json(res, 200, { mode: 'accounts', providers: providers() });
    if (sub === '/login' || sub === '/setup' || sub === '/password') return json(res, 410, { error: 'L’ancien mot de passe partagé n’est plus accepté. Utilisez ' + loginMethodsLabel(), mode: 'accounts' });

    const rate = (k, cap, perHour) => allow(k, cap, perHour / 3600);

    if (sub === '/nonce' && req.method === 'POST') {
      if (!rate('nonce:' + ip, 60, 120)) return json(res, 429, { error: 'Trop de requêtes, réessayez plus tard' });
      return json(res, 200, { nonce: issueNonce(), expiresIn: NONCE_TTL / 1000 });
    }

    if (sub === '/google' && req.method === 'POST') {
      if (!providerEnabled('google')) return json(res, 403, { error: 'Connexion avec Google désactivée' });
      if (!rate('idp:' + ip, 30, 60)) return json(res, 429, { error: 'Trop d’essais, réessayez plus tard' });
      const body = await readBody(req);
      let ident;
      try { ident = await google.verify(body.idToken); } catch (e) { return json(res, e.code || 401, { error: e.message }); }
      // nonce facultatif côté Google, mais s'il figure dans le jeton il doit avoir été émis ici (usage unique)
      if (ident.nonce) {
        const hashed = body.nonce ? crypto.createHash('sha256').update(String(body.nonce)).digest('hex') : '';
        if (!body.nonce || (ident.nonce !== body.nonce && ident.nonce !== hashed) || !takeNonce(body.nonce)) return json(res, 401, { error: 'Nonce Google invalide' });
      }
      return login(req, res, json, ident, body, ip);
    }

    if (sub === '/apple' && req.method === 'POST') {
      if (!providerEnabled('apple')) return json(res, 403, { error: 'Connexion avec Apple désactivée' });
      if (!rate('idp:' + ip, 30, 60)) return json(res, 429, { error: 'Trop d’essais, réessayez plus tard' });
      const body = await readBody(req);
      if (!takeNonce(body.nonce)) return json(res, 401, { error: 'Nonce expiré : réessayez' });
      let ident;
      try { ident = await apple.verify(body.idToken, { nonce: body.nonce }); } catch (e) { return json(res, e.code || 401, { error: e.message }); }
      // Apple ne transmet le nom qu'à la 1re connexion, côté client : simple libellé d'affichage, jamais utilisé pour l'identité
      const name = [body.givenName, body.familyName].filter((v) => typeof v === 'string').join(' ').trim().slice(0, 120);
      const { user } = store.resolveIdentity({ ...ident, name });
      if (typeof body.authorizationCode === 'string' && body.authorizationCode.length < 1024 && appleTokens.enabled) {
        const refresh = await appleTokens.exchange(body.authorizationCode, ident.aud);
        if (refresh) store.setAppleRefresh(ident.subject, JSON.stringify({ token: refresh, clientId: ident.aud }));
      }
      return json(res, 200, startSession(req, res, user, body, ip));
    }

    if (sub === '/email/start' && req.method === 'POST') {
      if (!providerEnabled('email')) return json(res, 403, { error: 'Connexion par e-mail désactivée' });
      const body = await readBody(req);
      const email = normEmail(body.email);
      if (!email) return json(res, 400, { error: 'Adresse e-mail invalide' });
      if (!rate('mail:ip:' + ip, 10, 10) || !rate('mail:to:' + sha256(email), 5, 5) || !rate('mail:all', 500, 500)) {
        return json(res, 429, { error: 'Trop de demandes, réessayez dans un moment' });
      }
      const t = store.createEmailToken(email, { ttlMs: EMAIL_TTL_MIN * 60e3 });
      const link = `${publicUrl}/connexion-email#${t.link}`;
      try { await mailer.send({ to: email, ...loginEmail({ link, code: t.code, minutes: EMAIL_TTL_MIN }) }); }
      catch (e) { log(`[comptes] envoi d'e-mail impossible : ${e.message}`); return json(res, 502, { error: 'Envoi de l’e-mail impossible, réessayez plus tard' }); }
      // même réponse que le compte existe ou non (pas d'énumération)
      return json(res, 200, { ok: true, expiresIn: EMAIL_TTL_MIN * 60 });
    }

    if ((sub === '/email/verify' || sub === '/email/code') && req.method === 'POST') {
      if (!providerEnabled('email')) return json(res, 403, { error: 'Connexion par e-mail désactivée' });
      if (!rate('mailv:' + ip, 20, 30)) return json(res, 429, { error: 'Trop d’essais, réessayez plus tard' });
      const body = await readBody(req);
      const email = sub === '/email/verify' ? store.consumeEmailLink(body.link) : store.consumeEmailCode(body.email, body.code);
      if (!email) return json(res, 401, { error: sub === '/email/verify' ? 'Lien invalide, déjà utilisé ou expiré' : 'Code incorrect ou expiré' });
      return login(req, res, json, { provider: 'email', subject: email, email, emailVerified: true }, body, ip);
    }

    /* Compte Voyage : adresse + mot de passe, à côté de Google. */
    if ((sub === '/signup' || sub === '/signup/confirm' || sub === '/signin' || sub === '/password/forgot' || sub === '/password/reset' || sub === '/password/confirm/start' || sub === '/password/confirm') && !passwordEnabled()) {
      return json(res, 403, { error: 'Création de compte désactivée' });
    }

    if (sub === '/signup' && req.method === 'POST') {
      const body = await readBody(req);
      const email = normEmail(body.email);
      if (!email) return json(res, 400, { error: 'Adresse e-mail invalide' });
      const pwErr = passwordError(body.password);
      if (pwErr) return json(res, 400, { error: pwErr });
      const name = cleanName(body.name);
      if (name == null) return json(res, 400, { error: 'Nom invalide' });
      if (!rate('up:ip:' + ip, 5, 8) || !rate('up:em:' + sha256(email), 3, 5)) return json(res, 429, { error: 'Trop de créations de compte, réessayez plus tard' });
      // Empreinte calculée dans tous les cas : le délai ne dit pas si l'adresse existe.
      const { hash, salt } = hashPassword(body.password);
      if (store.userByEmail(email)) {
        try { await mailer.send({ to: email, ...alreadyRegisteredEmail() }); }
        catch (e) { log(`[comptes] avis de compte existant non envoyé : ${e.message}`); }
        return json(res, 200, { ok: true });
      }
      const saved = store.savePendingSignup({ email, name, hash, salt });
      if (saved.status === 409) {
        try { await mailer.send({ to: email, ...alreadyRegisteredEmail() }); }
        catch (e) { log(`[comptes] avis de compte existant non envoyé : ${e.message}`); }
        return json(res, 200, { ok: true });
      }
      if (saved.error) return json(res, saved.status, { error: saved.error });
      // L'ancienne demande est annulée : seul le nouveau code pourra ouvrir le compte.
      store.invalidateEmailTokens(email);
      try {
        const t = store.createEmailToken(email, { purpose: 'verify', ttlMs: EMAIL_TTL_MIN * 60e3 });
        await mailer.send({ to: email, ...verifyAddressEmail({ code: t.code, minutes: EMAIL_TTL_MIN }) });
      } catch (e) { log(`[comptes] confirmation d’adresse non envoyée : ${e.message}`); }
      // Pas de session : le compte reste en attente jusqu'au code.
      return json(res, 200, { ok: true });
    }

    if (sub === '/signup/confirm' && req.method === 'POST') {
      if (!rate('vfc:' + ip, 15, 30)) return json(res, 429, { error: 'Trop d’essais, réessayez plus tard' });
      const body = await readBody(req);
      const email = normEmail(body.email);
      if (!email) return json(res, 400, { error: 'Adresse e-mail invalide' });
      const confirmedEmail = store.consumeEmailCode(email, body.code, 'verify');
      if (!confirmedEmail) return json(res, 401, { error: 'Code incorrect ou expiré' });
      const created = store.confirmPendingSignup(confirmedEmail);
      if (created.error || !created.user) return json(res, created.status || 401, { error: created.error || 'Code incorrect ou expiré' });
      return json(res, 200, startSession(req, res, created.user, body, ip));
    }

    if (sub === '/signin' && req.method === 'POST') {
      const body = await readBody(req);
      const email = normEmail(body.email);
      const generic = 'Adresse ou mot de passe incorrect';
      if (!email || typeof body.password !== 'string' || !body.password || body.password.length > 200) {
        return json(res, 401, { error: generic });
      }
      if (!rate('in:ip:' + ip, 20, 40) || !rate('in:em:' + sha256(email), 10, 20)) return json(res, 429, { error: 'Trop d’essais, réessayez plus tard' });
      const row = store.userSecretsByEmail(email);
      let ok = false;
      if (row?.password_hash) ok = verifyPassword(body.password, row.password_hash, row.password_salt);
      else dummyVerify(body.password);
      if (!ok || !row) return json(res, 401, { error: generic });
      const user = store.notePasswordLogin(row.id);
      return json(res, 200, startSession(req, res, user, body, ip));
    }

    if (sub === '/password/forgot' && req.method === 'POST') {
      const body = await readBody(req);
      const email = normEmail(body.email);
      if (!email) return json(res, 400, { error: 'Adresse e-mail invalide' });
      if (!rate('fg:ip:' + ip, 8, 10) || !rate('fg:em:' + sha256(email), 5, 5)) return json(res, 429, { error: 'Trop de demandes, réessayez dans un moment' });
      const row = store.userSecretsByEmail(email);
      if (row?.email) {
        const t = store.createEmailToken(row.email, { purpose: 'reset', ttlMs: EMAIL_TTL_MIN * 60e3 });
        try { await mailer.send({ to: row.email, ...resetEmail({ code: t.code, minutes: EMAIL_TTL_MIN }) }); }
        catch (e) { log(`[comptes] e-mail de mot de passe impossible : ${e.message}`); }
      }
      return json(res, 200, { ok: true });
    }

    if (sub === '/password/reset' && req.method === 'POST') {
      if (!rate('rs:ip:' + ip, 15, 30)) return json(res, 429, { error: 'Trop d’essais, réessayez plus tard' });
      const body = await readBody(req);
      const pwErr = passwordError(body.password);
      if (pwErr) return json(res, 400, { error: pwErr });
      const email = store.consumeEmailCode(body.email, body.code, 'reset');
      if (!email) return json(res, 401, { error: 'Code incorrect ou expiré' });
      const row = store.userSecretsByEmail(email);
      if (!row) return json(res, 401, { error: 'Code incorrect ou expiré' });
      const { hash, salt } = hashPassword(body.password);
      store.setUserPassword(row.id, hash, salt);
      store.deleteUserSessions(row.id);
      const user = store.markEmailVerified(row.id);
      return json(res, 200, startSession(req, res, user, body, ip));
    }

    if (sub === '/password/confirm/start' && req.method === 'POST') {
      const s = getSession(req);
      if (!s) return json(res, 401, { error: 'Non connecté' });
      if (!s.user.email) return json(res, 400, { error: 'Ce compte n’a pas d’adresse e-mail' });
      if (s.user.emailVerified) return json(res, 200, { ok: true, already: true });
      if (!rate('vf:id:' + s.userId, 5, 5)) return json(res, 429, { error: 'Trop de demandes, réessayez dans un moment' });
      const t = store.createEmailToken(s.user.email, { purpose: 'verify', ttlMs: EMAIL_TTL_MIN * 60e3 });
      try { await mailer.send({ to: s.user.email, ...verifyAddressEmail({ code: t.code, minutes: EMAIL_TTL_MIN }) }); }
      catch (e) { log(`[comptes] confirmation d’adresse impossible : ${e.message}`); return json(res, 502, { error: 'Envoi de l’e-mail impossible, réessayez plus tard' }); }
      return json(res, 200, { ok: true });
    }

    if (sub === '/password/confirm' && req.method === 'POST') {
      const s = getSession(req);
      if (!s) return json(res, 401, { error: 'Non connecté' });
      if (!rate('vfc:' + ip, 15, 30)) return json(res, 429, { error: 'Trop d’essais, réessayez plus tard' });
      const body = await readBody(req);
      const email = store.consumeEmailCode(s.user.email, body.code, 'verify');
      if (!email || email !== normEmail(s.user.email)) return json(res, 401, { error: 'Code incorrect ou expiré' });
      return json(res, 200, { user: store.markEmailVerified(s.userId) });
    }

    if (sub === '/logout' && req.method === 'POST') {
      const s = getSession(req);
      if (s) store.deleteSession(s.id);
      clearAuthCookies(res, req);
      return json(res, 200, { ok: true });
    }
    if (sub === '/logout-all' && req.method === 'POST') {
      const s = getSession(req);
      if (!s) return json(res, 401, { error: 'Non connecté' });
      store.deleteUserSessions(s.userId);
      clearAuthCookies(res, req);
      return json(res, 200, { ok: true });
    }
    if (sub === '/settings' && req.method === 'GET') {
      const s = getSession(req);
      if (!s) return json(res, 401, { error: 'Non connecté' });
      const sessions = store.sessionsOf(s.userId).map((x) => ({ id: x.id.slice(0, 12), label: x.label, createdAt: x.created_at, expiresAt: x.expires_at, lastSeen: x.last_seen, current: x.id === s.id }));
      return json(res, 200, { sessions, user: s.user, identities: store.identities(s.userId).map((i) => ({ provider: i.provider, email: i.email, createdAt: i.created_at, lastLogin: i.last_login })) });
    }
    return json(res, 404, { error: 'Introuvable' });
  }

  return {
    mode: 'accounts', store, appleTokens, passwordEnabled, providers: providers(),
    needsSetup: () => false, configured: () => true, status, route, authorize, publicPath, getSession,
    isLocalhost: (req) => isLocalhost(req),
    clientIp: (req) => clientIp(req, trustProxy),
    attachTripCookie: () => {}, getTripAccess: () => null, clearAuthCookies,
    shareRequiresPassword: () => true,
    COOKIE,
    stop: () => clearInterval(sweep),
  };
}

function readKey(file) {
  if (!file) return '';
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}
