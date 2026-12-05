// Synchronisation des voyages avec le serveur Voyage (API + Server-Sent Events).
// Session complète : tous les voyages du compte. Lien trip-scopé : un seul voyage.
import { applyOps } from '../shared/ops.js';
import { deviceId } from './device.js';

const API = './api';
export const clientId = Math.random().toString(36).slice(2) + Date.now().toString(36);

/** Identifiant compatible serveur (22–64 chars base64url). */
export function newTripId() {
  const a = new Uint8Array(18);
  crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export const isServerTripId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{22,64}$/.test(id);

/**
 * Télécharge des voyages manquants en parallèle (concurrence limitée).
 * Un échec sur un voyage n'empêche pas les autres.
 * summaries : { id } ou id. present(id) vrai → ignoré. fetchOne(id) → voyage ou vide.
 */
export async function pullMissing(summaries, { present = () => false, fetchOne, concurrency = 4 } = {}) {
  const todo = [];
  for (const s of summaries || []) {
    const id = typeof s === 'string' ? s : s?.id;
    if (id && !present(id)) todo.push(id);
  }
  if (!todo.length || typeof fetchOne !== 'function') return [];
  const out = [];
  let cursor = 0;
  const workers = Math.max(1, Math.min(concurrency, todo.length));
  async function worker() {
    while (cursor < todo.length) {
      const id = todo[cursor++];
      try {
        const trip = await fetchOne(id);
        if (trip) out.push(trip);
      } catch { /* un voyage en échec n'arrête pas les autres */ }
    }
  }
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return out;
}

let available = null;
export async function serverAvailable() {
  if (available !== null) return available;
  try {
    const r = await fetch(`${API}/health`, { cache: 'no-store' });
    available = r.ok && (await r.json()).ok === true;
  } catch { available = false; }
  return available;
}
export function resetServerAvailable() { available = null; }

async function call(method, url, body) {
  const r = await fetch(url, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), 'X-Voyage-Device': deviceId() },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  let data = {};
  try { data = await r.json(); } catch { /* vide */ }
  if (!r.ok) throw Object.assign(new Error(data.error || `Erreur ${r.status}`), { status: r.status, data });
  return data;
}

export const createRemote = (trip) => call('POST', `${API}/trips`, { trip }).then((d) => d.trip);
export const fetchRemote = (id) => call('GET', `${API}/trips/${encodeURIComponent(id)}`).then((d) => d.trip);
export const deleteRemote = (id) => call('DELETE', `${API}/trips/${encodeURIComponent(id)}`);
let lastUsage = null;
/** Dernier décompte renvoyé par GET /api/trips : { limit, used, remaining } ou null. */
export function lastTripUsage() { return lastUsage; }
export const listRemote = () => call('GET', `${API}/trips`).then((d) => {
  if (d && typeof d.usage?.used === 'number') lastUsage = d.usage;
  return d.trips || [];
});
/** Crée ou récupère (idempotent si déjà présent). Conserve l'id s'il est valide. */
export const upsertRemote = (trip) => {
  const aiTicket = trip?.aiTicket;
  const payload = { ...trip };
  delete payload.aiTicket;
  return call('POST', `${API}/trips`, { trip: payload, ...(aiTicket ? { aiTicket } : {}) }).then((d) => ({ trip: d.trip, existed: !!d.existed }));
};
export const putRemote = (trip, { force = false } = {}) =>
  call('PUT', `${API}/trips/${encodeURIComponent(trip.id)}`, { trip, force }).then((d) => d.trip);

const strip = (t) => { const { pending, shared, needsUpload, ...rest } = t; return rest; };

/**
 * Gestionnaire de synchronisation.
 * hooks.getTrip(id) ; hooks.replace(id, trip) ; hooks.onStatus ; hooks.onRemoteChange
 * hooks.onDeleted(id) ; hooks.onListTrip(summary) ; hooks.onListDeleted(id) ; hooks.sharedIds()
 */
export function createSync(hooks) {
  let es = null, esId = null, pollTimer = null, retryTimer = null, sending = false;
  let listEs = null, listPoll = null;
  let status = 'idle';
  const setStatus = (s) => { if (s !== status) { status = s; hooks.onStatus(s); } };

  function receive(remote) {
    const local = hooks.getTrip(remote.id);
    if (!local) {
      // Nouveau voyage depuis un autre appareil
      hooks.replace(remote.id, { ...remote, shared: true, pending: [] });
      hooks.onRemoteChange?.(remote.id);
      return;
    }
    if (local.version && remote.version < local.version) return;
    const pending = local.pending || [];
    const merged = applyOps(structuredClone(strip(remote)), pending.flatMap((p) => p.ops));
    merged.shared = true;
    merged.pending = pending;
    merged.needsUpload = false;
    const changed = JSON.stringify(strip(merged)) !== JSON.stringify(strip(local));
    hooks.replace(remote.id, merged);
    if (changed) hooks.onRemoteChange(remote.id);
  }

  async function flush() {
    if (sending) return;
    sending = true;
    try {
      // Créations hors-ligne en attente
      for (const id of hooks.pendingCreateIds?.() || []) {
        const t = hooks.getTrip(id);
        if (!t?.needsUpload) continue;
        try {
          const payload = strip(t);
          if (!isServerTripId(payload.id)) payload.id = newTripId();
          const { trip: remote } = await upsertRemote(payload);
          if (remote.id !== id) hooks.remapId?.(id, remote.id);
          const cur = hooks.getTrip(remote.id) || t;
          const next = { ...cur, ...remote, id: remote.id, shared: true, pending: cur.pending || [], needsUpload: false };
          delete next.aiTicket;
          hooks.replace(remote.id, next);
          hooks.onUploaded?.(remote.id);
        } catch (e) {
          if (e.status === 401) return;
          setStatus('offline');
          clearTimeout(retryTimer);
          retryTimer = setTimeout(flush, 5000);
          return;
        }
      }
      for (const id of hooks.sharedIds()) {
        let t = hooks.getTrip(id);
        while (t?.pending?.length) {
          const batch = t.pending[0];
          try {
            const { trip } = await call('POST', `${API}/trips/${encodeURIComponent(id)}/ops`, { ops: batch.ops, clientId, device: deviceId() });
            t = hooks.getTrip(id);
            t.pending = t.pending.filter((p) => p.key !== batch.key);
            hooks.replace(id, t);
            receive(trip);
            t = hooks.getTrip(id);
          } catch (e) {
            if (e.status === 404) { t.pending = []; hooks.replace(id, t); hooks.onStatus('missing'); break; }
            if (e.status === 400 || e.status === 413) { t.pending.shift(); hooks.replace(id, t); continue; }
            // mode comptes : membre en lecture seule → modifications locales abandonnées, version serveur rechargée
            if (e.status === 403) {
              t.pending = []; hooks.replace(id, t); hooks.onStatus('readonly');
              try { receive(await call('GET', `${API}/trips/${encodeURIComponent(id)}`).then((d) => d.trip)); } catch { /* */ }
              break;
            }
            setStatus('offline');
            clearTimeout(retryTimer);
            retryTimer = setTimeout(flush, 5000);
            return;
          }
        }
      }
      if (esId) setStatus(es?.readyState === 1 ? 'live' : 'syncing');
      else if (listEs?.readyState === 1) setStatus('live');
    } finally { sending = false; }
  }

  function push(id, ops) {
    const t = hooks.getTrip(id);
    if (!t?.shared || !ops.length) return;
    t.pending = [...(t.pending || []), { key: Math.random().toString(36).slice(2), ops }];
    hooks.replace(id, t);
    setStatus('syncing');
    flush();
  }

  function watch(id) {
    unwatch();
    esId = id;
    setStatus('syncing');
    const poll = async () => {
      try {
        receive(await fetchRemote(id));
        if (es?.readyState !== 1) setStatus('polling');
      } catch (e) {
        if (e.status === 404) { setStatus('missing'); es?.close(); es = null; return; }
        if (status !== 'missing') setStatus('offline');
      }
    };
    fetchRemote(id).then((trip) => {
      if (esId !== id) return;
      receive(trip);
      if ('EventSource' in window) {
        es = new EventSource(`${API}/trips/${encodeURIComponent(id)}/events`);
        es.addEventListener('trip', (ev) => { try { receive(JSON.parse(ev.data).trip); if (!hooks.getTrip(id)?.pending?.length) setStatus('live'); } catch { /* */ } });
        es.addEventListener('deleted', () => { unwatch(); hooks.onDeleted?.(id); });
        es.onerror = () => { if (status !== 'missing') setStatus('offline'); };
      }
      setStatus(es?.readyState === 1 ? 'live' : 'polling');
      flush();
    }).catch((e) => {
      if (esId !== id) return;
      setStatus(e.status === 404 ? 'missing' : 'offline');
    });
    pollTimer = setInterval(() => { if (status !== 'missing' && (!es || es.readyState !== 1)) poll(); }, 15000);
  }

  function unwatch() {
    es?.close(); es = null; esId = null;
    clearInterval(pollTimer);
    if (!listEs) setStatus('idle');
  }

  function watchList() {
    unwatchList();
    const pull = async () => {
      try {
        const summaries = await listRemote();
        hooks.onUsage?.(lastTripUsage());
        const missing = [];
        for (const s of summaries) {
          if (!hooks.getTrip(s.id)) missing.push(s);
          else hooks.onListTrip?.(s);
        }
        await pullMissing(missing, {
          fetchOne: async (id) => {
            const s = missing.find((x) => x.id === id);
            const remote = await fetchRemote(id);
            receive({ ...remote, ...(s?.role ? { role: s.role } : {}) });
            return remote;
          },
        });
        setStatus(listEs?.readyState === 1 ? 'live' : 'polling');
      } catch (e) {
        if (e.status !== 401) setStatus('offline');
      }
    };
    if ('EventSource' in window) {
      listEs = new EventSource(`${API}/trips/events`);
      listEs.addEventListener('list', (ev) => {
        try {
          const { trips: summaries, usage } = JSON.parse(ev.data);
          if (usage) hooks.onUsage?.(usage);
          pullMissing((summaries || []).filter((s) => s?.id && !hooks.getTrip(s.id)), {
            present: (id) => !!hooks.getTrip(id),
            fetchOne: async (id) => {
              const s = (summaries || []).find((x) => x.id === id);
              const remote = await fetchRemote(id);
              receive({ ...remote, ...(s?.role ? { role: s.role } : {}) });
              return remote;
            },
          }).catch(() => {});
        } catch { /* */ }
      });
      listEs.addEventListener('trip', (ev) => {
        try {
          const { trip: s } = JSON.parse(ev.data);
          if (!s?.id) return;
          if (!hooks.getTrip(s.id)) fetchRemote(s.id).then((remote) => receive({ ...remote, ...(s.role ? { role: s.role } : {}) })).catch(() => {});
          else hooks.onListTrip?.(s);
        } catch { /* */ }
      });
      listEs.addEventListener('deleted', (ev) => {
        try { hooks.onListDeleted?.(JSON.parse(ev.data).id); } catch { /* */ }
      });
      listEs.onerror = () => setStatus('offline');
    }
    pull();
    listPoll = setInterval(() => { if (!listEs || listEs.readyState !== 1) pull(); }, 20000);
    flush();
  }

  function unwatchList() {
    listEs?.close(); listEs = null;
    clearInterval(listPoll);
  }

  window.addEventListener('online', () => { available = null; flush(); });
  return { push, watch, unwatch, watchList, unwatchList, flush, status: () => status };
}
