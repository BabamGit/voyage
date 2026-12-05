// Serveur Voyage : API de partage/édition collaborative + fichiers statiques (dist/).
// Aucune dépendance : Node >= 18. Stockage : un fichier JSON par voyage (écriture atomique).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cleanTrip, applyOps, LIMITS, FILE_ID, sniffType, referencedFiles } from '../shared/ops.js';
import { createPush } from './push.js';
import { describeChanges } from './changes.js';
import { ensureCerts, lanAddresses } from './certs.js';
import { qrAscii, qrSvg, printLanBox } from './qr.js';
import { createAuth, isHttpsRequest, HSTS_VALUE } from './auth.js';
import { aiConfig, validateRequest, generatePlan, MESSAGES as AI_MSG } from './ai.js';
import { validateImport, extractBookings, IMPORT_LIMITS, IMPORT_MESSAGES } from './booking.js';
import { createPlaces, parseQuery as parsePlacesQuery, PlacesError } from './places.js';
import { createShareStore, sanitizeForShare, normalizeCode, formatCode, shareSummary } from './share.js';
import { legalDocumentHtml } from '../shared/legal.js';
import { createStatic } from './static.js';
import { preferIPv4 } from './net.js';
import https from 'node:https';
import os from 'node:os';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +process.env.PORT || 8787;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const HTTPS_PORT = +process.env.HTTPS_PORT || 8443;
const LOCAL_HTTPS = process.env.LOCAL_HTTPS !== 'off';
let certs = null;
let httpsServer = null;
const STATIC_DIR = path.resolve(process.env.STATIC_DIR || path.join(ROOT, 'dist'));
preferIPv4(); // avant tout appel sortant (Google, Apple, courriel) : IPv4 d'abord
const staticFiles = createStatic({ root: STATIC_DIR });
const MAX_BODY = 512 * 1024; // 512 Ko
const TRIP_ID = /^[A-Za-z0-9_-]{22,64}$/;

const TRIPS_DIR = path.join(DATA_DIR, 'trips');
const FILES_DIR = path.join(DATA_DIR, 'files');
fs.mkdirSync(TRIPS_DIR, { recursive: true });
fs.mkdirSync(FILES_DIR, { recursive: true });
// AUTH_MODE=password (défaut) : mot de passe unique partagé, comportement historique inchangé.
// AUTH_MODE=accounts : comptes individuels (server/accounts/). Google, Apple et lien e-mail selon
// AUTH_PROVIDERS, plus un compte Voyage (adresse + mot de passe) si le courriel part vraiment
// (MAIL_TRANSPORT autre que log) et si PASSWORD_LOGIN n'est pas off.
const AUTH_MODE = String(process.env.AUTH_MODE || 'password').toLowerCase() === 'accounts' ? 'accounts' : 'password';
const ACCOUNTS = AUTH_MODE === 'accounts';
const authOpts = {
  dataDir: DATA_DIR,
  trustProxy: process.env.TRUST_PROXY || false, // 1/loopback = proxy local (Tailscale serve), ou liste d'IP
  tripExists: (id) => !!load(id),
  nativeApp: process.env.NATIVE_APP === '1', // jeton Bearer pour l'app mobile (voir plus bas, cors())
};
// le module comptes (SQLite, google-auth-library, jose) n'est chargé qu'en mode comptes
const accountsMod = ACCOUNTS ? await import('./accounts/index.js') : null;
const auth = ACCOUNTS ? accountsMod.createAccountsAuth(authOpts) : createAuth(authOpts);
/** Rôle de l'utilisateur sur un voyage : 'owner' | 'editor' | 'viewer' | null. Mode mot de passe : tout le monde est propriétaire. */
const ROLE_RANK = { viewer: 0, editor: 1, owner: 2 };
const tripRole = (gate, tripId) => (ACCOUNTS ? auth.store.roleOf(gate?.user?.id, tripId) : 'owner');
const canDo = (role, need) => !!role && ROLE_RANK[role] >= ROLE_RANK[need];
const userSees = (userId, tripId) => !ACCOUNTS || !!auth.store.roleOf(userId, tripId);
const PAGES_DIR = path.join(ROOT, 'server', 'pages');

const FILE_GC_GRACE = +process.env.FILE_GC_GRACE_MS || 10 * 60 * 1000; // délai avant suppression d'un fichier orphelin
const TRIP_QUOTA = { bytes: 200 * 1024 * 1024, files: 300 };
// Voyages générés par IA qu'un compte peut garder en même temps. 0 / off = pas de limite.
// Les voyages créés à la main, l'exemple et les copies reçues ne comptent pas.
// Supprimer un voyage généré par IA libère une place. AI_TRIP_LIMIT, ou TRIP_CREATE_LIMIT en secours.
const AI_TRIP_LIMIT = (() => {
  const raw = process.env.AI_TRIP_LIMIT != null && String(process.env.AI_TRIP_LIMIT).trim() !== ''
    ? process.env.AI_TRIP_LIMIT
    : process.env.TRIP_CREATE_LIMIT;
  if (raw == null || String(raw).trim() === '') return 10;
  if (/^(0|off|none|unlimited)$/i.test(String(raw).trim())) return 0;
  const n = Math.round(+raw);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 100000) : 10;
})();
const AI_TICKET_TTL = 24 * 3600e3;
function aiLimitMessage(limit) {
  const voy = limit > 1 ? `${limit} voyages générés` : `${limit} voyage généré`;
  return `Limite atteinte : ${voy} par IA par compte. Supprimez-en un pour en créer un autre.`;
}
const EXT = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic' };
const MIME_BY_EXT = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));

/* ------------------------------- Stockage ------------------------------- */
const cache = new Map();
const newId = () => crypto.randomBytes(18).toString('base64url'); // 24 caractères, 144 bits

function load(id) {
  if (!TRIP_ID.test(id)) return null;
  if (cache.has(id)) return cache.get(id);
  try {
    const t = JSON.parse(fs.readFileSync(path.join(TRIPS_DIR, id + '.json'), 'utf8'));
    cache.set(id, t);
    return t;
  } catch { return null; }
}

function save(t) {
  const file = path.join(TRIPS_DIR, t.id + '.json');
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(t));
  fs.renameSync(tmp, file);
  cache.set(t.id, t);
}

/* ------------------------------ Pièces jointes ------------------------------ */
const tripFilesDir = (tripId) => path.join(FILES_DIR, tripId);
function findFile(tripId, fileId) {
  if (!FILE_ID.test(fileId)) return null;
  for (const ext of Object.values(EXT)) {
    const f = path.join(tripFilesDir(tripId), fileId + ext);
    if (fs.existsSync(f)) return { file: f, mime: MIME_BY_EXT[ext] };
  }
  return null;
}
function listFiles(tripId) {
  try {
    return fs.readdirSync(tripFilesDir(tripId)).filter((f) => !f.endsWith('.tmp')).map((f) => {
      const full = path.join(tripFilesDir(tripId), f);
      const st = fs.statSync(full);
      return { name: f, id: f.replace(/\.[a-z]+$/, ''), full, size: st.size, mtime: st.mtimeMs };
    });
  } catch { return []; }
}
// Supprime les fichiers qui ne sont plus référencés par aucun élément (après un délai de grâce,
// pour laisser le temps d'annuler une suppression ou d'envoyer l'opération qui référence un fichier).
function gcFiles(tripId) {
  const t = load(tripId);
  const refs = t ? referencedFiles(t) : new Set();
  let removed = 0;
  for (const f of listFiles(tripId)) {
    if (!refs.has(f.id) && Date.now() - f.mtime >= FILE_GC_GRACE) { try { fs.unlinkSync(f.full); removed++; } catch { /* */ } }
  }
  if (!t) { try { fs.rmSync(tripFilesDir(tripId), { recursive: true, force: true }); } catch { /* */ } }
  return removed;
}
const gcTimers = new Map();
function scheduleGc(tripId) {
  clearTimeout(gcTimers.get(tripId));
  gcTimers.set(tripId, setTimeout(() => { gcTimers.delete(tripId); gcFiles(tripId); }, FILE_GC_GRACE + 1000).unref());
}
function sweepAll() { try { for (const d of fs.readdirSync(FILES_DIR)) gcFiles(d); } catch { /* */ } }
setTimeout(sweepAll, 5000).unref();
setInterval(sweepAll, 3600e3).unref();

function readRaw(req, limit) {
  // Fichier trop gros : on lit (et jette) le corps jusqu'à 3× la limite pour que le navigateur reçoive
  // proprement la réponse 413 ; au-delà, la connexion est coupée.
  const tooBig = () => Object.assign(new Error('Fichier trop volumineux (10 Mo maximum)'), { code: 413 });
  return new Promise((resolve, reject) => {
    const declared = +req.headers['content-length'] || 0;
    if (declared > limit * 3) return reject(tooBig());
    let size = 0; let chunks = declared > limit ? null : [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit * 3) { req.pause(); return reject(tooBig()); }
      if (!chunks) return;
      if (size > limit) chunks = null;
      else chunks.push(c);
    });
    req.on('end', () => (chunks ? resolve(Buffer.concat(chunks)) : reject(tooBig())));
    req.on('error', reject);
  });
}

/* --------------------------- Temps réel (SSE) --------------------------- */
const subscribers = new Map(); // id -> Set<res>
const listSubscribers = new Set(); // compte (liste des voyages)
function broadcast(t, originClient) {
  const payload = `event: trip\ndata: ${JSON.stringify({ trip: t, by: originClient || null })}\n\n`;
  for (const res of subscribers.get(t.id) || []) res.write(payload);
  // résumé pour la liste d'accueil des appareils connectés
  broadcastList('trip', { trip: listItem(t), by: originClient || null }, { tripId: t.id });
}
function listCounts(items) {
  const list = Array.isArray(items) ? items : [];
  let hotels = 0, flights = 0, trains = 0;
  for (const i of list) {
    if (!i || typeof i !== 'object') continue;
    if (i.type === 'hotel') hotels++;
    else if (i.type === 'flight') flights++;
    else if (i.type === 'transport' && i.mode === 'train') trains++;
  }
  return { hotels, flights, trains, activities: Math.max(0, list.length - hotels - flights - trains) };
}
function listItem(t) {
  const items = Array.isArray(t.items) ? t.items : [];
  return {
    id: t.id, name: t.name, destination: t.destination, start: t.start, end: t.end,
    cover: t.cover, version: t.version, updatedAt: t.updatedAt, createdAt: t.createdAt,
    archived: !!t.archived,
    itemCount: items.length,
    counts: listCounts(items),
  };
}
/** Mode comptes : uniquement aux membres du voyage (users : destinataires calculés avant une suppression). */
function broadcastList(event, data, { tripId = null, users = null } = {}) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of listSubscribers) {
    if (ACCOUNTS && !(users ? users.includes(res.voyageUser) : userSees(res.voyageUser, tripId))) continue;
    res.write(payload);
  }
}
/* Tickets d'un voyage IA pas encore enregistré : ils occupent une place jusqu'à l'enregistrement, l'annulation ou 24 h. */
const AI_TICKET_FILE = path.join(DATA_DIR, 'ai-tickets.json');
let aiTickets = new Map();
function loadAiTickets() {
  try {
    const raw = JSON.parse(fs.readFileSync(AI_TICKET_FILE, 'utf8'));
    aiTickets = new Map();
    const now = Date.now();
    for (const t of raw.tickets || []) {
      if (t && typeof t.id === 'string' && typeof t.user === 'string' && t.exp > now) aiTickets.set(t.id, { user: t.user, exp: t.exp });
    }
  } catch { aiTickets = new Map(); }
}
function saveAiTickets() {
  const tmp = AI_TICKET_FILE + `.${process.pid}.tmp`;
  const tickets = [...aiTickets.entries()].filter(([, t]) => t.exp > Date.now()).map(([id, t]) => ({ id, ...t }));
  fs.writeFileSync(tmp, JSON.stringify({ tickets }), { mode: 0o600 });
  fs.renameSync(tmp, AI_TICKET_FILE);
}
loadAiTickets();
const aiUserKey = (userId) => (ACCOUNTS ? String(userId || '') : 'password');
function sweepAiTickets() {
  const now = Date.now();
  let dirty = false;
  for (const [id, t] of aiTickets) if (!(t.exp > now)) { aiTickets.delete(id); dirty = true; }
  if (dirty) saveAiTickets();
}
function pendingAiTickets(userId) {
  sweepAiTickets();
  const key = aiUserKey(userId);
  let n = 0;
  for (const t of aiTickets.values()) if (t.user === key) n++;
  return n;
}
// Comptes dispensés du plafond de voyages IA et des freins de génération.
// L’adresse est celle du compte (e-mail vérifié), pas un nom saisi dans l’appli.
const UNLIMITED_AI_EMAILS = new Set(
  String(process.env.UNLIMITED_AI_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
);
function accountEmail(userId) {
  if (!ACCOUNTS || !userId) return '';
  const u = auth.store.getUser(userId);
  if (!u?.emailVerified) return '';
  return String(u.email || '').trim().toLowerCase();
}
function unlimitedAi(userId) {
  return UNLIMITED_AI_EMAILS.has(accountEmail(userId));
}
function aiLimitFor(userId) {
  return unlimitedAi(userId) ? 0 : AI_TRIP_LIMIT;
}
function aiOwnedCount(userId) {
  let n = 0;
  if (ACCOUNTS) {
    for (const { trip_id: id, role } of auth.store.tripsOf(userId)) if (role === 'owner' && load(id)?.ai) n++;
    return n;
  }
  try {
    for (const f of fs.readdirSync(TRIPS_DIR)) {
      if (f.endsWith('.json') && load(f.slice(0, -5))?.ai) n++;
    }
  } catch { /* */ }
  return n;
}
function aiUsage(userId) {
  const used = aiOwnedCount(userId) + pendingAiTickets(userId);
  const limit = aiLimitFor(userId);
  return { limit: limit || null, used, remaining: limit ? Math.max(0, limit - used) : null };
}
/** true si la réponse 403 est déjà envoyée. */
function denyAiTrip(res, userId) {
  const limit = aiLimitFor(userId);
  if (!limit) return false;
  const usage = aiUsage(userId);
  if (usage.used < limit) return false;
  json(res, 403, { error: aiLimitMessage(limit), code: 'ai_trip_limit', limit, used: usage.used });
  return true;
}
function issueAiTicket(userId) {
  if (!aiLimitFor(userId)) return null;
  const id = crypto.randomBytes(18).toString('base64url');
  aiTickets.set(id, { user: aiUserKey(userId), exp: Date.now() + AI_TICKET_TTL });
  saveAiTickets();
  return id;
}
function takeAiTicket(raw, userId) {
  if (!aiLimitFor(userId) || typeof raw !== 'string' || raw.length > 64) return false;
  sweepAiTickets();
  const t = aiTickets.get(raw);
  if (!t || t.user !== aiUserKey(userId)) return false;
  aiTickets.delete(raw);
  saveAiTickets();
  return true;
}
function cancelAiTicket(raw, userId) {
  if (typeof raw !== 'string' || raw.length > 64) return false;
  const t = aiTickets.get(raw);
  if (!t || t.user !== aiUserKey(userId)) return false;
  aiTickets.delete(raw);
  saveAiTickets();
  return true;
}
/** Pose le drapeau `ai` seulement avec un ticket de ce compte, ou le conserve s'il est déjà sur le voyage. */
function stampAi(t, existing, body, userId) {
  if (existing?.ai) t.ai = true;
  else if (!existing && takeAiTicket(body?.aiTicket, userId)) t.ai = true;
  return t;
}
function listAllTrips(userId = null) {
  const out = [];
  if (ACCOUNTS) {
    for (const { trip_id: id, role } of auth.store.tripsOf(userId)) { const t = load(id); if (t) out.push({ ...listItem(t), role }); }
    out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return out;
  }
  try {
    for (const f of fs.readdirSync(TRIPS_DIR)) {
      if (!f.endsWith('.json')) continue;
      const t = load(f.slice(0, -5));
      if (t) out.push(listItem(t));
    }
  } catch { /* */ }
  out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return out;
}
setInterval(() => {
  for (const set of subscribers.values()) for (const res of set) res.write(': ping\n\n');
  for (const res of listSubscribers) res.write(': ping\n\n');
}, 25000).unref();

/* ---------------------------- Limitation débit --------------------------- */
const buckets = new Map();
function allow(ip, cost = 1, cap = 120, perSec = 2) {
  const now = Date.now() / 1000;
  const b = buckets.get(ip) || { tokens: cap, t: now };
  b.tokens = Math.min(cap, b.tokens + (now - b.t) * perSec); b.t = now;
  buckets.set(ip, b);
  if (b.tokens < cost) return false;
  b.tokens -= cost; return true;
}
setInterval(() => buckets.clear(), 3600e3).unref();

/* ------------------------- Partage par code (/s/<code>) ------------------------- */
// SHARE_PUBLIC=0 : la lecture d'un partage exige aussi une session (sinon le code fait office de clé de lecture).
const SHARE_PUBLIC = process.env.SHARE_PUBLIC !== '0';
const shares = createShareStore({ dataDir: DATA_DIR });
shares.purge();
setInterval(() => shares.purge(), 3600e3).unref();
/** Lecture d'un partage avec limites anti-énumération : par IP (40/h) + plafond global d'échecs (400/h). */
function readShare(req, raw) {
  const ip = clientIp(req);
  if (!SHARE_PUBLIC && !auth.authorize(req).ok) return { status: 401, error: 'Connexion requise' };
  if (!allow('share:get:' + ip, 1, 40, 40 / 3600)) return { status: 429, error: 'Trop d’essais, réessayez dans un moment' };
  const code = normalizeCode(raw);
  const s = code && shares.get(code);
  if (!s) {
    if (!allow('share:miss', 1, 400, 400 / 3600) || !allow('share:miss:' + ip, 1, 10, 10 / 3600)) return { status: 429, error: 'Trop d’essais, réessayez dans un moment' };
    return { status: 404, error: 'Code inconnu ou expiré' };
  }
  return { status: 200, share: s };
}
const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const frDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? new Date(d + 'T12:00:00Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
/** Page publique /s/<code> : aperçu rendu côté serveur (aucun script), puis ouverture dans l'appli. */
function serveSharePage(req, res, raw) {
  const r = readShare(req, raw);
  const code = normalizeCode(raw);
  let body;
  if (r.status === 200) {
    const s = shareSummary(r.share.trip);
    const dates = [frDate(s.start), frDate(s.end)].filter(Boolean).join(' → ');
    const counts = [`${s.count} élément${s.count > 1 ? 's' : ''}`, s.hotels && `${s.hotels} hébergement${s.hotels > 1 ? 's' : ''}`, s.activities && `${s.activities} activité${s.activities > 1 ? 's' : ''}`, s.flights && `${s.flights} vol${s.flights > 1 ? 's' : ''}`, s.trains && `${s.trains} train${s.trains > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
    body = `<h1>${escHtml(s.name)}</h1>
  <p class="sub">${escHtml([s.destination, dates].filter(Boolean).join(' · '))}</p>
  <p>${escHtml(counts)}</p>
  <p class="url" style="font-size:28px;letter-spacing:.12em;font-weight:700">${escHtml(formatCode(code))}</p>
  <p><a class="btn" style="text-decoration:none" href="/?partage=${escHtml(code)}">Ajouter à mes voyages</a></p>
  <p class="tiny">Dans l’appli Voyage : « Rejoindre avec un code ». Lien valable jusqu’au ${escHtml(frDate(new Date(r.share.expiresAt).toISOString().slice(0, 10)))}.</p>`;
  } else {
    body = `<h1>Partage introuvable</h1><p class="sub">${escHtml(r.error)}</p><p><a href="/">Ouvrir Voyage</a></p>`;
  }
  res.writeHead(r.status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
  if (req.method === 'HEAD') return res.end();
  res.end(`<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex"><title>Voyage partagé · Voyage</title><link rel="stylesheet" href="/auth.css"></head>
<body><div class="card" style="max-width:480px">
  <div class="brand"><strong>Voyage</strong> · voyage partagé</div>
  ${body}
</div></body></html>`);
}
const aiRunning = new Set(); // générations IA en cours (une à la fois par session)
const aiDaily = { day: '', n: 0 }; // plafond quotidien (AI_DAILY_LIMIT) pour maîtriser le coût
const AI_MAX_BODY = 8 * 1024;
const importRunning = new Set(); // imports de réservation en cours (un à la fois par session)

/* -------------------------------- Utils --------------------------------- */
const json = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
function readBody(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    if (!/application\/json/.test(req.headers['content-type'] || '')) return reject(Object.assign(new Error('Content-Type JSON requis'), { code: 415 }));
    if (+req.headers['content-length'] > max) return reject(Object.assign(new Error('Requête trop volumineuse'), { code: 413 }));
    let size = 0; let chunks = [];
    req.on('data', (c) => {
      if (!chunks) return;
      size += c.length;
      if (size > max) { chunks = null; reject(Object.assign(new Error('Requête trop volumineuse'), { code: 413 })); }
      else chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks) return;
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(Object.assign(new Error('JSON invalide'), { code: 400 })); }
    });
    req.on('error', reject);
  });
}
// IP client : même logique que l'authentification (X-Forwarded-For lu seulement depuis un proxy de confiance, de droite à gauche)
const clientIp = (req) => auth.clientIp(req);

/* ------------------------------ Fichiers statiques ------------------------------ */
function servePage(res, name, code = 200) {
  const file = path.join(PAGES_DIR, name);
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end('Page introuvable'); }
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}
function serveLegal(req, res) {
  const html = legalDocumentHtml();
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  if (req.method !== 'HEAD') res.end(html); else res.end();
}

function serveStatic(req, res, pathname) {
  if (pathname === '/auth.css') {
    const file = path.join(PAGES_DIR, 'style.css');
    res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-cache' });
    return fs.createReadStream(file).pipe(res);
  }
  // mode comptes : l'écran de connexion (Google / Apple / e-mail) est intégré à l'application
  if (ACCOUNTS && (pathname === '/login' || pathname === '/setup')) { res.writeHead(302, { Location: '/' }); return res.end(); }
  if (pathname === '/login') return servePage(res, 'login.html');
  if (pathname === '/setup') return servePage(res, 'setup.html');
  if (pathname === '/connexion') return servePage(res, 'connexion.html');
  if (pathname === '/conditions') { res.writeHead(302, { Location: '/mentions#conditions', 'Cache-Control': 'no-store' }); return res.end(); }
  if (pathname === '/confidentialite') { res.writeHead(302, { Location: '/mentions#confidentialite', 'Cache-Control': 'no-store' }); return res.end(); }
  if (pathname === '/mentions') return serveLegal(req, res);
  if (pathname === '/ca.crt' && certs) {
    res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Disposition': 'attachment; filename="Voyage-Local-CA.crt"', 'Cache-Control': 'no-store' });
    if (req.method !== 'HEAD') res.write(certs.caCertPem);
    return res.end();
  }
  if (pathname === '/qr.svg') {
    const u = new URL(req.url, 'http://x');
    const target = u.searchParams.get('u') || '';
    // QR uniquement pour des URL http(s) vers ce serveur (pas d'ouvertures arbitraires)
    let ok = false;
    try {
      const t = new URL(target);
      const ips = new Set(['localhost', '127.0.0.1', ...lanAddresses()]);
      ok = /^https?:$/.test(t.protocol) && ips.has(t.hostname) && (t.port === String(PORT) || t.port === String(HTTPS_PORT) || (!t.port && ((t.protocol === 'http:' && PORT === 80) || (t.protocol === 'https:' && HTTPS_PORT === 443))));
    } catch { /* */ }
    if (!ok) return json(res, 400, { error: 'URL non autorisée pour le QR' });
    const svg = qrSvg(target);
    res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store' });
    if (req.method !== 'HEAD') res.write(svg);
    return res.end();
  }
  const sp = pathname.match(/^\/s\/([A-Za-z0-9-]{1,16})\/?$/);
  if (sp) return serveSharePage(req, res, sp[1]);
  // Ancien lien de partage /t/<id> : renvoie vers l'application (connexion par mot de passe requise)
  const share = pathname.match(/^\/t\/([A-Za-z0-9_-]{22,64})\/?$/);
  if (share) {
    if (!auth.configured()) { res.writeHead(302, { Location: '/setup' }); return res.end(); }
    res.writeHead(302, { Location: `/?trip=${share[1]}` }); return res.end();
  }
  return staticFiles.serve(req, res, pathname);
}

// Clé Google Maps : variable GOOGLE_MAPS_API_KEY, sinon fichier maps-key.txt à côté du dossier de données.
const MAPS_KEY_FILE = path.join(DATA_DIR, '..', 'maps-key.txt');
function mapsKey() {
  let k = (process.env.GOOGLE_MAPS_API_KEY || '').trim();
  if (!k) { try { k = fs.readFileSync(MAPS_KEY_FILE, 'utf8').trim(); } catch { k = ''; } }
  return /^[A-Za-z0-9_-]{4,200}$/.test(k) ? k : null;
}
// Jeton public Mapbox (pk. uniquement). Un jeton secret (sk.) n'est jamais renvoyé au navigateur.
function mapboxToken() {
  const k = String(process.env.MAPBOX_ACCESS_TOKEN || '').trim();
  return /^pk\.[A-Za-z0-9._-]{10,500}$/.test(k) ? k : null;
}

const places = createPlaces({ key: mapsKey, base: process.env.PLACES_BASE_URL });

/* -------------------------------- Routes API -------------------------------- */
async function api(req, res, pathname) {
  const ip = clientIp(req);
  if (pathname === '/api/health') return json(res, 200, { ok: true, https: !!httpsServer, secure: !!(req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https'), auth: auth.configured(), authMode: AUTH_MODE });

  // Partage par code : création (session requise), lecture (code = clé de lecture, limitée en débit)
  if (pathname === '/api/share' && req.method === 'POST') {
    const gate = auth.authorize(req);
    if (!gate.ok || gate.tripOnly || gate.setup) return json(res, 401, { error: 'Connexion requise' });
    const who = gate.session?.id ? 'share:s:' + crypto.createHash('sha256').update(String(gate.session.id)).digest('hex').slice(0, 32) : 'share:ip:' + ip;
    if (!allow(who, 1, 20, 20 / 3600) || !allow('share:post:' + ip, 1, 30, 30 / 3600)) return json(res, 429, { error: 'Trop de partages, réessayez plus tard' });
    const body = await readBody(req);
    let snap;
    try { snap = sanitizeForShare(body.trip, { prices: body.prices !== false, notes: body.notes !== false }); } catch { return json(res, 400, { error: 'Voyage invalide' }); }
    try {
      const s = shares.create(snap, { owner: who });
      return json(res, 201, { code: s.code, display: formatCode(s.code), path: '/s/' + s.code, expiresAt: s.expiresAt });
    } catch (e) { return json(res, e.code === 413 ? 413 : e.code === 507 ? 503 : 500, { error: e.message }); }
  }
  const shareGet = pathname.match(/^\/api\/share\/([A-Za-z0-9-]{1,16})$/);
  if (shareGet) {
    if (req.method !== 'GET') return json(res, 405, { error: 'Méthode non autorisée' });
    const r = readShare(req, shareGet[1]);
    if (r.status !== 200) return json(res, r.status, { error: r.error });
    const { share } = r;
    return json(res, 200, { code: share.code, display: formatCode(share.code), createdAt: share.createdAt, expiresAt: share.expiresAt, summary: shareSummary(share.trip), trip: share.trip });
  }

  if (pathname.startsWith('/api/auth/')) {
    return auth.route(req, res, pathname.slice('/api/auth'.length), { json, readBody });
  }

  if (pathname === '/api/lan' && req.method === 'GET') {
    // nom de machine + IP du réseau local : réservés au PC lui-même ou à un appareil connecté
    if (!auth.isLocalhost(req) && !auth.authorize(req).ok) return json(res, 401, { error: 'Connexion requise' });
    const ips = lanAddresses().filter((ip) => ip !== '127.0.0.1');
    return json(res, 200, {
      host: os.hostname(),
      httpPort: PORT,
      httpsPort: httpsServer ? HTTPS_PORT : null,
      ips,
      https: !!httpsServer,
      ca: httpsServer ? '/ca.crt' : null,
      urls: {
        localHttp: `http://localhost:${PORT}`,
        localHttps: httpsServer ? `https://localhost:${HTTPS_PORT}` : null,
        lanHttp: ips[0] ? `http://${ips[0]}:${PORT}` : null,
        lanHttps: httpsServer && ips[0] ? `https://${ips[0]}:${HTTPS_PORT}` : null,
      },
    });
  }

  // Clés de carte (navigateur) : servies uniquement après connexion, jamais intégrées au build.
  // key = Google Maps (référent) ; mapbox = jeton public Mapbox (pk.), ou null.
  if (pathname === '/api/config/maps' && req.method === 'GET') {
    const gate = auth.authorize(req);
    if (!gate.ok) return json(res, 401, { error: 'Connexion requise' });
    return json(res, 200, { key: mapsKey(), mapbox: mapboxToken() });
  }

  // Recherche de lieux Google Places (New), relayée : la clé reste sur le serveur. 503 => le client repasse sur Nominatim.
  // Photo d'un lieu (hôtels du parcours animé) : octets relayés, la clé ne quitte jamais le serveur
  if (pathname === '/api/places/photo') {
    if (req.method !== 'GET') return json(res, 405, { error: 'Méthode non autorisée' });
    const gate = auth.authorize(req);
    if (!gate.ok) return json(res, 401, { error: 'Connexion requise' });
    const who = gate.session?.id ? 'ph:s:' + crypto.createHash('sha256').update(String(gate.session.id)).digest('hex').slice(0, 32) : 'ph:ip:' + ip;
    if (!allow(who, 1, 60, 1)) return json(res, 429, { error: 'Trop de photos demandées, réessayez dans un instant' });
    if (!places.enabled()) return json(res, 503, { error: 'Recherche Google non configurée', code: 'places_disabled' });
    try {
      const q = parsePlacesQuery('photo', new URL(req.url, 'http://x').searchParams);
      const ph = await places.photo(q);
      res.writeHead(200, { 'Content-Type': ph.type, 'Content-Length': ph.buf.length, 'Cache-Control': 'private, max-age=86400, immutable', 'X-Content-Type-Options': 'nosniff' });
      return res.end(ph.buf);
    } catch (e) {
      if (e instanceof PlacesError) return json(res, e.status, { error: e.message, code: e.code });
      return json(res, 503, { error: 'Photo indisponible', code: 'places_unavailable' });
    }
  }

  const placesRoute = pathname.match(/^\/api\/places\/(autocomplete|details|search|hotels)$/);
  if (placesRoute) {
    if (req.method !== 'GET') return json(res, 405, { error: 'Méthode non autorisée' });
    const gate = auth.authorize(req);
    if (!gate.ok) return json(res, 401, { error: 'Connexion requise' });
    const who = gate.session?.id ? 'pl:s:' + crypto.createHash('sha256').update(String(gate.session.id)).digest('hex').slice(0, 32) : 'pl:ip:' + ip;
    const cost = placesRoute[1] === 'hotels' ? 3 : 1;
    if (!allow(who, cost, 60, 1) || !allow('pl:ip2:' + ip, cost, 120, 2)) return json(res, 429, { error: 'Trop de recherches, réessayez dans un instant' });
    if (!places.enabled()) return json(res, 503, { error: 'Recherche Google non configurée', code: 'places_disabled' });
    try {
      const kind = placesRoute[1];
      const q = parsePlacesQuery(kind, new URL(req.url, 'http://x').searchParams);
      const out = await places[kind](q);
      return json(res, 200, kind === 'details' ? { place: out, source: 'google' } : kind === 'hotels' ? { hotels: out, source: 'google' } : { results: out, source: 'google' });
    } catch (e) {
      if (e instanceof PlacesError) return json(res, e.status, { error: e.message, code: e.code });
      return json(res, 503, { error: 'Recherche Google indisponible', code: 'places_unavailable' });
    }
  }

  // Mode comptes : profil, export/suppression RGPD, membres et invitations (server/accounts/routes.js)
  if (ACCOUNTS && (pathname.startsWith('/api/account') || pathname.startsWith('/api/invites/') || /^\/api\/trips\/[^/]+\/(members|invites)(\/[^/]+)?$/.test(pathname))) {
    const gate = auth.authorize(req);
    if (!gate.ok) return json(res, 401, { error: 'Connexion requise' });
    if (!allow(ip, 2)) return json(res, 429, { error: 'Trop de requêtes, réessayez plus tard' });
    const handled = await accountRoutes.handle(req, res, pathname, gate, ip);
    if (handled !== false) return;
  }

  if (pathname.startsWith('/api/push/')) {
    const gate = auth.authorize(req);
    if (!gate.ok) return json(res, 401, { error: 'Connexion requise' });
    if (!allow(ip, 2)) return json(res, 429, { error: 'Trop de requêtes, réessayez plus tard' });
    return push.route(req, res, pathname.slice('/api/push'.length), { json, readBody, userId: ACCOUNTS ? gate.user.id : null });
  }

  // Génération de voyage par IA (« Organise-le pour moi ») : clé côté serveur uniquement
  if (pathname === '/api/ai/status' && req.method === 'GET') {
    const gate = auth.authorize(req);
    if (!gate.ok) return json(res, 401, { error: 'Connexion requise' });
    const cfg = aiConfig();
    return json(res, 200, { enabled: cfg.enabled, mock: cfg.mock, usage: aiUsage(gate.user?.id) });
  }
  if (pathname === '/api/ai/cancel' && req.method === 'POST') {
    const gate = auth.authorize(req);
    if (!gate.ok || gate.tripOnly) return json(res, 401, { error: 'Connexion requise' });
    const body = await readBody(req, 1024);
    cancelAiTicket(body.aiTicket, gate.user?.id);
    return json(res, 200, { ok: true, usage: aiUsage(gate.user?.id) });
  }
  if (pathname === '/api/ai/plan' && req.method === 'POST') {
    const gate = auth.authorize(req);
    if (!gate.ok || gate.tripOnly) return json(res, 401, { error: 'Connexion requise' });
    const cfg = aiConfig();
    if (!cfg.enabled) return json(res, 503, { error: AI_MSG.disabled, code: 'ai_disabled' });
    if (denyAiTrip(res, gate.user?.id)) return;
    // limites : par session (6 d'affilée, puis 1 toutes les 10 min), par IP, une à la fois, plafond quotidien.
    // Un compte illimité n’est pas freiné et ne consomme pas le plafond quotidien commun.
    const free = unlimitedAi(gate.user?.id);
    const who = gate.session?.id ? 'ai:s:' + crypto.createHash('sha256').update(String(gate.session.id)).digest('hex').slice(0, 32) : 'ai:ip:' + ip;
    if (aiRunning.has(who)) return json(res, 429, { error: AI_MSG.busy, code: 'ai_busy' });
    if (!free && (!allow(who, 1, 6, 1 / 600) || !allow('ai:ip2:' + ip, 1, 10, 1 / 360))) return json(res, 429, { error: AI_MSG.rate, code: 'ai_rate' });
    const day = new Date().toISOString().slice(0, 10);
    if (aiDaily.day !== day) Object.assign(aiDaily, { day, n: 0 });
    if (!free && !cfg.mock && aiDaily.n >= cfg.dailyLimit) return json(res, 429, { error: AI_MSG.quota, code: 'ai_quota' });
    const body = await readBody(req, AI_MAX_BODY);
    const input = validateRequest(body); // 400 si invalide
    aiRunning.add(who);
    if (!cfg.mock && !free) aiDaily.n++;
    try {
      const plan = await generatePlan(input, cfg);
      const aiTicket = issueAiTicket(gate.user?.id);
      return json(res, 200, { plan, mock: cfg.mock, ...(aiTicket ? { aiTicket } : {}), usage: aiUsage(gate.user?.id) });
    } catch (e) {
      if (e.code === 503) return json(res, 503, { error: AI_MSG.disabled, code: 'ai_disabled' });
      console.warn(`[ai] échec ${cfg.provider}/${cfg.model} : ${e.name === 'AbortError' ? 'délai dépassé' : (e.status ? 'HTTP ' + e.status : e.message)}`);
      return json(res, 502, { error: AI_MSG.failed, code: 'ai_failed' });
    } finally { aiRunning.delete(who); }
  }

  // Import d'une réservation reçue par e-mail (texte, HTML, PDF ou capture). Le contenu n'est jamais journalisé.
  if (pathname === '/api/import-booking' && req.method === 'POST') {
    const gate = auth.authorize(req);
    if (!gate.ok || gate.tripOnly) return json(res, 401, { error: 'Connexion requise' });
    const cfg = aiConfig();
    const who = gate.session?.id ? 'imp:s:' + crypto.createHash('sha256').update(String(gate.session.id)).digest('hex').slice(0, 32) : 'imp:ip:' + ip;
    if (importRunning.has(who)) return json(res, 429, { error: 'Une lecture est déjà en cours.', code: 'import_busy' });
    if (!allow(who, 1, 20, 1 / 60) || !allow('imp:ip2:' + ip, 1, 30, 1 / 60)) return json(res, 429, { error: 'Trop d’imports d’affilée : réessayez dans quelques minutes.', code: 'import_rate' });
    let input;
    try { input = validateImport(await readBody(req, IMPORT_LIMITS.body)); }
    catch (e) {
      if (e.code === 413) { res.setHeader('Connection', 'close'); return json(res, 413, { error: IMPORT_MESSAGES.tooBig }); }
      return json(res, e.code === 415 ? 415 : 400, { error: e.code === 400 ? e.message : 'Requête invalide' });
    }
    const day = new Date().toISOString().slice(0, 10);
    if (aiDaily.day !== day) Object.assign(aiDaily, { day, n: 0 });
    const needsAI = !cfg.mock && !/application\/ld\+json|itemscope/i.test(input.html);
    if (needsAI && cfg.enabled && aiDaily.n >= cfg.dailyLimit) return json(res, 429, { error: AI_MSG.quota, code: 'ai_quota' });
    importRunning.add(who);
    try {
      const r = await extractBookings(input, cfg);
      if (r.aiCalls) aiDaily.n++;
      return json(res, 200, { bookings: r.bookings, source: r.source, mock: r.source === 'mock' });
    } catch (e) {
      if (e.aiCalls) aiDaily.n++;
      if (e.code === 503) return json(res, 503, { error: AI_MSG.disabled, code: 'ai_disabled' });
      if (e.code === 415) return json(res, 415, { error: e.message, code: 'no_file_ai' });
      // journal : nature de l'erreur seulement (jamais le contenu de l'e-mail ni la clé)
      console.warn(`[import] échec ${cfg.provider}/${cfg.model} : ${e.name === 'AbortError' ? 'délai dépassé' : (e.status ? 'HTTP ' + e.status : 'réponse inexploitable')}`);
      return json(res, 502, { error: IMPORT_MESSAGES.failed, code: 'import_failed' });
    } finally { importRunning.delete(who); }
  }

  // Liste + flux compte (session complète uniquement)
  if (pathname === '/api/trips' && req.method === 'GET') {
    const gate = auth.authorize(req);
    if (!gate.ok || gate.tripOnly) return json(res, 401, { error: 'Connexion requise' });
    const userId = gate.user?.id;
    return json(res, 200, { trips: listAllTrips(userId), usage: aiUsage(userId) });
  }

  if (pathname === '/api/trips/events' && req.method === 'GET') {
    const gate = auth.authorize(req);
    if (!gate.ok || gate.tripOnly) return json(res, 401, { error: 'Connexion requise' });
    if (listSubscribers.size >= 100) return json(res, 503, { error: 'Trop de connexions' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 3000\nevent: list\ndata: ${JSON.stringify({ trips: listAllTrips(gate.user?.id), usage: aiUsage(gate.user?.id) })}\n\n`);
    res.voyageUser = gate.user?.id || null;
    listSubscribers.add(res);
    req.on('close', () => listSubscribers.delete(res));
    return;
  }

  if (pathname === '/api/trips' && req.method === 'POST') {
    const gate = auth.authorize(req);
    if (!gate.ok || gate.tripOnly) return json(res, 401, { error: 'Connexion requise' });
    if (!allow(ip, 10)) return json(res, 429, { error: 'Trop de requêtes, réessayez plus tard' });
    const body = await readBody(req);
    const wanted = body.trip?.id;
    // Migration / sync : conserver l'id client s'il est valide et libre ; sinon nouvel id
    let id = (typeof wanted === 'string' && TRIP_ID.test(wanted)) ? wanted : newId();
    if (TRIP_ID.test(wanted) && load(wanted)) {
      // Idempotent : déjà sur le serveur → renvoyer tel quel (pas de doublon).
      // Mode comptes : seulement pour un membre ; sinon nouvel identifiant (l'id d'un autre ne donne aucun accès).
      if (tripRole(gate, wanted)) return json(res, 200, { trip: load(wanted), existed: true });
      id = newId();
    }
    const cleaned = cleanTrip({ ...body.trip, id });
    const t = stampAi({ ...cleaned, id, version: 1, createdAt: Number(body.trip?.createdAt) || Date.now(), updatedAt: Date.now() }, null, body, gate.user?.id);
    save(t);
    if (ACCOUNTS) auth.store.setRole(id, gate.user.id, 'owner');
    broadcastList('trip', { trip: listItem(t) }, { tripId: id });
    return json(res, 201, { trip: t, existed: false });
  }

  // Upsert (migration avec écrasement contrôlé si version locale plus récente)
  const putM = pathname.match(/^\/api\/trips\/([^/]+)$/);
  if (putM && req.method === 'PUT') {
    const gate = auth.authorize(req);
    if (!gate.ok || gate.tripOnly) return json(res, 401, { error: 'Connexion requise' });
    if (!allow(ip, 10)) return json(res, 429, { error: 'Trop de requêtes, réessayez plus tard' });
    const id = putM[1];
    if (!TRIP_ID.test(id)) return json(res, 400, { error: 'Identifiant invalide' });
    const body = await readBody(req);
    const existing = load(id);
    if (existing) {
      const role = tripRole(gate, id);
      if (!role) return json(res, 404, { error: 'Voyage introuvable' });
      if (!canDo(role, 'editor')) return json(res, 403, { error: 'Accès en lecture seule' });
    }
    const cleaned = cleanTrip({ ...body.trip, id });
    if (existing && Number(body.trip?.version || 0) < Number(existing.version || 0) && !body.force) {
      return json(res, 409, { error: 'Version serveur plus récente', trip: existing });
    }
    const t = {
      ...cleaned,
      id,
      version: existing ? Math.max(existing.version || 1, Number(body.trip?.version) || 1) : (Number(body.trip?.version) || 1),
      createdAt: existing?.createdAt || Number(body.trip?.createdAt) || Date.now(),
      updatedAt: Date.now(),
    };
    if (existing) t.version = Math.max(t.version, (existing.version || 0) + (body.force ? 1 : 0));
    stampAi(t, existing, body, gate.user?.id);
    save(t);
    if (ACCOUNTS && !existing) auth.store.setRole(id, gate.user.id, 'owner');
    broadcast(t, null);
    return json(res, existing ? 200 : 201, { trip: t });
  }

  const fm = pathname.match(/^\/api\/trips\/([^/]+)\/files\/([^/]+)$/);
  if (fm) return fileRoute(req, res, fm[1], fm[2], ip);

  const m = pathname.match(/^\/api\/trips\/([^/]+)(\/ops|\/events)?$/);
  if (!m) return json(res, 404, { error: 'Introuvable' });
  const t = load(m[1]);
  if (!t) return json(res, 404, { error: 'Voyage introuvable' });
  const gate = auth.authorize(req, { tripId: t.id });
  if (!gate.ok) return json(res, 401, { error: 'Connexion requise' });
  if (gate.tripOnly && (!m[2] && req.method === 'DELETE')) return json(res, 403, { error: 'Accès limité à ce voyage (lecture/édition)' });
  // Mode comptes : un non-membre ne doit même pas savoir que le voyage existe (404)
  const role = tripRole(gate, t.id);
  if (!role) return json(res, 404, { error: 'Voyage introuvable' });

  if (!m[2] && req.method === 'DELETE') {
    if (!allow(ip, 5)) return json(res, 429, { error: 'Trop de requêtes, réessayez plus tard' });
    // Mode comptes : seul le propriétaire supprime pour tout le monde ; un autre membre quitte simplement le voyage
    if (ACCOUNTS && role !== 'owner') {
      auth.store.removeMember(t.id, gate.user.id);
      revokeAccess(t.id, gate.user.id);
      return json(res, 200, { ok: true, left: true });
    }
    deleteTripData(t, ACCOUNTS ? auth.store.usersOfTrip(t.id) : null, String(req.headers['x-voyage-device'] || '').slice(0, 64));
    return json(res, 200, { ok: true });
  }

  if (!m[2] && req.method === 'GET') return json(res, 200, { trip: t });

  if (m[2] === '/ops' && req.method === 'POST') {
    if (!canDo(role, 'editor')) return json(res, 403, { error: 'Accès en lecture seule' });
    if (!allow(ip)) return json(res, 429, { error: 'Trop de requêtes, réessayez plus tard' });
    const body = await readBody(req);
    if (!Array.isArray(body.ops) || body.ops.length > LIMITS.ops) return json(res, 400, { error: 'Opérations invalides' });
    const before = { name: t.name, start: t.start, end: t.end, items: structuredClone(t.items) };
    applyOps(t, body.ops);
    t.version += 1; t.updatedAt = Date.now();
    save(t);
    try { push.notifyChanges?.(t.id, describeChanges(before, t), typeof body.device === 'string' ? body.device.slice(0, 64) : ''); } catch { /* alerte facultative */ }
    if (body.ops.some((o) => o && /^(deleteItem|removeAttachment|upsertItem|patchItem)$/.test(o.op))) scheduleGc(t.id);
    broadcast(t, typeof body.clientId === 'string' ? body.clientId.slice(0, 64) : null);
    return json(res, 200, { trip: t });
  }

  if (m[2] === '/events' && req.method === 'GET') {
    const set = subscribers.get(t.id) || new Set();
    if (set.size >= 200) return json(res, 503, { error: 'Trop de connexions' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 3000\nevent: trip\ndata: ${JSON.stringify({ trip: t })}\n\n`);
    res.voyageUser = gate.user?.id || null;
    set.add(res); subscribers.set(t.id, set);
    req.on('close', () => { set.delete(res); if (!set.size) subscribers.delete(t.id); });
    return;
  }
  return json(res, 405, { error: 'Méthode non autorisée' });
}

/** Supprime un voyage (fichier, pièces jointes, abonnés temps réel, appartenances). users : membres à prévenir (mode comptes). */
function deleteTripData(t, users = null, originDevice = '') {
  try { fs.unlinkSync(path.join(TRIPS_DIR, t.id + '.json')); } catch { /* */ }
  push.notifyDeleted?.(t.id, t.name, originDevice);
  cache.delete(t.id);
  fs.rmSync(tripFilesDir(t.id), { recursive: true, force: true });
  for (const r of subscribers.get(t.id) || []) { r.write(`event: deleted\ndata: {}\n\n`); r.end(); }
  subscribers.delete(t.id);
  if (ACCOUNTS) auth.store.forgetTrip(t.id);
  broadcastList('deleted', { id: t.id }, { users: users || [] });
}
/** Accès retiré (membre exclu, rôle abaissé, compte supprimé) : coupe ses flux temps réel et retire le voyage de sa liste. */
function revokeAccess(tripId, userId) {
  const role = ACCOUNTS ? auth.store.roleOf(userId, tripId) : 'owner';
  if (!role) {
    for (const r of [...(subscribers.get(tripId) || [])]) if (r.voyageUser === userId) { r.write(`event: deleted\ndata: {}\n\n`); r.end(); subscribers.get(tripId)?.delete(r); }
    broadcastList('deleted', { id: tripId }, { users: [userId] });
  }
}
const accountRoutes = ACCOUNTS ? accountsMod.createAccountRoutes({
  accounts: auth, loadTrip: load, json, readBody,
  publicUrl: (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/+$/, ''),
  allow: (key, cost, cap, perSec) => allow(key, cost, cap, perSec),
  tripFiles: (id) => listFiles(id).map((f) => ({ id: f.id, size: f.size })),
  deleteTrip: (id, users) => { const t = load(id); if (t) deleteTripData(t, users); },
  onRevoked: revokeAccess,
  onAccountDeleted: (userId) => push.forgetUser?.(userId),
  onGranted: (tripId, userId) => { const t = load(tripId); if (t) broadcastList('trip', { trip: { ...listItem(t), role: auth.store.roleOf(userId, tripId) } }, { users: [userId] }); },
}) : null;

async function fileRoute(req, res, tripId, fileId, ip) {
  const t = load(tripId);
  if (!t || !FILE_ID.test(fileId)) return json(res, 404, { error: 'Fichier introuvable' });
  const gate = auth.authorize(req, { tripId: t.id });
  if (!gate.ok) return json(res, 401, { error: 'Connexion requise' });
  const role = tripRole(gate, t.id);
  if (!role) return json(res, 404, { error: 'Fichier introuvable' });
  if (req.method === 'PUT' && !canDo(role, 'editor')) return json(res, 403, { error: 'Accès en lecture seule' });
  if (req.method === 'GET' || req.method === 'HEAD') {
    const f = findFile(t.id, fileId);
    if (!f) return json(res, 404, { error: 'Fichier introuvable' });
    const st = fs.statSync(f.file);
    res.writeHead(200, {
      'Content-Type': f.mime, 'Content-Length': st.size, 'Content-Disposition': 'inline',
      'Cache-Control': 'private, max-age=31536000, immutable', 'Cross-Origin-Resource-Policy': 'same-origin',
      ...(f.mime.startsWith('image/') ? { 'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'" } : {}),
    });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(f.file).pipe(res);
  }
  if (req.method === 'PUT') {
    if (!allow(ip, 5)) return json(res, 429, { error: 'Trop d’envois, réessayez plus tard' });
    if (findFile(t.id, fileId)) { await readRaw(req, LIMITS.fileSize).catch(() => {}); return json(res, 409, { error: 'Ce fichier existe déjà' }); }
    const buf = await readRaw(req, LIMITS.fileSize);
    if (!buf.length) return json(res, 400, { error: 'Fichier vide' });
    const mime = sniffType(buf.subarray(0, 16));
    if (!mime) return json(res, 415, { error: 'Type de fichier non autorisé (PDF, JPEG, PNG, WebP ou HEIC)' });
    const files = listFiles(t.id);
    if (files.length >= TRIP_QUOTA.files || files.reduce((a, f) => a + f.size, 0) + buf.length > TRIP_QUOTA.bytes)
      return json(res, 507, { error: 'Espace de stockage du voyage plein' });
    fs.mkdirSync(tripFilesDir(t.id), { recursive: true });
    const file = path.join(tripFilesDir(t.id), fileId + EXT[mime]);
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, file);
    scheduleGc(t.id); // sera supprimé s'il n'est jamais rattaché à un élément
    return json(res, 201, { id: fileId, mime, size: buf.length });
  }
  return json(res, 405, { error: 'Méthode non autorisée' });
}

// rappels Web Push (désactivables avec PUSH=off)
const push = process.env.PUSH === 'off' ? { route: (req, res, sub, { json }) => json(res, 404, { error: 'Push désactivé' }) } : createPush({ dataDir: DATA_DIR, tripName: (id) => load(id)?.name || '', canFollow: ACCOUNTS ? (userId, tripId) => !!auth.store.roleOf(userId, tripId) : null });

function wantsHtml(req) {
  const a = String(req.headers.accept || '');
  return a.includes('text/html') || req.method === 'GET' && !a.includes('application/json');
}

/* ------------------------------ App native (Capacitor) ------------------------------ */
// NATIVE_APP=1 : autorise les origines de l'app mobile (CORS) + authentification par jeton Bearer.
// Désactivé par défaut → comportement web strictement inchangé.
const NATIVE_APP = process.env.NATIVE_APP === '1';
const CORS_ORIGINS = new Set([
  'capacitor://localhost', // iOS
  'https://localhost',     // Android (androidScheme https)
  'http://localhost',      // Android (ancien schéma)
  ...String(process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
]);
/** true si la requête est un pré-vol CORS déjà traité. Pas de cookies cross-origin (pas d'Allow-Credentials) : uniquement le jeton. */
function cors(req, res) {
  if (!NATIVE_APP) return false;
  const origin = req.headers.origin;
  if (!origin || !CORS_ORIGINS.has(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Type, Content-Length');
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Voyage-Device, X-Voyage-Client',
      'Access-Control-Max-Age': '600',
    });
    res.end();
    return true;
  }
  return false;
}

function handle(req, res) {
  if (cors(req, res)) return;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  if (req.socket.encrypted) res.setHeader('X-Voyage-Secure', '1');
  if (isHttpsRequest(req, process.env.TRUST_PROXY)) res.setHeader('Strict-Transport-Security', HSTS_VALUE);
  const url = new URL(req.url, 'http://x');
  const { pathname } = url;
  return (async () => {
    try {
      // Auth gate (exceptions minimales via publicPath)
      if (!auth.publicPath(pathname)) {
        // /t/ géré dans serveStatic (cookie trip ou login)
        const share = pathname.match(/^\/t\/([A-Za-z0-9_-]{22,64})\/?$/);
        if (!share) {
          const tripQ = url.searchParams.get('trip');
          const tripId = tripQ && /^[A-Za-z0-9_-]{22,64}$/.test(tripQ) ? tripQ : null;
          const gate = auth.authorize(req, { tripId });
          if (!gate.ok) {
            if (pathname.startsWith('/api/')) {
              return json(res, gate.setup ? 403 : 401, {
                error: gate.setup
                  ? 'Configurez un mot de passe depuis le PC (http://localhost:8787/setup)'
                  : 'Connexion requise',
                setupRequired: !!gate.setup,
              });
            }
            if (req.method === 'GET' || req.method === 'HEAD') {
              if (gate.setup) {
                res.writeHead(302, { Location: '/setup' }); return res.end();
              }
              const next = encodeURIComponent(pathname + (url.search || ''));
              res.writeHead(302, { Location: `/login?next=${next}` }); return res.end();
            }
            return json(res, 401, { error: 'Connexion requise' });
          }
          // Setup encore requis : forcer la page setup pour la SPA
          if (gate.setup && wantsHtml(req) && pathname !== '/setup' && (pathname === '/' || pathname === '/index.html')) {
            res.writeHead(302, { Location: '/setup' }); return res.end();
          }
        }
      }
      if (pathname.startsWith('/api/')) await api(req, res, pathname);
      else if (pathname === '/partage-reservation' && req.method === 'POST') {
        // share_target de la PWA reçu sans service worker actif : le contenu n'est pas lu, on ouvre l'écran d'import
        req.resume();
        res.writeHead(303, { Location: '/?import=partage', 'Cache-Control': 'no-store' }); res.end();
      }
      else if (req.method === 'GET' || req.method === 'HEAD') await serveStatic(req, res, pathname);
      else json(res, 405, { error: 'Méthode non autorisée' });
    } catch (e) {
      if (e.code === 413) { res.setHeader('Connection', 'close'); res.on('finish', () => req.destroy()); }
      if (!res.headersSent) json(res, e.code >= 400 && e.code < 500 ? e.code : 400, { error: e.message || 'Erreur' });
    }
  })();
}

const server = http.createServer(handle);
server.requestTimeout = 180000;

if (LOCAL_HTTPS) {
  try {
    certs = ensureCerts(DATA_DIR);
    httpsServer = https.createServer({ key: certs.key, cert: certs.cert }, handle);
    httpsServer.requestTimeout = 180000;
  } catch (e) {
    console.warn('HTTPS local indisponible :', e.message);
    certs = null; httpsServer = null;
  }
}

function openBrowser(url) {
  if (process.env.NO_OPEN === '1') return;
  import('node:child_process').then(({ exec }) => {
    const cmd = process.platform === 'win32' ? `cmd /c start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
    exec(cmd, () => {});
  }).catch(() => {});
}

function shutdown() {
  server.close();
  httpsServer?.close();
  setTimeout(() => process.exit(0), 500).unref();
}
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, shutdown);

server.listen(PORT, HOST, () => {
  // précompression des fichiers de l'application en arrière-plan (premières visites déjà rapides)
  setTimeout(() => { staticFiles.warm().catch(() => {}); }, 1500).unref?.();
  const ips = lanAddresses().filter((ip) => ip !== '127.0.0.1');
  const localHttp = `http://localhost:${PORT}`;
  const localHttps = httpsServer ? `https://localhost:${HTTPS_PORT}` : null;
  const lanHttp = ips[0] ? `http://${ips[0]}:${PORT}` : null;
  const lanHttps = httpsServer && ips[0] ? `https://${ips[0]}:${HTTPS_PORT}` : null;
  console.log('');
  console.log(printLanBox({ localHttp, localHttps, lanHttp, lanHttps }));
  console.log(`  Données : ${DATA_DIR}`);
  if (httpsServer) console.log(`  Certificat CA : ${certs.caCertPath}`);
  console.log('');
  if (lanHttps) {
    console.log('QR (HTTPS — à scanner avec le téléphone) :');
    console.log(qrAscii(lanHttps + '/'));
    console.log('');
  } else if (lanHttp) {
    console.log('QR (HTTP — fonctionnalités limitées sur téléphone) :');
    console.log(qrAscii(lanHttp + '/'));
    console.log('');
  }
  openBrowser(auth.needsSetup() ? `${localHttp}/setup` : localHttp);
  if (ACCOUNTS) {
    const on = ['google', 'apple', 'email'].filter((k) => auth.providers?.[k]?.enabled);
    if (auth.providers?.password?.enabled) on.push('compte');
    const label = on.length ? on.join(' / ') : 'aucun fournisseur actif';
    console.log(`  Mode comptes (AUTH_MODE=accounts) : connexion ${label} (data/accounts.db).`);
  }
  else if (auth.needsSetup()) console.log('  Première utilisation : choisissez un mot de passe sur le PC.');
  else console.log('  Accès protégé par mot de passe (data/auth.json).');
});

if (httpsServer) {
  httpsServer.listen(HTTPS_PORT, HOST, () => {
    console.log(`  HTTPS : https://localhost:${HTTPS_PORT}`);
  });
  httpsServer.on('error', (e) => {
    console.warn(`Impossible d’écouter le port HTTPS ${HTTPS_PORT} : ${e.message}`);
    httpsServer = null;
  });
}
