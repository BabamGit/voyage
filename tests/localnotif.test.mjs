// Tests unitaires de la planification des notifications locales (logique pure, sans appareil).
// Lancer : npm run test:notif
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';

const out = path.join(os.tmpdir(), 'voyage-localnotif.test-bundle.mjs');
await build({ entryPoints: ['src/localnotif.js'], bundle: true, format: 'esm', platform: 'neutral', outfile: out, define: { 'import.meta.env': '{}' }, logLevel: 'error', mainFields: ['module', 'main'] });
const { planLocal, nativeId } = await import(pathToFileURL(out).href + '?' + Date.now());

const now = Date.UTC(2026, 10, 16, 10, 0);
const H = 3600e3;
const e = (id, at, extra = {}) => ({ id, key: `k-${id}`, at, until: at + 3 * H, title: `T ${id}`, body: 'B', url: `./#/voyage/t1/embarquement/${id}`, ...extra });
let n = 0; const t = (name, fn) => { fn(); n++; console.log('✓', name); };

t('rappels futurs : tous programmés, mémorisés', () => {
  const p = planLocal([e('a', now + 5 * H), e('b', now + 2 * H)], { now });
  assert.equal(p.schedule.length, 2);
  assert.equal(p.cancel.length, 0);
  assert.deepEqual(Object.values(p.nextKnown).map((v) => v.id).sort(), ['a', 'b']);
  assert.equal(p.schedule[0].n.schedule.at.getTime(), now + 2 * H); // triés par heure
  assert.equal(p.schedule[0].n.extra.url, './#/voyage/t1/embarquement/b'); // ouverture de la carte au toucher
  assert.equal(p.schedule[0].n.schedule.allowWhileIdle, true);
});

t('déjà programmé et toujours en attente : rien à refaire', () => {
  const a = e('a', now + 5 * H);
  const first = planLocal([a], { now });
  const p = planLocal([a], { now, known: first.nextKnown, pendingIds: first.schedule.map((d) => d.n.id) });
  assert.equal(p.schedule.length, 0);
  assert.equal(p.cancel.length, 0);
});

t('heure passée pour un rappel programmé : livré par le système, pas reprogrammé', () => {
  const a = e('a', now - 10 * 60e3);
  const known = { [nativeId('x')]: { id: 'a', key: 'k-a', at: now - 10 * 60e3 } };
  const p = planLocal([a], { now, known });
  assert.deepEqual(p.delivered.map((d) => d.id), ['a']);
  assert.equal(p.schedule.length, 0);
});

t('rappel en retard jamais programmé (3 h avant, posé 1 h avant) : affiché tout de suite, une seule fois', () => {
  const a = e('a', now - 2 * H, { until: now + H });
  const p = planLocal([a], { now });
  assert.equal(p.immediate.length, 1);
  assert.equal(p.schedule[0].n.schedule.at.getTime(), now + 1500);
  assert.deepEqual(p.nextKnown, {}); // marqué « livré » par l'appelant, pas suivi
});

t('vol déplacé : ancienne notification annulée, nouvelle programmée', () => {
  const before = planLocal([e('a', now + 5 * H)], { now });
  const oldId = before.schedule[0].n.id;
  const p = planLocal([e('a', now + 7 * H, { key: 'k-a2' })], { now, known: before.nextKnown, pendingIds: [oldId] });
  assert.deepEqual(p.cancel, [oldId]);
  assert.equal(p.schedule.length, 1);
  assert.notEqual(p.schedule[0].n.id, oldId);
});

t('vol / voyage supprimé : notification annulée', () => {
  const before = planLocal([e('a', now + 5 * H)], { now });
  const p = planLocal([], { now, known: before.nextKnown, pendingIds: [before.schedule[0].n.id] });
  assert.equal(p.cancel.length, 1);
  assert.equal(p.schedule.length, 0);
});

t('départ passé : ignoré', () => {
  assert.equal(planLocal([e('a', now - 4 * H, { until: now - H })], { now }).schedule.length, 0);
});

t('limite iOS : 60 notifications max, les plus proches', () => {
  const list = Array.from({ length: 80 }, (_, i) => e(`i${i}`, now + (80 - i) * H));
  const p = planLocal(list, { now });
  assert.equal(p.schedule.length, 60);
  assert.ok(p.schedule.every((d) => d.n.schedule.at.getTime() <= now + 60 * H));
});

t('identifiants natifs : entiers 32 bits positifs, stables', () => {
  for (const s of ['a', 'recap|x|2026-11-20', 'z'.repeat(500)]) {
    const v = nativeId(s);
    assert.ok(Number.isInteger(v) && v > 0 && v < 2 ** 31);
    assert.equal(v, nativeId(s));
  }
});
console.log(`${n} tests OK`);
