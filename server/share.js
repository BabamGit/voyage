// Partage d'un voyage par code (« K7P-4QX ») ou lien (/s/K7P4QX) : instantané en lecture seule, expirant.
// L'instantané est une COPIE nettoyée : pas de documents joints, pas de numéros de confirmation, pas d'état
// « réservé », pas d'identifiants internes ; prix et notes seulement si la personne qui partage le choisit.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cleanTrip } from '../shared/ops.js';

// 31 caractères sans ambiguïté (pas de 0/O, 1/I/L) → 31^6 ≈ 887 millions de codes
export const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LEN = 6;
const CODE_RE = new RegExp(`^[${ALPHABET}]{${CODE_LEN}}$`);
export const SHARE_TTL_MS = 30 * 864e5;
export const SHARE_MAX_BYTES = 400 * 1024; // instantané stocké
export const SHARE_MAX_COUNT = 2000; // partages actifs sur le serveur

/** Saisie utilisateur → code canonique (« k7p 4qx », « K7P-4QX » → « K7P4QX ») ; null si invalide. */
export function normalizeCode(input) {
  const c = String(input ?? '').toUpperCase().replace(/[\s\-_.]/g, '');
  return CODE_RE.test(c) ? c : null;
}
export const formatCode = (c) => `${c.slice(0, 3)}-${c.slice(3)}`;

export function newCode(rand = crypto.randomBytes) {
  // tirage sans biais : on rejette les octets ≥ 248 (8 × 31)
  let out = '';
  while (out.length < CODE_LEN) {
    for (const b of rand(16)) { if (b < 248 && out.length < CODE_LEN) out += ALPHABET[b % 31]; }
  }
  return out;
}

/** Copie partageable d'un voyage (fonction pure). */
export function sanitizeForShare(trip, { prices = true, notes = true } = {}) {
  const t = cleanTrip(trip); // champs connus uniquement, bornés (rejette le reste : id, pending, shared…)
  const strip = (x) => {
    const o = { ...x, booked: false, bookedRef: '' };
    if (!prices) { o.price = ''; o.priceEstimated = false; }
    if (!notes) o.notes = '';
    return o;
  };
  return {
    name: t.name, destination: t.destination, start: t.start, end: t.end, cover: t.cover,
    travelers: t.travelers, parts: t.parts,
    items: t.items.map((it) => ({ ...strip(it), attachments: [], options: (it.options || []).map(strip) })),
  };
}

export function createShareStore({ dataDir, now = () => Date.now(), ttlMs = SHARE_TTL_MS } = {}) {
  const dir = path.join(dataDir, 'shares');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = (code) => path.join(dir, code + '.json');

  function count() { try { return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).length; } catch { return 0; } }

  function purge() {
    let removed = 0;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) { if (f.endsWith('.tmp')) fs.rmSync(path.join(dir, f), { force: true }); continue; }
      try {
        const s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        if (!(s.expiresAt > now())) { fs.rmSync(path.join(dir, f), { force: true }); removed++; }
      } catch { fs.rmSync(path.join(dir, f), { force: true }); removed++; }
    }
    return removed;
  }

  /** Enregistre un instantané → { code, expiresAt }. Erreurs avec .code HTTP (413 trop gros, 507 plein). */
  function create(snapshot, { owner = '' } = {}) {
    const body = { v: 1, createdAt: now(), expiresAt: now() + ttlMs, owner, trip: snapshot };
    const data = JSON.stringify(body);
    if (Buffer.byteLength(data) > SHARE_MAX_BYTES) throw Object.assign(new Error('Voyage trop volumineux pour être partagé'), { code: 413 });
    if (count() >= SHARE_MAX_COUNT && (purge(), count() >= SHARE_MAX_COUNT)) throw Object.assign(new Error('Trop de partages actifs sur ce serveur'), { code: 507 });
    for (let i = 0; i < 20; i++) {
      const code = newCode();
      try {
        const tmp = `${file(code)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        fs.writeFileSync(tmp, data, { mode: 0o600 });
        fs.linkSync(tmp, file(code)); // échoue si le code existe déjà (pas d'écrasement)
        fs.rmSync(tmp, { force: true });
        return { code, createdAt: body.createdAt, expiresAt: body.expiresAt };
      } catch (e) {
        fs.readdirSync(dir).filter((f) => f.startsWith(code + '.json.')).forEach((f) => fs.rmSync(path.join(dir, f), { force: true }));
        if (e.code !== 'EEXIST') throw e;
      }
    }
    throw Object.assign(new Error('Impossible de créer un code'), { code: 500 });
  }

  /** Instantané pour un code (canonique) ; null si inconnu ou expiré (supprimé au passage). */
  function get(code) {
    if (!CODE_RE.test(code || '')) return null;
    let s;
    try { s = JSON.parse(fs.readFileSync(file(code), 'utf8')); } catch { return null; }
    if (!(s.expiresAt > now())) { fs.rmSync(file(code), { force: true }); return null; }
    return { code, createdAt: s.createdAt, expiresAt: s.expiresAt, trip: s.trip };
  }

  return { create, get, purge, count, dir };
}

/** Résumé pour l'aperçu (page /s/<code>, écran « Rejoindre ») ; aucune donnée sensible. */
export function shareSummary(trip) {
  const items = trip.items || [];
  const by = (t) => items.filter((i) => i.type === t).length;
  return { name: trip.name, destination: trip.destination?.label || '', start: trip.start, end: trip.end, count: items.length, hotels: by('hotel'), activities: by('activity'), flights: by('flight'), trains: items.filter((i) => i.type === 'transport' && i.mode === 'train').length };
}
