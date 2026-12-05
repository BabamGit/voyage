// Pré-téléchargement des tuiles OpenStreetMap pour un voyage (hors-ligne).
// Respecte la politique d'usage OSM : User-Agent explicite via le navigateur, zoom limité, pause entre lots.
const TILES = 'voyage-tiles-v1';
const MAX_Z = 14;
const MIN_Z = 11;

export function tripBounds(trip) {
  const pts = [];
  for (const it of trip.items || []) {
    if (it.place) pts.push([it.place.lat, it.place.lon]);
    if (it.place2) pts.push([it.place2.lat, it.place2.lon]);
  }
  if (trip.destination) pts.push([trip.destination.lat, trip.destination.lon]);
  if (!pts.length) return null;
  let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
  for (const [la, lo] of pts) {
    minLat = Math.min(minLat, la); maxLat = Math.max(maxLat, la);
    minLon = Math.min(minLon, lo); maxLon = Math.max(maxLon, lo);
  }
  // marge ~3 km
  const pad = 0.03;
  return { minLat: minLat - pad, maxLat: maxLat + pad, minLon: minLon - pad, maxLon: maxLon + pad };
}

function tileRange(bounds, z) {
  const n = 2 ** z;
  const lat2y = (lat) => {
    const r = (lat * Math.PI) / 180;
    return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  };
  const lon2x = (lon) => Math.floor(((lon + 180) / 360) * n);
  let x0 = lon2x(bounds.minLon), x1 = lon2x(bounds.maxLon);
  let y0 = lat2y(bounds.maxLat), y1 = lat2y(bounds.minLat);
  x0 = Math.max(0, x0); x1 = Math.min(n - 1, x1);
  y0 = Math.max(0, y0); y1 = Math.min(n - 1, y1);
  return { x0, x1, y0, y1 };
}

export function estimateTiles(trip, { minZ = MIN_Z, maxZ = MAX_Z } = {}) {
  const b = tripBounds(trip);
  if (!b) return { count: 0, bytes: 0 };
  let count = 0;
  for (let z = minZ; z <= maxZ; z++) {
    const { x0, x1, y0, y1 } = tileRange(b, z);
    count += (x1 - x0 + 1) * (y1 - y0 + 1);
  }
  // ~15 Ko / tuile en moyenne
  return { count, bytes: count * 15 * 1024, bounds: b, minZ, maxZ };
}

export async function cachedTileCount() {
  try {
    const c = await caches.open(TILES);
    return (await c.keys()).length;
  } catch { return 0; }
}

/**
 * Télécharge les tuiles. onProgress({ done, total, bytes }).
 * Annulable via signal.
 */
export async function prefetchTiles(trip, { minZ = MIN_Z, maxZ = MAX_Z, signal, onProgress } = {}) {
  const est = estimateTiles(trip, { minZ, maxZ });
  if (!est.count) return { done: 0, total: 0 };
  const c = await caches.open(TILES);
  let done = 0, bytes = 0;
  const urls = [];
  for (let z = minZ; z <= maxZ; z++) {
    const { x0, x1, y0, y1 } = tileRange(est.bounds, z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      urls.push(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`);
    }
  }
  const total = urls.length;
  // lots de 4, pause 80 ms (politesse OSM)
  for (let i = 0; i < urls.length; i += 4) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const batch = urls.slice(i, i + 4);
    await Promise.all(batch.map(async (url) => {
      try {
        if (await c.match(url)) { done++; return; }
        const r = await fetch(url, { mode: 'cors', credentials: 'omit', signal });
        if (r.ok || r.type === 'opaque') {
          await c.put(url, r.clone());
          bytes += +(r.headers.get('content-length') || 15000);
        }
      } catch { /* tuile manquante : on continue */ }
      done++;
    }));
    onProgress?.({ done, total, bytes });
    await new Promise((r) => setTimeout(r, 80));
  }
  return { done, total, bytes };
}
