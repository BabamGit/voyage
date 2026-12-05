// Recherche de lieux via Google Places API (New), relayée par le serveur : la clé ne quitte jamais le serveur.
// Le client retombe automatiquement sur Nominatim (OpenStreetMap) si ce service répond 503 (pas de clé,
// Google en erreur, quota…). Coûts (SKU Google) :
//  - autocomplete : « Autocomplete Requests » (Essentials), regroupé en session avec le jeton `session` ;
//  - details      : « Place Details Essentials » (champs id, formattedAddress, location, types uniquement :
//                   pas de displayName, qui ferait passer en « Pro ») — termine la session d'autocomplétion ;
//  - search       : « Text Search Essentials (IDs Only) » (gratuit, champ places.id seul) puis un
//                   « Place Details Essentials » pour le meilleur résultat.
const DEFAULT_BASE = 'https://places.googleapis.com/v1';
const SESSION_RE = /^[A-Za-z0-9_-]{8,64}$/;
const PLACE_ID_RE = /^[A-Za-z0-9_-]{10,300}$/;
const TYPE_RE = /^[a-z0-9_]{2,40}$/;
export const DETAILS_FIELDS = 'id,formattedAddress,location,types';
export const SEARCH_FIELDS = 'places.id';
// Hôtels autour d'une étape : un seul « Text Search » (SKU Enterprise à cause de rating/priceLevel ; 1 000 gratuits/mois)
// mis en cache 24 h par zone. Les photos passent par /api/places/photo (Place Photos, 1 000 gratuites/mois), cache 12 h.
export const HOTEL_FIELDS = 'places.id,places.displayName,places.formattedAddress,places.location,places.rating,places.userRatingCount,places.priceLevel,places.photos,places.googleMapsUri';
const PHOTO_NAME_RE = /^places\/[A-Za-z0-9_-]{10,300}\/photos\/[A-Za-z0-9_-]{10,600}$/;
const STYLES = { petit: 'hôtel pas cher', moyen: 'hôtel', confort: 'hôtel de charme 4 étoiles' };
const PRICE_LEVELS = { PRICE_LEVEL_INEXPENSIVE: 1, PRICE_LEVEL_MODERATE: 2, PRICE_LEVEL_EXPENSIVE: 3, PRICE_LEVEL_VERY_EXPENSIVE: 4 };

export class PlacesError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

/** Base d'API : https uniquement, sauf 127.0.0.1/localhost (tests et maquettes locales). */
export function placesBase(raw) {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return DEFAULT_BASE;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || (u.protocol === 'http:' && /^(127\.0\.0\.1|localhost)$/.test(u.hostname))) return s;
  } catch { /* */ }
  return DEFAULT_BASE;
}

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const num = (v, lo, hi) => { if (v === null || v === undefined || v === '') return null; const n = +v; return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };

/** Valide les paramètres de requête (URLSearchParams ou objet). Lève PlacesError(400). */
export function parseQuery(kind, params) {
  const get = (k) => (typeof params.get === 'function' ? params.get(k) : params[k]);
  const out = {};
  if (kind === 'autocomplete' || kind === 'search') {
    out.q = clean(get('q'), 120);
    if (out.q.length < 2) throw new PlacesError(400, 'Recherche trop courte', 'bad_query');
    const lat = num(get('lat'), -90, 90), lon = num(get('lon'), -180, 180);
    if (lat !== null && lon !== null) out.near = { lat, lon };
    const types = String(get('types') || '').split(',').map((t) => t.trim()).filter(Boolean);
    if (types.some((t) => !TYPE_RE.test(t)) || types.length > 5) throw new PlacesError(400, 'Types invalides', 'bad_types');
    if (types.length) out.types = types;
  }
  if (kind === 'details') {
    out.id = String(get('id') || '');
    if (!PLACE_ID_RE.test(out.id)) throw new PlacesError(400, 'Identifiant de lieu invalide', 'bad_id');
  }
  if (kind === 'hotels') {
    const lat = num(get('lat'), -90, 90), lon = num(get('lon'), -180, 180);
    if (lat === null || lon === null) throw new PlacesError(400, 'Position invalide', 'bad_position');
    out.near = { lat, lon };
    out.city = clean(get('city'), 80);
    out.style = STYLES[get('style')] ? get('style') : 'moyen';
  }
  if (kind === 'photo') {
    out.name = String(get('name') || '');
    if (!PHOTO_NAME_RE.test(out.name)) throw new PlacesError(400, 'Photo invalide', 'bad_photo');
    const w = num(get('w'), 100, 1600);
    out.w = w === null ? 640 : Math.round(w / 160) * 160 || 160; // largeurs arrondies : meilleur taux de cache
  }
  const session = get('session');
  if (session) {
    if (!SESSION_RE.test(String(session))) throw new PlacesError(400, 'Session invalide', 'bad_session');
    out.session = String(session);
  }
  return out;
}

const KIND = [
  ['country', 'country'], ['administrative_area_level_1', 'region'], ['administrative_area_level_2', 'region'],
  ['locality', 'city'], ['postal_town', 'city'], ['sublocality', 'district'], ['neighborhood', 'district'],
  ['airport', 'airport'], ['train_station', 'station'], ['transit_station', 'station'], ['lodging', 'hotel'],
  ['tourist_attraction', 'attraction'], ['natural_feature', 'nature'], ['route', 'street'], ['street_address', 'address'],
];
/** Catégorie lisible (proche de Nominatim) à partir des types Google. */
export function kindOf(types = []) {
  for (const [t, k] of KIND) if (types.includes(t)) return k;
  return types.includes('establishment') || types.includes('point_of_interest') ? 'poi' : 'place';
}

const kmBetween = (a, b) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};

/** Nettoie un hôtel Google (Text Search) : aucun prix inventé, seulement le niveau de prix si Google le donne. */
export function cleanHotel(p, center) {
  const lat = p?.location?.latitude, lon = p?.location?.longitude;
  if (!p || !PLACE_ID_RE.test(p.id || '') || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const name = clean(p.displayName?.text, 120);
  if (!name) return null;
  const rating = num(p.rating, 1, 5);
  const ratings = num(p.userRatingCount, 0, 1e8);
  const mapsUri = /^https:\/\/(maps\.google\.com|www\.google\.com\/maps|maps\.app\.goo\.gl|goo\.gl\/maps)/.test(p.googleMapsUri || '') ? String(p.googleMapsUri).slice(0, 400) : '';
  const photos = (Array.isArray(p.photos) ? p.photos : []).filter((ph) => PHOTO_NAME_RE.test(ph?.name || '')).slice(0, 6).map((ph) => ({
    name: ph.name,
    author: clean((ph.authorAttributions || [])[0]?.displayName, 80),
  }));
  return {
    id: p.id, name, address: clean(p.formattedAddress, 200), lat, lon,
    rating: rating === null ? null : Math.round(rating * 10) / 10, ratings: ratings === null ? null : Math.round(ratings),
    priceLevel: PRICE_LEVELS[p.priceLevel] || null, mapsUri, photos,
    km: center ? Math.round(kmBetween(center, { lat, lon }) * 10) / 10 : null,
  };
}

export function createPlaces({ key, fetchImpl = globalThis.fetch, base, ttlMs = 10 * 60 * 1000, maxCache = 800, timeoutMs = 6000, hotelTtlMs = 24 * 3600e3, photoTtlMs = 12 * 3600e3, photoCacheBytes = 60e6 } = {}) {
  const apiBase = placesBase(base);
  const localBase = /^http:/.test(apiBase);
  const cache = new Map();
  const photos = new Map(); // nom|largeur → { t, type, buf }
  let photoBytes = 0;
  const getKey = () => { try { return (typeof key === 'function' ? key() : key) || null; } catch { return null; } };
  const cached = (k) => { const e = cache.get(k); if (!e) return undefined; if (Date.now() - e.t > ttlMs) { cache.delete(k); return undefined; } return e.v; };
  const store = (k, v) => { if (cache.size >= maxCache) cache.delete(cache.keys().next().value); cache.set(k, { t: Date.now(), v }); return v; };

  async function call(url, { method = 'GET', body, fields }) {
    const k = getKey();
    if (!k) throw new PlacesError(503, 'Recherche Google non configurée', 'places_disabled');
    const headers = { 'X-Goog-Api-Key': k, Accept: 'application/json' };
    if (fields) headers['X-Goog-FieldMask'] = fields;
    if (body) headers['Content-Type'] = 'application/json';
    let r;
    try {
      r = await fetchImpl(url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new PlacesError(503, 'Google ne répond pas', 'places_unavailable');
    }
    if (!r.ok) {
      // le détail Google (qui peut citer le projet) reste dans les journaux du serveur, pas dans la réponse
      let detail = ''; try { detail = (await r.json())?.error?.status || ''; } catch { /* */ }
      console.warn(`Voyage : Google Places HTTP ${r.status} ${detail}`.trim());
      throw new PlacesError(503, 'Recherche Google indisponible', 'places_unavailable');
    }
    try { return await r.json(); } catch { throw new PlacesError(503, 'Réponse Google illisible', 'places_unavailable'); }
  }

  const bias = (near, radius = 50000) => (near ? { locationBias: { circle: { center: { latitude: near.lat, longitude: near.lon }, radius } } } : {});

  async function autocomplete({ q, near, types, session }) {
    const ck = `ac|${q.toLowerCase()}|${near ? near.lat.toFixed(1) + ',' + near.lon.toFixed(1) : ''}|${types?.join(',') || ''}`;
    const hit = cached(ck); if (hit) return hit;
    const body = { input: q, languageCode: 'fr', ...bias(near), ...(types ? { includedPrimaryTypes: types } : {}), ...(session ? { sessionToken: session } : {}) };
    const d = await call(`${apiBase}/places:autocomplete`, { method: 'POST', body });
    const out = (d?.suggestions || []).map((s) => s.placePrediction).filter((p) => p && PLACE_ID_RE.test(p.placeId || '')).slice(0, 6).map((p) => {
      const title = clean(p.structuredFormat?.mainText?.text || p.text?.text?.split(',')[0], 200);
      const subtitle = clean(p.structuredFormat?.secondaryText?.text || '', 200);
      return { placeId: p.placeId, title, subtitle, label: clean(p.text?.text || [title, subtitle].filter(Boolean).join(', '), 300), types: (p.types || []).filter((t) => TYPE_RE.test(t)).slice(0, 8) };
    });
    return store(ck, out);
  }

  async function details({ id, session }) {
    const ck = `pd|${id}`;
    const hit = cached(ck); if (hit) return hit;
    const p = new URLSearchParams({ languageCode: 'fr' });
    if (session) p.set('sessionToken', session);
    const d = await call(`${apiBase}/places/${encodeURIComponent(id)}?${p}`, { fields: DETAILS_FIELDS });
    const lat = d?.location?.latitude, lon = d?.location?.longitude;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new PlacesError(404, 'Lieu introuvable', 'not_found');
    const types = (d.types || []).filter((t) => TYPE_RE.test(t)).slice(0, 8);
    const label = clean(d.formattedAddress || '', 300);
    return store(ck, { placeId: id, label, lat, lon, types, kind: kindOf(types), type: types[0] || '' });
  }

  async function search({ q, near, types }) {
    const ck = `ts|${q.toLowerCase()}|${near ? near.lat.toFixed(1) + ',' + near.lon.toFixed(1) : ''}|${types?.join(',') || ''}`;
    const hit = cached(ck); if (hit) return hit;
    const body = { textQuery: q, languageCode: 'fr', pageSize: 1, ...bias(near), ...(types ? { includedType: types[0] } : {}) };
    const d = await call(`${apiBase}/places:searchText`, { method: 'POST', body, fields: SEARCH_FIELDS });
    const id = d?.places?.[0]?.id;
    if (!id || !PLACE_ID_RE.test(id)) return store(ck, []);
    const det = await details({ id });
    const addr = det.label;
    const title = clean(q, 120);
    // pas de displayName (champ « Pro ») : on garde le nom tapé devant l'adresse s'il n'y figure pas
    const label = addr && !addr.toLowerCase().startsWith(title.toLowerCase()) ? `${title}, ${addr}` : addr || title;
    return store(ck, [{ ...det, title, subtitle: addr, label }]);
  }

  async function hotels({ near, city = '', style = 'moyen' }) {
    const ck = `ht|${near.lat.toFixed(2)},${near.lon.toFixed(2)}|${city.toLowerCase()}|${style}`;
    const e = cache.get(ck);
    if (e && Date.now() - e.t < hotelTtlMs) return e.v;
    const body = {
      textQuery: [STYLES[style] || 'hôtel', city].filter(Boolean).join(' '), languageCode: 'fr', pageSize: 8,
      includedType: 'lodging', strictTypeFiltering: true, ...bias(near, 6000),
    };
    const d = await call(`${apiBase}/places:searchText`, { method: 'POST', body, fields: HOTEL_FIELDS });
    const all = (d?.places || []).map((p) => cleanHotel(p, near)).filter((h) => h && h.km <= 40);
    // d'abord les hôtels avec photos et une note correcte (≥ 3,8 sur au moins 20 avis), dans l'ordre de pertinence Google
    const good = (h) => h.photos.length && h.rating >= 3.8 && h.ratings >= 20;
    const out = [...all.filter(good), ...all.filter((h) => !good(h) && h.photos.length), ...all.filter((h) => !h.photos.length)].slice(0, 3);
    return store(ck, out);
  }

  async function photo({ name, w = 640 }) {
    const ck = `${name}|${w}`;
    const hit = photos.get(ck);
    if (hit && Date.now() - hit.t < photoTtlMs) return hit;
    if (hit) { photos.delete(ck); photoBytes -= hit.buf.length; }
    const meta = await call(`${apiBase}/${name}/media?maxWidthPx=${w}&skipHttpRedirect=true`, {});
    let uri;
    try { uri = new URL(meta?.photoUri || ''); } catch { throw new PlacesError(404, 'Photo introuvable', 'not_found'); }
    // l'adresse de l'image (sans clé) doit être une image Google en https, ou le faux Google local des tests
    if (!(uri.protocol === 'https:' && /(^|\.)(googleusercontent\.com|ggpht\.com|gstatic\.com)$/.test(uri.hostname)) && !(localBase && /^(127\.0\.0\.1|localhost)$/.test(uri.hostname))) {
      throw new PlacesError(404, 'Photo introuvable', 'not_found');
    }
    let r;
    try { r = await fetchImpl(uri.href, { signal: AbortSignal.timeout(timeoutMs) }); } catch { throw new PlacesError(503, 'Photo indisponible', 'places_unavailable'); }
    const type = String(r.headers?.get?.('content-type') || '').split(';')[0].trim();
    if (!r.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) throw new PlacesError(503, 'Photo indisponible', 'places_unavailable');
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > 4e6) throw new PlacesError(503, 'Photo indisponible', 'places_unavailable');
    const v = { t: Date.now(), type, buf };
    photos.set(ck, v); photoBytes += buf.length;
    for (const [k, x] of photos) { if (photoBytes <= photoCacheBytes) break; photos.delete(k); photoBytes -= x.buf.length; }
    return v;
  }

  return { autocomplete, details, search, hotels, photo, enabled: () => !!getKey(), _cache: cache, _photos: photos };
}
