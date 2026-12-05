// Authentification locale (aucune dépendance) : mot de passe scrypt, sessions signées, anti-bruteforce.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const COOKIE = 'voyage_sid';
const TRIP_COOKIE = 'voyage_trip';
const SESSION_DAYS = 90;
const MAX_SESSIONS = 40;
const FAIL_LOCK = 8;       // échecs avant verrouillage
const FAIL_WINDOW = 15 * 60e3;
const LOCK_MS = 15 * 60e3;

const tokenHash = (t) => crypto.createHash('sha256').update(String(t)).digest('base64url');
const b64 = (buf) => Buffer.from(buf).toString('base64url');
const fromB64 = (s) => Buffer.from(String(s), 'base64url');

export function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const norm = (ip) => String(ip || '').trim().replace(/^::ffff:/, '');
const isLoopback = (ip) => ip === '::1' || /^127\./.test(ip);
// réseaux privés (proxy d'hébergeur : Render, Fly, Docker…). PAS 100.64/10 (adresses Tailscale des appareils).
const isPrivate = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) || /^f[cd][0-9a-f]{2}:/i.test(ip);
// En-têtes posés par un reverse proxy (Tailscale serve/Funnel, nginx, Caddy…) : leur présence signifie
// que la requête vient d'ailleurs, même si la connexion TCP arrive de 127.0.0.1.
const PROXY_HEADERS = ['x-forwarded-for', 'x-real-ip', 'forwarded', 'x-forwarded-host', 'x-forwarded-proto', 'tailscale-funnel-request', 'tailscale-user-login'];

/**
 * TRUST_PROXY : vide/0 → aucun proxy de confiance ;
 *   1/true → proxy local (Tailscale serve, nginx) ou d'hébergeur sur réseau privé (10/8, 172.16/12, 192.168/16, fc00::/7) ;
 *   loopback → proxy sur la même machine uniquement (recommandé pour le VPS derrière Tailscale serve) ;
 *   liste séparée par des virgules (IP, « loopback », « private ») → proxys de confiance explicites.
 */
export function parseTrustProxy(v) {
  if (v && typeof v === 'object') return v;
  if (v == null || v === false || v === '' || v === '0' || v === 'false') return null;
  if (v === true || v === '1' || v === 'true') return { loopback: true, private: true, ips: new Set() };
  const list = String(v).split(',').map(norm).filter(Boolean);
  return { loopback: list.includes('loopback'), private: list.includes('private'), ips: new Set(list.filter((x) => x !== 'loopback' && x !== 'private')) };
}
const trusted = (tp, ip) => !!tp && ((tp.loopback && isLoopback(ip)) || (tp.private && isPrivate(ip)) || tp.ips.has(ip));

/**
 * IP du client. X-Forwarded-For n'est lu QUE si la connexion vient d'un proxy de confiance, et de DROITE à gauche
 * (le proxy ajoute l'IP réelle en dernier ; tout ce qui est à gauche peut avoir été inventé par le client).
 */
export function clientIp(req, trustProxy) {
  const tp = parseTrustProxy(trustProxy);
  const remote = norm(req.socket?.remoteAddress);
  if (!trusted(tp, remote)) return remote;
  const chain = String(req.headers['x-forwarded-for'] || '').split(',').map(norm).filter(Boolean);
  for (let i = chain.length - 1; i >= 0; i--) if (!trusted(tp, chain[i])) return chain[i];
  return chain[0] || remote;
}

/** Vrai uniquement pour une connexion DIRECTE depuis la machine (jamais à travers un proxy, quel que soit X-Forwarded-For). */
export function isLocalhost(req) {
  if (!isLoopback(norm(req.socket?.remoteAddress))) return false;
  return !PROXY_HEADERS.some((h) => req.headers[h] != null);
}

export function secureCookie(req) {
  return !!(req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https');
}

/**
 * HSTS : uniquement si la requête est réellement en HTTPS — TLS direct, ou X-Forwarded-Proto « https »
 * posé par un proxy de confiance (Caddy, Nginx, Tailscale serve/Funnel avec TRUST_PROXY). Pas d'includeSubDomains
 * ni de preload : le certificat TLS peut porter un domaine qui ne nous appartient pas.
 */
export const HSTS_VALUE = 'max-age=31536000';
export function isHttpsRequest(req, trustProxy) {
  if (req.socket?.encrypted) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https' && trusted(parseTrustProxy(trustProxy), norm(req.socket?.remoteAddress));
}

export function setCookie(res, name, value, { maxAge, httpOnly = true, secure, path: p = '/' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${p}`, 'SameSite=Lax'];
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  if (maxAge != null) parts.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`);
  const prev = res.getHeader('Set-Cookie');
  const list = prev ? (Array.isArray(prev) ? prev : [prev]) : [];
  list.push(parts.join('; '));
  res.setHeader('Set-Cookie', list);
}

function clearCookie(res, name, secure) {
  setCookie(res, name, '', { maxAge: 0, secure });
}

/**
 * nativeApp : active l'authentification par jeton pour l'app mobile (Capacitor), qui ne peut pas utiliser
 * de cookie (page servie depuis capacitor://localhost / https://localhost → cookie tiers bloqué).
 * Le jeton = identifiant de session (mêmes durée, révocation et « déconnecter tous les appareils »).
 * Sur disque (auth.json), les sessions sont indexées par SHA-256 du jeton : une copie/sauvegarde du fichier ne donne aucun accès.
 */
export function createAuth({ dataDir, trustProxy: trustProxyOpt = false, tripExists = null, nativeApp = false } = {}) {
  const trustProxy = parseTrustProxy(trustProxyOpt);
  const file = path.join(dataDir, 'auth.json');
  let db = { hash: '', salt: '', secret: '', createdAt: 0, shareRequiresPassword: true, sessions: {}, fails: {} };

  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      db = { ...db, ...raw, sessions: raw.sessions || {}, fails: raw.fails || {} };
      let dirty = false;
      if (!db.secret) { db.secret = b64(crypto.randomBytes(32)); dirty = true; }
      if (raw.v !== 2) {
        // migration : anciennes sessions stockées en clair → indexées par empreinte (les appareils restent connectés)
        db.sessions = Object.fromEntries(Object.entries(db.sessions).map(([id, x]) => [tokenHash(id), x]));
        dirty = true;
      }
      if (dirty) persist();
    } catch {
      db.secret = b64(crypto.randomBytes(32));
    }
  }
  function persist() {
    const tmp = file + '.tmp';
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({
      v: 2,
      hash: db.hash, salt: db.salt, secret: db.secret, createdAt: db.createdAt,
      shareRequiresPassword: db.shareRequiresPassword !== false,
      sessions: db.sessions,
    }, null, 0), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  load();

  // Mot de passe initial depuis l'environnement (déploiement / reset)
  if (!db.hash && process.env.APP_PASSWORD) {
    setPassword(process.env.APP_PASSWORD);
  }

  function needsSetup() { return !db.hash; }
  function configured() { return !!db.hash; }

  function hashPassword(password, salt) {
    return crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  }

  function setPassword(password) {
    if (typeof password !== 'string' || password.length < 6 || password.length > 200) {
      throw Object.assign(new Error('Le mot de passe doit faire au moins 6 caractères'), { code: 400 });
    }
    const salt = crypto.randomBytes(16);
    db.salt = b64(salt);
    db.hash = b64(hashPassword(password, salt));
    db.createdAt = db.createdAt || Date.now();
    // changer le mot de passe invalide toutes les sessions
    db.sessions = {};
    persist();
  }

  function verifyPassword(password) {
    if (!db.hash || !db.salt) return false;
    const a = hashPassword(password, fromB64(db.salt));
    const b = fromB64(db.hash);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  function failKey(ip) { return String(ip || 'unknown'); }
  function checkLock(ip) {
    const f = db.fails[failKey(ip)];
    if (!f) return null;
    if (f.lockedUntil && f.lockedUntil > Date.now()) return f.lockedUntil;
    if (f.lockedUntil && f.lockedUntil <= Date.now()) { delete db.fails[failKey(ip)]; }
    return null;
  }
  function recordFail(ip) {
    const k = failKey(ip);
    const now = Date.now();
    const f = db.fails[k] || { n: 0, first: now };
    if (now - f.first > FAIL_WINDOW) { f.n = 0; f.first = now; }
    f.n += 1;
    f.last = now;
    if (f.n >= FAIL_LOCK) f.lockedUntil = now + LOCK_MS;
    db.fails[k] = f;
    // délai croissant (max 5 s) — appliqué côté route
    return { delay: Math.min(5000, 200 * (2 ** Math.min(f.n, 5))), lockedUntil: f.lockedUntil || null, remaining: Math.max(0, FAIL_LOCK - f.n) };
  }
  function clearFails(ip) { delete db.fails[failKey(ip)]; }

  function sign(payload) {
    const body = b64(Buffer.from(JSON.stringify(payload)));
    const sig = b64(crypto.createHmac('sha256', fromB64(db.secret)).update(body).digest());
    return `${body}.${sig}`;
  }
  function unsign(token) {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) return null;
    const expect = b64(crypto.createHmac('sha256', fromB64(db.secret)).update(body).digest());
    try {
      if (expect.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(sig))) return null;
      return JSON.parse(fromB64(body).toString('utf8'));
    } catch { return null; }
  }

  function createSession({ remember = true, label = '', ip = '' } = {}) {
    const token = b64(crypto.randomBytes(32));
    const id = tokenHash(token);
    const now = Date.now();
    const ttl = (remember ? SESSION_DAYS : 1) * 864e5;
    db.sessions[id] = { createdAt: now, expiresAt: now + ttl, label: String(label).slice(0, 80), ip: String(ip).slice(0, 64), lastSeen: now };
    // ménage
    const entries = Object.entries(db.sessions).sort((a, b) => b[1].lastSeen - a[1].lastSeen);
    db.sessions = Object.fromEntries(entries.slice(0, MAX_SESSIONS).filter(([, s]) => s.expiresAt > now));
    persist();
    return { id: token, expiresAt: db.sessions[id].expiresAt, remember }; // id = jeton brut (cookie / Bearer), jamais stocké
  }

  function getSession(req) {
    const cookies = parseCookies(req);
    const token = cookies[COOKIE] || (nativeApp ? bearerToken(req) : '');
    if (!token || token.length > 128) return null;
    const id = tokenHash(token);
    if (!Object.hasOwn(db.sessions, id)) return null;
    const s = db.sessions[id];
    if (s.expiresAt < Date.now()) { delete db.sessions[id]; persist(); return null; }
    s.lastSeen = Date.now();
    return { id, ...s };
  }

  /** Jeton de l'app native : en-tête Authorization, ou ?access_token= uniquement pour les flux SSE (EventSource sans en-têtes). */
  function bearerToken(req) {
    const h = String(req.headers.authorization || '');
    if (/^Bearer\s+/i.test(h)) return h.replace(/^Bearer\s+/i, '').trim();
    const u = new URL(req.url, 'http://x');
    if (/\/events$/.test(u.pathname)) return u.searchParams.get('access_token') || '';
    return '';
  }

  function destroySession(id) {
    if (id && Object.hasOwn(db.sessions, id)) { delete db.sessions[id]; persist(); }
  }
  function destroyAllSessions() { db.sessions = {}; persist(); }

  function tripToken(tripId, days = 30) {
    return sign({ t: tripId, exp: Date.now() + days * 864e5 });
  }
  function getTripAccess(req) {
    const cookies = parseCookies(req);
    const raw = cookies[TRIP_COOKIE];
    if (!raw) return null;
    const p = unsign(raw);
    if (!p?.t || !p.exp || p.exp < Date.now()) return null;
    return p.t;
  }

  function attachSessionCookie(res, req, session) {
    const maxAge = Math.max(0, (session.expiresAt - Date.now()) / 1000);
    setCookie(res, COOKIE, session.id, { maxAge, secure: secureCookie(req), httpOnly: true });
  }
  function attachTripCookie(res, req, tripId) {
    setCookie(res, TRIP_COOKIE, tripToken(tripId), { maxAge: 30 * 86400, secure: secureCookie(req), httpOnly: true });
  }
  function clearAuthCookies(res, req) {
    const sec = secureCookie(req);
    clearCookie(res, COOKIE, sec);
    clearCookie(res, TRIP_COOKIE, sec);
  }

  function publicPath(pathname) {
    if (pathname === '/api/health' || pathname === '/api/lan') return true;
    if (pathname.startsWith('/api/auth/')) return true;
    if (pathname === '/login' || pathname === '/setup' || pathname === '/connexion') return true;
    if (pathname === '/mentions' || pathname === '/conditions' || pathname === '/confidentialite') return true;
    if (pathname === '/auth.css' || pathname === '/ca.crt' || pathname === '/qr.svg') return true;
    if (pathname === '/manifest.webmanifest' || pathname.startsWith('/icons/')) return true;
    // partage par code : lecture seule, contrôles (débit, SHARE_PUBLIC) dans le gestionnaire ; POST /api/share reste protégé
    if (/^\/api\/share\/[A-Za-z0-9-]{1,16}$/.test(pathname) || /^\/s\/[A-Za-z0-9-]{1,16}\/?$/.test(pathname)) return true;
    if (pathname === '/sw.js') return true; // enregistrement SW avant login (cache shell public uniquement)
    return false;
  }

  /** true si la requête peut passer. opts.tripId : ressource liée à un voyage (lien de partage). */
  function authorize(req, { tripId = null } = {}) {
    if (!configured()) {
      // avant le 1er mot de passe : uniquement depuis le PC (localhost)
      if (isLocalhost(req)) return { ok: true, setup: true };
      return { ok: false, setup: true };
    }
    const session = getSession(req);
    if (session) return { ok: true, session, full: true };
    // Liens de partage (accès limité à un voyage) supprimés : seule une session ouverte par mot de passe donne accès.
    return { ok: false };
  }

  function status(req) {
    const session = configured() ? getSession(req) : null;
    return {
      configured: configured(),
      setupRequired: needsSetup(),
      authenticated: !!session,
      tripOnly: null,
      local: isLocalhost(req),
      secure: secureCookie(req),
    };
  }

  async function route(req, res, sub, { json, readBody }) {
    const ip = clientIp(req, trustProxy);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    if (sub === '/status' && req.method === 'GET') return json(res, 200, status(req));

    if (sub === '/setup' && req.method === 'POST') {
      // Une fois configuré, le mot de passe ne se change plus depuis l'application (uniquement par l'administrateur sur le serveur)
      if (configured()) return json(res, 403, { error: 'Déjà configuré' });
      if (!configured() && !isLocalhost(req)) {
        return json(res, 403, { error: 'La configuration initiale n’est possible que depuis le PC (localhost)' });
      }
      const body = await readBody(req);
      if (body.password !== body.confirm) return json(res, 400, { error: 'Les deux saisies ne correspondent pas' });
      try { setPassword(body.password); }
      catch (e) { return json(res, e.code || 400, { error: e.message }); }
      const session = createSession({ remember: true, label: 'Configuration', ip });
      attachSessionCookie(res, req, session);
      return json(res, 200, { ok: true, configured: true, setupRequired: false, authenticated: true, shareRequiresPassword: db.shareRequiresPassword !== false });
    }

    if (sub === '/login' && req.method === 'POST') {
      if (!configured()) return json(res, 400, { error: 'Configurez d’abord un mot de passe' });
      const locked = checkLock(ip);
      if (locked) return json(res, 429, { error: 'Trop d’essais. Réessayez plus tard.', lockedUntil: locked });
      const body = await readBody(req);
      const fail = () => {
        const info = recordFail(ip);
        return info;
      };
      if (!verifyPassword(String(body.password || ''))) {
        const info = fail();
        await wait(info.delay);
        if (info.lockedUntil) return json(res, 429, { error: 'Trop d’essais. Compte verrouillé 15 minutes.', lockedUntil: info.lockedUntil });
        return json(res, 401, { error: 'Mot de passe incorrect', remaining: info.remaining });
      }
      clearFails(ip);
      const session = createSession({ remember: body.remember !== false, label: String(body.label || '').slice(0, 80), ip });
      attachSessionCookie(res, req, session);
      return json(res, 200, { ok: true, configured: true, setupRequired: false, authenticated: true, shareRequiresPassword: db.shareRequiresPassword !== false,
        ...(nativeApp && body.token === true ? { token: session.id, expiresAt: session.expiresAt } : {}) });
    }

    if (sub === '/logout' && req.method === 'POST') {
      const s = getSession(req);
      if (s) destroySession(s.id);
      clearAuthCookies(res, req);
      return json(res, 200, { ok: true });
    }

    if (sub === '/logout-all' && req.method === 'POST') {
      const s = getSession(req);
      if (!s) return json(res, 401, { error: 'Non connecté' });
      destroyAllSessions();
      clearAuthCookies(res, req);
      return json(res, 200, { ok: true });
    }

    // Changement de mot de passe depuis l'application supprimé : réinitialisation uniquement sur le serveur
    // (supprimer data/auth.json puis redémarrer avec APP_PASSWORD).
    if (sub === '/password') return json(res, 404, { error: 'Introuvable' });

    if (sub === '/settings' && req.method === 'GET') {
      const s = getSession(req);
      if (!s) return json(res, 401, { error: 'Non connecté' });
      // jamais le jeton : seulement une empreinte courte (affichage), inutilisable pour se connecter
      const sessions = Object.entries(db.sessions).map(([id, x]) => ({
        id: id.slice(0, 12), label: x.label, createdAt: x.createdAt, expiresAt: x.expiresAt, lastSeen: x.lastSeen, current: id === s.id,
      })).sort((a, b) => b.lastSeen - a.lastSeen);
      return json(res, 200, { sessions });
    }

    return json(res, 404, { error: 'Introuvable' });
  }

  return {
    needsSetup, configured, status, route, authorize, publicPath,
    isLocalhost: (req) => isLocalhost(req),
    clientIp: (req) => clientIp(req, trustProxy),
    attachTripCookie, clearAuthCookies, getSession, getTripAccess,
    shareRequiresPassword: () => true, // liens de partage sans mot de passe supprimés
    COOKIE, TRIP_COOKIE,
  };
}
