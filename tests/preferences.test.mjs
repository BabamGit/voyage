// Notes de voyage et profil de goûts. Lancer : npm run test:notes
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanReview, cleanTrip, applyOps } from '../shared/ops.js';
import { categoriesOf, buildProfile, personalize, questionnaireDefaults, profileForAI, hasProfile, isRestaurant } from '../src/preferences.js';
import { sanitizeForShare } from '../server/share.js';
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('✓', name); };
const id = (k) => (k + 'x'.repeat(22)).slice(0, 22);
const trip = (name, items, review) => ({ id: id(name), name, start: '2025-05-01', end: '2025-05-05', items: items.map((x, i) => ({ id: id(name + i), ...x })), review });

t('note : nettoyée et bornée (étoiles 1-5, étiquettes connues, ids valides, commentaire limité)', () => {
  const r = cleanReview({ stars: 9, items: { [id('a')]: 5, [id('b')]: 0, '../x': 4, [id('c')]: '3' }, tags: ['nature', 'nature', 'pirate', 'trop-cher'], comment: 'x'.repeat(5000), at: 1, evil: 1 });
  assert.equal(r.stars, 0);
  assert.deepEqual(r.items, { [id('a')]: 5, [id('c')]: 3 });
  assert.deepEqual(r.tags, ['nature', 'trop-cher']);
  assert.equal(r.comment.length, 1000);
  assert.ok(!('evil' in r));
  assert.equal(cleanReview({}), null);
  assert.equal(cleanReview('x'), null);
});
t('note : conservée par la synchro (création et opération « meta »), absente des partages', () => {
  const t1 = cleanTrip({ name: 'V', items: [], review: { stars: 4, tags: ['bon-rythme'] } });
  assert.equal(t1.review.stars, 4);
  applyOps(t1, [{ op: 'meta', fields: { review: { stars: 5, comment: 'Top' } } }]);
  assert.equal(t1.review.stars, 5); assert.equal(t1.review.comment, 'Top');
  assert.ok(!('review' in sanitizeForShare(t1)));
  assert.equal(cleanTrip({ name: 'V', items: [] }).review ?? null, null);
});
t('archivage : vrai ou faux, conservé par une autre modification, absent d’un partage', () => {
  const kept = cleanTrip({ name: 'V', items: [], archived: true, extra: 1 });
  assert.equal(kept.archived, true);
  assert.ok(!('extra' in kept));
  assert.equal('archived' in cleanTrip({ name: 'V', items: [] }), false);
  applyOps(kept, [{ op: 'meta', fields: { name: 'Lisbonne' } }]);
  assert.equal(kept.archived, true);
  assert.equal(kept.name, 'Lisbonne');
  applyOps(kept, [{ op: 'meta', fields: { archived: 'oui' } }]);
  assert.equal(kept.archived, false);
  applyOps(kept, [{ op: 'meta', fields: { archived: true } }]);
  assert.equal(kept.archived, true);
  assert.ok(!('archived' in sanitizeForShare(kept)));
  const main = readFileSync('src/main.js', 'utf8');
  assert.match(main, /data-act="archive"/);
  assert.match(main, /Voyages archivés/);
  assert.match(main, /function setArchived/);
});
t('catégories d’un élément ou d’une idée', () => {
  assert.deepEqual(categoriesOf({ name: 'Musée du Louvre' }), ['culture']);
  assert.ok(categoriesOf({ name: 'Plage de Comporta' }).includes('plage'));
  assert.ok(categoriesOf({ name: 'Dîner', tag: 'repas' }).includes('gastronomie'));
  assert.ok(isRestaurant({ type: 'activity', name: 'Restaurant Ramiro' }));
  assert.ok(!isRestaurant({ type: 'activity', name: 'Parc Eduardo VII' }));
});
const trips = [
  trip('Lisbonne', [{ type: 'activity', name: 'Musée Gulbenkian' }, { type: 'activity', name: 'Plage de Cascais' }, { type: 'activity', name: 'Bar rooftop Topo' }],
    { stars: 5, items: { [id('Lisbonne0')]: 5, [id('Lisbonne1')]: 4, [id('Lisbonne2')]: 1 }, tags: ['trop-charge', 'nature', 'trop-cher'] }),
  trip('Rome', [{ type: 'activity', name: 'Musée du Vatican' }], { stars: 4, items: { [id('Rome0')]: 5 }, tags: ['trop-charge'] }),
  trip('Sans note', [{ type: 'activity', name: 'Club' }]),
];
t('profil : goûts, rythme, budget, lieux adorés / à éviter', () => {
  const p = buildProfile(trips);
  assert.equal(p.rated, 2); assert.equal(p.avgStars, 4.5);
  assert.equal(p.liked[0], 'culture');
  assert.ok(p.liked.includes('nature') && p.liked.includes('plage'));
  assert.deepEqual(p.disliked, ['vie-nocturne']);
  assert.equal(p.pace, 'tranquille'); assert.equal(p.budget, 'sensible');
  assert.deepEqual(p.loved.map((x) => x.name), ['Musée Gulbenkian', 'Musée du Vatican']);
  assert.deepEqual(p.avoidPlaces.map((x) => x.name), ['Bar rooftop Topo']);
  assert.ok(!hasProfile(buildProfile([])));
});
t('idées : « Pour toi » en tête, catégories mal notées reléguées, lieux mal notés retirés', () => {
  const p = buildProfile(trips);
  const ideas = [{ name: 'Bar rooftop Topo' }, { name: 'Pub du port' }, { name: 'Tour de Belém' }, { name: 'Musée des Azulejos' }, { name: 'Jardin botanique' }];
  const out = personalize(ideas, p);
  assert.ok(!out.some((x) => x.name === 'Bar rooftop Topo'));
  assert.equal(out[0].name, 'Musée des Azulejos'); assert.ok(out[0].forYou);
  assert.ok(out[1].forYou && out[1].name === 'Jardin botanique');
  assert.equal(out.at(-1).name, 'Pub du port');
  assert.deepEqual(personalize(ideas, buildProfile([])).map((x) => x.name), ideas.map((x) => x.name));
});
t('questionnaire et demande IA', () => {
  const p = buildProfile(trips);
  const d = questionnaireDefaults(p);
  assert.equal(d.pace, undefined); assert.equal(d.interests[0], 'culture'); assert.equal(d.budget, 'petit');
  const a = profileForAI(p);
  assert.equal(a.pace, undefined); // plus de rythme dans la demande IA (1 à 2 activités par jour)
  assert.deepEqual(a.avoid, ['Bar rooftop Topo']);
  assert.match(a.loved[0], /Gulbenkian/);
  assert.equal(profileForAI(buildProfile([])), null);
});
t('train : type accepté par le serveur (mode, n°, voiture/place), place réservée aux trains', () => {
  const c = cleanTrip({ name: 'V', items: [{ id: id('tr'), type: 'transport', mode: 'train', name: 'TGV', flightNo: 'tgv 6201', seat: 'Voiture 12 · place 54', place: { label: 'Paris Gare de Lyon', lat: 48.84, lon: 2.37 }, place2: { label: 'Lyon Part-Dieu', lat: 45.76, lon: 4.86 }, bookedRef: 'ABC123' }] });
  const it = c.items[0];
  assert.equal(it.mode, 'train'); assert.equal(it.flightNo, 'TGV 6201'); assert.equal(it.seat, 'Voiture 12 · place 54'); assert.equal(it.bookedRef, 'ABC123');
  assert.equal(cleanTrip({ name: 'V', items: [{ id: id('fe'), type: 'transport', mode: 'ferry', seat: 'x' }] }).items[0].seat, '');
  assert.equal(cleanTrip({ name: 'V', items: [{ id: id('zz'), type: 'transport', mode: 'fusée' }] }).items[0].mode, 'ferry');
});
console.log(`\n${n} tests notes et goûts OK`);
