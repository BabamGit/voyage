// Abonnement Web Push de cet appareil : le serveur Voyage envoie les rappels à l'heure dite,
// même application fermée (Android, ordinateur ; iPhone avec l'app installée, iOS 16.4+).
// Sans serveur (hébergement statique) ou sans permission : rien à faire, les rappels restent locaux.
import { upcomingReminders, setPushedKeys, getPrefs } from './reminders.js';
import { deviceId } from './device.js';
import { isNative } from './native.js';

const STATE = 'voyage.push.v1';
const DEVICE = 'voyage.device.v1';
const META = 'voyage-meta-v1';
const API = './api/push';

// app native : pas de Web Push (rappels en notifications locales, voir localnotif.js)
export const pushSupported = () => !isNative && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const pushState = () => { try { return JSON.parse(localStorage.getItem(STATE)) || null; } catch { return null; } };
const setState = (s) => localStorage.setItem(STATE, JSON.stringify(s));
// rappels confiés au serveur (« id@heure ») : le déclenchement local attend un peu pour éviter les doublons
setPushedKeys(() => { const s = pushState(); return s?.ok ? s.keys || [] : []; });

const b64ToBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
const sameKey = (buf, key) => {
  if (!buf) return false;
  const a = new Uint8Array(buf), b = b64ToBytes(key);
  return a.length === b.length && a.every((x, i) => x === b[i]);
};
const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + s.length; };

let serverKey; // undefined : inconnu ; null : pas de push sur ce serveur
async function getKey() {
  if (serverKey !== undefined) return serverKey;
  try {
    const r = await fetch(`${API}/key`, { cache: 'no-store' });
    serverKey = r.ok ? (await r.json()).key || null : null;
  } catch { return null; } // hors-ligne : on réessaiera
  return serverKey;
}

let running = null, again = false, lastSig = '';
export async function syncPush(getTrips, { force = false } = {}) {
  if (running) { again = true; return running; }
  running = (async () => {
    try { return await doSync(getTrips, force); }
    catch (e) { setState({ ok: false, sig: lastSig, error: String(e?.message || e).slice(0, 120), at: Date.now() }); return pushState(); }
  })().finally(() => { running = null; if (again) { again = false; syncPush(getTrips); } });
  return running;
}

async function doSync(getTrips, force) {
  if (!pushSupported() || Notification.permission !== 'granted') return null;
  const now = Date.now();
  // rappels dont l'heure est déjà passée : déclenchés localement tout de suite, pas par le serveur
  const list = upcomingReminders(getTrips(), now).filter((r) => r.at > now + 30000);
  const prefs = getPrefs();
  // voyages partagés suivis : alertes quand un autre participant modifie le voyage
  const follow = prefs.changes ? getTrips().filter((t) => t.shared).map((t) => t.id).sort() : [];
  const st = pushState();
  if (!list.length && !follow.length && !st?.ok) return st;
  const sig = hash(JSON.stringify([list, follow, prefs.changes]));
  lastSig = sig;
  if (!force && st?.ok && st.sig === sig && now - st.at < 12 * 3600e3) return st;
  // échec récent pour la même liste (navigateur sans service de push, serveur injoignable…) : pas d'acharnement
  if (!force && st && !st.ok && st.sig === sig && now - st.at < 10 * 60e3) return st;
  if (!navigator.onLine) return st;
  const key = await getKey();
  if (!key) { if (serverKey === null) setState({ ok: false, sig, error: 'unavailable', at: now }); return pushState(); }
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options?.applicationServerKey, key)) { await sub.unsubscribe().catch(() => {}); sub = null; }
  if (!sub) {
    if (!list.length && !follow.length) { setState({ ok: false, at: now }); return pushState(); }
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
  }
  const body = { subscription: sub.toJSON(), reminders: list, follow, prefs: { changes: prefs.changes } };
  const r = await fetch(`${API}/devices/${deviceId()}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
  if (!r.ok) throw new Error(`serveur ${r.status}`);
  // copie pour le service worker (renouvellement d'abonnement sans page ouverte)
  caches.open(META).then((c) => c.put('./__push-device', new Response(JSON.stringify({ url: `${API}/devices/${deviceId()}`, reminders: list, follow, prefs: body.prefs })))).catch(() => {});
  setState({ ok: true, sig, at: now, keys: list.map((x) => `${x.id}@${x.at}`), follow: follow.length });
  return pushState();
}

let timer = null;
export function schedulePushSync(getTrips, delay = 1500) {
  clearTimeout(timer);
  timer = setTimeout(() => syncPush(getTrips), delay);
}
// le rappel sera-t-il livré par le serveur ? (affichage dans la feuille « Rappel »)
export const pushCovers = (itemId) => !!pushState()?.ok && (pushState().keys || []).some((k) => k.startsWith(itemId + '@'));
