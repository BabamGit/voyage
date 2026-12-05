// Stockage des comptes (mode AUTH_MODE=accounts) : SQLite embarqué (better-sqlite3, aucun service à installer).
// Les voyages restent des fichiers JSON (data/trips) ; cette base ne contient que les comptes, identités
// (Google / Apple / e-mail / mot de passe), sessions, appartenances aux voyages, invitations et liens de connexion par e-mail.
// Pourquoi SQLite plutôt que JSON : contraintes d'unicité (e-mail, identité), transactions (suppression de
// compte, acceptation d'invitation) et requêtes « voyages de cet utilisateur » sans relire tous les fichiers.
// Tous les secrets (jetons de session, d'invitation, liens e-mail) sont stockés sous forme d'empreinte SHA-256.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export const ROLES = ['viewer', 'editor', 'owner'];
export const roleRank = (r) => ROLES.indexOf(r);
export const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('base64url');
export const randomToken = (n = 32) => crypto.randomBytes(n).toString('base64url');
const newUserId = () => 'u_' + crypto.randomBytes(12).toString('base64url');

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?)+$/;
/** E-mail normalisé (minuscules, sans espaces) ou null si invalide. */
export function normEmail(v) {
  const e = String(v ?? '').trim().toLowerCase();
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE COLLATE NOCASE,
  email_verified INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL DEFAULT '',
  password_hash TEXT,                  -- scrypt ; jamais le mot de passe en clair
  password_salt TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS identities (
  provider TEXT NOT NULL,              -- google | apple | email | password
  subject TEXT NOT NULL,               -- « sub » du fournisseur (e-mail pour le lien magique et le mot de passe)
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT,
  apple_refresh TEXT,                  -- jeton de rafraîchissement Apple (révocation obligatoire à la suppression du compte)
  created_at INTEGER NOT NULL,
  last_login INTEGER NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX IF NOT EXISTS identities_user ON identities(user_id);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,                 -- SHA-256 du jeton (le jeton brut n'est jamais stocké)
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS memberships (
  trip_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (trip_id, user_id)
);
CREATE INDEX IF NOT EXISTS memberships_user ON memberships(user_id);
CREATE TABLE IF NOT EXISTS invites (
  id TEXT PRIMARY KEY,                 -- SHA-256 du jeton d'invitation
  trip_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('editor','viewer')),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 1,
  uses INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS invites_trip ON invites(trip_id);
CREATE TABLE IF NOT EXISTS email_tokens (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  link_hash TEXT NOT NULL UNIQUE,      -- SHA-256 du jeton du lien
  code_hash TEXT NOT NULL,             -- SHA-256(id:code) du code à 6 chiffres (saisie dans l'app)
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  purpose TEXT NOT NULL DEFAULT 'login' -- login | reset | verify
);
CREATE INDEX IF NOT EXISTS email_tokens_email ON email_tokens(email);
CREATE TABLE IF NOT EXISTS pending_signups (
  email TEXT PRIMARY KEY,              -- adresse normalisée ; pas encore un compte
  name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,         -- scrypt ; jamais le mot de passe en clair
  password_salt TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`;

export function openAccountStore({ dataDir, file = path.join(dataDir, 'accounts.db'), now = () => Date.now() } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const Database = require('better-sqlite3');
  const db = new Database(file);
  try { fs.chmodSync(file, 0o600); } catch { /* Windows */ }
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(SCHEMA);
  // Bases déjà créées : les CREATE IF NOT EXISTS ne ajoutent pas les colonnes nouvelles.
  const hasColumn = (table, name) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === name);
  if (!hasColumn('users', 'password_hash')) db.exec('ALTER TABLE users ADD COLUMN password_hash TEXT');
  if (!hasColumn('users', 'password_salt')) db.exec('ALTER TABLE users ADD COLUMN password_salt TEXT');
  if (!hasColumn('email_tokens', 'purpose')) db.exec("ALTER TABLE email_tokens ADD COLUMN purpose TEXT NOT NULL DEFAULT 'login'");

  const q = {
    userById: db.prepare('SELECT * FROM users WHERE id = ?'),
    userByEmail: db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE'),
    insertUser: db.prepare('INSERT INTO users (id, email, email_verified, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'),
    updateUser: db.prepare('UPDATE users SET email = ?, email_verified = ?, name = ?, updated_at = ? WHERE id = ?'),
    setUserName: db.prepare('UPDATE users SET name = ?, updated_at = ? WHERE id = ?'),
    setPassword: db.prepare('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?'),
    deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),
    identity: db.prepare('SELECT * FROM identities WHERE provider = ? AND subject = ?'),
    identitiesOf: db.prepare('SELECT provider, subject, email, created_at, last_login, apple_refresh FROM identities WHERE user_id = ? ORDER BY created_at'),
    insertIdentity: db.prepare('INSERT INTO identities (provider, subject, user_id, email, created_at, last_login) VALUES (?, ?, ?, ?, ?, ?)'),
    touchIdentity: db.prepare('UPDATE identities SET last_login = ?, email = COALESCE(?, email) WHERE provider = ? AND subject = ?'),
    setAppleRefresh: db.prepare("UPDATE identities SET apple_refresh = ? WHERE provider = 'apple' AND subject = ?"),
    insertSession: db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen, label, ip) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    session: db.prepare('SELECT * FROM sessions WHERE id = ?'),
    touchSession: db.prepare('UPDATE sessions SET last_seen = ? WHERE id = ?'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE id = ?'),
    deleteUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
    sessionsOf: db.prepare('SELECT * FROM sessions WHERE user_id = ? ORDER BY last_seen DESC'),
    trimSessions: db.prepare('DELETE FROM sessions WHERE user_id = ? AND id NOT IN (SELECT id FROM sessions WHERE user_id = ? ORDER BY last_seen DESC LIMIT ?)'),
    purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),
    role: db.prepare('SELECT role FROM memberships WHERE trip_id = ? AND user_id = ?'),
    upsertMember: db.prepare('INSERT INTO memberships (trip_id, user_id, role, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(trip_id, user_id) DO UPDATE SET role = excluded.role'),
    deleteMember: db.prepare('DELETE FROM memberships WHERE trip_id = ? AND user_id = ?'),
    deleteTripMembers: db.prepare('DELETE FROM memberships WHERE trip_id = ?'),
    membersOf: db.prepare('SELECT m.user_id, m.role, m.created_at, u.email, u.name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.trip_id = ? ORDER BY m.created_at'),
    tripsOf: db.prepare('SELECT trip_id, role FROM memberships WHERE user_id = ?'),
    usersOfTrip: db.prepare('SELECT user_id FROM memberships WHERE trip_id = ?'),
    ownerCount: db.prepare("SELECT COUNT(*) n FROM memberships WHERE trip_id = ? AND role = 'owner'"),
    hasAnyMember: db.prepare('SELECT 1 FROM memberships WHERE trip_id = ? LIMIT 1'),
    insertInvite: db.prepare('INSERT INTO invites (id, trip_id, role, created_by, created_at, expires_at, max_uses) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    invite: db.prepare('SELECT * FROM invites WHERE id = ?'),
    useInvite: db.prepare('UPDATE invites SET uses = uses + 1 WHERE id = ? AND uses < max_uses AND revoked = 0 AND expires_at > ?'),
    invitesOf: db.prepare('SELECT * FROM invites WHERE trip_id = ? AND revoked = 0 AND expires_at > ? AND uses < max_uses ORDER BY created_at DESC'),
    revokeInvite: db.prepare('UPDATE invites SET revoked = 1 WHERE trip_id = ? AND substr(id, 1, 12) = ?'),
    deleteTripInvites: db.prepare('DELETE FROM invites WHERE trip_id = ?'),
    purgeInvites: db.prepare('DELETE FROM invites WHERE expires_at < ?'),
    insertEmailToken: db.prepare('INSERT INTO email_tokens (id, email, link_hash, code_hash, created_at, expires_at, purpose) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    emailTokenByLink: db.prepare("SELECT * FROM email_tokens WHERE link_hash = ? AND purpose = 'login'"),
    emailTokensFor: db.prepare('SELECT * FROM email_tokens WHERE email = ? AND purpose = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 3'),
    consumeEmailToken: db.prepare('UPDATE email_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL'),
    bumpAttempts: db.prepare('UPDATE email_tokens SET attempts = attempts + 1 WHERE id = ?'),
    invalidateEmail: db.prepare('UPDATE email_tokens SET used_at = ? WHERE email = ? AND used_at IS NULL'),
    purgeEmailTokens: db.prepare('DELETE FROM email_tokens WHERE expires_at < ?'),
    upsertPending: db.prepare(`INSERT INTO pending_signups (email, name, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(email) DO UPDATE SET name = excluded.name, password_hash = excluded.password_hash, password_salt = excluded.password_salt, created_at = excluded.created_at`),
    pendingByEmail: db.prepare('SELECT * FROM pending_signups WHERE email = ?'),
    deletePending: db.prepare('DELETE FROM pending_signups WHERE email = ?'),
    purgePending: db.prepare('DELETE FROM pending_signups WHERE created_at < ?'),
  };

  const publicUser = (u) => u && ({ id: u.id, email: u.email || null, emailVerified: !!u.email_verified, hasPassword: !!u.password_hash, name: u.name || '', createdAt: u.created_at });

  /**
   * Retrouve ou crée l'utilisateur d'une identité vérifiée.
   * Liaison de comptes : uniquement si le fournisseur atteste l'e-mail (emailVerified) → même compte
   * pour Google, Apple et lien e-mail avec la même adresse. Un e-mail non vérifié ne lie jamais.
   */
  const resolveIdentity = db.transaction(({ provider, subject, email, emailVerified, name = '' }) => {
    const t = now();
    const mail = normEmail(email);
    const ident = q.identity.get(provider, String(subject));
    if (ident) {
      q.touchIdentity.run(t, mail, provider, String(subject));
      const u = q.userById.get(ident.user_id);
      // compte créé sans e-mail vérifié (ex. migration) : on complète
      if (u && mail && emailVerified && (!u.email || (!u.email_verified && u.email === mail))) {
        if (!u.email && q.userByEmail.get(mail)) return { user: publicUser(u), created: false, linked: false };
        q.updateUser.run(mail, 1, u.name || String(name).slice(0, 120), t, u.id);
      }
      return { user: publicUser(q.userById.get(ident.user_id)), created: false, linked: false };
    }
    let user = mail && emailVerified ? q.userByEmail.get(mail) : null;
    // Adresse saisie à la création d'un mot de passe, pas encore confirmée : ne pas la
    // donner au compte Google ou Apple. Sinon, celui qui crée le compte en premier
    // récupère la session de la personne qui possède vraiment cette adresse.
    if (user && !user.email_verified && user.password_hash) user = null;
    let created = false;
    if (!user) {
      const id = newUserId();
      // e-mail non vérifié ou déjà pris (cas impossible ici) : compte sans e-mail
      const storeMail = mail && emailVerified && !q.userByEmail.get(mail) ? mail : null;
      q.insertUser.run(id, storeMail, storeMail ? 1 : 0, String(name).slice(0, 120), t, t);
      user = q.userById.get(id);
      created = true;
    } else if (!user.email_verified) {
      q.updateUser.run(user.email, 1, user.name || String(name).slice(0, 120), t, user.id);
    }
    q.insertIdentity.run(provider, String(subject), user.id, mail, t, t);
    return { user: publicUser(q.userById.get(user.id)), created, linked: !created };
  });

  /** Utilisateur « réservé » par e-mail (script de migration) : lié automatiquement à la 1re connexion vérifiée. */
  function ensureUserByEmail(email, name = '') {
    const mail = normEmail(email);
    if (!mail) throw new Error('E-mail invalide');
    const u = q.userByEmail.get(mail);
    if (u) return { user: publicUser(u), created: false };
    const id = newUserId(); const t = now();
    q.insertUser.run(id, mail, 0, String(name).slice(0, 120), t, t);
    return { user: publicUser(q.userById.get(id)), created: true };
  }

  /**
   * Compte créé avec une adresse et un mot de passe. L'adresse n'est pas confirmée :
   * Google ou Apple avec la même adresse ne rejoignent pas ce compte tant qu'elle ne l'est pas.
   * Une adresse déjà prise (Google, compte migré, ou autre mot de passe) est refusée.
   */
  const createPasswordUser = db.transaction(({ email, name, hash, salt }) => {
    const mail = normEmail(email);
    if (!mail) return { error: 'Adresse e-mail invalide', status: 400 };
    if (!hash || !salt) return { error: 'Mot de passe invalide', status: 400 };
    if (q.userByEmail.get(mail)) return { error: 'Un compte existe déjà avec cette adresse. Connectez-vous.', status: 409 };
    const id = newUserId();
    const t = now();
    try {
      q.insertUser.run(id, mail, 0, String(name || '').slice(0, 120), t, t);
    } catch (e) {
      if (/UNIQUE/i.test(String(e.message))) return { error: 'Un compte existe déjà avec cette adresse. Connectez-vous.', status: 409 };
      throw e;
    }
    q.setPassword.run(hash, salt, t, id);
    q.insertIdentity.run('password', mail, id, mail, t, t);
    return { user: publicUser(q.userById.get(id)), created: true };
  });

  /**
   * Inscription pas encore confirmée : aucune ligne dans users, donc aucune session
   * et aucune réservation de l'adresse. La dernière demande pour cette adresse gagne.
   * Une adresse déjà prise par un vrai compte est refusée.
   */
  function savePendingSignup({ email, name, hash, salt }) {
    const mail = normEmail(email);
    if (!mail) return { error: 'Adresse e-mail invalide', status: 400 };
    if (!hash || !salt) return { error: 'Mot de passe invalide', status: 400 };
    if (q.userByEmail.get(mail)) return { error: 'Un compte existe déjà avec cette adresse. Connectez-vous.', status: 409 };
    q.upsertPending.run(mail, String(name || '').slice(0, 120), hash, salt, now());
    return { email: mail };
  }

  /**
   * Le code a été accepté : crée le compte, adresse déjà confirmée, puis oublie l'attente.
   * Si quelqu'un d'autre a pris l'adresse entre-temps, le mot de passe n'est pas accroché à son compte.
   */
  const confirmPendingSignup = db.transaction((email) => {
    const mail = normEmail(email);
    if (!mail) return { error: 'Adresse e-mail invalide', status: 400 };
    const pending = q.pendingByEmail.get(mail);
    if (!pending) return { error: 'Code incorrect ou expiré', status: 401 };
    if (q.userByEmail.get(mail)) {
      q.deletePending.run(mail);
      return { error: 'Un compte existe déjà avec cette adresse. Connectez-vous.', status: 409 };
    }
    const id = newUserId();
    const t = now();
    try {
      q.insertUser.run(id, mail, 1, pending.name, t, t);
    } catch (e) {
      if (/UNIQUE/i.test(String(e.message))) {
        q.deletePending.run(mail);
        return { error: 'Un compte existe déjà avec cette adresse. Connectez-vous.', status: 409 };
      }
      throw e;
    }
    q.setPassword.run(pending.password_hash, pending.password_salt, t, id);
    q.insertIdentity.run('password', mail, id, mail, t, t);
    q.deletePending.run(mail);
    return { user: publicUser(q.userById.get(id)), created: true };
  });

  function invalidateEmailTokens(email) {
    const mail = normEmail(email);
    if (mail) q.invalidateEmail.run(now(), mail);
  }

  const setUserPassword = db.transaction((userId, hash, salt) => {
    const u = q.userById.get(userId);
    if (!u?.email || !hash || !salt) return null;
    const t = now();
    q.setPassword.run(hash, salt, t, userId);
    if (q.identity.get('password', u.email)) q.touchIdentity.run(t, u.email, 'password', u.email);
    else q.insertIdentity.run('password', u.email, userId, u.email, t, t);
    return publicUser(q.userById.get(userId));
  });

  function markEmailVerified(userId) {
    const u = q.userById.get(userId);
    if (!u?.email) return null;
    q.updateUser.run(u.email, 1, u.name, now(), u.id);
    return publicUser(q.userById.get(u.id));
  }

  function notePasswordLogin(userId) {
    const u = q.userById.get(userId);
    if (!u) return null;
    const t = now();
    if (u.email && q.identity.get('password', u.email)) q.touchIdentity.run(t, u.email, 'password', u.email);
    return publicUser(u);
  }

  /* ---------------- Sessions ---------------- */
  function createSession(userId, { ttlMs, label = '', ip = '', max = 40 } = {}) {
    const token = randomToken(32);
    const id = sha256(token);
    const t = now();
    q.insertSession.run(id, userId, t, t + ttlMs, t, String(label).slice(0, 80), String(ip).slice(0, 64));
    q.trimSessions.run(userId, userId, max);
    return { token, id, expiresAt: t + ttlMs };
  }
  function sessionByToken(token) {
    if (!token || String(token).length > 128) return null;
    const id = sha256(token);
    const s = q.session.get(id);
    if (!s) return null;
    const t = now();
    if (s.expires_at < t) { q.deleteSession.run(id); return null; }
    if (t - s.last_seen > 60e3) q.touchSession.run(t, id); // limite les écritures
    return s;
  }

  /* ---------------- Voyages ---------------- */
  const roleOf = (userId, tripId) => (userId && tripId ? q.role.get(tripId, userId)?.role || null : null);
  function setRole(tripId, userId, role) {
    if (!ROLES.includes(role)) throw new Error('Rôle invalide');
    q.upsertMember.run(tripId, userId, role, now());
  }
  /** Ajoute un membre sans jamais rétrograder un rôle existant. */
  function grant(tripId, userId, role) {
    const cur = roleOf(userId, tripId);
    if (cur && roleRank(cur) >= roleRank(role)) return cur;
    setRole(tripId, userId, role);
    return role;
  }

  /* ---------------- Invitations ---------------- */
  function createInvite(tripId, role, createdBy, { ttlMs = 7 * 864e5, maxUses = 1 } = {}) {
    if (role !== 'editor' && role !== 'viewer') throw new Error('Rôle invalide');
    const token = randomToken(24);
    const t = now();
    q.insertInvite.run(sha256(token), tripId, role, createdBy, t, t + ttlMs, Math.max(1, Math.min(50, maxUses | 0 || 1)));
    return { token, id: sha256(token).slice(0, 12), role, expiresAt: t + ttlMs };
  }
  const acceptInvite = db.transaction((token, userId) => {
    const id = sha256(token);
    const inv = q.invite.get(id);
    const t = now();
    if (!inv || inv.revoked || inv.expires_at <= t) return { error: 'Invitation invalide ou expirée', status: 404 };
    const cur = roleOf(userId, inv.trip_id);
    // déjà membre avec un rôle au moins équivalent : l'invitation n'est pas consommée
    if (cur && roleRank(cur) >= roleRank(inv.role)) return { tripId: inv.trip_id, role: cur, already: true };
    if (q.useInvite.run(id, t).changes !== 1) return { error: 'Invitation déjà utilisée', status: 410 };
    setRole(inv.trip_id, userId, inv.role);
    return { tripId: inv.trip_id, role: inv.role, already: false };
  });

  /* ---------------- Lien magique / code e-mail ---------------- */
  function createEmailToken(email, { ttlMs = 15 * 60e3, purpose = 'login' } = {}) {
    const mail = normEmail(email);
    if (!mail) throw new Error('E-mail invalide');
    if (purpose !== 'login' && purpose !== 'reset' && purpose !== 'verify') throw new Error('Usage invalide');
    const id = randomToken(12);
    const link = randomToken(32);
    const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    const t = now();
    q.insertEmailToken.run(id, mail, sha256(link), sha256(`${id}:${code}`), t, t + ttlMs, purpose);
    return { link, code, expiresAt: t + ttlMs, purpose };
  }
  /** Jeton de lien : usage unique, expiration courte. Retourne l'e-mail vérifié ou null. */
  const consumeEmailLink = db.transaction((link) => {
    if (!link || String(link).length > 128) return null;
    const row = q.emailTokenByLink.get(sha256(link));
    const t = now();
    if (!row || row.used_at || row.expires_at <= t) return null;
    if (q.consumeEmailToken.run(t, row.id).changes !== 1) return null;
    q.invalidateEmail.run(t, row.email); // les autres liens/codes en cours pour cet e-mail deviennent invalides
    return row.email;
  });
  /** Code à 6 chiffres : 5 essais max par code, usage unique. */
  const consumeEmailCode = db.transaction((email, code, purpose = 'login') => {
    const mail = normEmail(email);
    if (!mail || !/^\d{6}$/.test(String(code || ''))) return null;
    if (purpose !== 'login' && purpose !== 'reset' && purpose !== 'verify') return null;
    const t = now();
    for (const row of q.emailTokensFor.all(mail, purpose, t)) {
      if (row.attempts >= 5) continue;
      const ok = crypto.timingSafeEqual(Buffer.from(sha256(`${row.id}:${code}`)), Buffer.from(row.code_hash));
      if (!ok) { q.bumpAttempts.run(row.id); continue; }
      if (q.consumeEmailToken.run(t, row.id).changes !== 1) return null;
      q.invalidateEmail.run(t, mail);
      return mail;
    }
    return null;
  });

  /* ---------------- Suppression de compte (RGPD) ---------------- */
  /**
   * Supprime l'utilisateur. Pour chaque voyage dont il est propriétaire : transmis au plus ancien éditeur
   * (sinon au plus ancien lecteur) ; s'il n'y a personne d'autre, le voyage est à supprimer (retourné dans deleteTrips).
   */
  const deleteUser = db.transaction((userId) => {
    const deleteTrips = []; const transferred = [];
    for (const { trip_id: tripId, role } of q.tripsOf.all(userId)) {
      if (role !== 'owner') continue;
      const others = q.membersOf.all(tripId).filter((m) => m.user_id !== userId);
      if (q.ownerCount.get(tripId).n > 1) continue;
      const heir = others.find((m) => m.role === 'editor') || others.find((m) => m.role === 'viewer');
      if (heir) { setRole(tripId, heir.user_id, 'owner'); transferred.push({ tripId, to: heir.user_id }); }
      else deleteTrips.push(tripId);
    }
    for (const tripId of deleteTrips) { q.deleteTripMembers.run(tripId); q.deleteTripInvites.run(tripId); }
    const u = q.userById.get(userId);
    if (u?.email) db.prepare('DELETE FROM email_tokens WHERE email = ?').run(u.email);
    q.deleteUser.run(userId); // cascade : identités, sessions, appartenances, invitations créées
    return { deleteTrips, transferred };
  });

  function purge() {
    const t = now();
    q.purgeSessions.run(t);
    q.purgeInvites.run(t - 30 * 864e5);
    q.purgeEmailTokens.run(t - 864e5);
    q.purgePending.run(t - 864e5);
  }

  return {
    db, q, publicUser, close: () => db.close(), purge,
    getUser: (id) => publicUser(q.userById.get(id)),
    userRow: (id) => q.userById.get(id) || null,
    setName: (userId, name) => { q.setUserName.run(String(name).slice(0, 120), now(), userId); return publicUser(q.userById.get(userId)); },
    userByEmail: (e) => publicUser(q.userByEmail.get(normEmail(e) || '')),
    userSecretsByEmail: (e) => { const mail = normEmail(e); return mail ? q.userByEmail.get(mail) || null : null; },
    resolveIdentity, ensureUserByEmail, createPasswordUser, savePendingSignup, confirmPendingSignup, invalidateEmailTokens, setUserPassword, markEmailVerified, notePasswordLogin,
    identities: (userId) => q.identitiesOf.all(userId),
    setAppleRefresh: (subject, token) => q.setAppleRefresh.run(token, subject),
    createSession, sessionByToken,
    deleteSession: (id) => q.deleteSession.run(id),
    deleteUserSessions: (userId) => q.deleteUserSessions.run(userId),
    deleteOtherSessions: (userId, keepId) => { for (const s of q.sessionsOf.all(userId)) if (s.id !== keepId) q.deleteSession.run(s.id); },
    sessionsOf: (userId) => q.sessionsOf.all(userId),
    roleOf, setRole, grant,
    removeMember: (tripId, userId) => q.deleteMember.run(tripId, userId).changes > 0,
    members: (tripId) => q.membersOf.all(tripId),
    tripsOf: (userId) => q.tripsOf.all(userId),
    usersOfTrip: (tripId) => q.usersOfTrip.all(tripId).map((r) => r.user_id),
    ownerCount: (tripId) => q.ownerCount.get(tripId).n,
    hasMembers: (tripId) => !!q.hasAnyMember.get(tripId),
    forgetTrip: (tripId) => { q.deleteTripMembers.run(tripId); q.deleteTripInvites.run(tripId); },
    createInvite, acceptInvite,
    invites: (tripId) => q.invitesOf.all(tripId, now()),
    revokeInvite: (tripId, shortId) => q.revokeInvite.run(tripId, String(shortId).slice(0, 12)).changes > 0,
    createEmailToken, consumeEmailLink, consumeEmailCode,
    deleteUser,
  };
}
