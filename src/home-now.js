// Carte « Prochaine étape » de l'accueil quand aucun vol n'est imminent : voyage en cours (jour n sur N)
// ou prochain départ. Module pur (dates ISO AAAA-MM-JJ), testé dans tests/home-now.test.mjs.
const DAY = 864e5;
const d0 = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const valid = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/**
 * @returns {{ kind: 'live', trip, day: number, total: number } | { kind: 'soon', trip, inDays: number } | null}
 * - live : voyage non archivé dont start ≤ aujourd'hui ≤ end (end absent = start) ; le plus tôt commencé d'abord.
 * - soon : sinon le prochain départ (start > aujourd'hui), dans la limite de `horizonDays`.
 */
export function pickNow(trips, today, { horizonDays = 120 } = {}) {
  if (!valid(today)) return null;
  const t0 = d0(today);
  let live = null, soon = null;
  for (const t of trips || []) {
    if (!t || t.archived || !valid(t.start)) continue;
    const s = d0(t.start);
    const e = valid(t.end) && t.end >= t.start ? d0(t.end) : s;
    if (s <= t0 && t0 <= e) {
      if (!live || s < d0(live.trip.start)) live = { kind: 'live', trip: t, day: Math.round((t0 - s) / DAY) + 1, total: Math.round((e - s) / DAY) + 1 };
    } else if (s > t0) {
      const inDays = Math.round((s - t0) / DAY);
      if (inDays <= horizonDays && (!soon || inDays < soon.inDays)) soon = { kind: 'soon', trip: t, inDays };
    }
  }
  return live || soon;
}

/** Libellé court : « Jour 2 sur 3 », « Demain », « Dans 12 jours ». */
export function nowLabel(n) {
  if (!n) return '';
  if (n.kind === 'live') return n.total > 1 ? `Jour ${n.day} sur ${n.total}` : 'Aujourd’hui';
  return n.inDays === 1 ? 'Demain' : `Dans ${n.inDays} jours`;
}
