// Mot de passe d'un compte Voyage (scrypt, mêmes paramètres que le mot de passe partagé historique).
// Le mot de passe en clair ne quitte jamais cette vérification : seule l'empreinte est stockée.
import crypto from 'node:crypto';

const SCRYPT = { N: 16384, r: 8, p: 1 };
const KEYLEN = 64;

/** Message d'erreur, ou null si le mot de passe est acceptable. */
export function passwordError(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
    return 'Le mot de passe doit faire entre 8 et 200 caractères';
  }
  return null;
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, KEYLEN, SCRYPT);
  return { hash: hash.toString('base64url'), salt: salt.toString('base64url') };
}

export function verifyPassword(password, hashB64, saltB64) {
  try {
    if (typeof password !== 'string' || password.length > 200 || !hashB64 || !saltB64) return false;
    const hash = Buffer.from(String(hashB64), 'base64url');
    const salt = Buffer.from(String(saltB64), 'base64url');
    if (!hash.length || !salt.length) return false;
    const got = crypto.scryptSync(password, salt, hash.length, SCRYPT);
    return got.length === hash.length && crypto.timingSafeEqual(got, hash);
  } catch {
    return false;
  }
}

// Même coût qu'une vraie vérification, pour ne pas révéler si l'adresse existe.
let dummy = null;
export function dummyVerify(password) {
  dummy ||= hashPassword('voyage-dummy-password');
  verifyPassword(typeof password === 'string' && password.length <= 200 ? password : 'x', dummy.hash, dummy.salt);
}
