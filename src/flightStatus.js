// Couche d'abstraction pour le statut des vols (porte, terminal, embarquement, retards…).
// Aujourd'hui : FlightByte (https://api.flightbyte.dev/v1). Demain : changer uniquement ce fichier.
//
// Interface publique :
//   getFlightStatus(flightNumber, date) → Promise<FlightSnapshot | null>
//   startWatching(flightNumber, date, onChange, opts) → { stop(), poke() }
//   setFlightStatusProvider(fn) : injecte un fournisseur (tests / alternative)
//
// FlightSnapshot normalisé :
//   { flightNumber, date, status, phase, gate, terminal, boardingTime,
//     scheduledDeparture, estimatedDeparture, actualDeparture,
//     scheduledArrival, estimatedArrival, actualArrival,
//     delayMinutes, cancelled, raw }
//
// La clé API n'est jamais enregistrée dans le dépôt : uniquement localStorage.

const KEY_STORE = 'voyage.flightStatusKey';

export function getApiKey() {
  try { return localStorage.getItem(KEY_STORE) || ''; } catch { return ''; }
}
export function setApiKey(key) {
  const v = String(key || '').trim();
  if (v) localStorage.setItem(KEY_STORE, v);
  else localStorage.removeItem(KEY_STORE);
}

/** Décompose « AF 1234 » / « AF1234 » en transporteur IATA (2 car.) + numéro. */
export function parseFlightNumber(s) {
  const m = String(s || '').replace(/\s+/g, '').match(/^([A-Z][A-Z0-9])(\d{1,4})$/i);
  return m ? { carrier: m[1].toUpperCase(), number: m[2] } : null;
}

function delayOf(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'object') {
    const n = v.minutes ?? v.value ?? v.gate ?? v.departure ?? v.delayMinutes;
    return Number.isFinite(+n) ? +n : null;
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function endpointTime(ep, key) {
  if (!ep) return '';
  const t = ep.times?.[key];
  if (t && typeof t === 'object') return t.local || t.utc || '';
  if (typeof t === 'string') return t;
  return ep[key] || ep[key.replace('Gate', '')] || '';
}

/** Normalise une réponse FlightByte (ou un instantané déjà plat). */
export function normalizeFlightStatus(raw, flightNumber, date) {
  if (!raw || typeof raw !== 'object') return null;
  // déjà un instantané (tests / autre fournisseur)
  if (!raw.departure && !raw.arrival && (raw.status !== undefined || raw.gate !== undefined || raw.phase !== undefined) && !raw.carrier) {
    return {
      flightNumber: raw.flightNumber || flightNumber,
      date: raw.date || date,
      status: raw.status || '',
      phase: raw.phase || '',
      gate: raw.gate || '',
      terminal: raw.terminal || '',
      boardingTime: raw.boardingTime || '',
      scheduledDeparture: raw.scheduledDeparture || '',
      estimatedDeparture: raw.estimatedDeparture || '',
      actualDeparture: raw.actualDeparture || '',
      scheduledArrival: raw.scheduledArrival || '',
      estimatedArrival: raw.estimatedArrival || '',
      actualArrival: raw.actualArrival || '',
      delayMinutes: delayOf(raw.delayMinutes),
      cancelled: !!raw.cancelled,
      raw,
    };
  }
  const dep = raw.departure || {};
  const arr = raw.arrival || {};
  const st = raw.status || {};
  return {
    flightNumber,
    date,
    status: st.label || st.code || (typeof raw.status === 'string' ? raw.status : ''),
    phase: st.phase || '',
    gate: dep.gate || '',
    terminal: dep.terminal || '',
    boardingTime: dep.boardingTime || dep.estimatedBoarding || dep.boarding || endpointTime(dep, 'estimatedBoarding') || '',
    scheduledDeparture: endpointTime(dep, 'scheduledGate'),
    estimatedDeparture: endpointTime(dep, 'estimatedGate'),
    actualDeparture: endpointTime(dep, 'actualGate'),
    scheduledArrival: endpointTime(arr, 'scheduledGate'),
    estimatedArrival: endpointTime(arr, 'estimatedGate'),
    actualArrival: endpointTime(arr, 'actualGate'),
    delayMinutes: delayOf(dep.delayMinutes) ?? delayOf(st.departureGateDelayMinutes),
    cancelled: !!(st.cancelled || st.phase === 'cancelled'),
    raw,
  };
}

/** Champs comparés pour détecter un vrai changement (ignore fetchedAt / raw). */
export function snapshotSig(s) {
  if (!s) return '';
  return [s.status, s.phase, s.gate, s.terminal, s.boardingTime, s.delayMinutes, s.cancelled, s.estimatedDeparture, s.estimatedArrival].join('|');
}

let customProvider = null;
/** Remplace FlightByte (tests). Passer null pour revenir au fournisseur réel. */
export function setFlightStatusProvider(fn) { customProvider = typeof fn === 'function' ? fn : null; }
export function hasCustomFlightProvider() { return !!customProvider; }

const FLIGHTBYTE = 'https://api.flightbyte.dev/v1';

async function fetchFlightByte(flightNumber, date) {
  const parsed = parseFlightNumber(flightNumber);
  if (!parsed) throw new Error('Numéro de vol invalide');
  const key = getApiKey();
  if (!key) throw new Error('Clé FlightByte manquante');
  const url = `${FLIGHTBYTE}/flights/${encodeURIComponent(parsed.carrier)}/${encodeURIComponent(parsed.number)}/${encodeURIComponent(date)}`;
  const r = await fetch(url, { headers: { 'x-api-key': key } });
  if (!r.ok) throw new Error(`FlightByte ${r.status}`);
  return r.json();
}

export async function getFlightStatus(flightNumber, date) {
  if (!flightNumber || !date) return null;
  const raw = customProvider
    ? await customProvider(flightNumber, date)
    : await fetchFlightByte(flightNumber, date);
  return normalizeFlightStatus(raw, flightNumber, date);
}

const watches = new Map();

/**
 * Surveillance par sondage. intervalMs peut être un nombre ou une fonction () => ms.
 * Le premier appel envoie onChange(snap, false) ; les suivants, true si le signal a changé.
 */
export function startWatching(flightNumber, date, onChange, opts = {}) {
  const id = opts.id || `${flightNumber}|${date}`;
  if (watches.has(id)) {
    const prev = watches.get(id);
    if (opts.replace) prev.stop();
    else return prev;
  }

  let lastSig = null;
  let stopped = false;
  let timer = null;
  const intervalOf = () => {
    const v = opts.intervalMs;
    const n = typeof v === 'function' ? v() : (v ?? 15 * 60 * 1000);
    return Math.max(30_000, n || 15 * 60 * 1000);
  };
  const schedule = typeof opts.schedule === 'function' ? opts.schedule : (fn, ms) => setTimeout(fn, ms);

  const tick = async () => {
    if (stopped) return;
    try {
      const snap = await getFlightStatus(flightNumber, date);
      if (snap) {
        const sig = snapshotSig(snap);
        const changed = lastSig != null && sig !== lastSig;
        const first = lastSig == null;
        if (first || changed) {
          lastSig = sig;
          onChange(snap, changed);
        }
        if (snap.cancelled || snap.phase === 'arrived' || snap.phase === 'landed') return; // plus de sondage
      }
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('flightStatus watch', e);
    }
    if (stopped) return;
    timer = schedule(tick, intervalOf());
  };

  tick();
  const handle = {
    poke: tick,
    stop() {
      stopped = true;
      if (timer != null) {
        if (typeof opts.unschedule === 'function') opts.unschedule(timer);
        else clearTimeout(timer);
        timer = null;
      }
      watches.delete(id);
    },
  };
  watches.set(id, handle);
  return handle;
}

export function stopAllWatches() {
  for (const w of [...watches.values()]) w.stop();
  watches.clear();
}
