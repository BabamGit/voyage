import { saveBlob } from './native.js';
// Sauvegarde complète d'un voyage (données + pièces jointes) en un fichier .voyage (JSON).
import { getLocal } from './files.js';

const b64 = async (blob) => {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
};
export async function exportVoyageFile(trip) {
  const files = {};
  for (const it of trip.items || []) for (const a of it.attachments || []) {
    if (files[a.id]) continue;
    const rec = await getLocal(a.id).catch(() => null);
    if (!rec?.blob) continue;
    files[a.id] = { mime: a.mime || rec.mime, name: a.name || rec.name, data: await b64(rec.blob) };
  }
  const payload = {
    format: 'voyage/v1',
    exportedAt: new Date().toISOString(),
    trip: { ...trip, pending: undefined },
    files,
  };
  const name = `${(trip.name || 'voyage').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-') || 'voyage'}.voyage`;
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  return { blob, name, fileCount: Object.keys(files).length, bytes: blob.size };
}

export function downloadBlob(blob, name) {
  // web : téléchargement ; app native : fichier + feuille de partage
  return saveBlob(blob, name);
}
