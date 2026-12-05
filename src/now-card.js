// Carte « Prochaine étape » (ex « Maintenant ») : ce qui est utile à l'instant, calculé seulement avec l'heure et les voyages.
// Aucune géolocalisation. Les heures de vol et de lieu utilisent les fuseaux déjà portés par les étapes
// (zoned / flightDeparture / flightArrival). Un code PIN ou d'accès n'est jamais repris.
import { addDays, flightArrival, flightDeparture, isAlternative, zoned } from './plan.js';

export const NOW_REFRESH_MS = 5 * 60 * 1000;
const H = 3600e3;

const COPY = {
  fr: { kicker: 'Prochaine étape', airport: 'Aéroport', terminal: 'Terminal', gate: 'Porte', depart: 'Départ', boarding: 'Carte d’embarquement', ticket: 'Billet', route: 'Itinéraire', checkIn: 'Arrivée', checkOut: 'Check-out', guest: 'Au nom de', confirm: 'Confirmation', today: 'Aujourd’hui', tomorrow: 'Demain', flightTo: 'vol vers', flight: 'Vol', trainTo: 'train vers', ferryTo: 'ferry vers', transferTo: 'transfert vers', car: 'Voiture' },
  en: { kicker: 'Next up', airport: 'Airport', terminal: 'Terminal', gate: 'Gate', depart: 'Departure', boarding: 'Boarding pass', ticket: 'Ticket', route: 'Directions', checkIn: 'Check-in', checkOut: 'Check-out', guest: 'Name', confirm: 'Confirmation', today: 'Today', tomorrow: 'Tomorrow', flightTo: 'flight to', flight: 'Flight', trainTo: 'train to', ferryTo: 'ferry to', transferTo: 'transfer to', car: 'Car' },
  zh: { kicker: '下一步', airport: '机场', terminal: '航站楼', gate: '登机口', depart: '起飞', boarding: '登机牌', ticket: '票', route: '路线', checkIn: '入住', checkOut: '退房', guest: '姓名', confirm: '确认号', today: '今天', tomorrow: '明天', flightTo: '飞往', flight: '航班', trainTo: '火车前往', ferryTo: '渡轮前往', transferTo: '接送前往', car: '汽车' },
  hi: { kicker: 'अगला कदम', airport: 'हवाई अड्डा', terminal: 'टर्मिनल', gate: 'गेट', depart: 'प्रस्थान', boarding: 'बोर्डिंग पास', ticket: 'टिकट', route: 'रास्ता', checkIn: 'चेक-इन', checkOut: 'चेक-आउट', guest: 'नाम', confirm: 'पुष्टि', today: 'आज', tomorrow: 'कल', flightTo: 'उड़ान', flight: 'उड़ान', trainTo: 'ट्रेन', ferryTo: 'फेरी', transferTo: 'ट्रांसफर', car: 'कार' },
  es: { kicker: 'Siguiente paso', airport: 'Aeropuerto', terminal: 'Terminal', gate: 'Puerta', depart: 'Salida', boarding: 'Tarjeta de embarque', ticket: 'Entrada', route: 'Cómo llegar', checkIn: 'Llegada', checkOut: 'Salida del hotel', guest: 'A nombre de', confirm: 'Confirmación', today: 'Hoy', tomorrow: 'Mañana', flightTo: 'vuelo a', flight: 'Vuelo', trainTo: 'tren a', ferryTo: 'ferry a', transferTo: 'traslado a', car: 'Coche' },
  ar: { kicker: 'الخطوة التالية', airport: 'المطار', terminal: 'الصالة', gate: 'البوابة', depart: 'المغادرة', boarding: 'بطاقة الصعود', ticket: 'التذكرة', route: 'الاتجاهات', checkIn: 'تسجيل الوصول', checkOut: 'مغادرة الفندق', guest: 'الاسم', confirm: 'التأكيد', today: 'اليوم', tomorrow: 'غدًا', flightTo: 'رحلة إلى', flight: 'رحلة', trainTo: 'قطار إلى', ferryTo: 'عبارة إلى', transferTo: 'توصيل إلى', car: 'سيارة' },
  bn: { kicker: 'পরবর্তী ধাপ', airport: 'বিমানবন্দর', terminal: 'টার্মিনাল', gate: 'গেট', depart: 'প্রস্থান', boarding: 'বোর্ডিং পাস', ticket: 'টিকিট', route: 'পথ', checkIn: 'চেক-ইন', checkOut: 'চেক-আউট', guest: 'নাম', confirm: 'নিশ্চিতকরণ', today: 'আজ', tomorrow: 'আগামীকাল', flightTo: 'ফ্লাইট', flight: 'ফ্লাইট', trainTo: 'ট্রেন', ferryTo: 'ফেরি', transferTo: 'ট্রান্সফার', car: 'গাড়ি' },
  pt: { kicker: 'Próximo passo', airport: 'Aeroporto', terminal: 'Terminal', gate: 'Porta', depart: 'Partida', boarding: 'Cartão de embarque', ticket: 'Bilhete', route: 'Itinerário', checkIn: 'Check-in', checkOut: 'Check-out', guest: 'Em nome de', confirm: 'Confirmação', today: 'Hoje', tomorrow: 'Amanhã', flightTo: 'voo para', flight: 'Voo', trainTo: 'comboio para', ferryTo: 'ferry para', transferTo: 'transfer para', car: 'Carro' },
  id: { kicker: 'Langkah berikutnya', airport: 'Bandara', terminal: 'Terminal', gate: 'Gerbang', depart: 'Keberangkatan', boarding: 'Kartu naik', ticket: 'Tiket', route: 'Arah', checkIn: 'Check-in', checkOut: 'Check-out', guest: 'Nama', confirm: 'Konfirmasi', today: 'Hari ini', tomorrow: 'Besok', flightTo: 'penerbangan ke', flight: 'Penerbangan', trainTo: 'kereta ke', ferryTo: 'feri ke', transferTo: 'transfer ke', car: 'Mobil' },
  ur: { kicker: 'اگلا قدم', airport: 'ہوائی اڈہ', terminal: 'ٹرمینل', gate: 'گیٹ', depart: 'روانگی', boarding: 'بورڈنگ پاس', ticket: 'ٹکٹ', route: 'راستہ', checkIn: 'چیک ان', checkOut: 'چیک آؤٹ', guest: 'نام', confirm: 'تصدیق', today: 'آج', tomorrow: 'کل', flightTo: 'پرواز', flight: 'پرواز', trainTo: 'ٹرین', ferryTo: 'فیری', transferTo: 'ٹرانسفر', car: 'کار' },
};

// Petit libellé du type de carte (fr / en ; les autres langues reprennent l'anglais)
const KIND_LABEL = {
  fr: { flight: 'Votre vol', 'hotel-in': 'Arrivée à l’hôtel', 'hotel-out': 'Départ de l’hôtel', activity: 'Activité', next: 'À venir' },
  en: { flight: 'Your flight', 'hotel-in': 'Hotel arrival', 'hotel-out': 'Hotel check-out', activity: 'Activity', next: 'Coming up' },
};
const kindLabel = (lang, kind) => (KIND_LABEL[lang] || KIND_LABEL.en)[kind] || '';

const SECRET_KEY = new RegExp([
  String.raw`\bpin\s*[:=#]\s*\d{3,8}\b|\bpin\s+(?:\d{3,4}|\d{6})\b`, String.raw`\bcode\s*[:=]\s*\d{3,8}\b`,
  String.raw`\bPIN\b`, String.raw`\b(?:code|num[ée]ro)\s+(?:pin|secret|confidentiel|personnel)\b`, String.raw`\bpin[\s-]?code\b`,
  String.raw`\bcodes?\s+(?:d['’]\s*)?(?:acc[eè]s|entr[ée]e)\b`, String.raw`\bcodes?\s+(?:de\s+(?:la\s+|l['’]\s*)?|du\s+|d['’]\s*)?(?:porte|portail|immeuble|b[aâ]timent|r[ée]sidence|garage|parking|bo[iî]te(?:\s+[àa]\s+cl[ée]s?)?|cadenas|coffre|clavier|s[ée]curit[ée]|d[ée]verrouillage|v[ée]rification)\b`,
  String.raw`\bdigicode\b`, String.raw`\bbo[iî]te\s+[àa]\s+cl[ée]s?\b`, String.raw`\bmots?\s+de\s+passe\b`,
  String.raw`\b(?:security|access|door|gate|entry|keypad|key\s?box|lock\s?box|building|garage|safe|unlock|verification)\s+codes?\b`,
  String.raw`\bpass\s?(?:word|code)s?\b`, String.raw`\bcvv2?\b|\bcvc\b|\bcryptogramme\b`,
].join('|'), 'i');
const SECRET_PIN_UPPER = /\bPIN\b/;
const hasSecret = (seg) => {
  const m = String(seg ?? '').match(SECRET_KEY);
  if (!m) return false;
  if (/^pin$/i.test(m[0]) && !SECRET_PIN_UPPER.test(seg)) return SECRET_KEY.test(String(seg).replace(/\bpin\b/gi, ''));
  return true;
};
function stripSecrets(text) {
  const t = String(text ?? '');
  if (!t || !hasSecret(t)) return t;
  const segs = t.split(/(\r?\n+|(?<=[.;!?·|•])\s+|,\s+|\s+[·|•–—]\s+)/);
  const out = [];
  let dropNext = false;
  for (let i = 0; i < segs.length; i += 2) {
    const seg = segs[i] ?? '', sep = segs[i + 1] ?? '';
    if (dropNext && /^\s*[\w-]{2,24}\s*[.;,]?\s*$/.test(seg) && /\d/.test(seg)) { dropNext = false; continue; }
    dropNext = false;
    if (hasSecret(seg)) { dropNext = /[:：]\s*$|(?:pin|code|passe|password|digicode)\s*$/i.test(seg.trim()); continue; }
    out.push(seg, sep);
  }
  return out.join('').replace(/\s*([,;·|•])\s*(?=[,;·|•]|$)/g, '').replace(/^[\s,;·|•–—.]+|[\s,;·|•–—]+$/g, '').replace(/[ \t]{2,}/g, ' ').trim();
}

const copy = (lang) => COPY[lang] || COPY.fr;
/** Titre de la carte dans la langue de l'application (« Prochaine étape », « Next up »…). */
export const nowTitle = (lang) => copy(lang).kicker;
/** Petit libellé du repli « voyage en cours / à venir » (home-now.js), sans reprendre le mot du titre. */
export const soonLabel = (lang) => (lang === 'en' ? 'Coming up' : 'À venir');
const token = (v) => {
  const s = String(v ?? '').trim();
  if (!s || /^(undefined|null|—|-)$/i.test(s)) return '';
  return s;
};
const iana = (tz) => (typeof tz === 'string' && /^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){1,2}$/.test(tz) ? tz : '');
const clock = (v) => {
  const m = String(v ?? '').trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  return m ? `${String(+m[1]).padStart(2, '0')}:${m[2]}` : '';
};
const TIME_RE = /(?<!\d)([01]?\d|2[0-3])\s*(?:h\s*([0-5]\d)?(?!\d)|:([0-5]\d))/i;
function timeAfter(text, kw) {
  const m = String(text || '').match(kw);
  if (!m) return '';
  const t = text.slice(m.index, m.index + 100).match(TIME_RE);
  if (!t) return '';
  const hh = +t[1], mi = +(t[2] ?? t[3] ?? 0);
  if (hh > 23 || mi > 59) return '';
  return `${String(hh).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}
const notesOf = (it) => stripSecrets(it?.notes || '');
const checkInClock = (it) => clock(it.checkInTime) || timeAfter(notesOf(it), /check[\s-]?in/i) || timeAfter(notesOf(it), /arriv[ée]e/i);
const checkOutClock = (it) => clock(it.checkOutTime) || timeAfter(notesOf(it), /check[\s-]?out/i) || timeAfter(notesOf(it), /d[ée]part/i);

function wallDate(instant, tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(instant);
    const g = (type) => parts.find((p) => p.type === type)?.value;
    const y = g('year'), m = g('month'), d = g('day');
    return y && m && d ? `${y}-${m}-${d}` : '';
  } catch { return ''; }
}
function formatHm(hhmm, lang) {
  const [hs, ms] = String(hhmm || '').split(':');
  const h = +hs, m = +ms;
  if (!Number.isFinite(h)) return '';
  if ((lang || 'fr') === 'fr') return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
  return `${h}:${String(m || 0).padStart(2, '0')}`;
}
function dayWord(date, now, tz, lang) {
  const L = copy(lang);
  const today = wallDate(now, tz);
  if (date === today) return L.today;
  if (date === addDays(today, 1)) return L.tomorrow;
  try {
    return new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : lang, { day: 'numeric', month: 'short', timeZone: tz || undefined }).format(zoned(date, '12:00', tz));
  } catch { return date; }
}

function airportLabel(place, text) {
  const code = token(place?.code);
  const label = token(place?.label) || token(text);
  let name = '';
  if (label) name = label.split(',')[0].trim().replace(/\s+airports?$/i, '').trim();
  if (code && name) return `${name} (${code})`;
  return name || code;
}
function cityOf(place, text) {
  const label = token(place?.label) || token(text);
  if (!label) return token(place?.code);
  const parts = label.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 3) return parts[parts.length - 2];
  if (parts.length === 2) return parts[1];
  return parts[0].replace(/\s+airports?$/i, '').trim() || token(place?.code);
}
function hotelTz(it) { return iana(it?.place?.tz); }
function eventTz(it) {
  if (it.type === 'flight') return iana(it.place?.tz);
  if (it.type === 'hotel') return hotelTz(it);
  return iana(it.place?.tz);
}
function eventDate(it) { return it.type === 'hotel' ? (it.checkIn || '') : (it.date || ''); }
function eventClock(it) {
  if (it.type === 'hotel') return checkInClock(it);
  if (it.type === 'flight') return clock(it.time);
  return clock(it.time);
}

function gateOf(it) {
  const direct = token(it.gate || it.status?.gate || it.flightStatus?.gate);
  if (direct) return direct.toUpperCase();
  const m = notesOf(it).match(/\b(?:porte|gate)\s*[:.]?\s*([A-Z]{0,2}\d{1,4}[A-Z]?)\b/i);
  return m ? m[1].toUpperCase() : '';
}
function terminalOf(it) {
  const direct = token(it.terminal || it.status?.terminal || it.flightStatus?.terminal);
  if (direct) return direct.toUpperCase();
  const m = notesOf(it).match(/\bterminal\s*[:.]?\s*([A-Z0-9]{1,4})\b/i);
  return m ? m[1].toUpperCase() : '';
}
function addressOf(it) {
  const label = token(it.place?.label) || token(it.placeText);
  if (!label || label === token(it.name)) return '';
  return label;
}
function routeOf(it) {
  const p = it.place;
  const lat = p ? +p.lat : NaN, lon = p ? +p.lon : NaN;
  if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon };
  const query = token(it.placeText) || token(it.place?.label);
  return query ? { query } : null;
}
function phoneOf(it) {
  const notes = notesOf(it);
  const fromNotes = (notes.match(/(?:t[ée]l(?:[ée]phone)?|phone)\s*[:.]?\s*(\+?\d[\d\s().-]{7,}\d)/i) || [])[1] || '';
  const raw = token(it.phone || it.tel) || token(fromNotes);
  if (!raw || hasSecret(raw)) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  const phone = raw.replace(/\s+/g, ' ');
  return { phone, href: `tel:${phone.startsWith('+') ? '+' : ''}${digits}` };
}
function guestOf(it) {
  const notes = notesOf(it);
  const fromNotes = (notes.match(/(?:au nom de|nom du client|guest)\s*[:.]?\s*([^\n,·|]{2,80})/i) || [])[1] || '';
  const s = token(it.guest || it.guestName || it.holder) || token(fromNotes);
  if (!s || hasSecret(s) || /\bcode\b|\d{3,}/i.test(s)) return ''; // un nom ne contient ni « code » ni long nombre
  return s.replace(/[.,;:]+$/, '').trim();
}
function confirmOf(it) {
  const s = token(it.bookedRef);
  return s && !hasSecret(s) ? s : '';
}
const hasKind = (it, kind) => (it.attachments || []).some((a) => a && a.kind === kind);

function phrase(it, lang) {
  const L = copy(lang);
  if (it.type === 'flight') {
    const city = cityOf(it.place2, it.place2Text);
    return city ? `${L.flightTo} ${city}` : L.flight;
  }
  if (it.type === 'transport' && it.mode === 'train') {
    const city = cityOf(it.place2, it.place2Text);
    return city ? `${L.trainTo} ${city}` : (token(it.name) || L.trainTo);
  }
  if (it.type === 'transport' && it.mode !== 'car') {
    const city = cityOf(it.place2, it.place2Text);
    return city ? `${L.ferryTo} ${city}` : (token(it.name) || L.ferryTo);
  }
  if (it.type === 'transfer') {
    const city = cityOf(it.place2, it.place2Text);
    return city ? `${L.transferTo} ${city}` : (token(it.name) || L.transferTo);
  }
  if (it.type === 'transport' && it.mode === 'car') return token(it.name) || L.car;
  return token(it.name);
}
function summaryOf(it, now, lang, { sameDayShort = false } = {}) {
  const date = eventDate(it);
  const time = eventClock(it);
  const tz = eventTz(it);
  const bit = phrase(it, lang);
  const timeLabel = time ? formatHm(time, lang) : '';
  const same = !!(date && wallDate(now, tz) === date);
  if (sameDayShort && same) return [timeLabel, bit].filter(Boolean).join(' · ');
  const when = [date ? dayWord(date, now, tz, lang) : '', timeLabel].filter(Boolean).join(' ');
  return [when, bit].filter(Boolean).join(' · ');
}

function instantOf(it) {
  if (isAlternative(it)) return null;
  if (it.type === 'flight') return it.date && clock(it.time) ? flightDeparture(it) : null;
  if (it.type === 'hotel') {
    if (!it.checkIn) return null;
    const t = checkInClock(it);
    return t ? zoned(it.checkIn, t, hotelTz(it)) : null;
  }
  if ((it.type === 'activity' || it.type === 'transport' || it.type === 'transfer') && it.date && clock(it.time)) {
    return zoned(it.date, clock(it.time), eventTz(it));
  }
  return null;
}
function landingOn(trip, day) {
  let best = null;
  for (const it of trip.items || []) {
    if (it?.type !== 'flight' || isAlternative(it)) continue;
    const arr = flightArrival(it);
    if (!arr?.at || arr.date !== day) continue;
    if (!best || arr.at < best) best = arr.at;
  }
  return best;
}

function pack(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v == null || v === '') continue;
    if (typeof v === 'string') { if (!hasSecret(v)) out[k] = v; }
    else if (Array.isArray(v)) {
      const arr = v
        .map((x) => (typeof x === 'string' ? (hasSecret(x) ? '' : x) : x && typeof x === 'object' ? pack(x) : x))
        .filter((x) => x && (typeof x !== 'object' || Object.keys(x).length));
      if (arr.length) out[k] = arr;
    } else if (typeof v === 'object') {
      const inner = pack(v);
      if (Object.keys(inner).length) out[k] = inner;
    } else out[k] = v;
  }
  return out;
}

function flightCard(trip, it, now, lang) {
  if (it.type !== 'flight') return null;
  const dep = instantOf(it);
  if (!dep) return null;
  const at = dep.getTime();
  const nowMs = now.getTime();
  if (nowMs < at - 4 * H || nowMs > at) return null;
  const L = copy(lang);
  const airport = airportLabel(it.place, it.placeText);
  const terminal = terminalOf(it);
  const gate = gateOf(it);
  const flightNo = token(it.flightNo);
  const timeLabel = formatHm(clock(it.time), lang);
  const lines = [
    airport && `${L.airport} ${airport}`,
    terminal && `${L.terminal} ${terminal}`,
    gate && `${L.gate} ${gate}`,
    timeLabel && `${L.depart} ${timeLabel}`,
  ].filter(Boolean);
  const actions = hasKind(it, 'boarding') ? [{ type: 'boarding', label: L.boarding }] : [];
  return {
    at,
    card: pack({
      kind: 'flight', label: kindLabel(lang, 'flight'), tripId: trip.id, itemId: it.id, kicker: L.kicker,
      heading: flightNo || airport || L.flight, flightNo, timeLabel, airport, terminal, gate,
      boarding: actions.length ? true : undefined, lines, actions, at,
    }),
  };
}

function hotelInCard(trip, it, now, lang) {
  if (it.type !== 'hotel' || !it.checkIn || isAlternative(it)) return null;
  const tz = hotelTz(it);
  if (wallDate(now, tz) !== it.checkIn) return null;
  const cin = checkInClock(it);
  const land = landingOn(trip, it.checkIn);
  const assumed = cin || '15:00'; // heure d'arrivée inconnue : on suppose 15 h pour ouvrir la fenêtre
  let start = zoned(it.checkIn, assumed, tz).getTime() - 3 * H;
  if (land && land.getTime() < start) start = land.getTime();
  const dayStart = zoned(it.checkIn, '00:00', tz).getTime();
  if (start != null && start < dayStart) start = dayStart;
  const end = zoned(it.checkIn, '23:00', tz).getTime();
  const nowMs = now.getTime();
  if (nowMs < start || nowMs > end) return null;
  const L = copy(lang);
  const name = token(it.name);
  const address = addressOf(it);
  const route = routeOf(it);
  const checkInLabel = cin ? formatHm(cin, lang) : '';
  const phone = phoneOf(it);
  const guest = guestOf(it);
  const confirmation = confirmOf(it);
  const lines = [
    address,
    checkInLabel && `${L.checkIn} ${checkInLabel}`,
    guest && `${L.guest} ${guest}`,
    confirmation && `${L.confirm} ${confirmation}`,
  ].filter(Boolean);
  const actions = [
    route && { type: 'route', label: L.route, route },
    phone && { type: 'phone', label: phone.phone, href: phone.href },
  ].filter(Boolean);
  const at = cin ? zoned(it.checkIn, cin, tz).getTime() : (land ? land.getTime() : zoned(it.checkIn, assumed, tz).getTime());
  return {
    at,
    card: pack({
      kind: 'hotel-in', label: kindLabel(lang, 'hotel-in'), tripId: trip.id, itemId: it.id, kicker: L.kicker, heading: name,
      address, route, checkInLabel, phone: phone?.phone, phoneHref: phone?.href, guest, confirmation, lines, actions, at,
    }),
  };
}

function nextHop(trip, hotelItem, now, lang) {
  let best = null;
  for (const it of trip.items || []) {
    if (!it || it.id === hotelItem.id || isAlternative(it)) continue;
    if (it.type !== 'flight' && it.type !== 'hotel') continue;
    const when = it.type === 'flight' ? instantOf(it) : (it.checkIn ? (instantOf(it) || zoned(it.checkIn, '15:00', hotelTz(it))) : null);
    if (!when || when.getTime() < now.getTime()) continue;
    if (!best || when < best.when) best = { it, when };
  }
  if (!best) return '';
  return summaryOf(best.it, now, lang, { sameDayShort: true });
}

function hotelOutCard(trip, it, now, lang) {
  if (it.type !== 'hotel' || !it.checkOut || isAlternative(it)) return null;
  const tz = hotelTz(it);
  if (wallDate(now, tz) !== it.checkOut) return null;
  const cout = checkOutClock(it);
  const start = zoned(it.checkOut, '06:00', tz).getTime();
  const end = zoned(it.checkOut, cout || '12:00', tz).getTime();
  const nowMs = now.getTime();
  if (end < start || nowMs < start || nowMs > end) return null;
  const L = copy(lang);
  const checkoutLabel = cout ? formatHm(cout, lang) : '';
  const nextLabel = nextHop(trip, it, now, lang);
  const lines = [
    checkoutLabel && `${L.checkOut} ${checkoutLabel}`,
    nextLabel,
  ].filter(Boolean);
  return {
    at: end,
    card: pack({
      kind: 'hotel-out', label: kindLabel(lang, 'hotel-out'), tripId: trip.id, itemId: it.id, kicker: L.kicker, heading: token(it.name),
      checkoutLabel, nextLabel, lines, at: end,
    }),
  };
}

// « 2 h », « 1 h 30 », « 45 min » → millisecondes (0 si inconnu)
function durationMs(text) {
  const t = String(text ?? '').toLowerCase();
  const h = t.match(/(\d+)\s*h/), m = t.match(/(\d+)\s*(?:min|mn|m\b)/) || t.match(/h\s*(\d{1,2})\b/);
  const ms = ((h ? +h[1] : 0) * 60 + (m ? +m[1] : 0)) * 60e3;
  return ms > 0 && ms <= 12 * H ? ms : 0;
}

function activityCard(trip, it, now, lang) {
  if (it.type !== 'activity' || isAlternative(it) || !it.date || !clock(it.time)) return null;
  const start = zoned(it.date, clock(it.time), eventTz(it)).getTime();
  const nowMs = now.getTime();
  const endAt = start + (durationMs(it.duration) || H); // en cours : visible jusqu'à la fin (1 h par défaut)
  if (nowMs < start - 2 * H || nowMs > endAt) return null;
  const L = copy(lang);
  const name = token(it.name);
  const timeLabel = formatHm(clock(it.time), lang);
  const address = addressOf(it);
  const route = routeOf(it);
  const ticket = hasKind(it, 'ticket');
  const lines = [timeLabel, address].filter(Boolean);
  const actions = [
    route && { type: 'route', label: L.route, route },
    ticket && { type: 'ticket', label: L.ticket },
  ].filter(Boolean);
  return {
    at: start,
    card: pack({
      kind: 'activity', label: kindLabel(lang, 'activity'), tripId: trip.id, itemId: it.id, kicker: L.kicker, heading: name,
      timeLabel, address, route, ticket: ticket || undefined, lines, actions, at: start,
    }),
  };
}

function eligible(trip, now) {
  if (!trip || trip.archived || trip.preview) return false;
  const nowMs = now.getTime();
  if (trip.start) {
    const startAt = zoned(trip.start, '00:00', '').getTime();
    const endAt = zoned(trip.end || trip.start, '23:59', '').getTime();
    if (nowMs >= startAt && nowMs <= endAt) return true;
    if (startAt > nowMs && startAt - nowMs <= 24 * H) return true;
    return false;
  }
  return (trip.items || []).some((it) => {
    const ev = it && instantOf(it);
    return ev && ev.getTime() >= nowMs && ev.getTime() - nowMs <= 24 * H;
  });
}

function nextCard(trip, it, now, lang) {
  const when = instantOf(it);
  if (!when || when.getTime() <= now.getTime()) return null;
  const summary = summaryOf(it, now, lang);
  if (!summary) return null;
  const L = copy(lang);
  return {
    at: when.getTime(),
    card: pack({
      kind: 'next', label: kindLabel(lang, 'next'), tripId: trip.id, itemId: it.id, kicker: L.kicker, heading: summary, summary, at: when.getTime(),
    }),
  };
}

/**
 * Carte à afficher, ou null. `now` est un Date (ou un instant). `lang` : code déjà géré par l'app (fr par défaut).
 * @returns {object|null}
 */
export function nowCard(trips, now, lang = 'fr') {
  const when = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(+when)) return null;
  const code = COPY[lang] ? lang : 'fr';
  const list = (Array.isArray(trips) ? trips : []).filter((t) => eligible(t, when));
  const windows = [];
  for (const trip of list) {
    for (const it of trip.items || []) {
      if (!it || isAlternative(it)) continue;
      for (const found of [flightCard(trip, it, when, code), activityCard(trip, it, when, code), hotelInCard(trip, it, when, code), hotelOutCard(trip, it, when, code)]) {
        if (found) windows.push(found);
      }
    }
  }
  if (windows.length) {
    // plus proche dans le temps ; à égalité, ce qui arrive passe avant ce qui est déjà commencé
    const gap = (w) => Math.abs(w.at - when.getTime()) + (w.at < when.getTime() ? 60e3 : 0);
    windows.sort((a, b) => gap(a) - gap(b) || a.at - b.at);
    return windows[0].card;
  }
  const upcoming = [];
  for (const trip of list) {
    for (const it of trip.items || []) {
      const n = it && nextCard(trip, it, when, code);
      if (n) upcoming.push(n);
    }
  }
  if (!upcoming.length) return null;
  upcoming.sort((a, b) => a.at - b.at);
  return upcoming[0].card;
}

/** Lien « Itinéraire » : Apple Plans sur iOS, Google Maps sinon. */
export function routeHref(route, platform = 'web') {
  if (!route || typeof route !== 'object') return '';
  const dest = Number.isFinite(+route.lat) && Number.isFinite(+route.lon) && (route.lat !== '' && route.lon !== '')
    ? `${route.lat},${route.lon}`
    : token(route.query || route.address);
  if (!dest) return '';
  const enc = encodeURIComponent(dest);
  if (platform === 'ios') return `https://maps.apple.com/?daddr=${enc}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${enc}&travelmode=driving`;
}
