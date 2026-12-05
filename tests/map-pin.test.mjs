import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pinKind, pinIconName, pinMarkerOptions, overlapGroups, spiderOffsets, PIN_HIT_PX, CLUSTER_PX, CLUSTER_HIT_PX, CLUSTER_DISC_PX, clusterColors, clusterMarkerOptions } from '../src/map-pin.js';
import { buildAttributionContent } from '../src/map-attribution.js';

const t = async (name, fn) => { try { await fn(); console.log('✓', name); } catch (e) { console.error('✗', name); throw e; } };

await t('pinKind : hôtel, activité, restaurant, transports', () => {
  assert.equal(pinKind({ type: 'hotel', name: 'The Rees' }), 'hotel');
  assert.equal(pinKind({ type: 'activity', name: 'Skyline Gondola' }), 'activity');
  assert.equal(pinKind({ type: 'activity', name: 'Fergburger' }), 'restaurant');
  assert.equal(pinKind({ type: 'activity', name: 'Dîner au Bistro', tag: 'repas' }), 'restaurant');
  assert.equal(pinKind({ type: 'flight', name: 'NZ 611' }), 'flight');
  assert.equal(pinKind({ type: 'transfer', name: 'Taxi' }), 'transfer');
  assert.equal(pinKind({ type: 'transport', name: 'Train' }, { train: true }), 'train');
  assert.equal(pinKind({ type: 'transport', name: 'Voiture' }), 'transport');
  assert.equal(pinKind(null), 'generic');
});

await t('pinIconName : chaque type a une icône distincte', () => {
  const names = ['hotel', 'restaurant', 'activity', 'flight', 'train', 'transfer', 'generic'].map((k) => pinIconName(k));
  assert.equal(names[0], 'bed');
  assert.equal(names[1], 'utensils');
  assert.equal(names[2], 'ticket');
  assert.equal(names[3], 'plane');
  assert.equal(names[4], 'train');
  assert.equal(new Set(names).size, names.length);
  assert.equal(PIN_HIT_PX, 40);
});

await t('spiderOffsets : deux points superposés sont écartés, l’hôtel reste au centre', () => {
  const pts = [
    { x: 100, y: 100, preferHome: true },
    { x: 102, y: 101, preferHome: false },
    { x: 400, y: 400, preferHome: false },
  ];
  const off = spiderOffsets(pts, { minPx: 28, radius: 22 });
  assert.equal(off[0].dx, 0);
  assert.equal(off[0].dy, 0);
  assert.ok(Math.hypot(off[1].dx, off[1].dy) > 15);
  assert.equal(off[2].dx, 0);
  assert.deepEqual(overlapGroups(pts, 28).map((g) => g.length).sort(), [1, 2]);
});

await t('pinMarkerOptions : disque + icône + badge, zone tactile 40 px', () => {
  const act = pinMarkerOptions({ kind: 'activity', dayColor: '#ec4899', badge: 3 });
  assert.equal(act.iconSize[0], 40);
  assert.equal(act.iconAnchor[0], 20);
  assert.match(act.className, /pin-wrap/);
  assert.doesNotMatch(act.className, /\bdim\b/);
  assert.match(act.html, /pin-hit/);
  assert.match(act.html, /pin-activity/);
  assert.match(act.html, /pin-badge/);
  assert.match(act.html, />3</);
  assert.match(act.html, /#ec4899/);
  assert.match(act.html, /class="i /); // icône SVG, pas un numéro comme contenu principal
  const dim = pinMarkerOptions({ kind: 'hotel', dim: true });
  assert.match(dim.className, /\bdim\b/);
  assert.match(dim.html, /pin-hotel/);
  assert.doesNotMatch(dim.html, /pin-badge/);
  const flight = pinMarkerOptions({ kind: 'flight', code: 'ZQN' });
  assert.match(flight.html, /ZQN/);
  assert.match(flight.html, /pin-code/);
});

await t('attribution compacte : le bouton i n’efface pas les crédits Mapbox / OSM', () => {
  const inner = '&copy; <a href="https://www.mapbox.com/about/maps/">Mapbox</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
  const closed = buildAttributionContent(inner, { open: false });
  const open = buildAttributionContent(inner, { open: true });
  assert.equal(closed.state, 'is-collapsed');
  assert.equal(open.state, 'is-open');
  assert.match(closed.html, /voyage-attrib-btn/);
  assert.match(closed.html, /aria-expanded="false"/);
  assert.match(open.html, /aria-expanded="true"/);
  assert.ok(closed.html.includes('https://www.mapbox.com/about/maps/'));
  assert.ok(closed.html.includes('https://www.openstreetmap.org/copyright'));
  assert.ok(closed.body.includes('Mapbox') && closed.body.includes('OpenStreetMap'));
  // le corps reprend le HTML d’origine, rien n’est retiré
  assert.equal(closed.body, inner);
});

await t('clusterMarkerOptions : disque discret, petit compteur, zone 40 px, moins agressif', () => {
  assert.ok(CLUSTER_PX <= 24);
  assert.ok(CLUSTER_PX < 38);
  assert.equal(CLUSTER_HIT_PX, 40);
  assert.ok(CLUSTER_DISC_PX <= 32 && CLUSTER_DISC_PX >= 28);
  assert.deepEqual(clusterColors(['#ec4899', '#ec4899', '#6366f1', '#0ea5e9', '#10b981']), ['#ec4899', '#6366f1', '#0ea5e9']);
  assert.deepEqual(clusterColors(['', null, '#fff']), ['#fff']);
  const c = clusterMarkerOptions({ count: 10, colors: ['#ec4899', '#6366f1'] });
  assert.equal(c.iconSize[0], 40);
  assert.equal(c.iconAnchor[0], 20);
  assert.match(c.className, /pin-cluster-wrap/);
  assert.match(c.html, /pin-hit/);
  assert.match(c.html, /pin-cluster/);
  assert.match(c.html, /><b>10<\/b>/);
  assert.equal((c.html.match(/pin-cluster-dot/g) || []).length, 2);
  assert.match(c.html, /#ec4899/);
  assert.doesNotMatch(c.html, /style="width:\d+px/); // plus de gros disque dimensionné selon le compteur
  const small = clusterMarkerOptions({ count: 3, colors: [] });
  assert.equal((small.html.match(/pin-cluster-dot/g) || []).length, 0);
  assert.match(small.html, /><b>3<\/b>/);
});

console.log('6 tests épingles / attribution OK');

