// Rappels en notifications LOCALES (app native uniquement, @capacitor/local-notifications).
// Les rappels calculés par reminders.js (X min/h avant un vol, récap de la veille) sont confiés au système :
// ils s'affichent à l'heure dite même application fermée, téléphone hors-ligne, sans serveur.
// Sur le web ce module ne fait rien (les rappels passent par le service worker / Web Push comme avant).
import { isNative, platform } from './native.js';

const STORE = 'voyage.localnotif.v1'; // { [idNatif]: { id, key, at } } : ce que nous avons programmé
const CHANNEL = 'voyage-rappels';
const LIMIT = 60; // iOS : 64 notifications en attente max par app

let MOD = null;
// Renvoie le MODULE (pas le proxy du plugin) : un `await` sur le proxy Capacitor appellerait « .then() » côté natif.
const mod = async () => (MOD ||= await import('@capacitor/local-notifications'));

/* ------------------------------ Permission ------------------------------ */
let perm = 'default'; // 'granted' | 'denied' | 'default' (même vocabulaire que Notification.permission)
const mapPerm = (d) => (d === 'granted' ? 'granted' : d === 'denied' ? 'denied' : 'default');
export const localPermission = () => perm;
export async function refreshLocalPermission() {
  if (!isNative) return perm;
  try { perm = mapPerm((await (await mod()).LocalNotifications.checkPermissions()).display); } catch { /* */ }
  return perm;
}
/** Android 13+ : POST_NOTIFICATIONS ; iOS : autorisation alertes/sons/badges. */
export async function requestLocalPermission() {
  if (!isNative) return 'unsupported';
  try {
    const L = (await mod()).LocalNotifications;
    const cur = mapPerm((await L.checkPermissions()).display);
    perm = cur === 'default' ? mapPerm((await L.requestPermissions()).display) : cur;
  } catch { /* */ }
  if (perm === 'granted') ensureChannel();
  return perm;
}

/* ------------------- Alarmes exactes (Android 12+) ------------------- */
// Sans cette autorisation (refusée par défaut sur Android 14+), Android peut retarder un rappel de quelques minutes.
export async function exactAlarmState() {
  if (platform !== 'android') return 'granted';
  try { return (await (await mod()).LocalNotifications.checkExactNotificationSetting()).exact_alarm || 'granted'; } catch { return 'granted'; }
}
export async function openExactAlarmSettings() {
  if (platform !== 'android') return 'granted';
  try { return (await (await mod()).LocalNotifications.changeExactNotificationSetting()).exact_alarm; } catch { return exactAlarmState(); }
}

let channelDone = false;
async function ensureChannel() {
  if (platform !== 'android' || channelDone) return;
  try {
    await (await mod()).LocalNotifications.createChannel({
      id: CHANNEL, name: 'Rappels de vol', description: 'Rappels avant les vols et récap de la veille',
      importance: 5, visibility: 0, // privé : contenu (vol, heure) masqué sur l'écran verrouillé si l'utilisateur l'a choisi
      vibration: true, lights: true, lightColor: '#E78DA5',
    });
    channelDone = true;
  } catch { /* */ }
}

/* ------------------------------ Programmation ------------------------------ */
const loadStore = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } };
const saveStore = (s) => localStorage.setItem(STORE, JSON.stringify(s));
/** Identifiant natif (entier 32 bits > 0) dérivé du contenu : tout changement (heure, vol, texte) = nouvel id. */
export function nativeId(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 2147483000) + 1;
}
const sigOf = (e) => [e.id, e.key, e.at, e.title, e.body, e.url].join('|');

function toNative(e, at) {
  return {
    id: nativeId(sigOf(e)),
    title: e.title,
    body: e.body,
    largeBody: e.body,
    schedule: { at: new Date(at), allowWhileIdle: true },
    channelId: CHANNEL,
    smallIcon: 'ic_stat_voyage',
    iconColor: '#E78DA5',
    autoCancel: true,
    threadIdentifier: 'voyage',
    group: 'voyage',
    extra: { voyage: true, id: e.id, key: e.key, url: e.url },
  };
}

/**
 * Calcule l'écart entre les rappels souhaités et ceux programmés dans le système (fonction pure, testable).
 * - entrée déjà programmée par nous et dont l'heure est passée → considérée comme livrée (delivered)
 * - rappel dont l'heure est passée mais le départ pas encore (ex. rappel 3 h posé 1 h avant) → immédiat
 * - notifications Voyage en attente qui ne correspondent plus à rien (vol modifié/supprimé, étape décochée « Réservé ») → annulées
 */
export function planLocal(entries, { now = Date.now(), known = {}, pendingIds = [] } = {}) {
  const delivered = [];
  const deliveredSet = new Set();
  for (const v of Object.values(known)) {
    if (v.at <= now) { delivered.push(v); deliveredSet.add(`${v.id}|${v.key}`); }
  }
  const pending = new Set(pendingIds);
  // `booked: false` = étape non réservée : jamais programmée, et annulée si elle l'était (décochage de « Réservé »)
  const desired = entries
    .filter((e) => e.booked !== false && (e.until ?? Infinity) > now && !deliveredSet.has(`${e.id}|${e.key}`))
    .sort((a, b) => a.at - b.at)
    .slice(0, LIMIT)
    .map((e) => {
      const immediate = e.at <= now + 1000;
      return { e, immediate, n: toNative(e, immediate ? now + 1500 : e.at) };
    });
  const keep = new Set(desired.map((d) => d.n.id));
  const cancel = [...pending].filter((id) => !keep.has(id));
  const schedule = desired.filter((d) => !pending.has(d.n.id));
  const nextKnown = {};
  for (const d of desired) if (!d.immediate) nextKnown[d.n.id] = { id: d.e.id, key: d.e.key, at: d.e.at };
  return { delivered, cancel, schedule, nextKnown, immediate: desired.filter((d) => d.immediate) };
}

let running = null, again = null;
/** entries : upcomingReminders(trips) ; onDelivered(id, key) : marque le rappel comme déjà affiché. */
export function syncLocalNotifications(entries, { onDelivered } = {}) {
  if (!isNative) return Promise.resolve(null);
  if (running) { again = [entries, onDelivered]; return running; }
  running = (async () => {
    if ((await refreshLocalPermission()) !== 'granted') return null;
    await ensureChannel();
    const L = (await mod()).LocalNotifications;
    const pend = ((await L.getPending()).notifications || []).filter((n) => n.extra?.voyage || loadStore()[n.id]);
    const plan = planLocal(entries, { known: loadStore(), pendingIds: pend.map((n) => +n.id) });
    for (const d of plan.delivered) onDelivered?.(d.id, d.key);
    if (plan.cancel.length) await L.cancel({ notifications: plan.cancel.map((id) => ({ id })) });
    if (plan.schedule.length) await L.schedule({ notifications: plan.schedule.map((d) => d.n) });
    for (const d of plan.immediate) onDelivered?.(d.e.id, d.e.key); // affiché tout de suite : jamais deux fois
    saveStore(plan.nextKnown);
    return { scheduled: Object.keys(plan.nextKnown).length, added: plan.schedule.length, cancelled: plan.cancel.length };
  })().catch((e) => { console.warn('Voyage : rappels locaux', e); return null; })
    .finally(() => { running = null; if (again) { const [en, cb] = again; again = null; syncLocalNotifications(en, { onDelivered: cb }); } });
  return running;
}
/** Déconnexion avec effacement : annule les rappels Voyage en attente / affichés (ils contiennent vols et horaires). */
export async function clearLocalNotifications() {
  if (!isNative) return;
  try {
    const L = (await mod()).LocalNotifications;
    const pend = ((await L.getPending()).notifications || []).filter((n) => n.extra?.voyage || loadStore()[n.id]);
    if (pend.length) await L.cancel({ notifications: pend.map((n) => ({ id: +n.id })) });
    await L.removeAllDeliveredNotifications().catch(() => {});
  } catch { /* */ }
  try { localStorage.removeItem(STORE); } catch { /* */ }
}
/** Le rappel de cet élément est-il programmé dans le système ? (affichage dans la feuille « Rappel ») */
export const localCovers = (itemId) => Object.values(loadStore()).some((v) => v.id === itemId);
export const localCount = () => Object.keys(loadStore()).length;

/** Notification immédiate (bouton « Tester », rappels hors programmation). */
export async function showLocalNow(c) {
  await ensureChannel();
  const e = { id: c.tag || 'voyage-now', key: String(Date.now()), at: Date.now(), title: c.title, body: c.body, url: c.url || './' };
  const n = toNative(e, Date.now() + 1000);
  n.extra.test = true;
  await (await mod()).LocalNotifications.schedule({ notifications: [n] });
  return 'local';
}

/** Écoute : toucher une notification → onOpen(url) ; notification reçue app ouverte → onDelivered. */
export async function initLocalNotifications({ onOpen, onDelivered } = {}) {
  if (!isNative) return;
  await refreshLocalPermission();
  const L = (await mod()).LocalNotifications;
  // l'événement est conservé par Capacitor jusqu'à l'écoute : fonctionne aussi au démarrage à froid
  L.addListener('localNotificationActionPerformed', ({ notification }) => {
    const x = notification?.extra || {};
    if (x.id && x.key && !x.test) onDelivered?.(x.id, x.key);
    if (typeof x.url === 'string') onOpen?.(x.url);
  });
  L.addListener('localNotificationReceived', (n) => {
    const x = n?.extra || {};
    if (x.id && x.key && !x.test) onDelivered?.(x.id, x.key);
  });
}
