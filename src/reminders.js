import { saveBlob, isNative } from './native.js';
import { localPermission, requestLocalPermission, showLocalNow } from './localnotif.js';
// Rappels avant un vol (ou une activité à heure fixe), propres à cet appareil.
// - notification système via le service worker quand l'application est ouverte ou en arrière-plan
// - export .ics avec alarme : rappel fiable même application fermée (calendrier du téléphone)
import { flightDeparture, flightArrival, addDays, zoned } from './plan.js';

const KEY = 'voyage.reminders.v1';
export const LEADS = [
  { v: 30, label: '30 min avant' },
  { v: 60, label: '1 h avant' },
  { v: 120, label: '2 h avant' },
  { v: 180, label: '3 h avant' },
  { v: 1440, label: 'La veille (24 h)' },
];
export const leadLabel = (v) => LEADS.find((l) => l.v === v)?.label || `${v} min avant`;
export const leadShort = (v) => (v >= 1440 ? '24 h' : v >= 60 ? `${v / 60} h` : `${v} min`);

const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
let changed = null;
export const onRemindersChange = (fn) => { changed = fn; };
const save = (r) => { localStorage.setItem(KEY, JSON.stringify(r)); changed?.(); };

export const getReminder = (itemId) => load()[itemId] || null;

/* ---------------- Seules les étapes « réservées » donnent des rappels ---------------- */
// Vol, hôtel, activité, transport : un rappel (notification locale, Web Push, récap de la veille, alarme .ics)
// n'existe que si l'étape est cochée « Réservé » (it.booked). Décocher annule ce qui était programmé, cocher le programme :
// le réglage choisi par l'utilisateur (cloche) est conservé, il redevient actif dès que l'étape est réservée.
// Les alertes de modification d'un voyage partagé ne passent pas par ici et ne changent pas.
export const isBooked = (it) => !!it?.booked;
/** Étapes avec un rappel réglé mais pas encore réservées : rappel en attente (non programmé). */
export function waitingReminders(trips) {
  const out = [];
  for (const [itemId, rem] of Object.entries(load())) {
    const trip = (trips || []).find((t) => t.id === rem.tripId);
    if (!trip || trip.archived) continue;
    const it = trip.items?.find((i) => i.id === itemId);
    if (it && !isBooked(it) && startsAt(it)) out.push({ itemId, tripId: trip.id, item: it, lead: rem.lead });
  }
  return out;
}

/* ------------------------------ Préférences ------------------------------ */
const PREFS = 'voyage.notif.v1';
const DEFAULT_PREFS = { recap: true, changes: true, flightAlerts: true, defaultLead: 180 };
export function getPrefs() {
  try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS)) }; } catch { return { ...DEFAULT_PREFS }; }
}
export function setPrefs(p) { localStorage.setItem(PREFS, JSON.stringify({ ...getPrefs(), ...p })); changed?.(); }

/* --------------------------- Récap de la veille --------------------------- */
// La veille du départ (et de chaque autre jour avec un vol), à 19 h : le programme du lendemain.
const RECAP_FIRED = 'voyage.recap.v1';
const recapFired = () => { try { return JSON.parse(localStorage.getItem(RECAP_FIRED)) || {}; } catch { return {}; } };
const markRecap = (id, key) => { const r = recapFired(); r[id] = key; for (const k of Object.keys(r)) if (k.split('|')[2] < addDays(new Date().toISOString().slice(0, 10), -3)) delete r[k]; localStorage.setItem(RECAP_FIRED, JSON.stringify(r)); };
const RECAP_HOUR = '19:00';
const hasPass = (it) => (it.attachments || []).some((a) => a.kind === 'boarding' || a.kind === 'ticket');
const ap = (p, t) => p?.code || (p?.label || t || '').split(',')[0];
export function recapEntries(trips, now = Date.now()) {
  if (!getPrefs().recap) return [];
  const out = [];
  for (const trip of trips) {
    // récap : uniquement les étapes réservées (un vol ou un hôtel non réservé n'y figure pas)
    const t = { ...trip, items: (trip.items || []).filter(isBooked) };
    if (t.archived || !t.start || !t.items.length) continue;
    const days = new Set([t.start, ...t.items.filter((i) => i.type === 'flight' && i.date).map((i) => i.date)]);
    for (const day of days) {
      const at = zoned(addDays(day, -1), RECAP_HOUR, '').getTime();
      const flights = t.items.filter((i) => i.type === 'flight' && i.date === day).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
      const firstDep = flights.map(flightDeparture).find(Boolean);
      const until = Math.min(zoned(day, '10:00', '').getTime(), firstDep ? firstDep.getTime() : Infinity);
      if (until <= now || at > now + 400 * 864e5) continue;
      if (day !== t.start && !flights.length) continue;
      const hotels = t.items.filter((i) => i.type === 'hotel' && i.checkIn === day);
      const acts = t.items.filter((i) => i.type === 'activity' && i.date === day);
      const lines = [
        ...flights.map((f) => `✈️ ${f.flightNo || 'Vol'}${f.time ? ` à ${f.time}` : ''}${f.place || f.placeText ? ` · ${ap(f.place, f.placeText)} → ${ap(f.place2, f.place2Text)}` : ''}`),
        ...hotels.map((h) => `🏨 ${h.name} (arrivée)`),
        acts.length ? `📍 ${acts.length} activité${acts.length > 1 ? 's' : ''}${acts[0].time ? `, dès ${acts.filter((a) => a.time).sort((a, b) => a.time.localeCompare(b.time))[0].time}` : ''}` : '',
      ].filter(Boolean);
      if (flights.length) lines.push(flights.every(hasPass) ? '✓ Carte d’embarquement prête, même hors-ligne' : '⚠ Pensez à ajouter votre carte d’embarquement');
      if (!lines.length) continue;
      const id = `recap|${t.id}|${day}`;
      const key = `${day}@${RECAP_HOUR}`;
      if (recapFired()[id] === key) continue;
      const city = (p) => (p?.label || '').split(',')[1]?.trim() || p?.code || '';
      const dest = (t.destination?.label || '').split(',')[0] || city(flights[0]?.place2);
      out.push({
        id, at, until, key, kind: 'recap',
        title: day === t.start ? `🧳 Demain : ${dest ? `départ pour ${dest}` : `départ · ${t.name}`}`
          : `✈️ Demain : ${flights[0].flightNo ? `vol ${flights[0].flightNo}` : 'vol'}${city(flights[0].place2) ? ` pour ${city(flights[0].place2)}` : ''}`,
        body: lines.slice(0, 4).join('\n'),
        url: flights[0] ? `./#/voyage/${t.id}/element/${flights[0].id}` : `./#/voyage/${t.id}`,
        tag: `voyage-recap-${t.id}-${day}`, hasPass: false, booked: true,
      });
    }
  }
  return out;
}
export function setReminder(tripId, itemId, lead) {
  const r = load();
  if (!lead) delete r[itemId];
  else r[itemId] = { tripId, lead, fired: r[itemId]?.lead === lead ? r[itemId].fired : '' };
  save(r);
}
// Voyage renuméroté (publication sur le serveur) : les rappels suivent le nouvel identifiant
export function moveReminders(fromTripId, toTripId) {
  if (!fromTripId || !toTripId || fromTripId === toTripId) return;
  const r = load();
  let n = 0;
  for (const v of Object.values(r)) if (v?.tripId === fromTripId) { v.tripId = toTripId; n++; }
  if (n) save(r);
}
export function dropReminders(pred) {
  const r = load();
  for (const [k, v] of Object.entries(r)) if (pred(k, v)) delete r[k];
  save(r);
}

// App native : notifications locales du système (localnotif.js) à la place de l'API web Notification
export const notifSupported = () => isNative || 'Notification' in window;
export const permission = () => (isNative ? localPermission() : notifSupported() ? Notification.permission : 'unsupported');
export async function askPermission() {
  if (isNative) return requestLocalPermission();
  if (!notifSupported()) return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  try { return await Notification.requestPermission(); } catch { return Notification.permission; }
}
// iOS : les notifications web n'existent que pour l'app installée sur l'écran d'accueil
export const needsInstallForNotif = () => !isNative &&
  /iPhone|iPad|iPod/.test(navigator.userAgent) && !window.matchMedia('(display-mode: standalone)').matches && !navigator.standalone;

export const startsAt = (it) => flightDeparture(it);
const hm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export function inText(ms) {
  const min = Math.max(1, Math.round(ms / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  if (h >= 20) return h < 36 ? 'demain' : `${Math.round(h / 24)} jours`;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}

export function notifContent(trip, it, now = Date.now()) {
  const dep = startsAt(it);
  const flight = it.type === 'flight';
  const route = flight ? [airportName(it.place, it.placeText), airportName(it.place2, it.place2Text)].filter(Boolean).join(' → ') : (it.place?.label || it.placeText || '').split(',')[0];
  const hasPass = (it.attachments || []).some((a) => a.kind === 'boarding' || a.kind === 'ticket');
  const label = flight ? `Vol ${it.flightNo || ''}`.trim() : it.name;
  return {
    title: `${flight ? '✈️ ' : '⏰ '}${label} · ${dep - now > 20 * 3600e3 ? 'demain' : 'dans ' + inText(dep - now)}`,
    body: [route, `Départ à ${flight ? it.time : hm(dep)}`].filter(Boolean).join(' · ') + (hasPass ? '\nTouchez pour afficher la carte d’embarquement (disponible hors-ligne).' : ''),
    url: `./#/voyage/${trip.id}/${hasPass ? 'embarquement' : 'element'}/${it.id}`,
    hasPass,
    tag: `voyage-${it.id}`,
  };
}
const shortName = (s) => s.replace(/^A[ée]roport (international )?(de |d['’]|du )?/i, '').replace(/\s+(International\s+)?(Airport|Airfield)$/i, '').trim();
const airportName = (p, txt) => (p ? `${shortName(p.label.split(',')[0])}${p.code ? ` (${p.code})` : ''}` : txt || '');

export async function showNotification(c) {
  if (isNative) return showLocalNow(c);
  const opts = {
    body: c.body, tag: c.tag, renotify: true, requireInteraction: true,
    icon: './icons/icon-192.png', badge: './icons/icon-192.png',
    data: { url: c.url }, vibrate: [120, 60, 120],
    actions: c.hasPass ? [{ action: 'open', title: 'Carte d’embarquement' }] : [],
  };
  const reg = await navigator.serviceWorker?.getRegistration?.().catch(() => null);
  if (reg?.showNotification) { await reg.showNotification(c.title, opts); return 'sw'; }
  const n = new Notification(c.title, { ...opts, actions: undefined });
  n.onclick = () => { window.focus(); location.href = c.url; n.close(); };
  return 'page';
}

// Rappels à venir de cet appareil, avec heure absolue (fuseau de l'appareil) et contenu prêt à afficher :
// envoyés au serveur pour la notification push (application fermée).
export function upcomingReminders(trips, now = Date.now()) {
  const out = [];
  for (const [itemId, rem] of Object.entries(load())) {
    const trip = trips.find((t) => t.id === rem.tripId);
    if (trip?.archived) continue;
    const it = trip?.items.find((i) => i.id === itemId);
    if (!isBooked(it)) continue; // pas réservé : pas de rappel (réglage gardé, actif dès la réservation)
    const dep = it && startsAt(it);
    if (!dep || dep.getTime() <= now) continue;
    const key = `${it.date}T${it.time}/${rem.lead}`;
    if (rem.fired === key) continue;
    const at = dep.getTime() - rem.lead * 60000;
    const c = notifContent(trip, it, Math.max(at, now));
    out.push({ id: itemId, at, until: dep.getTime(), key, title: c.title, body: c.body, url: c.url, tag: c.tag, hasPass: c.hasPass, booked: true });
  }
  out.push(...recapEntries(trips, now));
  return out.sort((a, b) => a.at - b.at);
}
// Notification déjà affichée par le push (service worker) : ne pas la refaire ici
export function markFired(itemId, key) {
  if (itemId.startsWith('recap|')) return markRecap(itemId, key);
  const r = load();
  if (r[itemId] && r[itemId].fired !== key) { r[itemId].fired = key; save(r); }
}
const META = 'voyage-meta-v1';
async function firedByPush(itemId, key) {
  try { const hit = await (await caches.open(META)).match(`./__fired/${encodeURIComponent(itemId)}`); return hit ? (await hit.text()) === key : false; } catch { return false; }
}
// délai de grâce quand le serveur doit envoyer ce rappel en push (évite un doublon)
let pushedKeys = () => [];
export const setPushedKeys = (fn) => { pushedKeys = fn; };

// Vérifie les rappels à déclencher. getTrips() renvoie les voyages de l'appareil.
export async function checkReminders(getTrips, now = Date.now()) {
  if (isNative) {
    // app native : le système déclenche les rappels programmés (localnotif.js) ; ici, seulement le ménage
    const r = load();
    let dirty = false;
    for (const [itemId, rem] of Object.entries(r)) {
      if (!getTrips().find((t) => t.id === rem.tripId)?.items.some((i) => i.id === itemId)) { delete r[itemId]; dirty = true; }
    }
    if (dirty) save(r);
    return [];
  }
  if (permission() !== 'granted') return [];
  const r = load();
  const fired = [];
  let dirty = false;
  for (const [itemId, rem] of Object.entries(r)) {
    const trip = getTrips().find((t) => t.id === rem.tripId);
    const it = trip?.items.find((i) => i.id === itemId);
    if (!it) { delete r[itemId]; dirty = true; continue; }
    if (!isBooked(it)) continue; // en attente de réservation : rien à afficher
    const dep = startsAt(it);
    if (!dep) continue;
    const key = `${it.date}T${it.time}/${rem.lead}`;
    if (rem.fired === key) continue;
    const t = dep.getTime();
    const at = t - rem.lead * 60000;
    if (now >= at && now < t) {
      if (await firedByPush(itemId, key)) { rem.fired = key; dirty = true; continue; }
      if (now < at + 120000 && pushedKeys().includes(`${itemId}@${at}`)) continue; // le push arrive
      rem.fired = key; dirty = true;
      save(r); // avant l'affichage : jamais deux fois, même avec plusieurs onglets
      try { await showNotification(notifContent(trip, it, now)); fired.push(itemId); } catch { /* */ }
    }
  }
  if (dirty) save(r);
  // récaps de la veille
  for (const e of recapEntries(getTrips(), now)) {
    if (now < e.at || now >= e.until) continue;
    if (await firedByPush(e.id, e.key)) { markRecap(e.id, e.key); continue; }
    if (now < e.at + 120000 && pushedKeys().includes(`${e.id}@${e.at}`)) continue;
    markRecap(e.id, e.key);
    try { await showNotification({ ...e, actions: [] }); fired.push(e.id); } catch { /* */ }
  }
  return fired;
}

let timer = null;
export function startReminderLoop(getTrips) {
  const tick = () => checkReminders(getTrips).catch(() => {});
  clearInterval(timer);
  timer = setInterval(tick, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tick(); });
  tick();
  return tick;
}

/* ------------------------------ Calendrier .ics ------------------------------ */
const icsEsc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (c) => '\\' + c);
const icsDate = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}00`;
const icsUtc = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
// RFC 5545 : lignes de 75 octets max, sans couper un caractère UTF-8
const enc = new TextEncoder();
function fold(line) {
  const out = []; let cur = '', bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > 74) { out.push(cur); cur = ' '; bytes = 1; }
    cur += ch; bytes += n;
  }
  out.push(cur);
  return out.join('\r\n');
}

export function buildIcs(trip, items, leadFor = () => 180) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Voyage//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsEsc(trip.name)}`];
  for (const it of items) {
    const dep = startsAt(it);
    if (!dep) continue;
    let end = new Date(dep.getTime() + (it.type === 'flight' ? 2 : 1) * 3600e3);
    const arr = it.type === 'flight' ? flightArrival(it) : null;
    if (arr && arr.at > dep) end = arr.at;
    // vol avec fuseaux connus : heures UTC exactes ; sinon heure « flottante » (affichée telle quelle)
    const utc = it.type === 'flight' && !!it.place?.tz;
    const fmt = utc ? icsUtc : icsDate;
    const flight = it.type === 'flight';
    const title = flight ? `✈ Vol ${it.flightNo || ''} ${[it.place?.code, it.place2?.code].filter(Boolean).join(' → ')}`.replace(/\s+/g, ' ').trim() : it.name;
    const desc = [flight ? `${airportName(it.place, it.placeText)} → ${airportName(it.place2, it.place2Text)}` : '', it.notes, `Voyage : ${trip.name}`].filter(Boolean).join('\n');
    const lead = isBooked(it) ? leadFor(it) : 0; // l'événement est exporté, l'alarme seulement si réservé
    lines.push('BEGIN:VEVENT', `UID:${it.id}@voyage`, `DTSTAMP:${stamp}`,
      `DTSTART:${fmt(dep)}`, `DTEND:${fmt(utc && !arr?.exact && arr ? new Date(dep.getTime() + 2 * 3600e3) : end)}`,
      `SUMMARY:${icsEsc(title)}`, `DESCRIPTION:${icsEsc(desc)}`);
    if (it.place) lines.push(`LOCATION:${icsEsc(it.place.label)}`, `GEO:${it.place.lat.toFixed(6)};${it.place.lon.toFixed(6)}`);
    if (lead) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(title)}`, `TRIGGER:-PT${lead}M`, 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

export function downloadIcs(name, text) {
  const blob = new Blob([text], { type: 'text/calendar;charset=utf-8' });
  return saveBlob(blob, `${name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-') || 'voyage'}.ics`);
}
