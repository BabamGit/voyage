// Persistance des voyages : IndexedDB (robuste, gros volumes) + miroir localStorage (compat).
// Snapshots locaux (N dernières versions) pour restaurer si le serveur perd les données.
import { cleanTrip } from '../shared/ops.js';

const LS_KEY = 'voyage.trips.v1';
const DB_NAME = 'voyage-data';
const DB_VER = 1;
const SNAP_KEEP = 8;

let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('trips')) d.createObjectStore('trips', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
      if (!d.objectStoreNames.contains('snaps')) {
        const s = d.createObjectStore('snaps', { keyPath: 'key' });
        s.createIndex('byTrip', 'tripId', { unique: false });
      }
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('IndexedDB'));
  }));
}

export const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);

function fromLS() {
  try {
    const data = JSON.parse(localStorage.getItem(LS_KEY));
    return Array.isArray(data) ? data.filter((t) => t && t.id && Array.isArray(t.items)) : [];
  } catch { return []; }
}

/** Charge les voyages (migration auto depuis localStorage). */
export async function loadTrips() {
  try {
    const d = await db();
    const all = await new Promise((resolve, reject) => {
      const t = d.transaction('trips', 'readonly');
      const r = t.objectStore('trips').getAll();
      r.onsuccess = () => resolve(r.result || []);
      r.onerror = () => reject(r.error);
    });
    if (all.length) return all.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
  } catch { /* IDB indisponible */ }
  const ls = fromLS();
  if (ls.length) {
    try { await saveTrips(ls); } catch { /* */ }
  }
  return ls;
}

/** Sauvegarde synchrone-like : écrit IDB + localStorage. Retourne false si les deux échouent. */
export async function saveTrips(trips) {
  let ok = false;
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(trips));
    ok = true;
  } catch { /* quota */ }
  try {
    const d = await db();
    await new Promise((resolve, reject) => {
      const t = d.transaction('trips', 'readwrite');
      const s = t.objectStore('trips');
      s.clear();
      for (const trip of trips) s.put({ ...trip, updatedAt: trip.updatedAt || Date.now() });
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
    ok = true;
    setMeta('lastSave', Date.now());
  } catch { /* */ }
  return ok;
}

export async function setMeta(k, v) {
  try { await tx('meta', 'readwrite', (s) => s.put(v, k)); } catch { /* */ }
}
export async function getMeta(k) {
  try { return await tx('meta', 'readonly', (s) => s.get(k)); } catch { return null; }
}

/** Instantané d'un voyage (avant synchro risquée ou périodiquement). */
export async function snapshotTrip(trip, reason = 'auto') {
  if (!trip?.id) return;
  const key = `${trip.id}:${Date.now()}`;
  const snap = { key, tripId: trip.id, at: Date.now(), reason, trip: structuredClone(trip) };
  try {
    const d = await db();
    await new Promise((resolve, reject) => {
      const t = d.transaction('snaps', 'readwrite');
      const s = t.objectStore('snaps');
      s.put(snap);
      const idx = s.index('byTrip');
      const req = idx.getAll(trip.id);
      req.onsuccess = () => {
        const list = (req.result || []).sort((a, b) => b.at - a.at);
        for (const old of list.slice(SNAP_KEEP)) s.delete(old.key);
      };
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  } catch { /* */ }
}

export async function listSnapshots(tripId) {
  try {
    const d = await db();
    return await new Promise((resolve, reject) => {
      const t = d.transaction('snaps', 'readonly');
      const req = t.objectStore('snaps').index('byTrip').getAll(tripId);
      req.onsuccess = () => resolve((req.result || []).sort((a, b) => b.at - a.at));
      req.onerror = () => reject(req.error);
    });
  } catch { return []; }
}

export async function getSnapshot(key) {
  try { return await tx('snaps', 'readonly', (s) => s.get(key)); } catch { return null; }
}

export function normalizeTrip(raw) {
  if (!raw || typeof raw !== 'object' || !raw.name) throw new Error('Voyage invalide');
  const items = (Array.isArray(raw.items) ? raw.items : []).map(({ attachments, ...it }, i) => ({
    ...it,
    id: uid(),
    order: Number.isFinite(+it?.order) ? +it.order : i,
  }));
  return { ...cleanTrip({ ...raw, items }), id: uid(), createdAt: Date.now() };
}

/** Demande au navigateur de ne pas effacer les données (PWA / Chrome). */
export async function requestPersistent() {
  try {
    if (!navigator.storage?.persist) return { persisted: false };
    const persisted = await navigator.storage.persist();
    await setMeta('persistAsked', true);
    return { persisted };
  } catch { return { persisted: false }; }
}

export async function storageEstimate() {
  try {
    if (!navigator.storage?.estimate) return null;
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    return { usage, quota, persisted: await navigator.storage.persisted?.() };
  } catch { return null; }
}

/** Efface IndexedDB + miroir localStorage (après déconnexion). */
export async function clearAllLocal() {
  try { localStorage.removeItem(LS_KEY); } catch { /* */ }
  try {
    const d = await db();
    await new Promise((resolve, reject) => {
      const t = d.transaction(['trips', 'meta', 'snaps'], 'readwrite');
      t.objectStore('trips').clear();
      t.objectStore('meta').clear();
      t.objectStore('snaps').clear();
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  } catch { /* */ }
  try {
    await new Promise((resolve, reject) => {
      const r = indexedDB.deleteDatabase(DB_NAME);
      r.onsuccess = () => resolve();
      r.onerror = () => reject(r.error);
      r.onblocked = () => resolve();
    });
    dbp = null;
  } catch { /* */ }
}
