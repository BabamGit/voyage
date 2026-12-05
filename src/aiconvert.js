// Conversion d'un programme IA (validé par le serveur) en voyage au format de l'app
// (mêmes champs que le voyage d'exemple, voir demo.js). Module pur : testable sans navigateur.

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const txt = (v, max = 300) => (typeof v === 'string' ? v.slice(0, max) : '');
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
export const addDaysIso = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const nightsBetween = (a, b) => Math.max(1, Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5));
const round = (n) => Math.round(n * 100) / 100;

export function fmtDuration(min) {
  if (!num(min) || min <= 0) return '';
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? `${h} h${m ? ' ' + String(m).padStart(2, '0') : ''}` : `${m} min`;
}

const placeOf = (label, lat, lon) => (num(lat) !== null && num(lon) !== null ? { label: txt(label) || '', lat, lon } : null);

/**
 * plan : réponse de /api/ai/plan ; opts.airport(code) → lieu d'aéroport (base hors-ligne) ou null ;
 * opts.destination : lieu choisi dans le questionnaire (prioritaire).
 * Retourne un voyage « brut » (sans id) : { name, destination, start, end, travelers, items }.
 */
export function planToTrip(plan, { airport = () => null, destination = null } = {}) {
  const travelers = Math.max(1, Math.min(20, Math.round(plan.travelers) || 1));
  const destName = txt(plan.destination?.name, 100);
  const dest = destination || placeOf([destName, txt(plan.destination?.country, 60)].filter(Boolean).join(', '), plan.destination?.lat, plan.destination?.lon);
  const items = [];

  for (const f of plan.flights || []) {
    const a = airport(f.from), b = airport(f.to);
    const date = DATE.test(f.date) ? f.date : '';
    const time = TIME.test(f.depart_time) ? f.depart_time : '';
    const arrTime = TIME.test(f.arrive_time) ? f.arrive_time : '';
    const overnight = date && time && arrTime && arrTime < time;
    items.push({
      type: 'flight', name: `Vol ${f.from} → ${f.to}`, flightNo: '',
      place: a, placeText: a ? '' : f.from, place2: b, place2Text: b ? '' : f.to,
      date, time, arrTime, arrDate: overnight ? addDaysIso(date, 1) : '',
      price: num(f.price_estimate) !== null ? round(f.price_estimate * travelers) : '', priceEstimated: num(f.price_estimate) !== null,
      notes: [f.airline ? `Suggestion IA : ${txt(f.airline, 40)} (à vérifier et réserver)` : 'Suggestion IA : à vérifier et réserver', txt(f.notes)].filter(Boolean).join(' · '),
      link: '', order: items.length,
    });
  }

  for (const tr of plan.trains || []) {
    const date = DATE.test(tr.date) ? tr.date : '';
    const time = TIME.test(tr.depart_time) ? tr.depart_time : '';
    const arrTime = TIME.test(tr.arrive_time) ? tr.arrive_time : '';
    const overnight = date && time && arrTime && arrTime < time;
    const a = placeOf(tr.from, tr.from_lat, tr.from_lon), b = placeOf(tr.to, tr.to_lat, tr.to_lon);
    items.push({
      type: 'transport', mode: 'train',
      name: txt(tr.operator, 40) || `Train ${txt(tr.from, 80) || '?'} → ${txt(tr.to, 80) || '?'}`,
      flightNo: txt(tr.train_number, 16),
      place: a, placeText: a ? '' : txt(tr.from, 100),
      place2: b, place2Text: b ? '' : txt(tr.to, 100),
      date, time, arrTime, arrDate: overnight ? addDaysIso(date, 1) : '',
      price: num(tr.price_estimate) !== null ? round(tr.price_estimate * travelers) : '', priceEstimated: num(tr.price_estimate) !== null,
      notes: ['Suggestion IA : horaires à vérifier et billet à réserver', txt(tr.notes)].filter(Boolean).join(' · '), link: '', order: items.length,
    });
  }

  const CAR_LABEL = { citadine: 'Citadine', compacte: 'Compacte', berline: 'Berline', suv: 'SUV', familiale: 'Familiale', minibus: 'Minibus' };
  for (const c of plan.cars || []) {
    const a = placeOf(c.pickup, c.pickup_lat, c.pickup_lon);
    const b = placeOf(c.dropoff, c.dropoff_lat, c.dropoff_lon);
    const days = c.pickup_date && c.dropoff_date ? nightsBetween(c.pickup_date, c.dropoff_date) : 1;
    items.push({
      type: 'transport', mode: 'car',
      name: txt(c.example ? `Location ${c.example}` : 'Location de voiture', 120),
      place: a, placeText: a ? '' : txt(c.pickup, 120),
      place2: b, place2Text: b ? '' : txt(c.dropoff, 120),
      date: DATE.test(c.pickup_date) ? c.pickup_date : '', time: TIME.test(c.pickup_time) ? c.pickup_time : '',
      arrDate: DATE.test(c.dropoff_date) ? c.dropoff_date : '', arrTime: TIME.test(c.dropoff_time) ? c.dropoff_time : '',
      price: num(c.price_per_day) !== null ? round(c.price_per_day * days) : '', priceEstimated: num(c.price_per_day) !== null,
      notes: [[CAR_LABEL[c.category] || 'Location', c.seats ? `${c.seats} places` : ''].filter(Boolean).join(' · '), 'Suggestion IA : à vérifier et réserver', txt(c.notes, 300)].filter(Boolean).join(' · '),
      link: '', order: items.length,
    });
  }

  for (const h of plan.hotels || []) {
    const nights = nightsBetween(h.check_in, h.check_out);
    items.push({
      type: 'hotel', name: txt(h.name, 120),
      place: placeOf(h.address || h.name, h.lat, h.lon), placeText: txt(h.address, 200) || txt(h.name, 120),
      checkIn: h.check_in, checkOut: h.check_out,
      price: num(h.price_per_night) !== null ? round(h.price_per_night * nights) : '', priceEstimated: num(h.price_per_night) !== null,
      notes: [txt(h.notes), num(h.price_per_night) !== null ? `≈ ${h.price_per_night} € / nuit (estimation)` : ''].filter(Boolean).join(' · '),
      link: '',
    });
  }

  for (const d of plan.days || []) {
    (d.activities || []).forEach((a, i) => {
      items.push({
        type: 'activity', name: txt(a.name, 120),
        place: placeOf(a.address ? `${a.name}, ${a.address}` : a.name, a.lat, a.lon),
        placeText: txt(a.address, 200) || [txt(a.name, 120), destName].filter(Boolean).join(', '),
        date: d.date, time: TIME.test(a.time) ? a.time : '',
        price: num(a.price_estimate) ? round(a.price_estimate * travelers) : '', priceEstimated: !!num(a.price_estimate),
        duration: fmtDuration(a.duration_min),
        notes: [i === 0 && d.title ? `Jour : ${txt(d.title, 80)}` : '', txt(a.notes, 400)].filter(Boolean).join(' · '),
        link: '', order: i,
      });
    });
  }

  orderByDay(items, plan.start, plan.end);
  return {
    name: txt(plan.title, 80) || (destName ? `Voyage à ${destName}` : 'Mon voyage'),
    destination: dest, start: plan.start, end: plan.end, travelers, items,
  };
}

/**
 * Ordre dans la journée = ordre horaire. Avant, les vols/trains gardaient leur rang global (0, 1…) et les activités
 * leur rang dans le jour (0, 1, 2…) : le train retour de 17 h 30 se glissait entre les activités du dernier jour, et la
 * carte reliait alors la gare d'arrivée (Paris) aux activités suivantes (Colmar) par un long trajet en voiture.
 * Sans heure : un transport le dernier jour part en fin de journée, sinon l'élément suit celui qui le précède.
 */
export function orderByDay(items, start = '', end = '') {
  const byDay = new Map();
  for (const it of items) if (it.type !== 'hotel' && it.date) (byDay.get(it.date) || byDay.set(it.date, []).get(it.date)).push(it);
  for (const [day, list] of byDay) {
    let last = '00:00';
    const keyed = list.map((it, i) => {
      const jump = it.type === 'flight' || it.type === 'transport';
      let k = TIME.test(it.time) ? it.time : (jump && day === end && day !== start ? '23:59' : last);
      if (k !== '23:59' || TIME.test(it.time)) last = k; // un retour sans heure ne déplace pas les activités suivantes
      return { it, k, i };
    });
    keyed.sort((a, b) => a.k.localeCompare(b.k) || a.i - b.i).forEach((x, n) => { x.it.order = n; });
  }
  return items;
}

/** Éléments sans coordonnées fiables : à géocoder (lieux d'abord, dans l'ordre du programme). */
export function needsGeocode(trip) {
  return trip.items.filter((it) => {
    if ((it.type === 'hotel' || it.type === 'activity') && !it.place && it.placeText) return true;
    return it.type === 'transport' && (it.mode === 'train' || it.mode === 'car') && ((!it.place && it.placeText) || (!it.place2 && it.place2Text));
  });
}

const kmBetween = (a, b) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};

/**
 * Géocode les lieux manquants (search = searchPlaces de geocode.js, limité à 1 requête/s).
 * Plafonné (max lieux, durée) ; tout échec laisse le lieu « à préciser » (placeText) sans bloquer.
 */
export async function geocodeMissing(trip, search, { max = 14, budgetMs = 30000, onProgress, signal, maxKm } = {}) {
  const todo = needsGeocode(trip).slice(0, max);
  const center = trip.destination;
  const t0 = Date.now();
  let done = 0;
  for (const it of todo) {
    if (signal?.aborted || Date.now() - t0 > budgetMs) break;
    onProgress?.(done, todo.length);
    try {
      const route = it.type === 'transport' && (it.mode === 'train' || it.mode === 'car');
      const fill = async (field, textField, maxKm) => {
        if (it[field] || !it[textField]) return;
        const near = center && maxKm ? { near: center, signal } : { signal };
        const res = await search(it[textField], near);
        const hit = (res || []).find((r) => Number.isFinite(r.lat) && Number.isFinite(r.lon) && (!center || !maxKm || kmBetween(center, r) < maxKm));
        if (hit) {
          it[field] = { label: hit.label || it[textField], lat: hit.lat, lon: hit.lon, ...(hit.wikipedia || hit.wikidata ? { wiki: { wikipedia: hit.wikipedia || '', wikidata: hit.wikidata || '' } } : {}) };
          it[textField] = '';
        }
      };
      if (route) { await fill('place', 'placeText', 0); await fill('place2', 'place2Text', 0); }
      else await fill('place', 'placeText', maxKm ?? trip.geoMaxKm ?? 150);
    } catch (e) {
      if (e?.name === 'AbortError') break;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) break;
    }
    done++;
  }
  onProgress?.(done, todo.length);
  return done;
}
