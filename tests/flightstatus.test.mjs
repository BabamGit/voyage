// Suivi de vol : normalisation FlightByte, fournisseur injectable, suivi auto, notifications.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseFlightNumber, normalizeFlightStatus, snapshotSig, getFlightStatus,
  setFlightStatusProvider, setApiKey, getApiKey, startWatching, stopAllWatches,
} from '../src/flightStatus.js';

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

await t('numéro de vol : AF 1234, AF123, U2 8 ; invalide rejeté', () => {
  assert.deepEqual(parseFlightNumber('AF 1234'), { carrier: 'AF', number: '1234' });
  assert.deepEqual(parseFlightNumber('af123'), { carrier: 'AF', number: '123' });
  assert.deepEqual(parseFlightNumber('U28'), { carrier: 'U2', number: '8' });
  assert.equal(parseFlightNumber('TGV 6617'), null);
  assert.equal(parseFlightNumber(''), null);
});

const rawByte = {
  carrier: { iata: 'AF', name: 'Air France' },
  departure: {
    gate: 'A11', terminal: '2E',
    times: {
      scheduledGate: { utc: '2026-12-12T06:10:00.000Z', local: '2026-12-12T07:10:00.000' },
      estimatedGate: { utc: '2026-12-12T06:40:00.000Z', local: '2026-12-12T07:40:00.000' },
    },
    delayMinutes: { minutes: 30 },
  },
  arrival: {
    terminal: '1',
    times: { scheduledGate: { utc: '2026-12-12T07:35:00.000Z', local: '2026-12-12T08:35:00.000' } },
  },
  status: { code: 'S', label: 'Scheduled', phase: 'scheduled', cancelled: false, departureGateDelayMinutes: 30 },
};

await t('normalisation FlightByte : porte, terminal, horaires, retard (objet ou nombre)', () => {
  const s = normalizeFlightStatus(rawByte, 'AF 6201', '2026-12-12');
  assert.equal(s.gate, 'A11');
  assert.equal(s.terminal, '2E');
  assert.equal(s.status, 'Scheduled');
  assert.equal(s.phase, 'scheduled');
  assert.equal(s.delayMinutes, 30);
  assert.equal(s.cancelled, false);
  assert.match(s.scheduledDeparture, /07:10/);
  assert.match(s.estimatedDeparture, /07:40/);
  const s2 = normalizeFlightStatus({ ...rawByte, departure: { ...rawByte.departure, delayMinutes: 12 } }, 'AF 6201', '2026-12-12');
  assert.equal(s2.delayMinutes, 12);
  const c = normalizeFlightStatus({ status: { phase: 'cancelled', cancelled: true, label: 'Cancelled' }, departure: {}, arrival: {} }, 'AF 1', '2026-12-12');
  assert.equal(c.cancelled, true);
});

await t('signal : fetchedAt / raw ignorés, changement de porte détecté', () => {
  const a = normalizeFlightStatus(rawByte, 'AF 6201', '2026-12-12');
  const b = normalizeFlightStatus({ ...rawByte, fetchedAt: '2026-12-12T08:00:00Z' }, 'AF 6201', '2026-12-12');
  assert.equal(snapshotSig(a), snapshotSig(b));
  const c = normalizeFlightStatus({ ...rawByte, departure: { ...rawByte.departure, gate: 'B2' } }, 'AF 6201', '2026-12-12');
  assert.notEqual(snapshotSig(a), snapshotSig(c));
});

await t('fournisseur injectable : pas besoin de clé, instantané plat accepté', async () => {
  setApiKey('');
  setFlightStatusProvider(async (no, date) => ({ flightNumber: no, date, status: 'Delayed', gate: 'C3', delayMinutes: 20, cancelled: false }));
  const s = await getFlightStatus('AF 6201', '2026-12-12');
  assert.equal(s.gate, 'C3');
  assert.equal(s.delayMinutes, 20);
  assert.equal(s.status, 'Delayed');
  setFlightStatusProvider(null);
});

await t('clé : stockée localement, jamais d’écriture fichier', () => {
  setApiKey('  test-key-abc  ');
  assert.equal(getApiKey(), 'test-key-abc');
  setApiKey('');
  assert.equal(getApiKey(), '');
});

await t('startWatching : premier instantané sans notif, changement ensuite, stop propre', async () => {
  const calls = [];
  let snap = { status: 'Scheduled', gate: 'A1', delayMinutes: 0 };
  setFlightStatusProvider(async () => snap);
  const timers = [];
  const h = startWatching('AF100', '2026-12-12', (s, changed) => calls.push({ gate: s.gate, changed }), {
    id: 'item-1',
    intervalMs: 60_000,
    schedule: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    unschedule: () => {},
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].changed, false);
  assert.equal(calls[0].gate, 'A1');
  snap = { status: 'Delayed', gate: 'B9', delayMinutes: 15 };
  await timers[0].fn();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].changed, true);
  assert.equal(calls[1].gate, 'B9');
  h.stop();
  stopAllWatches();
  setFlightStatusProvider(null);
});

/* ---------- suivi automatique (bundle : evite import.meta d'native.js) ---------- */
const out = join(tmpdir(), `flight-tracking-${process.pid}.mjs`);
await build({
  entryPoints: ['src/flightTracking.js'],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  outfile: out,
  define: { 'import.meta.env': '{}' },
  logLevel: 'error',
  mainFields: ['module', 'main'],
});

globalThis.document = {
  querySelector: () => null,
  createElement: (tag) => {
    const el = {
      tagName: String(tag).toUpperCase(), className: '', innerHTML: '', style: {},
      querySelector: (s) => el._nodes?.[s] || null,
      querySelectorAll: () => [],
      appendChild: (c) => c,
      addEventListener: () => {},
      setAttribute: () => {},
    };
    return el;
  },
  body: { appendChild: () => {}, classList: { add() {}, remove() {} } },
  documentElement: { lang: 'fr' },
};
if (!globalThis.CSS) globalThis.CSS = { escape: (s) => String(s) };

if (!globalThis.window) globalThis.window = globalThis;
const tracking = await import(pathToFileURL(out).href + '?' + Date.now());
const { startAutoTracking, stopAutoTracking, shouldWatch, pollIntervalMs, renderStatusHtml, changeMessage, setFlightStatusProvider: setProv, getStoredStatus } = tracking;

await t('fenêtre de suivi : 48 h avant le départ, plus après l’arrivée', () => {
  const item = { type: 'flight', flightNo: 'AF 6201', date: '2026-12-12', time: '07:10', arrTime: '08:35' };
  const dep = Date.parse('2026-12-12T07:10:00');
  assert.equal(shouldWatch(item, dep - 49 * 3600e3), false);
  assert.equal(shouldWatch(item, dep - 47 * 3600e3), true);
  assert.equal(shouldWatch(item, dep), true);
  assert.equal(shouldWatch(item, dep + 20 * 3600e3), false);
  assert.ok(pollIntervalMs(item, dep - 10 * 3600e3) >= 10 * 60 * 1000);
  assert.equal(pollIntervalMs(item, dep - 30 * 60e3), 5 * 60 * 1000);
});

await t('message et HTML : échappe le HTML, annulation, retard', () => {
  const snap = { gate: '<b>A1</b>', terminal: '2E', delayMinutes: 15, cancelled: false, status: 'Delayed' };
  const html = renderStatusHtml(snap);
  assert.match(html, /Porte/);
  assert.match(html, /&lt;b&gt;A1&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>A1<\/b>/);
  assert.match(html, /Retard 15 min/);
  assert.equal(changeMessage({ cancelled: true, gate: 'A1' }), 'Porte A1 · Vol annulé');
  assert.equal(renderStatusHtml(null), '');
});

await t('startAutoTracking : ignore sans n°/date, idempotent, arrête un vol retiré, hors fenêtre ignoré', async () => {
  stopAutoTracking();
  let snap = { status: 'Scheduled', gate: 'A11', terminal: '2E', delayMinutes: 0, cancelled: false };
  setProv(async () => snap);
  const now = Date.parse('2026-12-12T06:00:00');
  const flight = { id: 'f1', type: 'flight', flightNo: 'AF 6201', date: '2026-12-12', time: '07:10', arrTime: '08:35' };
  const far = { id: 'f-far', type: 'flight', flightNo: 'AF 1', date: '2027-06-01', time: '10:00', arrTime: '12:00' };
  const trips = [{ id: 't1', items: [flight, far, { id: 'h1', type: 'hotel', name: 'Hôtel' }, { id: 'f2', type: 'flight', date: '2026-12-12' }] }];
  const a = startAutoTracking(trips, { now, promptKey: false });
  assert.equal(a.pending, 2); // f1 + f-far (f2 sans numéro)
  assert.equal(a.watching, 1); // seulement f1 dans la fenêtre de 48 h
  const b = startAutoTracking(trips, { now, promptKey: false });
  assert.equal(b.watching, 1); // idempotent
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(getStoredStatus('f1')?.gate, 'A11');
  const archivedRun = startAutoTracking([{ id: 't1', archived: true, items: [flight, far] }], { now, promptKey: false });
  assert.equal(archivedRun.watching, 0);
  assert.equal(archivedRun.pending, 0);
  const empty = startAutoTracking([{ id: 't1', items: [] }], { now, promptKey: false });
  assert.equal(empty.pending, 0);
  assert.equal(empty.watching, 0);
  stopAutoTracking();
  setProv(null);
});

console.log(`\n${n} tests suivi de vol OK`);
