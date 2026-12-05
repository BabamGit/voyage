// Pièces jointes (cartes d'embarquement, billets, confirmations…)
// - stockage local : IndexedDB (voyages locaux + copie hors-ligne des voyages partagés)
// - voyages partagés : envoi au serveur (PUT), file d'attente si hors-ligne
import { sniffType, LIMITS } from '../shared/ops.js';

const DB = 'voyage-files', STORE = 'files';
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('IndexedDB'));
  });
}
export const saveLocal = (id, rec) => tx('readwrite', (s) => s.put({ ...rec, savedAt: Date.now() }, id));
export const getLocal = (id) => tx('readonly', (s) => s.get(id));
export const deleteLocal = (id) => tx('readwrite', (s) => s.delete(id));
export const localKeys = () => tx('readonly', (s) => s.getAllKeys());
export async function hasLocal(id) { try { return (await localKeys()).includes(id); } catch { return false; } }

export function newFileId() {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_'); // 24 caractères
}
export const fileUrl = (tripId, id) => `./api/trips/${encodeURIComponent(tripId)}/files/${encodeURIComponent(id)}`;

export const fmtSize = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} Ko` : `${(n / 1024 / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`);

// Prépare un fichier choisi : vérifie le type réel, convertit les photos en JPEG (HEIC, orientation),
// réduit les très grandes images tout en gardant une bonne netteté pour les codes-barres.
export async function prepareFile(file) {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  let mime = sniffType(head);
  if (!mime) throw new Error('Format non pris en charge : choisissez un PDF ou une image (JPEG, PNG, WebP, HEIC).');
  let blob = file;
  const baseName = (file.name || 'document').replace(/\.[a-z0-9]+$/i, '');
  let name = file.name || (mime === 'application/pdf' ? 'document.pdf' : 'photo.jpg');
  if (mime !== 'application/pdf') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const MAX = 2600;
      const k = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
      const needs = mime === 'image/heic' || k < 1 || file.size > 4 * 1024 * 1024;
      if (needs) {
        const c = document.createElement('canvas');
        c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
        const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(bmp, 0, 0, c.width, c.height);
        const out = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
        if (out) { blob = out; mime = 'image/jpeg'; name = `${baseName}.jpg`; }
      }
      bmp.close?.();
    } catch {
      if (mime === 'image/heic') { /* navigateur sans décodeur HEIC : on garde l'original */ }
    }
  }
  if (blob.size > LIMITS.fileSize) throw new Error(`Fichier trop volumineux (${fmtSize(blob.size)}) : 10 Mo maximum.`);
  return { blob, mime, name: name.slice(0, 120), size: blob.size };
}

/* ------------------------- Envoi au serveur (file d'attente) ------------------------- */
const QKEY = 'voyage.uploads.v1';
const queue = () => { try { return JSON.parse(localStorage.getItem(QKEY)) || []; } catch { return []; } };
const setQueue = (q) => localStorage.setItem(QKEY, JSON.stringify(q));
export const pendingUploads = () => queue();
export const isPendingUpload = (id) => queue().some((u) => u.id === id);

export function enqueueUpload(tripId, id) {
  const q = queue();
  if (!q.some((u) => u.id === id && u.tripId === tripId)) { q.push({ tripId, id, tries: 0 }); setQueue(q); }
  return flushUploads();
}

let flushing = null;
// Porte d'envoi : on attend que les opérations du voyage (qui référencent le fichier) soient
// parvenues au serveur, sinon son ménage pourrait supprimer un fichier encore « orphelin ».
let gate = () => true;
export const setUploadGate = (fn) => { gate = fn; };
const listeners = new Set();
export const onUploadsChange = (fn) => listeners.add(fn);
let again = false;
export function flushUploads() {
  if (flushing) { again = true; return flushing; }
  flushing = (async () => {
    const tried = new Set();
    for (let u; (u = queue().find((x) => !tried.has(x.tripId + '/' + x.id)));) {
      tried.add(u.tripId + '/' + u.id);
      if (!gate(u.tripId)) continue;
      try {
        const rec = await getLocal(u.id);
        const drop = () => setQueue(queue().filter((x) => !(x.id === u.id && x.tripId === u.tripId)));
        if (!rec) { drop(); continue; }
        const r = await fetch(fileUrl(u.tripId, u.id), { method: 'PUT', headers: { 'Content-Type': rec.mime }, body: rec.blob });
        if (r.ok || r.status === 409 || r.status === 404) drop();
        else if (r.status === 413 || r.status === 415 || r.status === 507) {
          drop();
          const error = (await r.json().catch(() => ({}))).error || 'Envoi refusé';
          listeners.forEach((fn) => fn({ error, id: u.id }));
        } else break; // erreur temporaire : on réessaiera
      } catch { break; } // hors-ligne
    }
    listeners.forEach((fn) => fn({}));
  })().finally(() => { // (sans await, l'IIFE finirait avant l'affectation : d'où le finally)
    flushing = null;
    if (again) { again = false; setTimeout(flushUploads, 0); }
  });
  return flushing;
}
window.addEventListener('online', () => flushUploads());
setInterval(() => { if (queue().length && navigator.onLine) flushUploads(); }, 20000);

/* ------------------------------ Lecture d'un fichier ------------------------------ */
// Renvoie le Blob d'une pièce jointe : d'abord la copie locale (hors-ligne), sinon le serveur
// (et on garde une copie pour la prochaine fois — utile à l'aéroport).
export async function getAttachmentBlob(trip, att) {
  const local = await getLocal(att.id).catch(() => null);
  if (local?.blob) return { blob: local.blob, offline: true };
  if (!trip.shared) throw Object.assign(new Error('Fichier introuvable sur cet appareil'), { code: 'missing' });
  let r;
  try { r = await fetch(fileUrl(trip.id, att.id), { cache: 'no-store' }); }
  catch { throw Object.assign(new Error('Hors-ligne : ce document n’a pas encore été téléchargé sur cet appareil'), { code: 'offline' }); }
  if (r.status === 404) throw Object.assign(new Error('Le document est en cours d’envoi par son auteur, réessayez dans un instant'), { code: 'pending' });
  if (!r.ok) throw Object.assign(new Error(`Erreur ${r.status}`), { code: 'http' });
  const blob = await r.blob();
  await saveLocal(att.id, { blob, mime: att.mime, name: att.name, tripId: trip.id }).catch(() => {});
  return { blob, offline: true };
}

// Télécharge à l'avance (cartes d'embarquement et billets en priorité) pour l'usage hors-ligne
// Renvoie { n: fichiers téléchargés, pending: fichiers pas encore envoyés par leur auteur }
export async function prefetchTrip(trip, kinds = ['boarding', 'ticket']) {
  if (!trip.shared || !navigator.onLine) return { n: 0, pending: 0 };
  let n = 0, pending = 0;
  const keys = new Set(await localKeys().catch(() => []));
  for (const it of trip.items) for (const a of it.attachments || []) {
    if (keys.has(a.id) || !kinds.includes(a.kind)) continue;
    try { await getAttachmentBlob(trip, a); n++; } catch (e) { if (e.code === 'pending') pending++; }
  }
  return { n, pending };
}

// Ménage local : supprime les fichiers qui ne sont plus référencés par aucun voyage de l'appareil
export async function gcLocal(trips) {
  const refs = new Set(trips.flatMap((t) => t.items.flatMap((i) => (i.attachments || []).map((a) => a.id))));
  const pend = new Set(queue().map((u) => u.id));
  const d = await db();
  await new Promise((resolve) => {
    const t = d.transaction(STORE, 'readwrite');
    const req = t.objectStore(STORE).openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return;
      if (!refs.has(c.key) && !pend.has(c.key) && Date.now() - (c.value.savedAt || 0) > 60000) c.delete();
      c.continue();
    };
    t.oncomplete = resolve; t.onerror = resolve;
  });
}

// Est-ce que la pièce jointe est disponible sans réseau ?
export async function offlineSet() { try { return new Set(await localKeys()); } catch { return new Set(); } }
