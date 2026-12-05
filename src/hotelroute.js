// Parcours animé (logique pure, testable sans navigateur) : étapes du voyage à partir des hébergements,
// point de départ (aéroport ou gare), et enregistrement de l'hôtel choisi dans l'élément « hôtel » de l'étape.
// Aucun prix inventé : seuls la note Google et le niveau de prix (€…€€€€) sont affichés s'ils existent.

const ok = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon);
export const kmBetween = (a, b) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};

/** Ville lisible d'une adresse : « R. da Misericórdia 31, 1200-123 Lisboa » → « Lisboa ». */
export function cityOf(address, fallback = '') {
  const parts = String(address || '').split(',').map((s) => s.trim()).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i].replace(/\b[A-Z]{0,2}[- ]?\d[\d -]{2,}\d\b/g, '').replace(/\s+/g, ' ').trim();
    if (!p || /\d/.test(p) && p.length < 4) continue;
    // ignore le pays en dernière position quand il y a d'autres morceaux (« …, 75001 Paris, France »)
    if (i === parts.length - 1 && parts.length > 2 && !/\d/.test(parts[i])) continue;
    if (/^\d+$/.test(p)) continue;
    return p.slice(0, 60);
  }
  return String(fallback || '').split(',')[0].trim().slice(0, 60);
}

/**
 * Étapes du parcours : un hébergement par étape (ordre des dates d'arrivée), regroupés si deux hébergements
 * consécutifs sont au même endroit (< 3 km). Retourne [{ itemId, city, lat, lon, checkIn, checkOut, nights }].
 */
export function routeStops(trip) {
  const dest = trip?.destination;
  const hotels = (trip?.items || []).filter((it) => it.type === 'hotel' && ok(it.place))
    .sort((a, b) => String(a.checkIn || '').localeCompare(String(b.checkIn || '')) || (a.order || 0) - (b.order || 0));
  const stops = [];
  for (const h of hotels) {
    const prev = stops[stops.length - 1];
    if (prev && kmBetween(prev, h.place) < 3) { prev.checkOut = h.checkOut || prev.checkOut; continue; }
    const fromAddr = cityOf(h.placeText || h.place.label, '');
    const city = (fromAddr && fromAddr.toLowerCase() !== String(h.name || '').toLowerCase() ? fromAddr : '') || cityOf('', dest?.label) || 'Étape';
    stops.push({ itemId: h.id, city, lat: h.place.lat, lon: h.place.lon, checkIn: h.checkIn || '', checkOut: h.checkOut || '' });
  }
  for (const s of stops) {
    s.nights = s.checkIn && s.checkOut ? Math.max(1, Math.round((Date.parse(s.checkOut) - Date.parse(s.checkIn)) / 864e5)) : null;
    s.aiNightly = aiNightlyOf(hotels.find((h) => h.id === s.itemId), s.nights);
  }
  return stops;
}

/**
 * Point de départ de l'animation :
 *  - vol aller (1er vol par date) avec aéroports géolocalisés → { mode: 'plane', from, to } ;
 *  - sinon train aller avec gares → { mode: 'train', from, to } ;
 *  - sinon null (on commence directement par la route vers la 1re étape).
 */
export function departureLeg(trip) {
  const items = (trip?.items || []).slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.time || '').localeCompare(String(b.time || '')));
  const label = (p, t) => (p?.code ? airportName(p) : cityOf(p?.label, t || '')) || t || '';
  const f = items.find((it) => it.type === 'flight' && ok(it.place) && ok(it.place2));
  if (f) return { mode: 'plane', from: { ...f.place, name: label(f.place, f.placeText) }, to: { ...f.place2, name: label(f.place2, f.place2Text) }, itemId: f.id };
  const t = items.find((it) => it.type === 'transport' && it.mode === 'train' && ok(it.place) && ok(it.place2));
  if (t) return { mode: 'train', from: { ...t.place, name: label(t.place, t.placeText) }, to: { ...t.place2, name: label(t.place2, t.place2Text) }, itemId: t.id };
  return null;
}

/** « Charles de Gaulle International Airport, Paris, France (CDG) » → « Paris (CDG) ». */
export function airportName(p) {
  const parts = String(p?.label || '').replace(/\s*\([A-Z0-9]{3,4}\)\s*$/, '').split(',').map((s) => s.trim()).filter(Boolean);
  const city = parts.length >= 3 ? parts[parts.length - 2] : parts[0] || '';
  return p?.code ? `${city || p.code} (${p.code})`.replace(/^\((.*)\)$/, '$1') : city;
}

/** Points intermédiaires d'un trajet (arc léger pour l'avion, ligne droite pour la route). */
export function pathPoints(a, b, n = 60, arc = 0) {
  const pts = [];
  const dLat = b.lat - a.lat, dLon = b.lon - a.lon;
  for (let i = 0; i <= n; i++) {
    const t = i / n, bump = arc * Math.sin(Math.PI * t);
    pts.push([a.lat + dLat * t + bump * -dLon, a.lon + dLon * t + bump * dLat]);
  }
  return pts;
}

/** Durée d'un tronçon (ms) : modérée, proportionnelle à la distance, bornée. */
export const legDuration = (a, b, mode = 'car') => {
  const km = kmBetween(a, b);
  if (mode === 'plane') return Math.round(Math.min(6000, Math.max(3200, 2600 + km * 1.4)));
  return Math.round(Math.min(9000, Math.max(4500, 3000 + km * 20)));
};

export const priceLevelText = (n) => (Number.isInteger(n) && n >= 1 && n <= 4 ? '€'.repeat(n) : '');
export const fmtRating = (r) => (Number.isFinite(r) ? r.toFixed(1).replace('.', ',') : '');
export const fmtCount = (n) => (Number.isFinite(n) ? new Intl.NumberFormat('fr-FR').format(n) : '');
/** Étoiles pleines/vides d'après la note Google (arrondie à l'entier le plus proche). */
export const starsOf = (r) => (Number.isFinite(r) ? '★'.repeat(Math.round(r)) + '☆'.repeat(5 - Math.round(r)) : '');

/** Résumé court d'un hôtel Google pour les notes de l'élément. */
export function hotelNote(h) {
  const bits = [];
  if (Number.isFinite(h.rating)) bits.push(`★ ${fmtRating(h.rating)}${Number.isFinite(h.ratings) ? ` (${fmtCount(h.ratings)} avis Google)` : ''}`);
  if (priceLevelText(h.priceLevel)) bits.push(`Prix ${priceLevelText(h.priceLevel)}`);
  return bits.join(' · ');
}

/* ------------------------------ Prix estimé par nuit ------------------------------ */
// Google ne donne pas de tarif de chambre. On garde donc une ESTIMATION, toujours affichée comme telle et modifiable :
// base = prix par nuit estimé par l'IA pour cette étape (il tient compte de la ville, des dates et du budget demandé),
// ajusté par le niveau de prix Google de l'hôtel choisi (€ à €€€€) par rapport au niveau attendu pour ce budget.
// Sans estimation IA : barème simple selon le budget. Arrondi à 5 €.
const LEVEL_MULT = { 1: 0.65, 2: 1, 3: 1.6, 4: 2.6 };
const BUDGET_LEVEL = { petit: 1.5, moyen: 2, confort: 3 };
const BUDGET_BASE = { petit: 70, moyen: 110, confort: 220 };
const mult = (lvl) => (lvl <= 1 ? LEVEL_MULT[1] : lvl >= 4 ? LEVEL_MULT[4] : LEVEL_MULT[Math.floor(lvl)] + (LEVEL_MULT[Math.ceil(lvl)] - LEVEL_MULT[Math.floor(lvl)]) * (lvl - Math.floor(lvl)));

/** Prix par nuit estimé par l'IA pour un hébergement (prix total estimé / nuits), sinon null. */
export function aiNightlyOf(item, nights) {
  if (!item) return null;
  const ai = (item.options || []).find((o) => o.tag === 'Suggestion IA' && o.priceEstimated && Number(o.price) > 0);
  const src = ai || (item.priceEstimated && Number(item.price) > 0 && !/Choisi sur le parcours/.test(item.notes || '') ? item : null);
  const n = nights || (item.checkIn && item.checkOut ? Math.max(1, Math.round((Date.parse(item.checkOut) - Date.parse(item.checkIn)) / 864e5)) : 1);
  return src ? Math.round((Number(src.price) / n) * 100) / 100 : null;
}

/** Estimation du prix par nuit d'un hôtel Google (jamais un vrai tarif). */
export function estimateNightly({ aiNightly = null, priceLevel = null, style = 'moyen' } = {}) {
  const expected = BUDGET_LEVEL[style] || 2;
  const ratio = Number.isInteger(priceLevel) && priceLevel >= 1 && priceLevel <= 4 ? LEVEL_MULT[priceLevel] / mult(expected) : 1;
  const base = Number(aiNightly) > 0 ? Number(aiNightly) : BUDGET_BASE[style] || 110;
  return Math.max(20, Math.round((base * ratio) / 5) * 5);
}
export const fmtEuro = (n) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n) + ' €';

const asOption = (h, total = '', nightly = null) => ({
  name: h.name, place: { label: h.address || h.name, lat: h.lat, lon: h.lon }, placeText: '',
  price: total, priceEstimated: total !== '', link: h.mapsUri || '',
  notes: ['Suggestion Google', hotelNote(h), nightly ? `≈ ${fmtEuro(nightly)} / nuit (prix estimé)` : ''].filter(Boolean).join(' · '),
  tag: '', duration: '', booked: false, bookedRef: '',
});

/**
 * Champs à appliquer (op patchItem) à l'hébergement de l'étape quand l'hôtel `chosen` est retenu.
 * Les autres suggestions et l'hébergement d'origine (proposé par l'IA) deviennent des options : rien n'est perdu.
 * Prix : estimation par nuit (estimateNightly : base IA de l'étape ajustée par le niveau de prix Google), marquée « estimé »
 * et modifiable comme tout prix ; jamais présentée comme un tarif réel.
 */
export function chooseHotelFields(item, chosen, others = [], { style = 'moyen', nights = null } = {}) {
  const keep = (item.options || []).filter((o) => !others.some((h) => h.name === o.name) && o.name !== chosen.name);
  const original = item.name && item.name !== chosen.name ? [{
    name: item.name, place: item.place || null, placeText: item.placeText || '', price: item.price ?? '', priceEstimated: !!item.priceEstimated,
    link: item.link || '', notes: item.notes || '', tag: 'Suggestion IA', duration: item.duration || '', booked: !!item.booked, bookedRef: item.bookedRef || '',
  }] : [];
  const n = nights || (item.checkIn && item.checkOut ? Math.max(1, Math.round((Date.parse(item.checkOut) - Date.parse(item.checkIn)) / 864e5)) : 1);
  const base = aiNightlyOf(item, n);
  const nightly = estimateNightly({ aiNightly: base, priceLevel: chosen.priceLevel, style });
  const opt = (h) => { const x = estimateNightly({ aiNightly: base, priceLevel: h.priceLevel, style }); return asOption(h, Math.round(x * n), x); };
  return {
    name: chosen.name,
    place: { label: chosen.address || chosen.name, lat: chosen.lat, lon: chosen.lon },
    placeText: '',
    link: chosen.mapsUri || '',
    price: Math.round(nightly * n), priceEstimated: true,
    notes: ['Choisi sur le parcours (Google)', hotelNote(chosen), `≈ ${fmtEuro(nightly)} / nuit (prix estimé, à vérifier avant de réserver)`].filter(Boolean).join(' · '),
    options: [...others.filter((h) => h.name !== chosen.name).map(opt), ...original, ...keep]
      .filter((o, i, all) => all.findIndex((x) => x.name === o.name) === i).slice(0, 12),
  };
}
