// Vérification côté serveur des jetons d'identité Google et Apple.
// Le client (web ou app) n'envoie que le jeton signé ; on ne fait JAMAIS confiance au profil envoyé à côté.
import { OAuth2Client } from 'google-auth-library';
import { createRemoteJWKSet, jwtVerify, SignJWT, importPKCS8 } from 'jose';
import crypto from 'node:crypto';

const err = (msg, code = 401) => Object.assign(new Error(msg), { code });
const truthy = (v) => v === true || v === 'true';
const splitIds = (...vals) => [...new Set(vals.flatMap((v) => String(v || '').split(',')).map((s) => s.trim()).filter(Boolean))];

/**
 * Google : signature (certificats Google), iss, aud, exp via google-auth-library, puis email_verified.
 * clientIds : identifiants OAuth acceptés (web, Android, iOS). Sur Android (Credential Manager) l'aud est
 * l'identifiant WEB et azp celui d'Android ; sur iOS l'aud est l'identifiant iOS.
 */
export function createGoogleVerifier({ clientIds, client = new OAuth2Client(), onError = null } = {}) {
  const ids = splitIds(...(clientIds || []));
  return {
    enabled: ids.length > 0,
    clientIds: ids,
    async verify(idToken) {
      if (!ids.length) throw err('Connexion Google non configurée', 503);
      if (typeof idToken !== 'string' || idToken.length > 4096) throw err('Jeton Google invalide');
      let p;
      try {
        const ticket = await client.verifyIdToken({ idToken, audience: ids });
        p = ticket.getPayload();
      } catch (e) {
        try { onError?.(e); } catch { /* le journal ne doit jamais bloquer la connexion */ }
        throw err('Jeton Google invalide ou expiré');
      }
      if (!p || !['accounts.google.com', 'https://accounts.google.com'].includes(p.iss)) throw err('Émetteur Google invalide');
      if (!ids.includes(p.aud)) throw err('Jeton Google destiné à une autre application');
      if (p.azp && !ids.includes(p.azp)) throw err('Jeton Google émis pour une autre application');
      if (!p.exp || p.exp * 1000 < Date.now()) throw err('Jeton Google expiré');
      if (!p.sub) throw err('Jeton Google sans identifiant');
      return { provider: 'google', subject: p.sub, email: p.email || null, emailVerified: truthy(p.email_verified), name: p.name || '', nonce: p.nonce || null };
    },
  };
}

/**
 * Apple : signature (JWKS https://appleid.apple.com/auth/keys), iss, aud (bundle iOS et/ou Services ID web), exp, nonce.
 * Le nonce est fourni par le serveur (/api/auth/nonce) ; Apple renvoie soit la valeur brute, soit son SHA-256 (hex)
 * selon que le client l'a haché ou non : les deux sont acceptés.
 */
export function createAppleVerifier({ audiences, jwks = null, jwksUrl = 'https://appleid.apple.com/auth/keys' } = {}) {
  const aud = splitIds(...(audiences || []));
  let keys = jwks;
  return {
    enabled: aud.length > 0,
    audiences: aud,
    async verify(idToken, { nonce } = {}) {
      if (!aud.length) throw err('Connexion Apple non configurée', 503);
      if (typeof idToken !== 'string' || idToken.length > 4096) throw err('Jeton Apple invalide');
      if (!nonce) throw err('Nonce manquant');
      keys ||= createRemoteJWKSet(new URL(jwksUrl), { cooldownDuration: 30e3, cacheMaxAge: 6 * 3600e3 });
      let p;
      try {
        ({ payload: p } = await jwtVerify(idToken, keys, { issuer: 'https://appleid.apple.com', audience: aud, algorithms: ['RS256', 'ES256'], clockTolerance: 60 }));
      } catch { throw err('Jeton Apple invalide ou expiré'); }
      const hashed = crypto.createHash('sha256').update(String(nonce)).digest('hex');
      if (!p.nonce || (p.nonce !== nonce && p.nonce !== hashed)) throw err('Nonce Apple invalide');
      if (!p.sub) throw err('Jeton Apple sans identifiant');
      return { provider: 'apple', subject: p.sub, email: p.email || null, emailVerified: truthy(p.email_verified), name: '', privateEmail: truthy(p.is_private_email), aud: p.aud };
    },
  };
}

/**
 * Révocation Apple (obligatoire pour l'App Store quand un compte créé avec « Se connecter avec Apple » est supprimé).
 * Nécessite APPLE_TEAM_ID, APPLE_KEY_ID et la clé privée .p8 (APPLE_PRIVATE_KEY ou APPLE_PRIVATE_KEY_FILE).
 * Facultatif : sans ces variables, la connexion fonctionne mais la révocation est seulement journalisée.
 */
export function createAppleTokens({ teamId, keyId, privateKey, fetchImpl = globalThis.fetch, log = console.warn } = {}) {
  const enabled = !!(teamId && keyId && privateKey);
  async function clientSecret(clientId) {
    const key = await importPKCS8(String(privateKey).replace(/\\n/g, '\n'), 'ES256');
    return new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: keyId }).setIssuer(teamId).setIssuedAt()
      .setExpirationTime('5m').setAudience('https://appleid.apple.com').setSubject(clientId).sign(key);
  }
  async function post(url, params) {
    const r = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString(), signal: AbortSignal.timeout(10000) });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  }
  return {
    enabled,
    /** Échange le code d'autorisation contre un refresh_token (à conserver pour la révocation). */
    async exchange(code, clientId) {
      if (!enabled || !code) return null;
      try {
        const r = await post('https://appleid.apple.com/auth/token', { client_id: clientId, client_secret: await clientSecret(clientId), code, grant_type: 'authorization_code' });
        return r.status === 200 && r.data.refresh_token ? r.data.refresh_token : null;
      } catch (e) { log(`[apple] échange du code impossible : ${e.message}`); return null; }
    },
    async revoke(refreshToken, clientId) {
      if (!enabled || !refreshToken) return false;
      try {
        const r = await post('https://appleid.apple.com/auth/revoke', { client_id: clientId, client_secret: await clientSecret(clientId), token: refreshToken, token_type_hint: 'refresh_token' });
        return r.status === 200;
      } catch (e) { log(`[apple] révocation impossible : ${e.message}`); return false; }
    },
  };
}
