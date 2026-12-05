// Routes « comptes » (AUTH_MODE=accounts) : profil, export et suppression RGPD, membres et invitations d'un voyage.
// Les droits sur les routes voyages elles-mêmes (lecture/édition/suppression) sont vérifiés dans server/index.js
// via access.role().
import { roleRank } from './store.js';
import { passwordError, hashPassword, verifyPassword } from './password.js';

const TRIP_ID = /^[A-Za-z0-9_-]{22,64}$/;

/**
 * deps : accounts (createAccountsAuth), loadTrip(id), deleteTrip(id, userIds), tripFiles(id) → [{id,size}],
 *        onRevoked(tripId, userId), onGranted(tripId, userId), json, readBody, publicUrl, allow(key, cost, cap, perSec)
 */
export function createAccountRoutes(deps) {
  const { accounts, loadTrip, deleteTrip, tripFiles = () => [], onRevoked = () => {}, onGranted = () => {}, onAccountDeleted = () => {}, json, readBody, publicUrl, allow = () => true } = deps;
  const store = accounts.store;

  const memberView = (m, me) => ({ userId: m.user_id, role: m.role, email: m.email || null, name: m.name || '', since: m.created_at, me: m.user_id === me });

  async function handle(req, res, pathname, gate, ip) {
    const me = gate.user;

    /* ----------------------------- Compte ----------------------------- */
    if (pathname === '/api/account' && req.method === 'GET') {
      return json(res, 200, { user: me, identities: store.identities(me.id).map((i) => ({ provider: i.provider, email: i.email, createdAt: i.created_at, lastLogin: i.last_login })) });
    }
    if (pathname === '/api/account' && req.method === 'PATCH') {
      const body = await readBody(req);
      if (typeof body.name !== 'string') return json(res, 400, { error: 'Nom invalide' });
      const name = body.name.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
      if (name.length > 120) return json(res, 400, { error: '120 caractères maximum' });
      if (!allow('name:' + me.id, 1, 30, 30 / 3600)) return json(res, 429, { error: 'Trop de changements, réessayez plus tard' });
      return json(res, 200, { user: store.setName(me.id, name) });
    }
    if (pathname === '/api/account/export' && req.method === 'GET') {
      if (!allow('export:' + me.id, 1, 5, 5 / 3600)) return json(res, 429, { error: 'Trop d’exports, réessayez plus tard' });
      const trips = store.tripsOf(me.id).map(({ trip_id: id, role }) => {
        const t = loadTrip(id);
        return t ? { role, trip: t, attachments: tripFiles(id).map((f) => ({ id: f.id, size: f.size, url: `/api/trips/${id}/files/${f.id}` })) } : null;
      }).filter(Boolean);
      const data = {
        format: 'voyage-export-v1', exportedAt: new Date().toISOString(),
        user: me,
        identities: store.identities(me.id).map((i) => ({ provider: i.provider, email: i.email, createdAt: i.created_at, lastLogin: i.last_login })),
        sessions: store.sessionsOf(me.id).map((s) => ({ label: s.label, createdAt: s.created_at, lastSeen: s.last_seen, expiresAt: s.expires_at })),
        trips,
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="voyage-mes-donnees.json"' });
      return res.end(JSON.stringify(data, null, 2));
    }
    if (pathname === '/api/account' && req.method === 'DELETE') {
      const body = await readBody(req);
      // confirmation explicite : l'e-mail du compte (ou « SUPPRIMER » pour un compte sans e-mail)
      const expected = (me.email || 'SUPPRIMER').toLowerCase();
      if (String(body.confirm || '').trim().toLowerCase() !== expected) return json(res, 400, { error: 'Confirmation incorrecte', expected: me.email ? 'email' : 'SUPPRIMER' });
      const apple = store.identities(me.id).filter((i) => i.provider === 'apple' && i.apple_refresh);
      const { deleteTrips, transferred } = store.deleteUser(me.id);
      for (const id of deleteTrips) deleteTrip(id, [me.id]);
      for (const x of transferred) onRevoked(x.tripId, me.id);
      onAccountDeleted(me.id);
      // App Store : révoquer les jetons « Se connecter avec Apple »
      for (const i of apple) {
        try { const { token, clientId } = JSON.parse(i.apple_refresh); await accounts.appleTokens.revoke(token, clientId); } catch { /* journalisé */ }
      }
      accounts.clearAuthCookies(res, req);
      return json(res, 200, { ok: true, deletedTrips: deleteTrips.length, transferredTrips: transferred.length });
    }
    if (pathname === '/api/account/password' && req.method === 'POST') {
      if (!accounts.passwordEnabled?.()) return json(res, 403, { error: 'Création de compte désactivée' });
      if (!allow('pwset:' + me.id, 1, 10, 10 / 3600)) return json(res, 429, { error: 'Trop de changements, réessayez plus tard' });
      const body = await readBody(req);
      const err = passwordError(body.password);
      if (err) return json(res, 400, { error: err });
      const row = store.userRow(me.id);
      if (!row?.email) return json(res, 400, { error: 'Ce compte n’a pas d’adresse e-mail' });
      if (row.password_hash && !verifyPassword(String(body.current || ''), row.password_hash, row.password_salt)) {
        return json(res, 401, { error: 'Mot de passe actuel incorrect' });
      }
      const { hash, salt } = hashPassword(body.password);
      const user = store.setUserPassword(me.id, hash, salt);
      if (!user) return json(res, 400, { error: 'Impossible d’enregistrer le mot de passe' });
      if (gate.session?.id) store.deleteOtherSessions(me.id, gate.session.id);
      return json(res, 200, { user });
    }

    /* --------------------------- Invitations --------------------------- */
    if (pathname === '/api/invites/accept' && req.method === 'POST') {
      if (!allow('invite:acc:' + me.id, 1, 20, 20 / 3600) || !allow('invite:acc:ip:' + ip, 1, 40, 40 / 3600)) return json(res, 429, { error: 'Trop d’essais, réessayez plus tard' });
      const body = await readBody(req);
      if (typeof body.token !== 'string' || body.token.length > 128) return json(res, 400, { error: 'Invitation invalide' });
      const r = store.acceptInvite(body.token, me.id);
      if (r.error) return json(res, r.status, { error: r.error });
      const t = loadTrip(r.tripId);
      if (!t) return json(res, 404, { error: 'Ce voyage n’existe plus' });
      if (!r.already) onGranted(r.tripId, me.id);
      return json(res, 200, { tripId: r.tripId, role: r.role, already: r.already, trip: t });
    }

    const mm = pathname.match(/^\/api\/trips\/([^/]+)\/(members|invites)(?:\/([^/]+))?$/);
    if (!mm) return false;
    const [, tripId, kind, sub] = mm;
    if (!TRIP_ID.test(tripId) || !loadTrip(tripId)) return json(res, 404, { error: 'Voyage introuvable' });
    const myRole = store.roleOf(me.id, tripId);
    if (!myRole) return json(res, 404, { error: 'Voyage introuvable' });
    const isOwner = myRole === 'owner';

    if (kind === 'members' && !sub && req.method === 'GET') {
      return json(res, 200, {
        role: myRole,
        members: store.members(tripId).map((m) => memberView(m, me.id)),
        invites: isOwner ? store.invites(tripId).map((i) => ({ id: i.id.slice(0, 12), role: i.role, expiresAt: i.expires_at, uses: i.uses, maxUses: i.max_uses })) : [],
      });
    }
    if (kind === 'invites' && !sub && req.method === 'POST') {
      if (!isOwner) return json(res, 403, { error: 'Seul le propriétaire peut inviter' });
      if (!allow('invite:new:' + me.id, 1, 30, 30 / 3600)) return json(res, 429, { error: 'Trop d’invitations, réessayez plus tard' });
      const body = await readBody(req);
      const role = body.role === 'viewer' ? 'viewer' : 'editor';
      const days = Math.max(1, Math.min(30, Number(body.days) || 7));
      const inv = store.createInvite(tripId, role, me.id, { ttlMs: days * 864e5, maxUses: Number(body.maxUses) || 1 });
      return json(res, 201, { id: inv.id, role, expiresAt: inv.expiresAt, url: `${publicUrl}/invitation#${inv.token}`, token: inv.token });
    }
    if (kind === 'invites' && sub && req.method === 'DELETE') {
      if (!isOwner) return json(res, 403, { error: 'Seul le propriétaire peut révoquer une invitation' });
      return json(res, store.revokeInvite(tripId, sub) ? 200 : 404, { ok: true });
    }
    if (kind === 'members' && sub && req.method === 'PATCH') {
      if (!isOwner) return json(res, 403, { error: 'Seul le propriétaire peut changer les rôles' });
      const body = await readBody(req);
      if (!['owner', 'editor', 'viewer'].includes(body.role)) return json(res, 400, { error: 'Rôle invalide' });
      const cur = store.roleOf(sub, tripId);
      if (!cur) return json(res, 404, { error: 'Membre introuvable' });
      if (cur === 'owner' && body.role !== 'owner' && store.ownerCount(tripId) <= 1) return json(res, 400, { error: 'Le voyage doit garder un propriétaire' });
      store.setRole(tripId, sub, body.role);
      if (roleRank(body.role) < roleRank(cur)) onRevoked(tripId, sub);
      return json(res, 200, { ok: true });
    }
    if (kind === 'members' && sub && req.method === 'DELETE') {
      const self = sub === me.id;
      if (!self && !isOwner) return json(res, 403, { error: 'Seul le propriétaire peut retirer un membre' });
      const cur = store.roleOf(sub, tripId);
      if (!cur) return json(res, 404, { error: 'Membre introuvable' });
      if (cur === 'owner' && store.ownerCount(tripId) <= 1) return json(res, 400, { error: self ? 'Transmettez d’abord le voyage à un autre membre, ou supprimez-le' : 'Le voyage doit garder un propriétaire' });
      store.removeMember(tripId, sub);
      onRevoked(tripId, sub);
      return json(res, 200, { ok: true });
    }
    return json(res, 405, { error: 'Méthode non autorisée' });
  }

  return { handle };
}
