// Téléchargement parallèle des voyages manquants (changement de compte).
// Sans réseau. Lancer : npm run test:sync
import assert from 'node:assert/strict';
import { pullMissing } from '../src/sync.js';

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('✓', name); };

await t('ignore les voyages déjà présents', async () => {
  const seen = [];
  const out = await pullMissing([{ id: 'a' }, { id: 'b' }, 'c'], {
    present: (id) => id === 'a',
    fetchOne: async (id) => { seen.push(id); return { id }; },
  });
  assert.deepEqual(seen, ['b', 'c']);
  assert.deepEqual(out.map((x) => x.id), ['b', 'c']);
});

await t('télécharge en parallèle, un échec n’arrête pas les autres', async () => {
  let inflight = 0;
  let max = 0;
  const ids = ['1', '2', '3', '4', '5', '6'];
  const out = await pullMissing(ids.map((id) => ({ id })), {
    present: () => false,
    concurrency: 3,
    fetchOne: async (id) => {
      inflight++;
      max = Math.max(max, inflight);
      await new Promise((r) => setTimeout(r, 40));
      inflight--;
      if (id === '2') throw new Error('réseau');
      return { id };
    },
  });
  assert.equal(max, 3);
  assert.deepEqual(out.map((x) => x.id).sort(), ['1', '3', '4', '5', '6']);
});

await t('rien à télécharger', async () => {
  assert.deepEqual(await pullMissing([], { fetchOne: async () => ({ id: 'x' }) }), []);
  assert.deepEqual(await pullMissing([{ id: 'a' }], { present: () => true, fetchOne: async () => { throw new Error('ne pas appeler'); } }), []);
});

console.log(`\n${n} tests sync OK`);
