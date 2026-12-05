// Recherche de lieux : Google Places (New) via le serveur (/api/places/*, clé côté serveur uniquement),
// avec repli automatique sur Nominatim (OpenStreetMap) si Google est indisponible / non configuré / hors-ligne.
// Adresse d'un point (clic sur la carte) : toujours Nominatim.
//
// Nominatim (OpenStreetMap) — gratuit, sans clé.
// Politique d'usage : max 1 requête/seconde, pas d'autocomplétion agressive,
// attribution OSM. On applique : debounce côté UI, file 1 req/s, cache mémoire,
// annulation des requêtes obsolètes. Le navigateur envoie automatiquement le Referer
// (un User-Agent personnalisé ne peut pas être défini depuis un navigateur).
const ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const cache = new Map();
let lastCall = 0;

const sleep = (ms, signal) =>
  new Promise((res, rej) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); rej(new DOMException('Aborted', 'AbortError')); }, { once: true });
  });

function shortLabel(d) {
  const a = d.address || {};
  const first = d.name || d.display_name.split(',')[0];
  const city = a.city || a.town || a.village || a.municipality || a.county || '';
  const road = a.road ? `${a.house_number ? a.house_number + ' ' : ''}${a.road}` : '';
  const parts = [road && road !== first ? road : '', city && city !== first ? city : '', a.country || ''].filter(Boolean);
  return { title: first, subtitle: parts.join(', ') };
}

const toResult = (d, s = shortLabel(d)) => ({
  label: d.display_name, title: s.title, subtitle: s.subtitle, lat: +d.lat, lon: +d.lon,
  wikipedia: d.extratags?.wikipedia || '', wikidata: d.extratags?.wikidata || '',
  kind: d.category || d.class || '', type: d.type || '',
  code: (d.extratags?.iata || '').toUpperCase().slice(0, 4), source: 'osm',
});

async function throttle(signal) {
  const wait = Math.max(0, lastCall + 1100 - Date.now());
  if (wait) await sleep(wait, signal);
  lastCall = Date.now();
}

// Adresse d'un point (clic sur la carte)
export async function reversePlace(lat, lon, { signal } = {}) {
  const key = `rev|${lat.toFixed(5)},${lon.toFixed(5)}`;
  if (cache.has(key)) return cache.get(key);
  await throttle(signal);
  const p = new URLSearchParams({ lat, lon, format: 'jsonv2', zoom: '18', addressdetails: '1', extratags: '1', 'accept-language': 'fr' });
  const r = await fetch(`https://nominatim.openstreetmap.org/reverse?${p}`, { signal, headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`Nominatim HTTP ${r.status}`);
  const d = await r.json();
  if (d.error) throw new Error(d.error);
  const res = { ...toResult(d), lat, lon };
  cache.set(key, res);
  return res;
}

async function searchNominatim(q, { signal, near } = {}) {
  q = q.trim();
  const key = `${q.toLowerCase()}|${near ? near.lat.toFixed(1) + ',' + near.lon.toFixed(1) : ''}`;
  if (cache.has(key)) return cache.get(key);

  await throttle(signal);
  const p = new URLSearchParams({ q, format: 'jsonv2', addressdetails: '1', extratags: '1', limit: '6', 'accept-language': 'fr' });
  if (near) p.set('viewbox', [near.lon - 1.5, near.lat + 1.5, near.lon + 1.5, near.lat - 1.5].join(','));
  const r = await fetch(`${ENDPOINT}?${p}`, { signal, headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`Nominatim HTTP ${r.status}`);
  const data = await r.json();
  const res = data.map((d) => {
    const s = shortLabel(d);
    return toResult(d, s);
  });
  cache.set(key, res);
  return res;
}

/** Gares : recherche « gare <saisie> » et garde seulement les gares ferroviaires (sinon les résultats bruts). */
const STATION_WORD = /\b(gare|station|bahnhof|hbf|stazione|estaci[oó]n|esta[cç][aã]o|centraal)\b/i;
async function searchStationsNominatim(q, opts = {}) {
  q = q.trim();
  const raw = await searchNominatim(STATION_WORD.test(q) ? q : `gare ${q}`, opts);
  const isStation = (r) => r.type === 'train_station' || (r.kind === 'railway' && /^(station|halt)$/.test(r.type)) || (r.kind === 'public_transport' && r.type === 'station');
  const seen = new Set();
  const out = raw.filter(isStation).map((r) => {
    const title = STATION_WORD.test(r.title) ? r.title : `Gare de ${r.title}`;
    return { ...r, title, label: r.subtitle ? `${title}, ${r.subtitle}` : title };
  }).filter((r) => { const k = `${r.title}|${r.lat.toFixed(2)},${r.lon.toFixed(2)}`; if (seen.has(k)) return false; seen.add(k); return true; });
  return out.length ? out : raw;
}

/* ------------------------------ Google Places (via le serveur) ------------------------------ */
let googleOffUntil = 0; // après un refus (503 : pas de clé, quota, panne), on laisse Google de côté un moment
const abortErr = () => new DOMException('Aborted', 'AbortError');
const nearParams = (near) => (near && Number.isFinite(near.lat) && Number.isFinite(near.lon) ? { lat: near.lat.toFixed(4), lon: near.lon.toFixed(4) } : {});

async function google(path, params, signal) {
  if (Date.now() < googleOffUntil) throw new Error('google off');
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  let r;
  try {
    r = await fetch(`./api/places/${path}?${qs}`, { signal, headers: { Accept: 'application/json' }, cache: 'no-store' });
  } catch (e) {
    if (signal?.aborted || e?.name === 'AbortError') throw abortErr();
    googleOffUntil = Date.now() + 30e3;
    throw e;
  }
  if (!r.ok) {
    if (r.status === 503) googleOffUntil = Date.now() + 5 * 60e3;
    else if (r.status === 401) googleOffUntil = Date.now() + 30e3;
    throw new Error(`places HTTP ${r.status}`);
  }
  return r.json();
}

/** Nouveau jeton de session d'autocomplétion (regroupe frappes + choix en une session facturée par Google). */
export const newSearchSession = () => (globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`).replace(/[^A-Za-z0-9_-]/g, '');

const googleType = (types = []) => (types.includes('lodging') || types.includes('hotel') ? 'hotel' : types.includes('airport') ? 'aerodrome' : types[0] || '');
const fromPrediction = (p) => ({
  label: p.label, title: p.title, subtitle: p.subtitle, lat: NaN, lon: NaN, wikipedia: '', wikidata: '',
  kind: 'google', type: googleType(p.types), code: '', placeId: p.placeId, source: 'google', types: p.types || [],
});

async function googleAutocomplete(q, { signal, near, session, types } = {}) {
  const key = `g|${q.toLowerCase()}|${near ? (+near.lat).toFixed(1) + ',' + (+near.lon).toFixed(1) : ''}|${types || ''}`;
  if (cache.has(key)) return cache.get(key);
  const d = await google('autocomplete', { q, ...nearParams(near), types: types?.join(','), session }, signal);
  const res = (d.results || []).map(fromPrediction);
  cache.set(key, res);
  return res;
}

/**
 * Complète les coordonnées d'un résultat Google (Place Details, termine la session d'autocomplétion).
 * En cas d'échec : coordonnées via Nominatim à partir du libellé. Renvoie le résultat complété (ou tel quel).
 */
export async function resolvePlace(r, { session, signal } = {}) {
  if (!r || !r.placeId || (Number.isFinite(r.lat) && Number.isFinite(r.lon))) return r;
  try {
    const { place } = await google('details', { id: r.placeId, session }, signal);
    if (Number.isFinite(place?.lat) && Number.isFinite(place?.lon)) {
      return { ...r, lat: place.lat, lon: place.lon, type: googleType(place.types) || r.type, address: place.label || '' };
    }
  } catch (e) { if (e?.name === 'AbortError') throw e; }
  try {
    const [n] = await searchNominatim(r.label, { signal });
    if (n) return { ...r, lat: n.lat, lon: n.lon };
  } catch (e) { if (e?.name === 'AbortError') throw e; }
  return r;
}

/**
 * Autocomplétion : Google d'abord (résultats sans coordonnées, à compléter avec resolvePlace au choix),
 * Nominatim sinon. opts : { signal, near, session, types, osm } (osm : forcer OpenStreetMap).
 */
export async function searchPlaces(q, opts = {}) {
  q = q.trim();
  if (!opts.osm) {
    try { return await googleAutocomplete(q, opts); } catch (e) { if (e?.name === 'AbortError') throw e; }
  }
  return searchNominatim(q, opts);
}

/**
 * Gares : Google d'abord avec « gare <saisie> », filtré côté client (le filtre par type de Google écarte
 * des gares principales mal typées, ex. Strasbourg), sinon recherche Nominatim.
 */
const RAIL_TYPES = ['train_station', 'subway_station', 'light_rail_station'];
const TRANSIT_TYPES = ['transit_station', 'transportation_service', 'establishment', 'point_of_interest'];
const NOT_STATION = ['lodging', 'hotel', 'car_rental', 'restaurant', 'food', 'route', 'geocode', 'political', 'neighborhood', 'store', 'parking'];
export const isGoogleStation = (r, types = r.types || []) => !types.some((t) => NOT_STATION.includes(t)) && !/routi[eè]re|\bbus\b/i.test(r.title)
  && (types.some((t) => RAIL_TYPES.includes(t)) || (STATION_WORD.test(r.title) && types.some((t) => TRANSIT_TYPES.includes(t))));

export async function searchStations(q, opts = {}) {
  q = q.trim();
  try {
    if (Date.now() >= googleOffUntil) {
      const gq = STATION_WORD.test(q) ? q : `gare ${q}`;
      const d = await google('autocomplete', { q: gq, session: opts.session }, opts.signal);
      // un lieu nommé exactement comme la saisie générée (« gare Strasbourg ») est un ajout d'utilisateur, pas la gare
      const res = (d.results || []).filter((p) => isGoogleStation(p) && p.title !== gq).map((p) => ({ ...fromPrediction(p), type: 'train_station' }));
      if (res.length) return res;
    }
  } catch (e) { if (e?.name === 'AbortError') throw e; }
  return searchStationsNominatim(q, opts);
}

/**
 * Géocodage direct (sans liste de choix) : résultats AVEC coordonnées. Google Text Search d'abord
 * (meilleur résultat), sinon Nominatim. Même signature que searchPlaces (utilisé par geocodeMissing).
 */
export async function geocodePlace(q, { signal, near } = {}) {
  q = q.trim();
  const key = `gs|${q.toLowerCase()}|${near ? (+near.lat).toFixed(1) + ',' + (+near.lon).toFixed(1) : ''}`;
  if (cache.has(key)) return cache.get(key);
  try {
    const d = await google('search', { q, ...nearParams(near) }, signal);
    const res = (d.results || []).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lon)).map((r) => ({
      label: r.label, title: r.title, subtitle: r.subtitle, lat: r.lat, lon: r.lon, wikipedia: '', wikidata: '',
      kind: 'google', type: googleType(r.types), code: '', placeId: r.placeId, source: 'google',
    }));
    if (res.length) { cache.set(key, res); return res; }
  } catch (e) { if (e?.name === 'AbortError') throw e; }
  return searchNominatim(q, { signal, near });
}

/** Destination de voyage : villes, régions, pays et îles d'abord ; au plus 2 lieux précis (commerces, adresses). */
const AREA_TYPES = ['country', 'administrative_area_level_1', 'administrative_area_level_2', 'administrative_area_level_3', 'locality', 'colloquial_area', 'natural_feature', 'archipelago', 'island', 'political', 'continent'];
export const isArea = (r) => (r.types || []).some((t) => AREA_TYPES.includes(t)) || /^(boundary|place)$/.test(r.kind || '') && !/^(house|road|building)$/.test(r.type || '');
export function rankDestinations(results) {
  const areas = results.filter(isArea), others = results.filter((r) => !isArea(r));
  return [...areas, ...others.slice(0, areas.length ? 2 : 6)];
}
export async function searchDestinations(q, opts = {}) { return rankDestinations(await searchPlaces(q, opts)); }
