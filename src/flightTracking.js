// Suivi automatique des vols : dès qu'un vol a un numéro et une date, on le surveille
// (environ 48 h avant le départ jusqu'à l'arrivée) et on notifie les changements.
import { getFlightStatus, startWatching, getApiKey, setApiKey, hasCustomFlightProvider, setFlightStatusProvider } from './flightStatus.js';
export { getApiKey, setApiKey, setFlightStatusProvider };
import { showNotification, getPrefs, permission } from './reminders.js';
import { isNative } from './native.js';
import { flightDeparture, flightArrival } from './plan.js';
import { esc, toast, openSheet } from './ui.js';

const STATUS_STORE = 'voyage.flightStatus.v1';
const KEY_ASKED = 'voyage.flightStatusKeyAsked';
const WINDOW_BEFORE_MS = 48 * 3600e3;
const WINDOW_AFTER_MS = 2 * 3600e3;

export function loadStatus() {
  try { return JSON.parse(localStorage.getItem(STATUS_STORE)) || {}; } catch { return {}; }
}
export function saveStatus(s) { localStorage.setItem(STATUS_STORE, JSON.stringify(s)); }

export function getStoredStatus(itemId) {
  return loadStatus()[itemId] || null;
}

export function renderStatusHtml(snap) {
  if (!snap) return '';
  const parts = [];
  if (snap.cancelled) parts.push('<b>Vol annulé</b>');
  else {
    if (snap.gate) parts.push(`Porte <b>${esc(String(snap.gate))}</b>`);
    if (snap.terminal) parts.push(`Term. <b>${esc(String(snap.terminal))}</b>`);
    if (snap.boardingTime) parts.push(`Embarquement ${esc(String(snap.boardingTime))}`);
    if (snap.delayMinutes > 0) parts.push(`Retard ${esc(String(snap.delayMinutes))} min`);
    if (!parts.length && snap.status) parts.push(esc(String(snap.status)));
  }
  return parts.length ? `<div class="flight-status">${parts.join(' · ')}</div>` : '';
}

export function statusSlot(itemId) {
  const snap = getStoredStatus(itemId);
  return `<div class="flight-status-slot">${renderStatusHtml(snap)}</div>`;
}

function storeSnap(itemId, snap) {
  const store = loadStatus();
  store[itemId] = snap;
  saveStatus(store);
  const el = typeof document !== 'undefined' && document.querySelector(`.tl-item.flight[data-id="${CSS.escape(itemId)}"] .flight-status-slot`);
  if (el) el.innerHTML = renderStatusHtml(snap);
}

export function changeMessage(snap) {
  if (!snap) return '';
  return [
    snap.gate && `Porte ${snap.gate}`,
    snap.terminal && `Terminal ${snap.terminal}`,
    snap.boardingTime && `Embarquement ${snap.boardingTime}`,
    snap.delayMinutes > 0 && `Retard ${snap.delayMinutes} min`,
    snap.cancelled && 'Vol annulé',
  ].filter(Boolean).join(' · ') || snap.status || '';
}

export function canNotifyFlightChange() {
  if (getPrefs().flightAlerts === false) return false;
  if (isNative) return true;
  return permission() === 'granted';
}

function notifyChange(item, snap, tripId) {
  if (!canNotifyFlightChange()) return;
  const msg = changeMessage(snap);
  const url = tripId ? `./#/voyage/${tripId}/element/${item.id}` : './';
  showNotification({ title: `Vol ${item.flightNo}`, body: msg, tag: `flight-${item.id}`, url }).catch(() => {});
}

/** Début / fin de la fenêtre de suivi (~48 h avant le départ → arrivée + 2 h). */
export function watchBounds(item, now = Date.now()) {
  const dep = flightDeparture(item) || (item.date ? new Date(`${item.date}T12:00:00`) : null);
  if (!dep || Number.isNaN(+dep)) return null;
  const arr = flightArrival(item)?.at;
  const end = (arr && !Number.isNaN(+arr) ? arr.getTime() : dep.getTime() + 12 * 3600e3) + WINDOW_AFTER_MS;
  return { start: dep.getTime() - WINDOW_BEFORE_MS, end, dep: dep.getTime() };
}

export function shouldWatch(item, now = Date.now()) {
  const b = watchBounds(item, now);
  return !!(b && now >= b.start && now <= b.end);
}

/** Intervalle de sondage : plus fréquent à l'approche du départ. */
export function pollIntervalMs(item, now = Date.now()) {
  const b = watchBounds(item, now);
  if (!b) return 30 * 60 * 1000;
  const toDep = b.dep - now;
  if (toDep > 6 * 3600e3) return 30 * 60 * 1000;
  if (toDep > 2 * 3600e3) return 10 * 60 * 1000;
  return 5 * 60 * 1000;
}

const autoWatches = new Map(); // itemId -> { key, handle }
const laterTimers = new Map();

function clearLater(id) {
  const t = laterTimers.get(id);
  if (t) { clearTimeout(t); laterTimers.delete(id); }
}

function scheduleLater(id, delay, trips, opts) {
  clearLater(id);
  const ms = Math.max(1000, Math.min(delay, 24 * 3600e3)); // setTimeout déborde au-delà ~24 j
  laterTimers.set(id, setTimeout(() => {
    laterTimers.delete(id);
    startAutoTracking(trips, opts);
  }, ms));
}

function stopWatch(id) {
  const w = autoWatches.get(id);
  if (w) { w.handle?.stop(); autoWatches.delete(id); }
  clearLater(id);
}

export function stopAutoTracking() {
  for (const id of [...autoWatches.keys()]) stopWatch(id);
  for (const id of [...laterTimers.keys()]) clearLater(id);
}

let askingKey = null;

/** Demande la clé une seule fois (feuille), ou si force = true (Paramètres). */
export function ensureApiKey({ force = false } = {}) {
  if (hasCustomFlightProvider() || getApiKey()) return Promise.resolve(true);
  if (typeof document === 'undefined') return Promise.resolve(false);
  try {
    if (!force && localStorage.getItem(KEY_ASKED) === '1') return Promise.resolve(false);
  } catch { /* */ }
  if (askingKey) return askingKey;
  askingKey = new Promise((resolve) => {
    const has = getApiKey();
    const { el, close } = openSheet('Suivi des vols', `
      <p class="muted" style="line-height:1.45;margin:0 0 14px">Pour afficher la porte, le terminal et les retards, une clé <a href="https://flightbyte.dev" target="_blank" rel="noopener">FlightByte</a> est nécessaire (3 vols offerts / mois, sans carte). Elle reste sur cet appareil.</p>
      <form class="form" novalidate>
        <label>Clé API<input name="key" type="password" autocomplete="off" spellcheck="false" placeholder="Clé FlightByte" value=""></label>
        <p class="tiny muted" id="fkState">${has ? 'Une clé est déjà enregistrée sur cet appareil.' : 'Aucune clé enregistrée.'}</p>
        <div class="form-actions">
          <button type="button" class="btn ghost" data-skip>${has && !force ? 'Fermer' : 'Plus tard'}</button>
          ${has ? '<button type="button" class="btn ghost" data-clear>Supprimer la clé</button>' : ''}
          <button type="submit" class="btn">Enregistrer</button>
        </div>
      </form>`);
    const done = (ok) => { try { if (!ok) localStorage.setItem(KEY_ASKED, '1'); } catch { /* */ } close(); resolve(ok); };
    el.querySelector('[data-skip]').onclick = () => done(!!getApiKey());
    el.querySelector('[data-clear]')?.addEventListener('click', () => {
      setApiKey('');
      toast('Clé FlightByte supprimée');
      done(false);
    });
    el.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const v = el.querySelector('[name=key]').value.trim();
      if (!v) { toast('Indiquez une clé, ou choisissez Plus tard'); return; }
      setApiKey(v);
      try { localStorage.removeItem(KEY_ASKED); } catch { /* */ }
      toast('Clé enregistrée sur cet appareil');
      close();
      resolve(true);
    };
  }).finally(() => { askingKey = null; });
  return askingKey;
}

export function openFlightTrackingSettings() {
  return ensureApiKey({ force: true });
}

function flightKey(item) {
  return `${item.id}|${item.flightNo}|${item.date}`;
}

/**
 * Synchronise les surveillances avec la liste des voyages.
 * Idempotent : déduplique par id d'élément, arrête les vols retirés ou dont le n°/date a changé.
 */
export function startAutoTracking(trips, opts = {}) {
  const now = opts.now ?? Date.now();
  const list = trips || [];
  const wanted = new Map();
  for (const trip of list) {
    if (trip.archived) continue;
    for (const item of trip.items || []) {
      if (item.type !== 'flight' || !item.flightNo || !item.date || !item.id) continue;
      wanted.set(item.id, { item, tripId: trip.id, key: flightKey(item) });
    }
  }

  for (const id of [...autoWatches.keys()]) {
    const next = wanted.get(id);
    if (!next || next.key !== autoWatches.get(id).key) stopWatch(id);
  }
  for (const id of [...laterTimers.keys()]) {
    if (!wanted.has(id)) clearLater(id);
  }

  const needsKey = !hasCustomFlightProvider() && !getApiKey();
  let pending = false;

  for (const [id, { item, tripId, key }] of wanted) {
    if (autoWatches.has(id)) continue;
    if (!shouldWatch(item, now)) {
      const b = watchBounds(item, now);
      if (b && now < b.start) scheduleLater(id, b.start - now, list, opts);
      else clearLater(id);
      continue;
    }
    if (needsKey) { pending = true; continue; }

    const handle = startWatching(item.flightNo, item.date, (snap, changed) => {
      storeSnap(item.id, snap);
      if (changed) notifyChange(item, snap, tripId);
      if (snap.cancelled || snap.phase === 'arrived' || snap.phase === 'landed') stopWatch(id);
    }, {
      id,
      intervalMs: () => pollIntervalMs(item, opts.now ?? Date.now()),
    });
    autoWatches.set(id, { key, handle });
  }

  if (pending && opts.promptKey !== false) {
    ensureApiKey().then((ok) => { if (ok) startAutoTracking(list, opts); });
  }
  return { watching: autoWatches.size, pending: wanted.size };
}
