import { simplifyLatLngs } from './geo-simplify.js';
// Itinéraires routiers : Google (bibliothèque « routes » de Maps JavaScript API, clé navigateur restreinte)
// quand la clé est disponible, sinon OSRM (gratuit, sans clé) en repli automatique, requête par requête.
// Voiture : serveur de démo OSRM ; à pied : serveurs FOSSGIS (routing.openstreetmap.de).
// Cache mémoire + localStorage (résultats Google marqués src:'g'), file d'attente, repli en ligne droite si échec.
export const MODES = {
  driving: { label: 'Voiture', icon: '🚗', gmaps: 'driving', google: 'DRIVING', url: 'https://router.project-osrm.org/route/v1/driving/' },
  foot: { label: 'À pied', icon: '🚶', gmaps: 'walking', google: 'WALKING', url: 'https://routing.openstreetmap.de/routed-foot/route/v1/driving/' },
};
const MAX_WP = 25;
// Google : 10 étapes intermédiaires maximum par requête (tarif « Essentials », quota gratuit le plus large)
const MAX_WP_GOOGLE = 12;
const LS_KEY = 'voyage.routes.v1';
const LS_MAX = 150;

const mem = new Map();
let persisted = {};
try { persisted = JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { persisted = {}; }
const failed = new Map(); // clé -> date d'échec (on ne réessaie pas avant 60 s)
const inflight = new Map();
const upgrading = new Set();

const keyOf = (mode, pts) => mode + ':' + pts.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(';');

function persist(key, val) {
  delete persisted[key]; // réinsertion en fin (les plus anciens sont élagués d'abord)
  persisted[key] = val;
  const keys = Object.keys(persisted);
  if (keys.length > LS_MAX) for (const k of keys.slice(0, keys.length - LS_MAX)) delete persisted[k];
  try { localStorage.setItem(LS_KEY, JSON.stringify(persisted)); } catch { /* quota : tant pis */ }
}

/* ---------------------------- Fournisseur Google ---------------------------- */
// provider() -> Promise<{ Route } | null> (null : pas de clé, hors-ligne ou Google indisponible)
let provider = () => Promise.resolve(null);
let googleOff = false; // erreur d'autorisation : on n'insiste plus pendant cette session
export function setGoogleProvider(fn) { provider = fn; }
export function disableGoogleRouting() { googleOff = true; }
async function googleLib() {
  if (googleOff) return null;
  try {
    return await Promise.race([provider(), new Promise((r) => setTimeout(() => r(null), 15000))]);
  } catch { return null; }
}

// Requêtes en cours ou en attente (pour regrouper les rafraîchissements d'affichage)
let pendingCount = 0;
export const pendingRoutes = () => pendingCount;

// Résultat déjà connu (synchrone) : { coords:[[lat,lon]...], legs:[{distance,duration}], src? } ou null
export function cachedRoute(mode, pts) {
  if (pts.length < 2) return null;
  const k = keyOf(mode, pts);
  return mem.get(k) || persisted[k] || null;
}

let lastOsrm = 0, lastGoogle = 0;
const queue = [];
let running = false;
async function pump() {
  if (running) return;
  running = true;
  while (queue.length) {
    const job = queue.shift();
    try { job.resolve(await job.run()); } catch (e) { job.reject(e); }
  }
  running = false;
}
function enqueue(run) {
  return new Promise((resolve, reject) => { queue.push({ run, resolve, reject }); pump(); });
}

function simplify(line) {
  return simplifyLatLngs(line, { meters: 8, maxPoints: 220 });
}

async function fetchOsrm(mode, pts) {
  const wait = Math.max(0, lastOsrm + 1000 - Date.now());
  if (wait) await new Promise((r) => setTimeout(r, wait));
  lastOsrm = Date.now();
  const coords = pts.map((p) => `${p[1].toFixed(6)},${p[0].toFixed(6)}`).join(';');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetch(`${MODES[mode].url}${coords}?overview=full&geometries=geojson&steps=false`, { signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    if (d.code !== 'Ok' || !d.routes?.length) throw new Error(d.code || 'NoRoute');
    const route = d.routes[0];
    // simplification légère pour le cache : 1 point sur n au-delà de 400 points
    const line = simplify(route.geometry.coordinates.map(([lon, lat]) => [+lat.toFixed(5), +lon.toFixed(5)]));
    return { coords: line, legs: route.legs.map((l) => ({ distance: l.distance, duration: l.duration })) };
  } finally { clearTimeout(timer); }
}

const num = (v) => (typeof v === 'function' ? v() : v);
async function fetchGoogle(lib, mode, pts) {
  if (googleOff) throw new Error('google-off'); // coupé pendant l'attente dans la file
  const wait = Math.max(0, lastGoogle + 150 - Date.now());
  if (wait) await new Promise((r) => setTimeout(r, wait));
  lastGoogle = Date.now();
  const ll = (p) => ({ lat: p[0], lng: p[1] });
  const req = {
    origin: ll(pts[0]),
    destination: ll(pts[pts.length - 1]),
    travelMode: MODES[mode].google,
    fields: ['path', 'legs'],
    polylineQuality: 'HIGH_QUALITY',
    language: 'fr',
  };
  if (pts.length > 2) req.intermediates = pts.slice(1, -1).map((p) => ({ location: ll(p) }));
  if (mode === 'driving') req.routingPreference = 'TRAFFIC_UNAWARE';
  let timer;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), 15000); });
  try {
    const res = await Promise.race([lib.Route.computeRoutes(req), timeout]);
    const route = res?.routes?.[0];
    if (!route?.path?.length || !route.legs || route.legs.length !== pts.length - 1) throw new Error('NoRoute');
    const line = simplify(route.path.map((p) => [+num(p.lat).toFixed(5), +num(p.lng).toFixed(5)]));
    const legs = route.legs.map((l) => ({
      distance: Number(l.distanceMeters) || 0,
      duration: (Number(l.durationMillis ?? l.staticDurationMillis) || 0) / 1000,
    }));
    return { coords: line, legs };
  } finally { clearTimeout(timer); }
}

// Un paquet de points : Google d'abord (si disponible), OSRM en repli.
async function fetchChunk(lib, mode, pts, googleOnly = false) {
  if (lib && !googleOff) {
    try { return { ...(await enqueue(() => fetchGoogle(lib, mode, pts))), src: 'g' }; } catch (e) {
      if (/auth|denied|permission|api.?key|referer|referrer|not.?activated|billing/i.test(String(e?.message || e) + ' ' + String(e?.code || ''))) googleOff = true;
      if (e?.message !== 'google-off') console.warn('Voyage : itinéraire Google indisponible, repli OSRM', e?.message || e);
      if (googleOnly) throw e;
    }
  }
  if (googleOnly) throw new Error('google-off');
  return enqueue(() => fetchOsrm(mode, pts));
}

async function compute(mode, pts, googleOnly = false) {
  const lib = await googleLib();
  const step = lib && !googleOff ? MAX_WP_GOOGLE : MAX_WP;
  const out = { coords: [], legs: [] };
  let allGoogle = true;
  for (let i = 0; i < pts.length - 1; i += step - 1) {
    const chunk = pts.slice(i, i + step);
    const r = await fetchChunk(lib, mode, chunk, googleOnly);
    if (r.src !== 'g') allGoogle = false;
    out.coords.push(...(out.coords.length ? r.coords.slice(1) : r.coords));
    out.legs.push(...r.legs);
  }
  if (allGoogle) out.src = 'g';
  return out;
}

function track(p) {
  pendingCount++;
  return p.finally(() => { pendingCount--; });
}

// Calcule (ou récupère) l'itinéraire passant par tous les points, découpé par paquets.
export async function getRoute(mode, pts) {
  if (pts.length < 2) return null;
  const k = keyOf(mode, pts);
  const hit = cachedRoute(mode, pts);
  if (hit) return hit;
  if (failed.has(k) && Date.now() - failed.get(k) < 60000) return null;
  if (inflight.has(k)) return inflight.get(k);
  const p = track((async () => {
    try {
      const out = await compute(mode, pts);
      mem.set(k, out); persist(k, out);
      return out;
    } catch {
      failed.set(k, Date.now());
      return null;
    } finally { inflight.delete(k); }
  })());
  inflight.set(k, p);
  return p;
}

// Itinéraire en cache calculé par OSRM : on le remplace une fois par celui de Google si la clé est disponible.
// Résout avec le nouvel itinéraire (ou null si rien n'a changé).
export function upgradeRoute(mode, pts) {
  const k = keyOf(mode, pts);
  const hit = cachedRoute(mode, pts);
  if (!hit || hit.src === 'g' || googleOff || upgrading.has(k) || inflight.has(k)) return Promise.resolve(null);
  if (failed.has('up:' + k) && Date.now() - failed.get('up:' + k) < 10 * 60000) return Promise.resolve(null);
  upgrading.add(k);
  return track((async () => {
    try {
      const lib = await googleLib();
      if (!lib || googleOff) { failed.set('up:' + k, Date.now()); return null; }
      const out = await compute(mode, pts, true);
      if (out.src !== 'g') { failed.set('up:' + k, Date.now()); return null; }
      mem.set(k, out); persist(k, out);
      return out;
    } catch { failed.set('up:' + k, Date.now()); return null; } finally { upgrading.delete(k); }
  })());
}

export const fmtDistance = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: m < 10000 ? 1 : 0 })} km`);
export function fmtDuration(s) {
  const min = Math.max(1, Math.round(s / 60));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), r = min % 60;
  return r ? `${h} h ${String(r).padStart(2, '0')}` : `${h} h`;
}

export const gmapsUrl = (place, mode = 'driving') =>
  `https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lon}&travelmode=${MODES[mode]?.gmaps || 'driving'}`;
