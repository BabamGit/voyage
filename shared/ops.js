// Code partagé client/serveur : validation des données et application des opérations.
// Les modifications d'un voyage partagé sont envoyées sous forme d'opérations fines
// (ajout/modif/suppression d'un élément, métadonnées) appliquées sur la dernière
// version côté serveur : deux personnes qui ajoutent des éléments en même temps
// ne perdent rien ; en cas de modification du même élément, la dernière gagne.

export const LIMITS = { items: 500, ops: 200, str: 300, notes: 4000, url: 2000, attachments: 12, fileSize: 10 * 1024 * 1024 };
export const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'];
export const ATT_KINDS = ['boarding', 'ticket', 'booking', 'other'];
export const FILE_ID = /^[A-Za-z0-9_-]{22,64}$/;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const PART_ID = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_PARTS = 12;

/** Parties d'un voyage (ex. Nouvelle-Zélande / Polynésie). id stable, titre affiché, dates facultatives. */
export function cleanPart(p) {
  if (!p || typeof p !== 'object') return null;
  const id = typeof p.id === 'string' && PART_ID.test(p.id) ? p.id : '';
  const title = str(p.title, 80).trim();
  if (!id || !title) return null;
  const out = { id, title };
  const start = date(p.start), end = date(p.end);
  if (start) out.start = start;
  if (end) out.end = end;
  return out;
}
export function cleanParts(list) {
  if (!Array.isArray(list)) return [];
  const out = [], seen = new Set();
  for (const raw of list) {
    const c = cleanPart(raw);
    if (!c || seen.has(c.id) || out.length >= MAX_PARTS) continue;
    seen.add(c.id);
    out.push(c);
  }
  return out;
}

const str = (v, max = LIMITS.str) => (typeof v === 'string' ? v.slice(0, max) : v == null ? '' : String(v).slice(0, max));
const date = (v) => (typeof v === 'string' && DATE.test(v) ? v : '');
const time = (v) => (typeof v === 'string' && TIME.test(v) ? v : '');
const num = (v) => (v === '' || v == null || !Number.isFinite(+v) ? '' : Math.min(1e9, Math.max(0, +v)));
const flag = (v) => v === true || v === 1 || v === '1' || v === 'true';
// Photos : uniquement des URL https Wikimedia (sécurité / confidentialité)
const photo = (v) => { const s = str(v, 600); return /^https:\/\/([a-z0-9-]+\.)*(wikimedia|wikipedia)\.org\//i.test(s) ? s : ''; };
const link = (v) => { const s = str(v, LIMITS.url).trim(); return !s || /^https?:\/\//i.test(s) ? s : /^[a-z]+:/i.test(s) ? '' : 'https://' + s; };

export function cleanPlace(p) {
  if (!p || typeof p !== 'object') return null;
  const lat = +p.lat, lon = +p.lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const out = { label: str(p.label), lat, lon };
  const wp = typeof p.wiki?.wikipedia === 'string' && /^[a-z-]{2,12}:.{1,200}$/.test(p.wiki.wikipedia) ? p.wiki.wikipedia : '';
  const wd = typeof p.wiki?.wikidata === 'string' && /^Q\d{1,12}$/.test(p.wiki.wikidata) ? p.wiki.wikidata : '';
  if (wp || wd) out.wiki = { wikipedia: wp, wikidata: wd };
  if (typeof p.code === 'string' && /^[A-Z0-9]{3,4}$/.test(p.code)) out.code = p.code; // code IATA / OACI
  if (typeof p.tz === 'string' && p.tz.length <= 40 && /^[A-Za-z]+(\/[A-Za-z0-9_+-]+){1,2}$/.test(p.tz)) out.tz = p.tz; // fuseau IANA (aéroports)
  return out;
}

export const isId = (v) => typeof v === 'string' && ID.test(v);

export function cleanAttachment(a) {
  if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !FILE_ID.test(a.id)) throw new Error('Pièce jointe invalide');
  if (!FILE_TYPES.includes(a.mime)) throw new Error('Type de fichier non autorisé');
  return {
    id: a.id,
    name: str(a.name, 120).trim() || 'document',
    mime: a.mime,
    size: Math.max(0, Math.min(LIMITS.fileSize, Math.round(+a.size) || 0)),
    kind: ATT_KINDS.includes(a.kind) ? a.kind : 'other',
    at: Number.isFinite(+a.at) ? +a.at : 0,
  };
}

const cleanAttachments = (list) => {
  const out = [];
  for (const a of Array.isArray(list) ? list : []) {
    try { const c = cleanAttachment(a); if (!out.some((x) => x.id === c.id) && out.length < LIMITS.attachments) out.push(c); } catch { /* ignorée */ }
  }
  return out;
};
const TYPES = ['hotel', 'activity', 'flight', 'transport', 'transfer'];
const TMODES = ['ferry', 'car', 'train'];

// Alternatives proposées pour un hôtel (même étape) ou une activité (même créneau)
const MAX_OPTIONS = 12;
function cleanOptions(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, MAX_OPTIONS).filter((o) => o && typeof o === 'object').map((o) => ({
    name: str(o.name).trim() || 'Sans nom',
    place: cleanPlace(o.place),
    placeText: str(o.placeText),
    price: num(o.price),
    notes: str(o.notes, LIMITS.notes),
    link: link(o.link),
    photo: photo(o.photo),
    tag: str(o.tag, 40).trim(),
    duration: str(o.duration, 80).trim(),
    booked: flag(o.booked),
    bookedRef: str(o.bookedRef, 80).trim(),
    priceEstimated: flag(o.priceEstimated),
  }));
}

export function cleanItem(it) {
  if (!it || typeof it !== 'object' || !isId(it.id)) throw new Error('Élément invalide');
  return {
    id: it.id,
    type: TYPES.includes(it.type) ? it.type : 'activity',
    // transports : 'ferry' (port → port), 'train' (gare → gare) ou 'car' (location : prise → restitution)
    mode: it.type === 'transport' ? (TMODES.includes(it.mode) ? it.mode : 'ferry') : '',
    name: str(it.name).trim() || 'Sans nom',
    place: cleanPlace(it.place),
    placeText: str(it.placeText),
    checkIn: date(it.checkIn),
    checkOut: date(it.checkOut),
    date: date(it.date),
    time: time(it.time),
    price: num(it.price),
    notes: str(it.notes, LIMITS.notes),
    link: link(it.link),
    photo: photo(it.photo),
    // vols : numéro, aéroport d'arrivée, heure (et date) d'arrivée
    flightNo: str(it.flightNo, 16).toUpperCase().replace(/[^A-Z0-9 ]/g, '').trim(),
    place2: cleanPlace(it.place2),
    place2Text: str(it.place2Text),
    arrTime: time(it.arrTime),
    arrDate: date(it.arrDate),
    attachments: cleanAttachments(it.attachments),
    options: (it.type === 'hotel' || it.type === 'activity') ? cleanOptions(it.options) : [],
    tag: (it.type === 'hotel' || it.type === 'activity') ? str(it.tag, 40).trim() : '',
    duration: (it.type === 'hotel' || it.type === 'activity' || it.type === 'transfer') ? str(it.duration, 80).trim() : '',
    // train : voiture / place (ex. « Voiture 12 · place 54 »)
    seat: it.type === 'transport' && it.mode === 'train' ? str(it.seat, 40).trim() : '',
    booked: flag(it.booked),
    bookedRef: str(it.bookedRef, 80).trim(),
    priceEstimated: flag(it.priceEstimated),
    order: Number.isFinite(+it.order) ? +it.order : 0,
    // partie du voyage (id d'une entrée de trip.parts) ; vide = voyage sans parties, ou non attribué
    part: typeof it.part === 'string' && PART_ID.test(it.part) ? it.part : '',
  };
}

// Note du voyage (après le voyage) : étoiles, notes par élément, commentaire, étiquettes de préférences
export const REVIEW_TAGS = ['trop-charge', 'pas-assez', 'bon-rythme', 'budget-ok', 'trop-cher',
  'culture', 'gastronomie', 'nature', 'plage', 'vie-nocturne', 'shopping', 'detente', 'sport', 'histoire', 'art', 'famille', 'aventure'];
const stars = (v) => { const n = Math.round(+v); return n >= 1 && n <= 5 ? n : 0; };
export function cleanReview(r) {
  if (!r || typeof r !== 'object') return null;
  const items = {};
  if (r.items && typeof r.items === 'object' && !Array.isArray(r.items)) {
    for (const [k, v] of Object.entries(r.items).slice(0, LIMITS.items)) if (isId(k) && stars(v)) items[k] = stars(v);
  }
  const tags = [...new Set((Array.isArray(r.tags) ? r.tags : []).filter((x) => REVIEW_TAGS.includes(x)))];
  const out = { stars: stars(r.stars), items, tags, comment: str(r.comment, 1000).trim(), at: Number.isFinite(+r.at) && +r.at > 0 ? Math.min(+r.at, 4e12) : 0 };
  return out.stars || tags.length || out.comment || Object.keys(items).length ? out : null;
}

export function cleanMeta(m = {}) {
  const out = {};
  if ('name' in m) out.name = str(m.name).trim() || 'Voyage sans nom';
  if ('destination' in m) out.destination = cleanPlace(m.destination);
  if ('start' in m) out.start = date(m.start);
  if ('end' in m) out.end = date(m.end);
  if ('cover' in m) out.cover = photo(m.cover);
  if ('travelers' in m) out.travelers = Math.min(50, Math.max(1, Math.round(+m.travelers) || 1));
  if ('parts' in m) out.parts = cleanParts(m.parts);
  if ('review' in m) out.review = cleanReview(m.review);
  // true seulement : une autre valeur (ou l'absence du champ) ne range pas le voyage
  if ('archived' in m) out.archived = m.archived === true;
  return out;
}

// Voyage complet (création / import)
export function cleanTrip(t) {
  if (!t || typeof t !== 'object') throw new Error('Voyage invalide');
  const items = Array.isArray(t.items) ? t.items.slice(0, LIMITS.items) : [];
  const meta = { name: t.name, destination: t.destination, start: t.start, end: t.end, cover: t.cover, travelers: t.travelers, parts: t.parts, review: t.review };
  if ('archived' in t) meta.archived = t.archived;
  return {
    name: 'Voyage', destination: null, start: '', end: '',
    cover: '', travelers: 1, parts: [],
    ...cleanMeta(meta),
    items: items.map(cleanItem),
  };
}

// Applique une liste d'opérations sur un voyage (mutation en place). Ignore les opérations invalides.
export function applyOps(trip, ops) {
  for (const op of ops) {
    if (!op || typeof op !== 'object') continue;
    try {
      if (op.op === 'meta') Object.assign(trip, cleanMeta(op.fields));
      else if (op.op === 'upsertItem') {
        const item = cleanItem(op.item);
        const i = trip.items.findIndex((x) => x.id === item.id);
        if (i >= 0) trip.items[i] = item;
        else if (trip.items.length < LIMITS.items) trip.items.push(item);
      } else if (op.op === 'patchItem') {
        const it = trip.items.find((x) => x.id === op.id);
        if (it) Object.assign(it, cleanItem({ ...it, ...op.fields, id: it.id }));
      } else if (op.op === 'addAttachment') {
        const it = trip.items.find((x) => x.id === op.id);
        const att = cleanAttachment(op.att);
        if (it && !(it.attachments || []).some((a) => a.id === att.id) && (it.attachments || []).length < LIMITS.attachments) it.attachments = [...(it.attachments || []), att];
      } else if (op.op === 'removeAttachment') {
        const it = trip.items.find((x) => x.id === op.id);
        if (it) it.attachments = (it.attachments || []).filter((a) => a.id !== op.attId);
      } else if (op.op === 'deleteItem') {
        trip.items = trip.items.filter((x) => x.id !== op.id);
      }
    } catch { /* opération ignorée */ }
  }
  return trip;
}

// Identifiants de fichiers référencés par un voyage (pour le ménage des fichiers orphelins)
export const referencedFiles = (trip) => new Set(trip.items.flatMap((i) => (i.attachments || []).map((a) => a.id)));

// Détection du type réel d'un fichier par ses premiers octets (« magic bytes »)
export function sniffType(bytes) {
  const b = bytes, s = (i, n) => String.fromCharCode(...b.slice(i, i + n));
  if (b.length >= 5 && s(0, 5) === '%PDF-') return 'application/pdf';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && s(1, 3) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a) return 'image/png';
  if (b.length >= 12 && s(0, 4) === 'RIFF' && s(8, 4) === 'WEBP') return 'image/webp';
  if (b.length >= 12 && s(4, 4) === 'ftyp' && /^(heic|heix|hevc|hevx|mif1|msf1|heim|heis)$/.test(s(8, 4))) return 'image/heic';
  return '';
}
