// Profil de goûts calculé à partir des notes des voyages passés (trip.review). Fonctions pures, testées.
// Sert sans IA (idées d'activités « Pour toi », valeurs par défaut du questionnaire) et dans la demande IA.

export const INTEREST_LABELS = { culture: 'Culture', gastronomie: 'Gastronomie', nature: 'Nature', plage: 'Plage', 'vie-nocturne': 'Vie nocturne',
  shopping: 'Shopping', detente: 'Détente', sport: 'Sport', histoire: 'Histoire', art: 'Art', famille: 'En famille', aventure: 'Aventure' };
const KEYWORDS = {
  culture: /mus[ée]e|museum|th[ée][aâ]tre|op[ée]ra|cath[ée]drale|[ée]glise|temple|mosqu[ée]e|basilique|palais|monument/i,
  art: /galerie|gallery|\bart\b|peinture|street art|fondation/i,
  histoire: /ch[aâ]teau|castle|forteresse|fort\b|ruines?|historique|m[ée]di[ée]val|romain|ancien|citadelle|tour\b/i,
  nature: /parc|park|jardin|garden|for[eê]t|montagne|lac\b|cascade|randonn[ée]e|r[ée]serve|botanique|volcan|vall[ée]e|gorge/i,
  plage: /plage|beach|crique|baignade|c[oô]te|calanque|snorkel|plong[ée]e/i,
  gastronomie: /restaurant|d[ée]jeuner|d[îi]ner|brasserie|bistro|caf[ée]|march[ée] (couvert|gourmand)|food|cuisine|d[ée]gustation|cave|vin\b|tapas|trattoria|boulangerie|p[aâ]tisserie/i,
  'vie-nocturne': /\bbar\b|pub|club|cocktail|nuit|concert|rooftop|jazz/i,
  shopping: /shopping|boutique|march[ée]|mall|souk|bazar|rue commer|outlet/i,
  detente: /spa|hammam|thermes?|bains|d[ée]tente|massage/i,
  sport: /stade|surf|v[ée]lo|kayak|ski|escalade|golf|piscine|sport/i,
  famille: /zoo|aquarium|parc d.attractions|enfants|ludique/i,
  aventure: /tyrolienne|rafting|parapente|safari|excursion|quad|canyon/i,
};
const TAG_MAP = { repas: 'gastronomie', restaurant: 'gastronomie', musee: 'culture', 'vie nocturne': 'vie-nocturne' };

/** Catégories d'intérêt d'un élément ou d'une idée (étiquette, puis mots-clés du nom et de la description). */
export function categoriesOf(x) {
  const out = new Set();
  const tag = String(x?.tag || x?.category || '').toLowerCase().trim();
  if (INTEREST_LABELS[tag]) out.add(tag); else if (TAG_MAP[tag]) out.add(TAG_MAP[tag]);
  const text = `${x?.name || ''} ${x?.description || ''} ${x?.notes || ''}`;
  for (const [k, re] of Object.entries(KEYWORDS)) if (re.test(text)) out.add(k);
  return [...out];
}
export const isRestaurant = (it) => it?.type === 'activity' && categoriesOf({ name: it.name, tag: it.tag }).includes('gastronomie')
  && /restaurant|d[ée]jeuner|d[îi]ner|brasserie|bistro|repas|trattoria|tapas/i.test(`${it.name} ${it.tag}`);

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Profil agrégé. trips : voyages (avec trip.review). */
export function buildProfile(trips) {
  const score = {};
  const add = (k, v) => { score[k] = (score[k] || 0) + v; };
  const pace = { 'trop-charge': 0, 'pas-assez': 0, 'bon-rythme': 0 };
  const budget = { 'budget-ok': 0, 'trop-cher': 0 };
  const loved = [], disliked = [];
  let rated = 0, starSum = 0;
  for (const t of trips || []) {
    const r = t?.review;
    if (!r) continue;
    rated++;
    if (r.stars) starSum += r.stars;
    for (const tag of r.tags || []) {
      if (tag in pace) pace[tag]++;
      else if (tag in budget) budget[tag]++;
      else if (INTEREST_LABELS[tag]) add(tag, 2);
    }
    for (const it of t.items || []) {
      const st = r.items?.[it.id];
      if (!st) continue;
      const w = st - 3; // 5 → +2, 1 → −2
      for (const c of categoriesOf(it)) add(c, w);
      const place = { name: it.name, type: it.type, stars: st, trip: t.name, city: (it.place?.label || t.destination?.label || '').split(',')[0].trim() };
      if (st >= 5) loved.push(place); else if (st <= 2) disliked.push(place);
    }
  }
  const ranked = Object.entries(score).sort((a, b) => b[1] - a[1]);
  const liked = ranked.filter(([, v]) => v > 0).map(([k]) => k);
  const avoid = ranked.filter(([, v]) => v < 0).map(([k]) => k).reverse();
  const paceVotes = pace['trop-charge'] + pace['pas-assez'] + pace['bon-rythme'];
  const preferredPace = !paceVotes ? '' : pace['trop-charge'] > pace['pas-assez'] + pace['bon-rythme'] / 2 ? 'tranquille'
    : pace['pas-assez'] > pace['trop-charge'] + pace['bon-rythme'] / 2 ? 'intense' : 'equilibre';
  const budgetSensitivity = budget['trop-cher'] > budget['budget-ok'] ? 'sensible' : budget['budget-ok'] ? 'ok' : '';
  return { rated, avgStars: rated && starSum ? Math.round((starSum / rated) * 10) / 10 : 0, liked, disliked: avoid, scores: score,
    pace: preferredPace, budget: budgetSensitivity, loved: loved.slice(0, 20), avoidPlaces: disliked.slice(0, 20) };
}
export const hasProfile = (p) => !!(p && (p.liked.length || p.disliked.length || p.pace || p.budget || p.loved.length || p.avoidPlaces.length));

/** Idées d'activités : « Pour toi » si la catégorie plaît, reléguées si elle déplaît ; lieux mal notés écartés. */
export function personalize(list, profile) {
  if (!hasProfile(profile)) return list.map((s) => ({ ...s, forYou: false }));
  const bad = new Set(profile.avoidPlaces.map((p) => norm(p.name)));
  const top = new Set(profile.liked.slice(0, 4));
  return list
    .filter((s) => !bad.has(norm(s.name)))
    .map((s, i) => {
      const cats = categoriesOf(s);
      const sc = cats.reduce((a, c) => a + (profile.scores[c] || 0), 0);
      return { s: { ...s, forYou: cats.some((c) => top.has(c)) && sc > 0 }, sc, i };
    })
    .sort((a, b) => (b.s.forYou - a.s.forYou) || (Math.sign(b.sc) - Math.sign(a.sc)) || a.i - b.i)
    .map((x) => x.s);
}

/** Valeurs par défaut du questionnaire IA. */
export function questionnaireDefaults(profile) {
  return { interests: (profile?.liked || []).filter((k) => INTEREST_LABELS[k]).slice(0, 4), budget: profile?.budget === 'sensible' ? 'petit' : '' };
}

/** Résumé compact envoyé avec la demande IA (validé et borné côté serveur). */
export function profileForAI(profile) {
  if (!hasProfile(profile)) return null;
  return { liked: profile.liked.slice(0, 6), disliked: profile.disliked.slice(0, 6), budget: profile.budget,
    loved: profile.loved.slice(0, 8).map((p) => `${p.name}${p.city ? ` (${p.city})` : ''}`), avoid: profile.avoidPlaces.slice(0, 8).map((p) => p.name) };
}
