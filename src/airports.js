// Recherche d'aéroports hors-ligne (base OurAirports, ~4 000 aéroports avec vols réguliers).
// Chargée à la demande (formulaire de vol). Tape « CDG », « Nice », « Lisbonne »… → code IATA immédiat.
let data = null;
export async function loadAirports() {
  if (!data) data = import('./data/airports.json').then((m) => (m.default || m).map(([code, name, city, cc, lat, lon, size, kw, tz]) => ({
    code, name, city, cc, lat, lon, size, kw, tz,
    n: norm(`${name} ${kw}`), c: norm(city),
  })));
  return data;
}

export const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Noms de villes en français → nom utilisé par la base (anglais / local)
const FR = {
  lisbonne: 'lisbon', londres: 'london', rome: 'rome', venise: 'venice', milan: 'milan', naples: 'naples', florence: 'florence',
  pise: 'pisa', bologne: 'bologna', turin: 'turin', genes: 'genoa', barcelone: 'barcelona', seville: 'seville', malaga: 'malaga',
  saragosse: 'zaragoza', athenes: 'athens', bruxelles: 'brussels', geneve: 'geneva', bale: 'basel', zurich: 'zurich',
  copenhague: 'copenhagen', varsovie: 'warsaw', cracovie: 'krakow', prague: 'prague', vienne: 'vienna', munich: 'munich',
  francfort: 'frankfurt', cologne: 'cologne', hambourg: 'hamburg', berlin: 'berlin', dusseldorf: 'dusseldorf',
  edimbourg: 'edinburgh', dublin: 'dublin', amsterdam: 'amsterdam', stockholm: 'stockholm', oslo: 'oslo', helsinki: 'helsinki',
  moscou: 'moscow', 'saint petersbourg': 'saint petersburg', istanbul: 'istanbul', 'le caire': 'cairo', marrakech: 'marrakech',
  tanger: 'tangier', fes: 'fes', alger: 'algiers', tunis: 'tunis', pekin: 'beijing', canton: 'guangzhou', tokyo: 'tokyo',
  seoul: 'seoul', singapour: 'singapore', 'le cap': 'cape town', 'new york': 'new york', montreal: 'montreal', quebec: 'quebec',
  mexico: 'mexico city', 'la havane': 'havana', 'rio de janeiro': 'rio de janeiro', 'sao paulo': 'sao paulo', lima: 'lima',
  'buenos aires': 'buenos aires', 'los angeles': 'los angeles', 'san francisco': 'san francisco', 'la nouvelle orleans': 'new orleans',
  majorque: 'palma', 'palma de majorque': 'palma', tenerife: 'tenerife', 'grande canarie': 'gran canaria', dubrovnik: 'dubrovnik',
  split: 'split', reykjavik: 'reykjavik', bucarest: 'bucharest', sofia: 'sofia', belgrade: 'belgrade', budapest: 'budapest',
  ljubljana: 'ljubljana', zagreb: 'zagreb', valence: 'valencia', porto: 'porto', funchal: 'funchal', madere: 'funchal',
  'ile maurice': 'plaine magnon', 'la reunion': 'saint denis', 
  papeete: 'papeete', noumea: 'noumea', cayenne: 'cayenne', dakar: 'dakar', abidjan: 'abidjan', jerusalem: 'tel aviv',
  'tel aviv': 'tel aviv', dubai: 'dubai', doha: 'doha', bangkok: 'bangkok', hanoi: 'hanoi', sydney: 'sydney',
};
// Nom français d'une ville de la base (affichage)
const EN = Object.fromEntries(Object.entries(FR).filter(([fr, en]) => fr !== en && !['bali', 'jerusalem', 'madere', 'majorque', 'palma de majorque', 'la reunion', 'ile maurice'].includes(fr)).map(([fr, en]) => [en, fr]));
const cap = (s) => s.replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase()).replace(/\bLe\b/g, 'Le').replace(/ De /g, ' de ');
const FR_ACCENTS = { lisbonne: 'Lisbonne', londres: 'Londres', geneve: 'Genève', bale: 'Bâle', seville: 'Séville', athenes: 'Athènes', pekin: 'Pékin', edimbourg: 'Édimbourg', 'saint petersbourg': 'Saint-Pétersbourg', fes: 'Fès', 'la havane': 'La Havane', 'le caire': 'Le Caire', 'le cap': 'Le Cap', genes: 'Gênes', 'la nouvelle orleans': 'La Nouvelle-Orléans', 'grande canarie': 'Grande Canarie', 'pointe a pitre': 'Pointe-à-Pitre', 'fort de france': 'Fort-de-France', noumea: 'Nouméa', moscou: 'Moscou', quebec: 'Québec', montreal: 'Montréal' };
export function cityFr(city) {
  const fr = EN[norm(city)];
  return fr ? FR_ACCENTS[fr] || cap(fr) : city;
}

let countries = null;
export function countryFr(cc) {
  try { countries ||= new Intl.DisplayNames(['fr'], { type: 'region' }); return countries.of(cc) || cc; } catch { return cc; }
}

export async function searchAirports(q, limit = 6) {
  const list = await loadAirports();
  const raw = q.trim();
  const nq = norm(raw);
  if (nq.length < 2) return [];
  const alias = FR[nq] || null;
  const code = /^[a-z]{3}$/.test(nq) ? nq.toUpperCase() : null;
  const scored = [];
  for (const a of list) {
    let s = 0;
    if (code && a.code === code) s = 1000;
    if (a.c === nq || (alias && a.c === alias)) s = Math.max(s, 300);
    else if (a.c.startsWith(nq) || (alias && a.c.startsWith(alias))) s = Math.max(s, 200);
    if (s < 200) {
      if ((' ' + a.n + ' ').includes(' ' + nq + ' ')) s = Math.max(s, 220);
      else if ((' ' + a.n).includes(' ' + nq)) s = Math.max(s, 120);
      else if (nq.length >= 4 && a.n.includes(nq)) s = Math.max(s, 60);
    }
    if (s) scored.push([s + a.size * 40, s, a]);
  }
  scored.sort((x, y) => y[0] - x[0]);
  // les correspondances « au milieu d'un mot » seulement s'il n'y a rien de mieux (Nice ≠ Venice)
  const strong = scored.some(([, base]) => base >= 120);
  return (strong ? scored.filter(([, base]) => base >= 120) : scored).slice(0, limit).map(([, , a]) => toPlace(a));
}

export function toPlace(a) {
  const city = cityFr(a.city || '');
  return {
    label: [a.name, city, countryFr(a.cc)].filter(Boolean).join(', '),
    title: a.name, subtitle: `${a.code} · ${[city, countryFr(a.cc)].filter(Boolean).join(', ')}`,
    lat: a.lat, lon: a.lon, code: a.code, tz: a.tz, city, wikipedia: '', wikidata: '', type: 'aerodrome', airport: true,
  };
}

// Aéroport de la base le plus proche d'un point (pour donner un code à un résultat Nominatim)
export async function nearestAirport(lat, lon, maxKm = 8) {
  const list = await loadAirports();
  let best = null, bd = Infinity;
  for (const a of list) {
    const dx = (a.lon - lon) * Math.cos((lat * Math.PI) / 180), dy = a.lat - lat;
    const d = Math.hypot(dx, dy) * 111;
    if (d < bd) { bd = d; best = a; }
  }
  return bd <= maxKm ? toPlace(best) : null;
}
