// Partage par code — fonctions pures côté appli (mêmes règles que server/share.js).
export const SHARE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
export const OFFLINE_SHARE_MSG = 'Le partage sera disponible quand l’appli sera en ligne';

/** « k7p 4qx » / « K7P-4QX » / lien …/s/K7P4QX → « K7P4QX » ; null si ce n'est pas un code. */
export function parseShareCode(input) {
  let s = String(input ?? '').trim();
  const m = s.match(/\/s\/([A-Za-z0-9-]{6,8})\/?(?:[?#].*)?$/) || s.match(/[?&]partage=([A-Za-z0-9-]{6,8})/);
  if (m) s = m[1];
  const c = s.toUpperCase().replace(/[\s\-_.]/g, '');
  return RE.test(c) ? c : null;
}
export const formatShareCode = (c) => (c && c.length === 6 ? `${c.slice(0, 3)}-${c.slice(3)}` : c || '');
/** Mise en forme pendant la saisie : majuscules, caractères autorisés, tiret après 3. */
export function typingShareCode(v) {
  const raw = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/[01ILO]/g, '').slice(0, 6);
  return raw.length > 3 ? `${raw.slice(0, 3)}-${raw.slice(3)}` : raw;
}
/** Lien public : origine du serveur (appli native : VITE_API_BASE) + /s/<code>. */
export const shareLink = (base, code) => `${String(base || '').replace(/\/+$/, '')}/s/${code}`;
/** Code présent dans l'adresse ouverte (/s/<code> ou ?partage=<code>). */
export function codeFromLocation(loc) {
  const p = String(loc.pathname || '').match(/\/s\/([A-Za-z0-9-]{6,8})\/?$/);
  if (p) return parseShareCode(p[1]);
  const q = new URLSearchParams(loc.search || '').get('partage');
  return q ? parseShareCode(q) : null;
}
/** Message d'erreur lisible pour une réponse (ou une panne réseau quand status = 0). */
export function shareErrorMessage(status, { native = false, serverMsg = '' } = {}) {
  if (!status) return native ? OFFLINE_SHARE_MSG : 'Serveur injoignable, vérifiez votre connexion';
  if (status === 401) return 'Connectez-vous à votre compte Voyage pour partager';
  if (status === 404) return 'Code inconnu ou expiré';
  if (status === 429) return serverMsg || 'Trop d’essais, réessayez dans un moment';
  if (status === 413) return 'Voyage trop volumineux pour être partagé';
  return serverMsg || 'Partage impossible pour le moment';
}
/** Résumé d'aperçu (nombre d'éléments par type) à partir d'un instantané. */
export function previewCounts(trip) {
  const items = Array.isArray(trip?.items) ? trip.items : [];
  const n = (pred) => items.filter(typeof pred === 'function' ? pred : (i) => i.type === pred).length;
  const parts = [[n('flight'), 'vol', 'vols'], [n((i) => i.type === 'transport' && i.mode === 'train'), 'train', 'trains'], [n('hotel'), 'hébergement', 'hébergements'], [n('activity'), 'activité', 'activités'], [n((i) => i.type === 'transfer' || (i.type === 'transport' && i.mode !== 'train')), 'trajet', 'trajets']]
    .filter(([k]) => k > 0).map(([k, a, b]) => `${k} ${k > 1 ? b : a}`);
  return { total: items.length, text: parts.join(' · ') || 'Aucun élément pour l’instant' };
}
