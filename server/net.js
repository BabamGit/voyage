// Réseau sortant du serveur.
// Google (www.googleapis.com : certificats de vérification des jetons) répond 403 en IPv6 depuis le VPS mais 200 en IPv4.
// Node 18 résout les noms « tels quels » (IPv6 d'abord) et n'essaie pas l'IPv4 après un 403 : la connexion Google
// échouait avec « Jeton Google invalide ou expiré ». On préfère donc l'IPv4 pour toutes les connexions sortantes.
// DNS_RESULT_ORDER=verbatim (ou ipv6first) remet le comportement par défaut de Node.
import dns from 'node:dns';

export function preferIPv4(env = process.env, d = dns) {
  const want = String(env.DNS_RESULT_ORDER || 'ipv4first').trim().toLowerCase();
  const order = ['ipv4first', 'verbatim'].includes(want) ? want : want === 'ipv6first' ? 'verbatim' : 'ipv4first';
  try { d.setDefaultResultOrder(order); } catch { /* Node trop ancien : sans effet */ }
  return order;
}

/** Cause d'une erreur réseau/HTTP, sans corps de page (HTML) ni jeton : de quoi comprendre dans le journal. */
export function shortCause(e) {
  const msg = String(e?.message || e || '').split('<')[0].replace(/\s+/g, ' ').trim().slice(0, 140);
  const code = e?.status || e?.response?.status || e?.code || e?.cause?.code;
  return `${msg || 'erreur'}${code ? ` [${code}]` : ''}`;
}
