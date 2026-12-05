import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simplifyLatLngs } from '../src/geo-simplify.js';

const t = async (name, fn) => { try { await fn(); console.log('✓', name); } catch (e) { console.error('✗', name); throw e; } };

await t('laisse 1 ou 2 points inchangés et conserve les extrémités', () => {
  const pair = [[48.8, 2.3], [48.82, 2.32]];
  assert.equal(simplifyLatLngs(pair, { meters: 8 }), pair);
  const line = [];
  for (let i = 0; i <= 200; i++) line.push([48.85 + i * 0.00002, 2.33 + i * 0.00002]); // ~2 m steps, ~400 m
  const simple = simplifyLatLngs(line, { meters: 8, maxPoints: 220 });
  assert.equal(simple[0], line[0]);
  assert.equal(simple[simple.length - 1], line[line.length - 1]);
  assert.ok(simple.length < line.length);
  assert.ok(simple.length >= 2);
});

await t('une ligne droite devient 2 points', () => {
  const line = [];
  for (let i = 0; i <= 100; i++) line.push([48.85, 2.3 + i * 0.001]);
  const simple = simplifyLatLngs(line, { meters: 8 });
  assert.equal(simple.length, 2);
});

await t('respecte maxPoints sur un zigzag serré', () => {
  const line = [];
  for (let i = 0; i <= 800; i++) line.push([48.85 + (i % 2) * 0.0004, 2.3 + i * 0.0003]);
  const simple = simplifyLatLngs(line, { meters: 8, maxPoints: 80 });
  assert.ok(simple.length <= 80);
  assert.equal(simple[0], line[0]);
  assert.equal(simple.at(-1), line.at(-1));
});

await t('accepte des objets {lat,lng}', () => {
  const line = Array.from({ length: 50 }, (_, i) => ({ lat: 45, lng: 4 + i * 0.01 }));
  const simple = simplifyLatLngs(line, { meters: 8 });
  assert.equal(simple.length, 2);
  assert.equal(simple[0], line[0]);
});

console.log('4 tests simplification OK');
