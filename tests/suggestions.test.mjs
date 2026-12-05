// Idées d'activités (Wikivoyage) : analyse du wikitexte, nettoyage, classement, préremplissage, repli en anglais.
import assert from 'node:assert/strict';
import { parseListings, cleanWiki, rankSuggestions, suggestionToPreset, fetchActivitySuggestions, ideasDestination, cityFromLabel, cityFromTripName } from '../src/suggestions.js';

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const FR = `== Voir ==
* {{voir
| nom=Castelo de São Jorge | alt=Fort de São Jorge | url=https://castelodesaojorge.pt | email=
| adresse=Rua de Santa Cruz do Castelo | latitude=38.7139 | longitude=-9.1335
| horaire=9h-21h | prix={{prix|15|€}}
| description=Situé en haut d'une [[colline|belle colline]], il offre un '''beau''' point de vue.<ref>source</ref> {{unité|6|hectares}}.
}}
* {{voir | nom=Rossio | latitude= | longitude= | description=La place principale.}}
* {{Voir | nom=<script>alert(1)</script>Rossio | description=doublon}}
== Faire ==
* {{faire | nom=Tram 28 | url=javascript:alert(1) | latitude=38.71 | longitude=-9.13 | description=Le tramway jaune.}}
* {{faire | nom=Loin | latitude=48.85 | longitude=2.35 | description=À Paris, beaucoup trop loin.}}
== Manger ==
* {{manger | nom=Restaurant | description=pas une activité}}`;

await test('wikitexte : fiches « voir » et « faire » seulement, champs extraits', () => {
  const ls = parseListings(FR);
  assert.deepEqual(ls.map((l) => [l.kind, l.name]), [['voir', 'Castelo de São Jorge'], ['voir', 'Rossio'], ['voir', 'alert(1)Rossio'], ['faire', 'Tram 28'], ['faire', 'Loin']]);
  const c = ls[0];
  assert.equal(c.lat, 38.7139); assert.equal(c.lon, -9.1335);
  assert.equal(c.price, '15 €'); assert.equal(c.hours, '9h-21h');
  assert.equal(c.url, 'https://castelodesaojorge.pt');
  assert.equal(c.description, "Situé en haut d'une belle colline, il offre un beau point de vue. 6 hectares.");
  assert.equal(ls[1].lat, null);
  assert.equal(ls[3].url, ''); // lien non http(s) ignoré
});

await test('nettoyage : liens, modèles, balises, références, chevrons', () => {
  assert.equal(cleanWiki("[[Fichier:x.jpg|thumb]]Un [[lieu]] et [https://x.org le site] {{lang|pt|Praça}} <b>gras</b> < 2 >"), 'Un lieu et le site Praça gras 2');
  assert.equal(cleanWiki('{{inconnu|a|b}}Texte'), 'Texte');
});

await test('classement : doublons et lieux à plus de 60 km écartés, distance calculée, fiches décrites en tête', () => {
  const r = rankSuggestions(parseListings(FR), { lat: 38.7223, lon: -9.1393 });
  assert.deepEqual(r.map((x) => x.name), ['Castelo de São Jorge', 'Tram 28', 'Rossio', 'alert(1)Rossio']);
  assert.ok(r[0].dist > 0.5 && r[0].dist < 2);
  assert.equal(r.find((x) => x.name === 'Rossio').dist, null);
});

await test('préremplissage Activité : nom, lieu localisé ou texte, notes (description, horaires, prix, source), lien', () => {
  const [castelo, rossio] = parseListings(FR);
  const p = suggestionToPreset(castelo, { label: 'Lisbonne, Portugal' });
  assert.equal(p.type, 'activity');
  assert.equal(p.name, 'Castelo de São Jorge');
  assert.deepEqual(p.place, { label: 'Rua de Santa Cruz do Castelo, Lisbonne', title: 'Castelo de São Jorge', lat: 38.7139, lon: -9.1335 });
  assert.match(p.notes, /^Situé en haut/); assert.match(p.notes, /Horaires : 9h-21h/); assert.match(p.notes, /Prix : 15 €/); assert.match(p.notes, /Wikivoyage/);
  assert.equal(p.link, 'https://castelodesaojorge.pt');
  const q = suggestionToPreset(rossio, { label: 'Lisbonne, Portugal' });
  assert.equal(q.place, undefined); assert.equal(q.placeText, 'Rossio, Lisbonne');
});

await test('récupération : article français + articles proches (géorecherche), sans clé', async () => {
  const urls = [];
  const fetchImpl = async (u) => {
    urls.push(u);
    const ok = (j) => ({ ok: true, json: async () => j });
    if (u.includes('list=geosearch')) return ok({ query: { geosearch: [{ title: 'Lisbonne' }, { title: 'Belém' }] } });
    if (u.includes('fr.wikivoyage') && u.includes('prop=revisions')) return ok({ query: { pages: [
      { title: 'Belém', revisions: [{ slots: { main: { content: '{{voir | nom=Tour de Belém | latitude=38.6916 | longitude=-9.216 | description=Tour manuéline sur le Tage.}}' } } }] },
      { title: 'Lisbonne', revisions: [{ slots: { main: { content: FR } } }] },
    ] } });
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const r = await fetchActivitySuggestions({ label: 'Lisbonne, Portugal', lat: 38.7223, lon: -9.1393 }, { fetchImpl, cache: false });
  assert.equal(r.source.title, 'Lisbonne');
  assert.equal(r.source.url, 'https://fr.wikivoyage.org/wiki/Lisbonne');
  assert.ok(r.items.some((x) => x.name === 'Tour de Belém'));
  assert.equal(r.items[0].name, 'Castelo de São Jorge'); // article de la destination d'abord
  assert.ok(urls.every((u) => u.startsWith('https://fr.wikivoyage.org/') && u.includes('origin=*') && !/key=/i.test(u)));
});

await test('repli : peu d’idées en français → Wikivoyage anglais ({{see}}, {{do}}, {{listing|type=see}})', async () => {
  const fetchImpl = async (u) => {
    const ok = (j) => ({ ok: true, json: async () => j });
    if (u.includes('list=geosearch')) return ok({ query: { geosearch: [] } });
    if (u.includes('fr.wikivoyage')) return ok({ query: { pages: [{ title: 'Queenstown', missing: true }] } });
    return ok({ query: { pages: [{ title: 'Queenstown (New Zealand)', revisions: [{ slots: { main: { content:
      '{{see | name=Skyline Gondola | lat=-45.03 | long=168.65 | content=Views over the lake.}} {{do | name=Shotover Jet | content=Jet boat.}} {{listing | type=see | name=Gardens}} {{eat | name=Fergburger}}' } } }] }] } });
  };
  const r = await fetchActivitySuggestions({ label: 'Queenstown', lat: -45.03, lon: 168.66 }, { fetchImpl, cache: false });
  assert.equal(r.source.lang, 'en');
  assert.deepEqual(r.items.map((x) => x.name).sort(), ['Gardens', 'Shotover Jet', 'Skyline Gondola']);
});

await test('pas de destination → aucune requête', async () => {
  let called = 0;
  const r = await fetchActivitySuggestions({ label: '' }, { fetchImpl: async () => { called++; }, cache: false });
  assert.deepEqual(r, { source: null, items: [] });
  assert.equal(called, 0);
});

await test('destination des idées : destination > lieux du voyage > texte > nom du voyage', () => {
  assert.deepEqual(ideasDestination({ destination: { label: 'Lisbonne, Portugal', lat: 38.7, lon: -9.1 }, items: [] }), { label: 'Lisbonne, Portugal', lat: 38.7, lon: -9.1, from: 'dest' });
  // cas de Babam : « test », sans destination, un hôtel localisé à Porto
  assert.deepEqual(ideasDestination({ name: 'test', items: [{ type: 'hotel', place: { label: 'Porto, Portugal', lat: 41.15, lon: -8.61 } }] }), { label: 'Porto', lat: 41.15, lon: -8.61, from: 'items' });
  assert.equal(ideasDestination({ name: 'test', items: [{ type: 'flight', place: { label: 'CDG', lat: 49, lon: 2.5 }, place2: { label: 'Kyoto, Japon', lat: 34.9, lon: 135.7 } }] }).label, 'Kyoto');
  assert.deepEqual(ideasDestination({ name: 'test', items: [{ type: 'hotel', placeText: 'Hôtel X, Rua Augusta, Lisboa, Portugal' }] }), { label: 'Lisboa', from: 'items' });
  assert.deepEqual(ideasDestination({ name: 'test', items: [{ type: 'hotel', name: 'Hôtel test' }] }), { label: 'test', from: 'name' });
  assert.equal(ideasDestination({ name: '', items: [] }), null);
  assert.equal(cityFromTripName('Voyage à Lisbonne'), 'Lisbonne');
  assert.equal(cityFromTripName('Road trip en Andalousie'), 'Andalousie');
  assert.equal(cityFromLabel('Hotel Avenida, 12, Avenida da Liberdade, Santo António, Lisboa, Lisboa, 1250-145, Portugal'), 'Lisboa');
});

console.log(`\n${n} tests idées d’activités OK`);
