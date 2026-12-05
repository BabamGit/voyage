// Logique de planning : jours du voyage, itinéraire par jour, formatage FR
export const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };

export function range(a, b) {
  if (!a) return [];
  if (!b || b < a) return [a];
  const out = [];
  let c = a, guard = 0;
  while (c <= b && guard++ < 400) { out.push(c); c = addDays(c, 1); }
  return out;
}

export const nights = (h) =>
  h.checkIn && h.checkOut ? Math.max(0, Math.round((parse(h.checkOut) - parse(h.checkIn)) / 864e5)) : 0;

/* ------------------------------ Transports ------------------------------ */
// Ferry : saut point à point (comme un vol, coupe l'itinéraire routier).
// Voiture de location : prise (place, date/heure) puis restitution (place2, arrDate/arrTime) un autre jour ;
// le jour de la restitution, l'élément apparaît via un « reflet » (_ret) qui pointe vers l'élément de base.
export const isFerry = (i) => i?.type === 'transport' && i.mode !== 'car' && i.mode !== 'train';
export const isCar = (i) => i?.type === 'transport' && i.mode === 'car';
export const isTrain = (i) => i?.type === 'transport' && i.mode === 'train';
export const isTransfer = (i) => i?.type === 'transfer';
export const isJump = (i) => i?.type === 'flight' || isFerry(i) || isTrain(i) || isTransfer(i);
export const jumpKind = (it) => (it?.type === 'flight' ? 'flight' : it?.type === 'transfer' ? 'transfer' : isTrain(it) ? 'train' : 'ferry');
export const baseItem = (i) => i?._base || i;
const retCache = new WeakMap();
export function carReturn(it) {
  let r = retCache.get(it);
  // objet « reflet » : hérite de l'élément (toujours à jour, même après modification en place)
  if (!r) { r = Object.create(it, { _ret: { value: true }, _base: { value: it } }); retCache.set(it, r); }
  return r;
}
export const carReturnPlace = (it) => it.place2 || it.place || null;
/** Nœud d'itinéraire d'un élément non « saut » : { item (de base), pt, end } */
/** Élément « alternative » (ex. « Option B — … (alternative) ») : simple comparaison, affiché dans la liste
 *  et sur la carte mais jamais compté comme une étape des trajets (itinéraires, km, totaux). */
export const isAlternative = (it) => {
  const n = String(baseItem(it)?.name || '');
  return /\balternative\b/i.test(n) || /^\s*option\s+[b-z]\b/i.test(n);
};
/** Activité faite sans la voiture (excursion en car, navette, ferry passagers, transfert avec chauffeur…) :
 *  on n'y conduit pas, donc elle n'est pas une étape des trajets en voiture (le retour à l'hôtel non plus).
 *  Détecté dans le titre et les notes, sans champ dédié. Forcer : « sans voiture » / « avec la voiture » dans les notes. */
const NO_CAR = /\ben (?:auto)?car\b|\bcar \+|\bautocar\b|\bcoach\b|\bbus\b|\bnavettes?\b|\bshuttles?\b|avec chauffeur|\btransferts?\b|\bpick-?up\b|prise en charge (?:à|a) l.h[oô]tel|\bferry\b|sans (?:la )?voiture/i;
const WITH_CAR = /avec (?:la |notre )?voiture\b|\ben voiture\b/i;
export const isNoCar = (it) => {
  const b = baseItem(it);
  if (b?.type !== 'activity' || isAlternative(b)) return false;
  const txt = `${b.name || ''} ${b.notes || ''}`.replace(/[’']/g, "'");
  return NO_CAR.test(txt) && !WITH_CAR.test(txt);
};
export function routeNode(it) {
  if (isAlternative(it) || isNoCar(it)) return null;
  if (isCar(it)) {
    const b = baseItem(it);
    if (it._ret) { const pt = carReturnPlace(b); return pt ? { item: b, pt, end: 'arr' } : null; }
    return b.place ? { item: b, pt: b.place, end: 'dep' } : null;
  }
  return it.place ? { item: it, pt: it.place, end: '' } : null;
}
/** Clé du trajet qui arrive sur l'élément tel qu'il apparaît dans la liste du jour */
export const nodeKey = (it) => `${baseItem(it).id}:${isJump(it) ? 'dep' : isCar(it) ? (it._ret ? 'arr' : 'dep') : ''}`;

export function tripDays(trip) {
  const s = new Set(range(trip.start, trip.end));
  for (const it of trip.items) {
    if (it.type !== 'hotel' && it.date) s.add(it.date);
    if (isJump(it) && it.arrDate && it.date && it.arrDate > it.date && it.arrDate <= addDays(it.date, 2)) s.add(it.arrDate);
    if (isCar(it) && it.arrDate && (!it.date || (it.arrDate >= it.date && it.arrDate <= addDays(it.date, 120)))) s.add(it.arrDate);
    if (it.type === 'hotel') { if (it.checkIn) s.add(it.checkIn); if (it.checkOut) s.add(it.checkOut); }
  }
  return [...s].sort();
}

// Hôtel où l'on dort la nuit du jour `day`
export const sleepsAt = (trip, day) =>
  trip.items.find(
    (h) => h.type === 'hotel' && h.checkIn && h.checkIn <= day && (h.checkOut ? day < h.checkOut : day === h.checkIn)
  );

// Activités et vols du jour (ordonnés) — les vols s'intercalent comme des étapes
// + restitutions de voitures du jour, placées selon leur heure (sinon avant le premier vol/ferry, sinon en fin de journée)
export function dayActivities(trip, day) {
  const list = trip.items.filter((i) => i.type !== 'hotel' && i.date === day).sort((a, b) => a.order - b.order);
  const rets = trip.items.filter((i) => isCar(i) && i.arrDate === day).sort((a, b) => (a.arrTime || '99').localeCompare(b.arrTime || '99'));
  for (const c of rets) {
    const r = carReturn(c);
    const self = list.indexOf(c); // même jour : après la prise
    let k = -1;
    if (c.arrTime) k = list.findIndex((o, j) => j > self && !o._ret && ((o.time && o.time > c.arrTime) || (isJump(o) && !o.time)));
    else k = list.findIndex((o, j) => j > self && isJump(o));
    list.splice(k >= 0 ? k : list.length, 0, r);
  }
  return list;
}

// Itinéraire du jour : hôtel du matin → activités → hôtel du soir
export function dayPlan(trip, day) {
  const morning = sleepsAt(trip, addDays(day, -1));
  const night = sleepsAt(trip, day);
  const acts = dayActivities(trip, day);
  const extraHotels = trip.items.filter((h) => h.type === 'hotel' && h.checkIn === day && h !== night);
  const route = [];
  const push = (i) => { if (i && route[route.length - 1] !== i) route.push(i); };
  push(morning); acts.forEach(push); extraHotels.forEach(push); push(night);
  return { morning, night, acts, extraHotels, route };
}

export function fullRoute(trip, days = tripDays(trip)) {
  const route = [];
  for (const d of days) for (const i of dayPlan(trip, d).route) if (route[route.length - 1] !== i) route.push(i);
  return route;
}


/** Dernier point géolocalisé de la journée (hôtel de nuit, sinon dernière activité / arrivée de vol). */
export function dayEndpoint(trip, day) {
  const { route } = dayPlan(trip, day);
  for (let i = route.length - 1; i >= 0; i--) {
    const it = route[i];
    if (isAlternative(it)) continue;
    if (isJump(it)) {
      if (it.place2) return { item: it, pt: it.place2, end: 'arr' };
      if (it.place) return { item: it, pt: it.place, end: 'dep' };
    } else { const n = routeNode(it); if (n) return n; }
  }
  return null;
}

/** Premier point géolocalisé de la journée (hôtel du matin, sinon première activité / départ de vol). */
export function dayStartpoint(trip, day) {
  const { route } = dayPlan(trip, day);
  for (const it of route) {
    if (isAlternative(it)) continue;
    if (isJump(it)) {
      if (it.place) return { item: it, pt: it.place, end: 'dep' };
      if (it.place2) return { item: it, pt: it.place2, end: 'arr' };
    } else { const n = routeNode(it); if (n) return n; }
  }
  return null;
}

const samePt = (a, b) => a && b && Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6;

/**
 * Trajet inter-jours arrivant le jour `day` : depuis le dernier lieu d'un jour précédent
 * qui a des lieux (les « journées libres » sans lieu sont sautées).
 * Null si déjà relié (même point, ex. hôtel du matin = hôtel de la veille).
 */
export function inboundLink(trip, day, days = tripDays(trip)) {
  const to = dayStartpoint(trip, day);
  if (!to) return null;
  const idx = days.indexOf(day);
  if (idx <= 0) return null;
  for (let i = idx - 1; i >= 0; i--) {
    const from = dayEndpoint(trip, days[i]);
    if (!from) continue;
    if (from.item.id === to.item.id && from.end === to.end) return null;
    if (samePt(from.pt, to.pt)) return null;
    return { fromDay: days[i], toDay: day, from, to };
  }
  return null;
}


/* ------------------------------ Parties ------------------------------ */
/** Parties déclarées d'un voyage (vide = un seul bloc, comportement d'origine). */
export function tripParts(trip) {
  return Array.isArray(trip?.parts) ? trip.parts.filter((p) => p && p.id && p.title) : [];
}
/** Affichage (en-têtes, sélecteur carte, totaux par partie) : seulement s'il y a au moins deux parties. */
export function tripPartsUI(trip) {
  const parts = tripParts(trip);
  return parts.length >= 2 ? parts : [];
}
export function itemPartId(it) {
  const id = baseItem(it)?.part;
  return typeof id === 'string' && id ? id : '';
}
export const partItems = (trip, partId) => trip.items.filter((i) => itemPartId(i) === partId);
export const partPrice = (items) => items.reduce((s, i) => s + (Number(i.price) || 0), 0);
/** Jours d'une partie : intervalle déclaré (inclus), sinon les dates de ses éléments. */
export function partDays(trip, part) {
  if (part?.start && part?.end && part.end >= part.start) return range(part.start, part.end);
  const s = new Set();
  for (const it of partItems(trip, part.id)) {
    if (it.type === 'hotel') { if (it.checkIn) s.add(it.checkIn); if (it.checkOut) s.add(it.checkOut); }
    else { if (it.date) s.add(it.date); if (it.arrDate) s.add(it.arrDate); }
  }
  return [...s].sort();
}
/** Parties représentées dans le programme d'un jour (itinéraire du jour). */
export function dayParts(trip, day) {
  const parts = tripParts(trip);
  if (!parts.length) return [];
  const ids = new Set();
  for (const it of dayPlan(trip, day).route) {
    const id = itemPartId(it);
    if (id) ids.add(id);
  }
  return parts.filter((p) => ids.has(p.id));
}
/** Itinéraire du jour limité aux éléments d'une partie (un jour partagé, ex. 2 avril, est scindé). */
export function dayPlanForPart(trip, day, partId) {
  if (!partId) return dayPlan(trip, day);
  const p = dayPlan(trip, day);
  const keep = (i) => i && itemPartId(i) === partId;
  const morning = keep(p.morning) ? p.morning : null;
  const night = keep(p.night) ? p.night : null;
  const acts = p.acts.filter(keep);
  const extraHotels = p.extraHotels.filter(keep);
  const route = [];
  const push = (i) => { if (i && route[route.length - 1] !== i) route.push(i); };
  push(morning); acts.forEach(push); extraHotels.forEach(push); push(night);
  return { morning, night, acts, extraHotels, route };
}
/** Trajet inter-jours uniquement s'il reste dans la même partie. */
export function inboundLinkForPart(trip, day, days, partId) {
  const link = inboundLink(trip, day, days);
  if (!link || !partId) return partId ? null : link;
  if (itemPartId(link.from.item) !== partId || itemPartId(link.to.item) !== partId) return null;
  return link;
}
/** Attribue une partie à un nouvel élément : la seule dont les dates couvrent la date, sinon aucune. */
export function inferPart(trip, item) {
  const parts = tripParts(trip);
  if (!parts.length) return '';
  const d = item?.type === 'hotel' ? item.checkIn : item?.date;
  if (!d) return '';
  const hits = parts.filter((p) => (!p.start || p.start <= d) && (!p.end || p.end >= d));
  return hits.length === 1 ? hits[0].id : '';
}

export const unplanned = (trip) =>
  trip.items.filter((i) => (i.type === 'hotel' ? !i.checkIn : !i.date)).sort((a, b) => a.order - b.order);

// Numérotation des activités dans leur journée
export function numbering(trip) {
  const num = {};
  for (const d of tripDays(trip)) dayActivities(trip, d).filter((a) => a.type === 'activity').forEach((a, i) => (num[a.id] = i + 1));
  return num;
}

const fmt = (opts) => new Intl.DateTimeFormat('fr-FR', opts);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export const fmtDayLong = (s) => cap(fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(parse(s)));
export const fmtChip = (s) => cap(fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(parse(s))).replace('.', '');
export const fmtShort = (s) => fmt({ day: 'numeric', month: 'short' }).format(parse(s));
/** JJ/MM (ex. 17/03) */
export const fmtDayDM = (s) => {
  const d = parse(s);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
};
/** Jour N : JJ/MM */
export const fmtJour = (n, s) => `Jour ${n} : ${fmtDayDM(s)}`;
/** weekday long lowercase (ex. mercredi) */
export const fmtWeekday = (s) => fmt({ weekday: 'long' }).format(parse(s));
export function fmtRange(a, b) {
  if (!a) return 'Dates à définir';
  if (!b || a === b) return fmt({ day: 'numeric', month: 'long', year: 'numeric' }).format(parse(a));
  return `${fmtShort(a)} → ${fmt({ day: 'numeric', month: 'short', year: 'numeric' }).format(parse(b))}`;
}
export const fmtPrice = (p) =>
  p === '' || p == null || isNaN(p) ? '' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(p);

// Découpe un itinéraire en tronçons terrestres (calculés par OSRM) séparés par les vols et ferries.
// Chaque nœud : { item, pt, end } où end = 'dep' | 'arr' pour les vols.
export function splitRoute(route) {
  const chains = [[]];
  const flights = [];
  for (const it of route) {
    if (isAlternative(it)) continue;
    if (isJump(it)) {
      if (it.place) chains[chains.length - 1].push({ item: it, pt: it.place, end: 'dep' });
      if (it.place && it.place2) flights.push({ item: it, from: it.place, to: it.place2, kind: jumpKind(it) });
      chains.push([]);
      if (it.place2) chains[chains.length - 1].push({ item: it, pt: it.place2, end: 'arr' });
    } else { const n = routeNode(it); if (n) chains[chains.length - 1].push(n); }
  }
  return { chains: chains.filter((c) => c.length > 1), flights };
}

/* ----------------------------- Fuseaux horaires ----------------------------- */
// Les heures de vol sont saisies en heure locale de chaque aéroport (comme sur le billet).
// Avec le fuseau IANA de l'aéroport (base d'aéroports), on obtient l'instant exact : rappels, compte à rebours
// et durée de vol justes, quel que soit le fuseau de l'appareil. Sans fuseau : heure de l'appareil.
const fmts = {};
export function tzOffset(t, tz) {
  try {
    const f = fmts[tz] || (fmts[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
  } catch { return -new Date(t).getTimezoneOffset() * 60000; }
}
export function zoned(date, time, tz) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  if (!tz) return new Date(y, m - 1, d, hh, mm);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let t = wall - tzOffset(wall, tz);
  t = wall - tzOffset(t, tz); // second passage : changement d'heure
  return new Date(t);
}
// Instant de départ d'un vol (ou de début d'une activité, à l'heure de l'appareil)
export function flightDeparture(f) {
  if (!f.date || !f.time) return null;
  return zoned(f.date, f.time, f.type === 'flight' ? f.place?.tz : '');
}
const distKm = (a, b) => {
  const r = Math.PI / 180, x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
};
export { distKm };
/**
 * Arrivée d'un vol : { at (instant), days (jours après la date de départ, heure locale d'arrivée), minutes (durée), exact }.
 * exact = fuseaux des deux aéroports connus. Sans date d'arrivée saisie, on prend la première arrivée plausible
 * (durée ≥ distance à ~950 km/h) : 10:00 Paris → 20:00 Sydney donne bien J+1 et ~23 h.
 */
export function flightArrival(f) {
  if (!f.date || !f.time || !f.arrTime) return null;
  const exact = !!(f.place?.tz && f.place2?.tz);
  const dep = zoned(f.date, f.time, exact ? f.place.tz : '');
  const minMs = exact && f.place.lat != null && f.place2.lat != null ? (distKm(f.place, f.place2) / 1000) * 3600e3 : 60e3;
  let day = f.arrDate && f.arrDate >= f.date ? f.arrDate : f.date;
  let at = zoned(day, f.arrTime, exact ? f.place2.tz : '');
  const tz2 = exact ? f.place2.tz : '';
  if (!f.arrDate) {
    // arrivée « avant » le départ : lendemain
    if (at <= dep) { day = addDays(day, 1); at = zoned(day, f.arrTime, tz2); }
    // trop court pour la distance (10:00 Paris → 20:00 Sydney) : lendemain, si la durée obtenue reste plausible
    if (at - dep < minMs) {
      const d2 = addDays(day, 1), at2 = zoned(d2, f.arrTime, tz2);
      if (at2 - dep <= Math.max(minMs * 1.8, minMs + 8 * 3600e3)) { day = d2; at = at2; }
    }
  }
  const days = Math.round((Date.UTC(...day.split('-').map((v, i) => (i === 1 ? v - 1 : +v))) - Date.UTC(...f.date.split('-').map((v, i) => (i === 1 ? v - 1 : +v)))) / 864e5);
  const minutes = Math.round((at - dep) / 60000);
  return { at, days, minutes: exact && minutes > 0 ? minutes : null, exact, date: day };
}
export const arrivesNextDay = (f) => (flightArrival(f)?.days || 0) > 0;
export const fmtFlightTime = (min) => (min == null ? '' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ' ' + String(min % 60).padStart(2, '0') : ''}`);

/* -------------------- Décalage d’une nuit (hôtels) -------------------- */
/** Recalcule un tarif au prorata du nombre de nuits. */
export function scaleNightPrice(price, oldN, newN) {
  if (price === '' || price == null || !Number.isFinite(+price) || +price <= 0 || oldN < 1 || newN < 1 || oldN === newN) {
    return price === '' || price == null || !Number.isFinite(+price) ? price : +price;
  }
  const raw = (+price * newN) / oldN;
  const keepInt = Number.isInteger(+price);
  return keepInt ? Math.round(raw) : Math.round(raw * 100) / 100;
}

/** Champs de prix à appliquer à un hôtel (et ses options) quand le nombre de nuits change. */
export function hotelPriceFields(h, oldN, newN) {
  const fields = {};
  if (oldN < 1 || newN < 1 || oldN === newN) return fields;
  if (h.price !== '' && h.price != null && Number.isFinite(+h.price) && +h.price > 0) {
    fields.price = scaleNightPrice(h.price, oldN, newN);
    fields.priceEstimated = true;
  }
  if (h.options?.length) {
    fields.options = h.options.map((o) => {
      const out = { ...o };
      if (o.price !== '' && o.price != null && Number.isFinite(+o.price) && +o.price > 0) {
        out.price = scaleNightPrice(o.price, oldN, newN);
        out.priceEstimated = true;
      }
      return out;
    });
  }
  return fields;
}

const sortedHotels = (trip) =>
  (trip.items || []).filter((i) => i.type === 'hotel' && i.checkIn && i.checkOut)
    .sort((a, b) => (a.checkIn || '').localeCompare(b.checkIn || '') || (a.checkOut || '').localeCompare(b.checkOut || '') || (a.name || '').localeCompare(b.name || ''));

/**
 * Prépare un lot d’opérations pour +1 / −1 nuit.
 * mode = 'shift' (décaler la suite) ou 'borrow' (prendre sur l’étape voisine).
 * delta = +1 ou −1.
 */
export function planNightChange(trip, hotelId, delta, mode) {
  delta = delta < 0 ? -1 : 1;
  const hotels = sortedHotels(trip);
  const idx = hotels.findIndex((h) => h.id === hotelId);
  if (idx < 0) return { ok: false, error: 'Hôtel introuvable ou dates manquantes.' };
  const H = hotels[idx];
  const n0 = nights(H);
  if (n0 + delta < 1) return { ok: false, error: 'Il faut au moins une nuit à cette étape.' };

  let neighbor = null, side = null;
  if (mode === 'borrow') {
    if (hotels[idx + 1]) { neighbor = hotels[idx + 1]; side = 'next'; }
    else if (hotels[idx - 1]) { neighbor = hotels[idx - 1]; side = 'prev'; }
    else return { ok: false, error: 'Pas d’étape voisine à laquelle prendre ou donner une nuit.' };
    if (nights(neighbor) - delta < 1) {
      return { ok: false, error: `« ${neighbor.name} » n’a plus qu’une nuit : impossible de lui en prendre une.` };
    }
  }

  const patches = new Map();
  const touch = (it, fields) => {
    if (!it?.id || !fields || !Object.keys(fields).length) return;
    if (!patches.has(it.id)) patches.set(it.id, { id: it.id, before: {}, fields: {} });
    const p = patches.get(it.id);
    for (const [k, v] of Object.entries(fields)) {
      if (!(k in p.before)) p.before[k] = k === 'options' ? (it.options || []).map((o) => ({ ...o })) : it[k];
      p.fields[k] = v;
    }
  };

  const warnings = [];
  const bookedNames = [];
  const noteBooked = (it, label) => {
    if (it?.booked) bookedNames.push(label || it.name);
  };

  if (mode === 'shift') {
    const S = H.checkOut;
    touch(H, { checkOut: addDays(H.checkOut, delta), ...hotelPriceFields(H, n0, n0 + delta) });
    noteBooked(H);
    for (const it of trip.items) {
      if (it.id === H.id) continue;
      if (it.type === 'flight') continue;
      if (it.type === 'hotel') {
        if (it.checkIn && it.checkIn >= S) {
          const f = { checkIn: addDays(it.checkIn, delta) };
          if (it.checkOut) f.checkOut = addDays(it.checkOut, delta);
          touch(it, f);
          noteBooked(it);
        }
        continue;
      }
      if (it.date && it.date >= S) {
        touch(it, { date: addDays(it.date, delta) });
        noteBooked(it);
      }
    }
  } else if (side === 'next') {
    const boundary = neighbor.checkIn || H.checkOut;
    touch(H, { checkOut: addDays(H.checkOut, delta), ...hotelPriceFields(H, n0, n0 + delta) });
    touch(neighbor, { checkIn: addDays(neighbor.checkIn, delta), ...hotelPriceFields(neighbor, nights(neighbor), nights(neighbor) - delta) });
    noteBooked(H);
    noteBooked(neighbor);
    for (const it of trip.items) {
      if (it.id === H.id || it.id === neighbor.id) continue;
      if (it.type === 'flight' || it.type === 'hotel') continue;
      if (it.date === boundary) {
        touch(it, { date: addDays(it.date, delta) });
        noteBooked(it);
      }
    }
  } else {
    const boundary = H.checkIn;
    const d = -delta; // +1 nuit ici = cette étape commence plus tôt
    touch(H, { checkIn: addDays(H.checkIn, d), ...hotelPriceFields(H, n0, n0 + delta) });
    touch(neighbor, { checkOut: addDays(neighbor.checkOut, d), ...hotelPriceFields(neighbor, nights(neighbor), nights(neighbor) - delta) });
    noteBooked(H);
    noteBooked(neighbor);
    for (const it of trip.items) {
      if (it.id === H.id || it.id === neighbor.id) continue;
      if (it.type === 'flight' || it.type === 'hotel') continue;
      if (it.date === boundary) {
        touch(it, { date: addDays(it.date, d) });
        noteBooked(it);
      }
    }
  }

  // Interdit : prise de voiture après la restitution (la restitution ne bouge pas)
  for (const [, p] of patches) {
    const it = trip.items.find((i) => i.id === p.id);
    if (!isCar(it)) continue;
    const newPick = 'date' in p.fields ? p.fields.date : it.date;
    if (it.arrDate && newPick && newPick > it.arrDate) {
      return { ok: false, error: `La prise de « ${it.name} » se retrouverait après la restitution du ${fmtDayDM(it.arrDate)}, qui n’est pas décalée automatiquement. Modifiez d’abord les dates de la location.` };
    }
  }

  const meta = {}, metaBefore = {};
  if (mode === 'shift') {
    const S = H.checkOut;
    if (trip.end && trip.end >= S) { meta.end = addDays(trip.end, delta); metaBefore.end = trip.end; }
    if (Array.isArray(trip.parts) && trip.parts.length) {
      const parts = trip.parts.map((p) => {
        const q = { ...p };
        if (q.end && q.end >= S) q.end = addDays(q.end, delta);
        if (q.start && q.start >= S) q.start = addDays(q.start, delta);
        return q;
      });
      if (JSON.stringify(parts) !== JSON.stringify(trip.parts)) {
        meta.parts = parts;
        metaBefore.parts = trip.parts.map((p) => ({ ...p }));
      }
    }
  }

  // Vols et restitution de voiture : jamais décalés — prévenir en cas de chevauchement
  const afterEnd = meta.end || trip.end || '';
  const lastHotelOut = () => {
    let m = afterEnd;
    for (const h of hotels) {
      const p = patches.get(h.id);
      const out = p?.fields.checkOut || h.checkOut;
      if (out && (!m || out > m)) m = out;
    }
    return m;
  };
  const newLast = lastHotelOut();
  const S = mode === 'shift' ? H.checkOut : null;
  for (const fl of trip.items.filter((i) => i.type === 'flight' && i.date)) {
    const relevant = mode === 'shift' ? (fl.date >= S || (fl.arrDate && fl.arrDate >= S) || (newLast && fl.date < newLast && delta > 0 && fl.date >= addDays(H.checkIn, 0)))
      : false;
    // Pour « décaler la suite », tout vol à partir du jour de départ de l’hôtel (checkOut) est concerné
    if (mode === 'shift' && (fl.date >= S || (fl.arrDate && fl.arrDate >= S))) {
      const when = fmtDayDM(fl.date);
      warnings.push(`Le vol « ${fl.name || fl.flightNo || 'vol'} » du ${when} n’est pas décalé automatiquement. Après cette modification, le séjour irait jusqu’au ${fmtDayDM(newLast || afterEnd || fl.date)}. Adaptez le vol à la main si besoin.`);
    }
  }
  if (mode === 'shift') {
    for (const c of trip.items.filter((i) => isCar(i) && i.arrDate)) {
      const pickupMoved = patches.get(c.id)?.fields.date;
      const pastReturn = (newLast && newLast > c.arrDate && delta > 0) || (afterEnd && afterEnd > c.arrDate && delta > 0) || pickupMoved;
      if (pastReturn) {
        warnings.push(`La restitution de « ${c.name} » le ${fmtDayDM(c.arrDate)} n’est pas décalée automatiquement. Modifiez les dates de la location à la main si besoin.`);
      }
    }
  }

  if (bookedNames.length) {
    const uniq = [...new Set(bookedNames)];
    warnings.push(`Cette modification décale une réservation (${uniq.map((n) => `« ${n} »`).join(', ')}). Il faudra la modifier auprès de l’hôtel ou du prestataire.`);
  }

  const ops = [...patches.values()].map((p) => ({ op: 'patchItem', id: p.id, fields: p.fields }));
  if (Object.keys(meta).length) ops.push({ op: 'meta', fields: meta });
  const inverse = [];
  if (Object.keys(metaBefore).length) inverse.push({ op: 'meta', fields: metaBefore });
  for (const p of [...patches.values()].reverse()) inverse.push({ op: 'patchItem', id: p.id, fields: p.before });

  const nuit = delta > 0 ? 'une nuit de plus' : 'une nuit de moins';
  let summary = `« ${H.name} » : ${nuit}`;
  if (mode === 'borrow' && neighbor) {
    summary += delta > 0 ? `, prise sur « ${neighbor.name} »` : `, rendue à « ${neighbor.name} »`;
  } else if (mode === 'shift') {
    summary += delta > 0 ? ', la suite du voyage est décalée' : ', la suite du voyage est avancée';
  }

  return {
    ok: true,
    ops,
    inverse,
    warnings,
    summary,
    mode,
    delta,
    hotel: H,
    neighbor,
    side,
  };
}

export function nightBorrowSide(trip, hotelId) {
  const hotels = sortedHotels(trip);
  const idx = hotels.findIndex((h) => h.id === hotelId);
  if (idx < 0) return null;
  if (hotels[idx + 1]) return { side: 'next', neighbor: hotels[idx + 1] };
  if (hotels[idx - 1]) return { side: 'prev', neighbor: hotels[idx - 1] };
  return null;
}
