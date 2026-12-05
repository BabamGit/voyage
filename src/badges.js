// Badges calculés à partir des voyages locaux (aucun serveur). Fonctions pures, testées (tests/badges.test.mjs).
// Badges « voyage » : seulement les voyages / éléments passés. Badges « organisation » : tous les voyages.

const R = 6371;
export function haversineKm(a, b) {
  if (!a || !b || !Number.isFinite(+a.lat) || !Number.isFinite(+b.lat)) return 0;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Continent approximatif d'après les coordonnées (suffisant pour des badges). */
export function continentOf(p) {
  if (!p || !Number.isFinite(+p.lat) || !Number.isFinite(+p.lon)) return '';
  const { lat, lon } = p;
  if (lat < -60) return 'Antarctique';
  if (lon >= -170 && lon < -30) return lat >= 13 ? 'Amérique du Nord' : lat >= 7.5 && lon < -77 ? 'Amérique du Nord' : 'Amérique du Sud';
  if (lon >= 110 && lat < -10) return 'Océanie';
  if (lon >= 140 || lon < -170) return lat < 0 ? 'Océanie' : 'Asie';
  if (lon >= -30 && lon < 60 && lat < 37.5 && !(lon > 34 && lat > 12)) return lat > 30 && lon > 32 ? 'Asie' : 'Afrique';
  if (lon >= -30 && lon < 40 && lat >= 35) return 'Europe';
  if (lon >= 40 && lon < 60 && lat >= 42) return 'Europe';
  return 'Asie';
}

/** Pays = dernier segment d'un libellé « Ville, Région, Pays » (au moins deux segments). */
export function countryOf(label) {
  const parts = String(label || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) return '';
  const c = parts[parts.length - 1].replace(/\s*\(.*\)$/, '');
  return /\d/.test(c) || c.length < 3 ? '' : c;
}

const dayMs = 864e5;
const isoDay = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d : '');
const nights = (a, b) => (isoDay(a) && isoDay(b) ? Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / dayMs)) : 0);
const itemDate = (it) => isoDay(it.arrDate) || isoDay(it.checkOut) || isoDay(it.date) || isoDay(it.checkIn);

/** Statistiques agrégées. today : « AAAA-MM-JJ ». */
export function travelStats(trips, today) {
  const s = { trips: 0, planned: 0, countries: new Set(), continents: new Set(), km: 0, flights: 0, longHaul: 0, ferries: 0, trains: 0, trainKm: 0, roadTrips: 0,
    nights: 0, longestTrip: 0, activities: 0, plannedItems: 0, maxItemsTrip: 0, booked: 0 };
  for (const t of trips || []) {
    const items = Array.isArray(t.items) ? t.items : [];
    s.planned++;
    s.plannedItems += items.length;
    s.maxItemsTrip = Math.max(s.maxItemsTrip, items.length);
    s.booked += items.filter((i) => i.booked).length;
    const end = isoDay(t.end) || isoDay(t.start) || items.map(itemDate).filter(Boolean).sort().pop() || '';
    const tripPast = !!end && end < today;
    if (tripPast) {
      s.trips++;
      s.longestTrip = Math.max(s.longestTrip, nights(t.start, t.end) + 1);
      const c = countryOf(t.destination?.label); if (c) s.countries.add(c);
      const k = continentOf(t.destination); if (k) s.continents.add(k);
    }
    for (const it of items) {
      const d = itemDate(it);
      if (!(d ? d < today : tripPast)) continue; // élément pas encore vécu
      const places = [it.place, it.place2].filter(Boolean);
      for (const p of places) { const c = countryOf(p.label); if (c && it.type !== 'flight') s.countries.add(c); const k = continentOf(p); if (k) s.continents.add(k); }
      if (it.type === 'flight' || it.type === 'transfer' || it.type === 'transport') {
        const km = haversineKm(it.place, it.place2);
        s.km += km;
        if (it.type === 'flight') { s.flights++; if (km > 5000) s.longHaul++; }
        if (it.type === 'transport' && it.mode === 'ferry') s.ferries++;
        if (it.type === 'transport' && it.mode === 'train') { s.trains++; s.trainKm += km; }
        if (it.type === 'transport' && it.mode === 'car') s.roadTrips++;
      }
      if (it.type === 'hotel') s.nights += nights(it.checkIn, it.checkOut);
      if (it.type === 'activity') s.activities++;
    }
  }
  return { ...s, countries: s.countries.size, continents: s.continents.size, km: Math.round(s.km), trainKm: Math.round(s.trainKm) };
}

const T = ['bronze', 'argent', 'or'];
// [id, catégorie, nom, description, icône, statistique, paliers, unité]
export const BADGES = [
  ['premier-voyage', 'voyage', 'Premier voyage', 'Terminer un premier voyage', 'nav', 'trips', [1], 'voyage'],
  ['globe-trotteur', 'voyage', 'Globe-trotteur', 'Voyages terminés', 'map', 'trips', [5, 10, 25], 'voyages'],
  ['pays', 'voyage', 'Collection de pays', 'Pays visités', 'pin', 'countries', [5, 10, 20], 'pays'],
  ['continents', 'voyage', 'Explorateur', 'Continents visités', 'sparkles', 'continents', [2, 4, 6], 'continents'],
  ['kilometres', 'voyage', 'Grand voyageur', 'Kilomètres parcourus (vols et trajets)', 'route', 'km', [1000, 10000, 40000], 'km'],
  ['vols', 'voyage', 'Habitué des aéroports', 'Vols effectués', 'plane', 'flights', [1, 10, 50], 'vols'],
  ['long-courrier', 'voyage', 'Long-courrier', 'Un vol de plus de 5 000 km', 'plane', 'longHaul', [1], 'vol'],
  ['ferry', 'voyage', 'Pied marin', 'Traversées en ferry', 'ship', 'ferries', [1, 5], 'traversées'],
  ['rail', 'voyage', 'Voyageur du rail', 'Trajets en train', 'train', 'trains', [1, 10, 50], 'trains'],
  ['road-trip', 'voyage', 'Road trip', 'Locations de voiture', 'car', 'roadTrips', [1, 5], 'locations'],
  ['nuits', 'voyage', 'Nuits à l’hôtel', 'Nuits en hébergement', 'bed', 'nights', [7, 30, 100], 'nuits'],
  ['long-sejour', 'voyage', 'Long séjour', 'Voyage le plus long', 'calendar', 'longestTrip', [7, 14, 30], 'jours'],
  ['activites', 'voyage', 'Curieux', 'Activités faites', 'ticket', 'activities', [10, 50, 150], 'activités'],
  ['organisateur', 'organisation', 'Organisateur', 'Voyages préparés', 'edit', 'planned', [1, 5, 15], 'voyages'],
  ['planificateur', 'organisation', 'Planning au cordeau', 'Étapes dans un même voyage', 'clock', 'maxItemsTrip', [10, 25, 50], 'étapes'],
  ['reservations', 'organisation', 'Tout est réservé', 'Étapes marquées « Réservé »', 'calendarCheck', 'booked', [5, 20, 60], 'réservations'],
];

/** Liste des badges avec état : niveau atteint (0 = verrouillé), progression vers le palier suivant. */
export function computeBadges(trips, today) {
  const st = travelStats(trips, today);
  return BADGES.map(([id, cat, name, desc, icon, key, tiers, unit]) => {
    const value = st[key] || 0;
    const level = tiers.filter((x) => value >= x).length;
    const next = tiers[level];
    const tier = level === 0 ? '' : T[level - 1 + (3 - tiers.length)]; // 1 palier : or ; 2 : argent puis or
    return { id, cat, name, desc, icon, key, tiers, unit, value, level, max: tiers.length, tier, unlocked: level > 0, next: next ?? null,
      progress: next ? Math.min(1, value / next) : 1, uid: level ? `${id}:${level}` : '' };
  });
}

/** Badges (ou niveaux) obtenus et pas encore vus. seen : tableau d'uid « id:niveau ». */
export function newlyUnlocked(badges, seen) {
  const s = new Set(seen || []);
  return badges.filter((b) => b.unlocked && !s.has(b.uid));
}
