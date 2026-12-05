// Styles de tracés d'itinéraire (presets, géométrie, dégradé). Lancer : npm run test:routes
import assert from 'node:assert/strict';
import {
  DEFAULT_ROUTE_STYLE, ROUTE_STYLES, ROUTE_STYLE_STORAGE_KEY,
  isRouteStyleId, resolveRouteStyle, readRouteStyleId,
  lineOptionsFor, outlineColor, lerpColor, shiftColor, hexToRgb,
  metersBetween, pathLengthMeters, pointAtDistance, pointsAlong,
  colorStopsAlong, MODE_LINE_COLORS,
} from '../src/route-style-config.js';

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('✓', name); };

await t('préréglages : ids, défaut Halo, URL seulement en dev, pas de localStorage', () => {
  assert.equal(DEFAULT_ROUTE_STYLE, 'halo');
  assert.equal(ROUTE_STYLE_STORAGE_KEY, 'voyage.routeStyle');
  for (const id of ['classique', 'halo', 'mode', 'fleches', 'degrade']) {
    assert.equal(isRouteStyleId(id), true);
    assert.equal(resolveRouteStyle(id).id, id);
  }
  assert.equal(isRouteStyleId('inconnu'), false);
  assert.equal(resolveRouteStyle('nope').id, 'halo');
  assert.equal(readRouteStyleId({ search: '?routeStyle=fleches', storage: { getItem: () => 'degrade' }, dev: false }), 'halo');
  assert.equal(readRouteStyleId({ search: '', storage: { getItem: () => 'degrade' }, dev: false }), 'halo');
  assert.equal(readRouteStyleId({ search: '?routeStyle=fleches', storage: { getItem: () => 'degrade' }, dev: true }), 'fleches');
  assert.equal(readRouteStyleId({ search: '', storage: { getItem: () => 'degrade' }, dev: true }), 'halo');
  assert.equal(readRouteStyleId({ search: '?routeStyle=evil', storage: { getItem: () => '' }, dev: true }), 'halo');
  assert.equal(readRouteStyleId({ search: '?mapbox=voyage', storage: { getItem: () => '' }, dev: true }), 'halo');
});

await t('classique : mêmes poids qu\'aujourd\'hui, walk = drive, modes distincts', () => {
  const drive = lineOptionsFor('classique', 'drive', { dark: false });
  assert.equal(drive.outline.weight, 8);
  assert.equal(drive.outline.color, '#ffffff');
  assert.equal(drive.line.weight, 4.5);
  assert.equal(drive.line.dashArray, null);
  assert.equal(drive.chevrons, false);
  assert.equal(drive.gradient, false);
  const walk = lineOptionsFor('classique', 'walk', { dark: false });
  assert.equal(walk.line.weight, drive.line.weight);
  assert.equal(walk.line.dashArray, drive.line.dashArray);
  const flight = lineOptionsFor('classique', 'flight');
  assert.equal(flight.line.dashArray, '2 8');
  assert.equal(flight.line.weight, 2.5);
  const train = lineOptionsFor('classique', 'train');
  assert.equal(train.line.dashArray, null);
  assert.equal(train.line.weight, 4);
  const ferry = lineOptionsFor('classique', 'ferry');
  assert.equal(ferry.line.dashArray, '1 8');
  const xfer = lineOptionsFor('classique', 'transfer');
  assert.equal(xfer.line.dashArray, '6 7');
  const prelude = lineOptionsFor('classique', 'drive', { prelude: true });
  assert.equal(prelude.line.dashArray, '10 10');
  assert.equal(lineOptionsFor('classique', 'drive', { dark: true }).outline.color, outlineColor(true));
  assert.ok(MODE_LINE_COLORS.flight.startsWith('#'));
});

await t('halo : trait plus fin, glow doux, coins ronds', () => {
  const h = lineOptionsFor('halo', 'drive', { dark: false, emphasis: 'quiet' });
  const c = lineOptionsFor('classique', 'drive', { dark: false });
  assert.ok(h.glow && h.glow.weight > h.line.weight);
  assert.ok(h.glow.opacity < 0.2);
  assert.ok(h.line.weight < c.line.weight || h.line.weight <= 4.5);
  assert.ok(h.line.opacity <= 0.8);
  assert.equal(h.line.lineCap, 'round');
  assert.equal(h.line.lineJoin, 'round');
  assert.equal(h.chevrons, false);
});

await t('halo : jour ciblé plus opaque, les autres à ~0,2, pointillés conservés', () => {
  const quiet = lineOptionsFor('halo', 'drive', { emphasis: 'quiet' });
  const full = lineOptionsFor('halo', 'drive', { emphasis: 'full' });
  const dim = lineOptionsFor('halo', 'drive', { emphasis: 'full', dim: true });
  assert.ok(full.line.opacity > quiet.line.opacity);
  assert.ok(full.line.weight >= quiet.line.weight);
  assert.ok(dim.line.opacity <= 0.25);
  assert.ok(dim.line.opacity >= 0.12);
  const flight = lineOptionsFor('halo', 'flight', { emphasis: 'full' });
  const flightDim = lineOptionsFor('halo', 'flight', { dim: true });
  const train = lineOptionsFor('halo', 'train', { emphasis: 'quiet' });
  assert.ok(flight.line.dashArray);
  assert.ok(train.line.dashArray);
  assert.ok(flightDim.line.dashArray);
  assert.ok(flightDim.line.opacity < flight.line.opacity);
});

await t('halo : vols et trains sans glow, routes et transferts conservent le halo', () => {
  const drive = lineOptionsFor('halo', 'drive');
  const flight = lineOptionsFor('halo', 'flight', { dark: false });
  const train = lineOptionsFor('halo', 'train', { dark: false });
  const ferry = lineOptionsFor('halo', 'ferry', { dark: true });
  const xfer = lineOptionsFor('halo', 'transfer');
  assert.equal(flight.glow, null);
  assert.equal(flight.outline, null);
  assert.equal(flight.line.lineCap, 'round');
  assert.ok(flight.line.dashArray);
  assert.ok(flight.line.weight < drive.line.weight);
  assert.equal(train.glow, null);
  assert.equal(train.outline, null);
  assert.ok(train.line.dashArray);
  assert.equal(train.rails, false);
  assert.equal(ferry.glow, null);
  assert.equal(ferry.outline, null);
  assert.ok(xfer.glow && xfer.outline);
  const flightDark = lineOptionsFor('halo', 'flight', { dark: true });
  assert.notEqual(flightDark.line.color, flight.line.color);
  const trainB = lineOptionsFor('halo', 'train', { jumpVariant: 'rails' });
  assert.equal(trainB.rails, 'double');
  assert.equal(trainB.glow, null);
  const flightB = lineOptionsFor('halo', 'flight', { jumpVariant: 'rails' });
  assert.equal(flightB.line.lineCap, 'butt');
  assert.notEqual(flightB.line.dashArray, flight.line.dashArray);
});

await t('par mode : plein voiture, points à pied, tirets train/ferry, arc fin vol', () => {
  const drive = lineOptionsFor('mode', 'drive');
  const walk = lineOptionsFor('mode', 'walk');
  const train = lineOptionsFor('mode', 'train');
  const ferry = lineOptionsFor('mode', 'ferry');
  const flight = lineOptionsFor('mode', 'flight');
  assert.equal(drive.line.dashArray, null);
  assert.ok(walk.line.dashArray && walk.line.lineCap === 'round');
  assert.ok(train.line.dashArray && train.line.dashArray !== walk.line.dashArray);
  assert.ok(ferry.line.dashArray && ferry.line.dashArray !== '1 8'); // tirets, plus les perles classiques
  assert.ok(flight.line.dashArray);
  assert.ok(flight.line.weight < drive.line.weight);
  assert.equal(drive.modeIcons, true);
  assert.equal(walk.modeIcons, true);
});

await t('flèches : trait fin + chevrons ; dégradé activé', () => {
  const f = lineOptionsFor('fleches', 'drive');
  const g = lineOptionsFor('degrade', 'drive');
  const c = lineOptionsFor('classique', 'drive');
  assert.equal(f.chevrons, true);
  assert.ok(f.line.weight < c.line.weight);
  assert.equal(g.gradient, true);
  assert.equal(g.chevrons, false);
  assert.equal(lineOptionsFor('fleches', 'drive', { pending: true }).chevrons, false);
  assert.equal(lineOptionsFor('degrade', 'drive', { pending: true }).gradient, false);
});

await t('couleurs : interpolation et géométrie le long d\'un trajet', () => {
  assert.equal(lerpColor('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(lerpColor('#6366f1', '#6366f1', 0.3), '#6366f1');
  const rgb = hexToRgb(shiftColor('#808080', 0.1));
  assert.ok(rgb[0] > 128);
  // ~11.1 km nord (0.1°)
  const a = [48.85, 2.33], b = [48.95, 2.33];
  const d = metersBetween(a, b);
  assert.ok(d > 10000 && d < 13000);
  const line = [a, b];
  assert.ok(Math.abs(pathLengthMeters(line) - d) < 1);
  const mid = pointAtDistance(line, d / 2);
  assert.ok(Math.abs(mid.lat - 48.90) < 0.002);
  const chevs = pointsAlong(line, 2000);
  assert.ok(chevs.length >= 3);
  assert.ok(chevs.every((p) => p.bearing >= 0 && p.bearing < 360));
  const segs = colorStopsAlong(line, '#6366f1', '#0ea5e9', { maxMeters: 2000, maxPieces: 20 });
  assert.ok(segs.length >= 4);
  assert.notEqual(segs[0].color, segs[segs.length - 1].color);
  assert.ok(segs[0].pts.length >= 2);
});

console.log(`\n${n} tests styles de tracés OK`);
