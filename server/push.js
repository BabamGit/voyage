// Web Push (RFC 8030 / 8291 / 8292) sans dépendance : rappels de vol reçus même application fermée.
// - clés VAPID générées au premier démarrage (DATA_DIR/vapid.json) ou fournies par l'environnement
// - chaque appareil envoie sa liste de rappels (heure absolue déjà calculée dans SON fuseau horaire)
// - un minuteur envoie la notification chiffrée au service de push du navigateur (Google, Mozilla, Apple…)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(String(s), 'base64url');

/* ------------------------------- Chiffrement ------------------------------- */
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
// HKDF (RFC 5869) limité à un bloc de sortie, suffisant ici (≤ 32 octets)
const hkdf = (salt, ikm, info, len) => hmac(hmac(salt, ikm), Buffer.concat([info, Buffer.from([1])])).subarray(0, len);

/**
 * Chiffre un message pour un abonnement push (RFC 8291, « aes128gcm », un seul enregistrement).
 * opts.salt / opts.asPrivate : uniquement pour les vecteurs de test.
 */
export function encrypt(payload, p256dh, auth, opts = {}) {
  const uaPublic = unb64u(p256dh);
  const authSecret = unb64u(auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('clé p256dh invalide');
  if (authSecret.length < 16) throw new Error('secret auth invalide');
  const ecdh = crypto.createECDH('prime256v1');
  if (opts.asPrivate) ecdh.setPrivateKey(unb64u(opts.asPrivate)); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const ikm = hkdf(authSecret, shared, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const salt = opts.salt ? unb64u(opts.salt) : crypto.randomBytes(16);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const plain = Buffer.concat([Buffer.from(payload), Buffer.from([2])]); // 0x02 : dernier enregistrement
  const rs = 4096;
  if (plain.length + 16 > rs) throw new Error('message trop long');
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0); header.writeUInt32BE(rs, 16); header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, body]);
}

/* ---------------------------------- VAPID ---------------------------------- */
export function loadVapid(dataDir) {
  const env = process.env;
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) return vapidFromRaw(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  const file = path.join(dataDir, 'vapid.json');
  try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return vapidFromRaw(v.publicKey, v.privateKey); } catch { /* première fois */ }
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const v = { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(v), { mode: 0o600 });
  return vapidFromRaw(v.publicKey, v.privateKey);
}
function vapidFromRaw(pub, priv) {
  const p = unb64u(pub);
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: b64u(unb64u(priv)), x: b64u(p.subarray(1, 33)), y: b64u(p.subarray(33, 65)) } });
  return { publicKey: b64u(p), key };
}
export function vapidAuth(vapid, endpoint, subject, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const enc = (o) => b64u(JSON.stringify(o));
  const data = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
  const sig = crypto.sign('sha256', Buffer.from(data), { key: vapid.key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${data}.${b64u(sig)}, k=${vapid.publicKey}`;
}

/* ------------------------- Services de push autorisés ------------------------- */
// Le serveur n'envoie qu'aux services de push des navigateurs (pas de requête vers une URL arbitraire).
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /^updates\.push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/, /\.push\.apple\.com$/];
export function endpointAllowed(endpoint) {
  let u; try { u = new URL(endpoint); } catch { return false; }
  const extra = (process.env.PUSH_ALLOW_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (extra.includes(u.origin)) return true; // tests locaux uniquement
  return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((r) => r.test(u.hostname));
}

/* --------------------------- Rappels par appareil --------------------------- */
const DEVICE_ID = /^[A-Za-z0-9_-]{22,64}$/;
const MAX_REMINDERS = 60;
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

const TRIP_ID = /^[A-Za-z0-9_-]{22,64}$/;

export function createPush({ dataDir, subject = process.env.VAPID_SUBJECT || 'mailto:voyage@example.com', fetchImpl = globalThis.fetch, log = console.log, tripName = () => 'Voyage', canFollow = null }) {
  // canFollow(userId, tripId) : mode comptes (AUTH_MODE=accounts) — un appareil ne suit que les voyages dont son utilisateur est membre
  const mayFollow = (d, tripId) => !canFollow || (!!d.user && canFollow(d.user, tripId));
  const vapid = loadVapid(dataDir);
  const file = path.join(dataDir, 'push.json');
  let db = { devices: {} };
  try { db = JSON.parse(fs.readFileSync(file, 'utf8')); if (!db.devices) db = { devices: {} }; } catch { /* vide */ }
  const persist = () => {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db)); fs.renameSync(tmp, file);
  };

  function cleanSubscription(s) {
    if (!s || typeof s.endpoint !== 'string' || s.endpoint.length > 1024 || !endpointAllowed(s.endpoint)) return null;
    const p256dh = str(s.keys?.p256dh, 200), auth = str(s.keys?.auth, 100);
    try { if (unb64u(p256dh).length !== 65 || unb64u(auth).length < 16) return null; } catch { return null; }
    return { endpoint: s.endpoint, keys: { p256dh, auth } };
  }
  function cleanReminders(list, now = Date.now()) {
    if (!Array.isArray(list)) return [];
    return list.slice(0, MAX_REMINDERS).map((r) => ({
      id: str(r?.id, 80), at: +r?.at, until: +r?.until || +r?.at + 3600e3,
      title: str(r?.title, 120), body: str(r?.body, 400), url: str(r?.url, 200), tag: str(r?.tag, 80), key: str(r?.key, 80), hasPass: !!r?.hasPass,
    })).filter((r) => r.id && r.title && Number.isFinite(r.at) && r.at > now - 864e5 && r.at < now + 400 * 864e5 && r.url.startsWith('./#/'));
  }

  // PUT /api/push/devices/:id  { subscription, reminders }  — DELETE pour se désabonner
  async function route(req, res, sub, { json, readBody, userId = null }) {
    if (sub === '/key' && req.method === 'GET') return json(res, 200, { key: vapid.publicKey });
    const m = sub.match(/^\/devices\/([^/]+)$/);
    if (!m || !DEVICE_ID.test(m[1])) return json(res, 404, { error: 'Introuvable' });
    const id = m[1];
    // mode comptes : un appareil appartient à l'utilisateur qui l'a enregistré
    if (canFollow && db.devices[id]?.user && db.devices[id].user !== userId) return json(res, 404, { error: 'Introuvable' });
    if (req.method === 'DELETE') { delete db.devices[id]; persist(); return json(res, 200, { ok: true }); }
    if (req.method !== 'PUT') return json(res, 405, { error: 'Méthode non autorisée' });
    const body = await readBody(req);
    const subscription = cleanSubscription(body.subscription);
    if (!subscription) return json(res, 400, { error: 'Abonnement push invalide ou service non reconnu' });
    // un même abonnement ne doit appartenir qu'à un appareil
    for (const [k, d] of Object.entries(db.devices)) if (k !== id && d.sub.endpoint === subscription.endpoint) delete db.devices[k];
    if (!db.devices[id] && Object.keys(db.devices).length >= 5000) return json(res, 503, { error: 'Capacité atteinte' });
    const prev = db.devices[id];
    const reminders = cleanReminders(body.reminders);
    // conserve la trace des envois déjà faits (pas de doublon après une mise à jour)
    const sent = {};
    for (const r of reminders) { const k = `${r.id}@${r.at}`; if (prev?.sent?.[k]) sent[k] = prev.sent[k]; }
    // voyages partagés suivis (alertes de modification) et préférences
    const follow = Array.isArray(body.follow) ? [...new Set(body.follow.filter((t) => typeof t === 'string' && TRIP_ID.test(t) && (!canFollow || canFollow(userId, t))))].slice(0, 100) : [];
    const prefs = { changes: body.prefs?.changes !== false };
    db.devices[id] = { sub: subscription, reminders, sent, follow, prefs, updatedAt: Date.now(), ...(canFollow ? { user: userId } : {}) };
    persist();
    return json(res, 200, { ok: true, scheduled: reminders.filter((r) => !sent[`${r.id}@${r.at}`]).length, following: follow.length });
  }

  async function send(subscription, payload, ttl, urgency = 'high') {
    const body = encrypt(JSON.stringify(payload), subscription.keys.p256dh, subscription.keys.auth);
    const r = await fetchImpl(subscription.endpoint, {
      method: 'POST', body,
      headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: urgency,
        Topic: crypto.createHash('sha256').update(payload.tag || 'voyage').digest('base64url').slice(0, 32),
        Authorization: vapidAuth(vapid, subscription.endpoint, subject) },
      signal: AbortSignal.timeout(15000),
    });
    return r.status;
  }

  let running = false;
  async function tick(now = Date.now()) {
    if (running) return; running = true;
    let dirty = false;
    try {
      for (const [id, d] of Object.entries(db.devices)) {
        // rappels terminés : nettoyage
        const keep = d.reminders.filter((r) => r.until > now - 864e5);
        if (keep.length !== d.reminders.length) { d.reminders = keep; dirty = true; }
        for (const r of d.reminders) {
          const k = `${r.id}@${r.at}`;
          if (d.sent[k] === true || r.at > now || now >= r.until) continue; // pas encore, ou trop tard (départ passé)
          const tries = typeof d.sent[k] === 'number' ? d.sent[k] : 0;
          let status = 0;
          try { status = await send(d.sub, { title: r.title, body: r.body, url: r.url, tag: r.tag, key: r.key, id: r.id, hasPass: r.hasPass }, Math.max(60, Math.round((r.until - now) / 1000))); } catch (e) { status = 0; }
          if (status === 404 || status === 410) { delete db.devices[id]; dirty = true; log(`push : abonnement expiré (${status}), appareil retiré`); break; }
          d.sent[k] = status >= 200 && status < 300 ? true : tries + 1 >= 5 ? true : tries + 1;
          if (status < 200 || status >= 300) log(`push : échec ${status || 'réseau'} (essai ${tries + 1}/5)`);
          dirty = true;
        }
        if (Object.keys(db.devices).length === 0) break;
      }
      // appareils inactifs depuis 1 an
      for (const [id, d] of Object.entries(db.devices)) if (now - d.updatedAt > 365 * 864e5) { delete db.devices[id]; dirty = true; }
      if (dirty) persist();
    } finally { running = false; }
  }
  /* ------------- Alertes de modification des voyages partagés ------------- */
  // Les changements sont regroupés (45 s sans nouvelle modification, 3 min au plus) puis envoyés
  // à chaque appareil qui suit le voyage, sans ses propres modifications.
  const batches = new Map();
  const QUIET = +process.env.PUSH_BATCH_MS || 45000;
  function notifyChanges(tripId, changes, origin) {
    if (!changes.length) return;
    const b = batches.get(tripId) || { list: [], first: Date.now(), timer: null };
    for (const c of changes) b.list.push({ ...c, origin: typeof origin === 'string' ? origin : '' });
    clearTimeout(b.timer);
    const wait = Math.max(0, Math.min(QUIET, b.first + QUIET * 4 - Date.now()));
    b.timer = setTimeout(() => flushChanges(tripId).catch(() => {}), wait);
    b.timer.unref?.();
    batches.set(tripId, b);
  }
  async function flushChanges(tripId) {
    const b = batches.get(tripId);
    batches.delete(tripId);
    if (!b) return;
    const name = tripName(tripId);
    if (!name) return; // voyage supprimé entre-temps
    let dirty = false;
    for (const [id, d] of Object.entries(db.devices)) {
      if (!d.follow?.includes(tripId) || d.prefs?.changes === false || !mayFollow(d, tripId)) continue;
      const seen = new Set();
      const mine = b.list.filter((c) => c.origin !== id && !seen.has(c.text) && seen.add(c.text));
      if (!mine.length) continue;
      mine.sort((x, y) => y.important - x.important);
      const flightTime = mine.some((c) => c.important && /départ|→/.test(c.text) && /^Vol/.test(c.text));
      const n = mine.length;
      const payload = {
        title: flightTime ? `⚠️ ${name} · horaire de vol modifié` : `✏️ ${name}${n > 1 ? ` · ${n} modifications` : ''}`,
        body: mine.slice(0, 3).map((c) => c.text).join('\n') + (n > 3 ? `\n+ ${n - 3} autre${n - 3 > 1 ? 's' : ''} modification${n - 3 > 1 ? 's' : ''}` : ''),
        url: `./#/voyage/${tripId}`, tag: `voyage-changes-${tripId}`, kind: 'changes',
      };
      let status = 0;
      try { status = await send(d.sub, payload, 86400, flightTime ? 'high' : 'normal'); } catch { status = 0; }
      if (status === 404 || status === 410) { delete db.devices[id]; dirty = true; }
      else if (status < 200 || status >= 300) log(`push : alerte de modification non envoyée (${status || 'réseau'})`);
    }
    if (dirty) persist();
  }
  // voyage supprimé pour tout le monde : prévenir les autres, puis ne plus le suivre
  async function notifyDeleted(tripId, name, origin) {
    clearTimeout(batches.get(tripId)?.timer); batches.delete(tripId);
    for (const [id, d] of Object.entries(db.devices)) {
      if (!d.follow?.includes(tripId)) continue;
      d.follow = d.follow.filter((t) => t !== tripId);
      if (id === origin || d.prefs?.changes === false || !mayFollow(d, tripId)) continue;
      send(d.sub, { title: `🗑️ « ${name} » a été supprimé`, body: 'Un participant a supprimé ce voyage partagé pour tout le monde.', url: './', tag: `voyage-changes-${tripId}`, kind: 'changes' }, 86400, 'normal').catch(() => {});
    }
    persist();
  }

  const timer = setInterval(() => tick().catch(() => {}), +process.env.PUSH_TICK_MS || 20000);
  timer.unref();
  /** Mode comptes : suppression de compte → ses appareils (abonnements push, rappels) sont oubliés. */
  function forgetUser(userId) {
    let n = 0;
    for (const [id, d] of Object.entries(db.devices)) if (userId && d.user === userId) { delete db.devices[id]; n++; }
    if (n) persist();
    return n;
  }
  return { route, tick, notifyChanges, notifyDeleted, flushChanges, forgetUser, publicKey: vapid.publicKey, _db: () => db, stop: () => clearInterval(timer) };
}
