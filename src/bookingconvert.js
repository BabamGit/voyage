// Réservation extraite d'un e-mail (réponse de /api/import-booking, éventuellement corrigée par l'utilisateur)
// → élément du voyage (mêmes champs que le formulaire « Ajouter au programme »). Module pur : testable sans navigateur.
// Hôtel : arrivée → départ (les nuits) ; vol / train : le jour du départ ; location : prise → restitution.

export const BOOKING_TYPE_LABELS = { vol: 'Vol', 'hôtel': 'Hôtel', train: 'Train', location: 'Location de voiture', 'activité': 'Activité', autre: 'Autre' };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const txt = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const addDaysIso = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** « 2027-05-10T15:00 » → { date: '2027-05-10', time: '15:00' } (heure locale telle qu'écrite). */
export function splitDt(v) {
  const s = txt(v, 30);
  const date = s.slice(0, 10), time = s.slice(11, 16);
  return { date: DATE.test(date) ? date : '', time: TIME.test(time) ? time : '' };
}
const fmtMoney = (n, cur) => `${String(Math.round(n * 100) / 100).replace('.', ',')} ${cur}`;

/**
 * b : réservation (format serveur) ; opts.airport(code) → lieu d'aéroport (base hors-ligne) ou null.
 * Retourne les champs d'un élément (sans id ni ordre) : { type, mode, name, place, placeText, … }.
 */
export function bookingToItem(b, { airport = () => null } = {}) {
  const s = splitDt(b.start), e = splitDt(b.end);
  const cur = txt(b.currency, 3).toUpperCase();
  const hasPrice = typeof b.price === 'number' && Number.isFinite(b.price) && b.price >= 0;
  const euro = hasPrice && (!cur || cur === 'EUR');
  const confirmation = txt(b.confirmation, 40);
  const provider = txt(b.provider, 80);
  const notes = [
    provider ? `Réservé via ${provider}` : '',
    hasPrice && !euro ? `Prix : ${fmtMoney(b.price, cur)}` : '',
    txt(b.notes, 400),
    'Importé d’un e-mail de confirmation',
  ].filter(Boolean).join(' · ');
  const placeOf = (lat, lon, label) => (Number.isFinite(lat) && Number.isFinite(lon) ? { label, lat, lon } : null);
  const base = {
    mode: '', name: '', place: null, placeText: '', place2: null, place2Text: '', checkIn: '', checkOut: '', date: '', time: '', arrTime: '', arrDate: '',
    flightNo: '', seat: '', price: euro ? Math.round(b.price * 100) / 100 : '', priceEstimated: false, link: '', notes,
    booked: true, bookedRef: confirmation, duration: '', options: [], tag: '', photo: '',
  };
  const type = b.type;
  if (type === 'hôtel') {
    const checkIn = s.date, checkOut = e.date && e.date > s.date ? e.date : (s.date ? addDaysIso(s.date, 1) : '');
    const label = [txt(b.place_name, 120) || txt(b.title, 120), txt(b.address, 200)].filter(Boolean).join(', ');
    const place = placeOf(b.lat, b.lon, label);
    const times = [s.time ? `Arrivée à partir de ${s.time.replace(':', ' h ')}` : '', e.time ? `départ avant ${e.time.replace(':', ' h ')}` : ''].filter(Boolean).join(', ');
    return { ...base, type: 'hotel', name: txt(b.title, 120) || txt(b.place_name, 120) || 'Hébergement', place, placeText: place ? '' : (txt(b.address, 200) || txt(b.place_name, 120)),
      checkIn, checkOut, notes: [times, notes].filter(Boolean).join(' · ') };
  }
  if (type === 'vol') {
    const from = txt(b.from_code, 3).toUpperCase(), to = txt(b.to_code, 3).toUpperCase();
    const a = (from && airport(from)) || null, z = (to && airport(to)) || null;
    const overnight = e.date && s.date && e.date > s.date;
    const no = txt(b.number, 16);
    return { ...base, type: 'flight', flightNo: no,
      name: no ? `Vol ${no}` : `Vol ${[from || txt(b.from, 60), to || txt(b.to, 60)].filter(Boolean).join(' → ')}`.trim(),
      place: a, placeText: a ? '' : (txt(b.from, 120) || from), place2: z, place2Text: z ? '' : (txt(b.to, 120) || to),
      date: s.date, time: s.time, arrTime: e.time, arrDate: overnight ? e.date : '' };
  }
  if (type === 'train') {
    const overnight = e.date && s.date && e.date > s.date;
    return { ...base, type: 'transport', mode: 'train', flightNo: txt(b.number, 16),
      name: provider || `Train ${[txt(b.from, 60), txt(b.to, 60)].filter(Boolean).join(' → ')}`.trim(),
      placeText: txt(b.from, 120), place2Text: txt(b.to, 120), date: s.date, time: s.time, arrTime: e.time, arrDate: overnight ? e.date : '' };
  }
  if (type === 'location') {
    const from = txt(b.from, 200) || txt(b.address, 200), to = txt(b.to, 200);
    return { ...base, type: 'transport', mode: 'car', name: txt(b.title, 120) || provider || 'Location de voiture',
      placeText: from, place2Text: to && to !== from ? to : '', date: s.date, time: s.time, arrDate: e.date, arrTime: e.time };
  }
  // activité / autre : un élément daté dans la journée
  const label = [txt(b.place_name, 120), txt(b.address, 200)].filter(Boolean).join(', ');
  const place = placeOf(b.lat, b.lon, label || txt(b.title, 120));
  const route = [txt(b.from, 100), txt(b.to, 100)].filter(Boolean).join(' → ');
  return { ...base, type: 'activity', name: txt(b.title, 120) || txt(b.place_name, 120) || 'Réservation', place, placeText: place ? '' : (label || txt(b.from, 120)),
    date: s.date, time: s.time, notes: [route && type === 'autre' ? `Trajet : ${route}` : '', notes].filter(Boolean).join(' · ') };
}

/** Jours occupés par une réservation (hôtel : chaque nuit ; sinon le jour de départ). */
export function bookingDays(b) {
  const s = splitDt(b.start).date, e = splitDt(b.end).date;
  if (!s) return [];
  if (b.type !== 'hôtel') return [s];
  const end = e && e > s ? e : addDaysIso(s, 1);
  const out = [];
  for (let d = s; d < end && out.length < 60; d = addDaysIso(d, 1)) out.push(d);
  return out;
}

/** Avertissements à afficher sur l'écran de vérification (dates manquantes, hors du voyage…). */
export function bookingWarnings(b, trip = {}) {
  const w = [];
  const s = splitDt(b.start).date, e = splitDt(b.end).date;
  if (!s) w.push(b.type === 'hôtel' ? 'Date d’arrivée introuvable : indiquez-la.' : 'Date introuvable : indiquez-la.');
  if (b.type === 'hôtel' && s && !e) w.push('Date de départ introuvable : 1 nuit par défaut.');
  if (s && trip.start && trip.end && (s > trip.end || (e || s) < trip.start)) w.push('En dehors des dates du voyage.');
  if (b.type === 'vol' && !b.from_code && !b.from && !b.number) w.push('Aéroport ou numéro de vol introuvable.');
  return w;
}

/** Réservation déjà dans le voyage ? (même numéro de confirmation et même type, ou même nom le même jour) */
export function isDuplicate(trip, item) {
  return (trip.items || []).some((it) => it.type === item.type && (
    (item.bookedRef && it.bookedRef === item.bookedRef && (it.date || it.checkIn) === (item.date || item.checkIn))
    || (it.name === item.name && (it.date || it.checkIn) === (item.date || item.checkIn))));
}
