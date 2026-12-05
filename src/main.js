import { isNative, platform, API_BASE, showNativeLogin, goLogin, initNativeShell, hideSplash, saveBlob, hapticsEnabled, setHapticsEnabled, haptic, onShareLink, onAuthLink } from './native.js'; // en premier : installe le relais API natif
import { isAccountsMode, showAccountLogin, handleAuthLink, acceptPendingInvite, switchedUser, accountSectionHtml, wireAccountSection, openMembersSheet, updateAccountName, forgetGoogleSession } from './accounts.js';
import 'leaflet/dist/leaflet.css';
import './style.css';
import './mobile.css';
import L from 'leaflet';
import Sortable from 'sortablejs';
import { loadTrips, saveTrips, uid, normalizeTrip, snapshotTrip, listSnapshots, getSnapshot, requestPersistent, storageEstimate, getMeta, setMeta, clearAllLocal } from './store.js';
import { exportVoyageFile, downloadBlob } from './backup.js';
import { estimateTiles, prefetchTiles, cachedTileCount } from './tiles.js';
import { reversePlace, searchPlaces, geocodePlace } from './geocode.js';
import { attachAutocomplete } from './autocomplete.js';
import { findPhoto } from './photos.js';
import { MODES, getRoute, cachedRoute, upgradeRoute, pendingRoutes, setGoogleProvider, disableGoogleRouting, fmtDistance, fmtDuration, gmapsUrl } from './routing.js';
import { attachBaseLayers, loadGoogle, onGoogleDead } from './gmaps.js';
import { enableCompactAttribution } from './map-attribution.js';
import { pinIcon, pinKind, spiderOffsets, clusterMarkerOptions, CLUSTER_PX, CLUSTER_MAXZOOM } from './map-pin.js';
import { syncMapboxTheme, refreshMapboxOverlays } from './mapbox.js';
import { paintPath, hookRouteStyleZoom } from './route-style.js';
import { createSync, serverAvailable, createRemote, fetchRemote, deleteRemote, listRemote, lastTripUsage, upsertRemote, newTripId, isServerTripId, resetServerAvailable, pullMissing } from './sync.js';
import { applyOps, LIMITS } from '../shared/ops.js';
import { icon } from './icons.js';
import { esc, safeUrl, isDesktop, toast, openSheet, confirmDialog, vibrate } from './ui.js';
import {
  tripDays, dayPlan, unplanned, numbering, nights, iso, addDays, parse,
  fmtDayLong, fmtChip, fmtShort, fmtRange, fmtPrice, fmtJour, fmtDayDM, fmtWeekday, splitRoute, isNoCar, flightDeparture, arrivesNextDay, flightArrival, fmtFlightTime,
  inboundLink, dayEndpoint, isFerry, isTrain, isCar, isTransfer, isJump, jumpKind, baseItem, carReturnPlace, nodeKey,
  tripPartsUI, itemPartId, partItems, partPrice, partDays, dayParts, dayPlanForPart, inboundLinkForPart, inferPart,
  planNightChange, nightBorrowSide,
} from './plan.js';
import { localToday } from './calendar.js';
import { dateFieldHtml, bindDateField } from './datepicker.js';
import { computeBadges, newlyUnlocked } from './badges.js';
import { buildProfile, personalize, questionnaireDefaults, profileForAI, isRestaurant, INTEREST_LABELS, hasProfile } from './preferences.js';
import { parseShareCode, formatShareCode, typingShareCode, shareLink, codeFromLocation, shareErrorMessage, previewCounts } from './sharecode.js';
import { fetchActivitySuggestions, suggestionToPreset, suggestionKey, ideasDestination } from './suggestions.js';
import { showWelcome, openNewTripChoice, openAIPlanner, isOnboarded, markOnboarded, AI_DISABLED_MSG, AI_OFFLINE_MSG } from './onboarding.js';
import { initLang, showLanguageSelector, languageLabel, getLang } from './i18n.js';
import { LEGAL_TITLE, legalBodyHtml } from '../shared/legal.js';
import {
  newFileId, prepareFile, saveLocal, getLocal, enqueueUpload, flushUploads, setUploadGate, onUploadsChange, pendingUploads,
  prefetchTrip, gcLocal, offlineSet, fmtSize,
} from './files.js';
import { openViewer, viewerOpen, KIND_LABELS } from './viewer.js';
import { openImportBooking } from './importbooking.js';
import { bookingToItem, bookingDays, isDuplicate } from './bookingconvert.js';
import { initShareTarget } from './sharetarget.js';
import {
  LEADS, leadShort, getReminder, setReminder, dropReminders, moveReminders, permission, askPermission, needsInstallForNotif,
  notifSupported, notifContent, showNotification, startReminderLoop, buildIcs, downloadIcs, inText, onRemindersChange, markFired,
  getPrefs, setPrefs, upcomingReminders, isBooked as isBookedItem, waitingReminders,
} from './reminders.js';
import { syncPush, schedulePushSync, pushCovers, pushSupported, pushState } from './push.js';
import { syncLocalNotifications, initLocalNotifications, localCovers, exactAlarmState, openExactAlarmSettings, refreshLocalPermission, clearLocalNotifications } from './localnotif.js';
import { startAutoTracking, statusSlot, openFlightTrackingSettings, getStoredStatus } from './flightTracking.js';
import { mountAppNav, bindLargeTitle, animateScreen, navDirection, mapCompact } from './appnav.js';
import { pickNow, nowLabel } from './home-now.js';
import { THEMES, THEME_KEY, readTheme, isDarkTheme } from './theme.js';
import { nowCard, routeHref, NOW_REFRESH_MS, nowTitle, soonLabel } from './now-card.js';

// Après une mise à jour du serveur, un onglet resté ouvert peut demander un ancien morceau JS (supprimé) :
// on recharge une fois pour récupérer la nouvelle version au lieu de rester sur un écran blanc.
window.addEventListener('vite:preloadError', (ev) => {
  try {
    const last = +sessionStorage.getItem('voyage.reloadedAt') || 0;
    if (Date.now() - last < 60000) return; // déjà rechargé il y a moins d'une minute : pas de boucle
    sessionStorage.setItem('voyage.reloadedAt', String(Date.now()));
    ev.preventDefault();
    location.reload();
  } catch { /* */ }
});

const app = document.getElementById('app');
let trips = []; // rempli au démarrage depuis IndexedDB
let authState = { configured: false, authenticated: false, tripOnly: null };
const accountSync = () => !!(authState.authenticated && !authState.tripOnly);
let tripUsage = null; // décompte des voyages générés par IA : { limit, used, remaining }
function noteUsage(u) {
  if (!u || typeof u.used !== 'number') return;
  tripUsage = { limit: u.limit || null, used: u.used, remaining: u.limit ? Math.max(0, u.limit - u.used) : null };
}
function aiLimitMessage(limit) {
  const n = limit || tripUsage?.limit;
  if (!n) return 'Limite de voyages générés par IA atteinte. Supprimez-en un pour en créer un autre.';
  const voy = n > 1 ? `${n} voyages générés` : `${n} voyage généré`;
  return `Limite atteinte : ${voy} par IA par compte. Supprimez-en un pour en créer un autre.`;
}
function localAiCount() {
  return trips.filter((t) => t.ai && t.role !== 'viewer' && t.role !== 'editor').length;
}
function aiSlotsUsed() {
  return Math.max(tripUsage?.used || 0, localAiCount());
}
function blockIfAiLimit() {
  if (!tripUsage?.limit || aiSlotsUsed() < tripUsage.limit) return false;
  toast(aiLimitMessage(), { type: 'error', duration: 5200 });
  return true;
}
function aiUsageLabel() {
  if (!tripUsage?.limit) return '';
  return `Voyages générés par IA : ${aiSlotsUsed()} sur ${tripUsage.limit}`;
}
async function refreshUsage() {
  if (!accountSync()) return;
  try { await listRemote(); noteUsage(lastTripUsage()); } catch { /* hors-ligne */ }
}
let migrateOnce = null; // Promise de migration locale → serveur
const state = {
  tripId: null, day: 'all', tab: 'list', pane: 'plan', mapPart: 'all', picking: false, dragging: false, renderQueued: false, focusDay: null,
  mode: (() => {
    let m = localStorage.getItem('voyage.mode');
    if (m === 'bike' || m === 'velo' || m === 'bicycling') { m = 'driving'; localStorage.setItem('voyage.mode', m); }
    return MODES[m] ? m : 'driving';
  })(),
  sync: 'idle', lastSyncAt: +localStorage.getItem('voyage.lastSync') || 0, insecure: location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1',
};
let map = null, markerLayer = null, routeLayer = null, pickLayer = null, markers = {}, sortables = [];
let lastFitKey = '';

const findTrip = (id) => trips.find((t) => t.id === id);
const getTrip = () => findTrip(state.tripId);
// Couleurs des jours (pastilles, épingles, tracés) : teintes assorties au thème pastel, texte blanc dessus ≥ 4,5:1
const DAY_COLORS = ['#c0426d', '#0a6fa8', '#7e57a8', '#0f7a6e', '#b4540b', '#5a67c9', '#a23b8f', '#4a7d2e'];
const today = () => iso(new Date());

/** Jour affiché sur la carte : filtre chip, ou dernier jour déplié en vue « Tout le voyage ». */
function effectiveMapDay() {
  if (state.day !== 'all') return state.day;
  return state.focusDay || null;
}
function applyMapFocus(day, { fit = true } = {}) {
  const next = day || null;
  if (state.focusDay === next && !fit) {
    renderMapFocusBadge();
    return;
  }
  state.focusDay = next;
  const trip = getTrip();
  if (!trip || !map) { renderMapFocusBadge(); return; }
  lastFitKey = ''; // forcer fitBounds
  updateMap(trip, tripDays(trip));
  renderMapFocusBadge();
}
function clearMapFocus() {
  if (!state.focusDay) return;
  applyMapFocus(null);
}

function effectiveMapPart(trip) {
  const parts = tripPartsUI(trip);
  if (!parts.length) return 'all';
  if (state.mapPart !== 'all' && parts.some((p) => p.id === state.mapPart)) return state.mapPart;
  return 'all';
}
function setMapPart(id) {
  const next = id || 'all';
  if (state.mapPart === next) return;
  state.mapPart = next;
  if (state.day === 'all') state.focusDay = null;
  lastFitKey = '';
  const trip = getTrip();
  if (trip && map) updateMap(trip, tripDays(trip));
  renderMapPartsControl();
}

const modeIcon = (m, size = 16) => icon({ driving: 'car', foot: 'walk' }[m] || 'car', size);

// App native : (re)programme les rappels dans le système à chaque changement (édition, temps réel, suppression)
let localTimer = null;
function scheduleLocalSync(delay = 800) {
  if (!isNative) return;
  clearTimeout(localTimer);
  localTimer = setTimeout(() => syncLocalNotifications(upcomingReminders(trips), { onDelivered: markFired }), delay);
}
const syncLocalNow = () => (isNative ? syncLocalNotifications(upcomingReminders(trips), { onDelivered: markFired }) : Promise.resolve(null));

function persist() {
  // un aperçu (liste seule, corps pas encore là) ne doit pas remplacer le voyage complet en cache
  const saved = trips.filter((t) => !t.preview);
  // snapshot des voyages partagés (copie de secours si le serveur perd les données)
  for (const t of saved) if (t.shared) snapshotTrip(t, 'save').catch(() => {});
  saveTrips(saved).then((ok) => { if (!ok) toast('Stockage du navigateur plein : exportez vos voyages', { type: 'error' }); });
  schedulePushSync(() => trips);
  scheduleLocalSync();
  startAutoTracking(trips);
  setMeta('lastSave', Date.now());
}

/* =============================== Thème ================================ */
let settingsFromHome = false; // ouvert depuis l'accueil : « Retour » = retour arrière (pas de doublon dans l'historique)
let legalFrom = ''; // page des textes ouverte depuis Paramètres : « Retour » = retour arrière
let theme = readTheme(); // clair par défaut ; « auto » et « sombre » seulement si l'utilisateur les a choisis
const darkMq = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const dark = isDarkTheme(theme, darkMq.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0f1630' : '#f4f8ff');
  syncMapboxTheme(dark);
  if (map && routeLayer) drawRoutes();
}
darkMq.addEventListener?.('change', applyTheme);
applyTheme();
initLang();

/* ========================= Synchronisation ============================ */
const sync = createSync({
  getTrip: findTrip,
  replace: (id, t) => {
    const i = trips.findIndex((x) => x.id === id);
    if (i < 0) trips.push({ ...t, shared: true });
    else trips[i] = t;
    persist();
    if (!t.pending?.length && pendingUploads().some((u) => u.tripId === id)) flushUploads();
  },
  sharedIds: () => trips.filter((t) => t.shared && t.pending?.length).map((t) => t.id),
  pendingCreateIds: () => trips.filter((t) => t.needsUpload).map((t) => t.id),
  remapId: (from, to) => {
    const i = trips.findIndex((x) => x.id === from);
    if (i < 0) return;
    const t = { ...trips[i], id: to };
    trips[i] = t;
    moveReminders(from, to);
    // fichiers locaux : les ids de pièces jointes restent ; enqueue sous le nouvel id voyage
    const files = (t.items || []).flatMap((it) => (it.attachments || []).map((a) => a.id));
    files.forEach((f) => enqueueUpload(to, f));
    if (state.tripId === from) {
      state.tripId = to;
      history.replaceState(null, '', `#/voyage/${to}`);
    }
    persist();
  },
  onUploaded: (id) => {
    const t = findTrip(id);
    if (!t) return;
    const files = (t.items || []).flatMap((it) => (it.attachments || []).map((a) => a.id));
    files.forEach((f) => enqueueUpload(id, f));
    if (files.length) flushUploads();
  },
  onUsage: noteUsage,
  onStatus: (s) => {
    state.sync = s;
    if (s === 'live' || s === 'polling') { state.lastSyncAt = Date.now(); localStorage.setItem('voyage.lastSync', String(state.lastSyncAt)); }
    if (s === 'missing') offerRestoreFromLocal(state.tripId);
    renderSyncStatus();
  },
  onRemoteChange: (id) => {
    if (state.tripId === id) { queueRender(); prefetchDocs(findTrip(id)); }
    else if (!state.tripId) renderHome();
  },
  onDeleted: (id) => {
    const t = findTrip(id);
    if (!t) return;
    forgetTrip(id);
    if (state.tripId === id) location.hash = '#/';
    else if (!state.tripId) renderHome();
    toast(`« ${t.name} » a été supprimé sur un autre appareil`, { type: 'error', duration: 5000 });
  },
  onListTrip: (s) => {
    const local = findTrip(s.id);
    if (!local) return;
    if (local.preview) { loadTripBody(s.id); return; }
    if (s.role && local.role !== s.role) { local.role = s.role; persist(); }
    if ((s.updatedAt || 0) > (local.updatedAt || 0) && (s.version || 0) > (local.version || 0)) {
      fetchRemote(s.id).then((remote) => {
        const i = trips.findIndex((x) => x.id === s.id);
        if (i < 0) return;
        trips[i] = { ...trips[i], ...remote, shared: true, pending: trips[i].pending || [] };
        persist();
        if (!state.tripId) renderHome();
        else if (state.tripId === s.id) queueRender();
      }).catch(() => {});
    } else if (!state.tripId && local.name !== s.name) {
      local.name = s.name; local.cover = s.cover ?? local.cover; local.start = s.start; local.end = s.end;
      persist(); renderHome();
    }
  },
  onListDeleted: (id) => {
    if (!findTrip(id)) return;
    const name = findTrip(id)?.name;
    forgetTrip(id);
    if (state.tripId === id) location.hash = '#/';
    else if (!state.tripId) renderHome();
    if (name) toast(`« ${name} » a été supprimé sur un autre appareil`, { type: 'error', duration: 5000 });
  },
});

// Retire un voyage de l'appareil (et le ménage associé : rappels, fichiers locaux)
function forgetTrip(id) {
  trips = trips.filter((x) => x.id !== id);
  persist();
  dropReminders((_, r) => r.tripId === id);
  setTimeout(() => gcLocal(trips).catch(() => {}), 61000);
}

function queueRender() {
  if (state.dragging) { state.renderQueued = true; return; }
  if (getTrip()) updateTrip();
}

// Applique des opérations sur un voyage (local tout de suite, serveur si partagé)
function mutate(id, ops) {
  const t = findTrip(id);
  if (!t || !ops.length) return;
  applyOps(t, ops);
  t.updatedAt = Date.now();
  persist();
  if (t.shared) sync.push(id, ops);
  if (state.tripId === id) queueRender();
}


let listedWait = Promise.resolve();
/** Résolu dès que la liste des voyages est connue (les corps arrivent ensuite). */
function accountTripsListed() { return listedWait; }

function previewFromSummary(s) {
  return {
    id: s.id, name: s.name || 'Voyage', destination: s.destination || null,
    start: s.start || '', end: s.end || '', cover: s.cover || '', archived: !!s.archived,
    createdAt: s.createdAt || 0, updatedAt: s.updatedAt || 0, version: s.version || 0,
    role: s.role, shared: true, pending: [], items: [], counts: s.counts || null, preview: true,
  };
}

const bodyInflight = new Map();
/** Corps complet d'un voyage encore en aperçu. Les appels simultanés partagent la même requête. */
function loadTripBody(id) {
  const cur = findTrip(id);
  if (cur && !cur.preview) return Promise.resolve(cur);
  if (bodyInflight.has(id)) return bodyInflight.get(id);
  const p = fetchRemote(id).then((remote) => {
    const i = trips.findIndex((x) => x.id === id);
    if (i < 0) return null;
    const prev = trips[i];
    trips[i] = { ...remote, shared: true, pending: prev.pending || [], needsUpload: false, ...(prev.role ? { role: prev.role } : {}) };
    persist();
    if (state.tripId === id) queueRender();
    else if (!state.tripId && (!location.hash || location.hash === '#/' || location.hash === '#/voyages' || location.hash === '#/archives')) renderHome();
    return trips[i];
  }).catch(() => null).finally(() => bodyInflight.delete(id));
  bodyInflight.set(id, p);
  return p;
}

/** Migre les voyages locaux vers le serveur (idempotent) et tire la liste distante. */
async function syncAccountTrips() {
  if (!accountSync()) { sync.unwatchList(); return; }
  if (migrateOnce) return migrateOnce;
  let markListed = () => {};
  listedWait = new Promise((resolve) => { markListed = resolve; });
  const doneListed = () => { const done = markListed; markListed = () => {}; done(); };
  migrateOnce = (async () => {
    try {
    let remoteSummaries = [];
    try { remoteSummaries = await listRemote(); noteUsage(lastTripUsage()); } catch (e) {
      if (e.status === 401) return;
      // hors-ligne : on réessaiera via flush
      for (const t of trips) {
        if (!t.shared) { t.needsUpload = true; t.shared = true; }
      }
      persist();
      sync.flush();
      return;
    }
    const remoteIds = new Set(remoteSummaries.map((s) => s.id));
    // Aperçu tout de suite (nom, dates, compteurs) : le corps complet arrive en parallèle, sans bloquer l'accueil
    for (const s of remoteSummaries) {
      const local = findTrip(s.id);
      if (local) {
        local.shared = true; local.needsUpload = false;
        if (s.role) local.role = s.role;
        continue;
      }
      trips.push(previewFromSummary(s));
    }
    doneListed();
    await pullMissing(remoteSummaries.filter((s) => findTrip(s.id)?.preview), {
      fetchOne: (id) => loadTripBody(id),
    });
    // Uploader les voyages locaux absents du serveur
    let uploaded = 0;
    for (const t of [...trips]) {
      if (t.preview) continue;
      if (remoteIds.has(t.id)) {
        t.shared = true; t.needsUpload = false;
        const sum = remoteSummaries.find((s) => s.id === t.id);
        if (sum?.role) t.role = sum.role;
        continue;
      }
      if (t.shared && isServerTripId(t.id) && remoteIds.has(t.id)) continue;
      try {
        const payload = { ...t };
        delete payload.pending; delete payload.needsUpload; delete payload.shared;
        if (!isServerTripId(payload.id)) payload.id = newTripId();
        const { trip: remote, existed } = await upsertRemote(payload);
        if (remote.id !== t.id) {
          const i = trips.findIndex((x) => x.id === t.id);
          if (i >= 0) {
            const files = (t.items || []).flatMap((it) => (it.attachments || []).map((a) => a.id));
            trips[i] = { ...t, ...remote, id: remote.id, shared: true, pending: [], needsUpload: false };
            delete trips[i].aiTicket;
            moveReminders(t.id, remote.id);
            files.forEach((f) => enqueueUpload(remote.id, f));
          }
        } else {
          const i = trips.findIndex((x) => x.id === t.id);
          if (i >= 0) {
            trips[i] = { ...trips[i], ...remote, shared: true, pending: trips[i].pending || [], needsUpload: false };
            delete trips[i].aiTicket;
          }
          const files = (remote.items || []).flatMap((it) => (it.attachments || []).map((a) => a.id));
          files.forEach((f) => enqueueUpload(remote.id, f));
        }
        if (!existed) uploaded++;
        remoteIds.add(remote.id);
      } catch {
        t.needsUpload = true; t.shared = true;
      }
    }
    persist();
    flushUploads();
    sync.watchList();
    if (uploaded) toast(`${uploaded} voyage${uploaded > 1 ? 's' : ''} synchronisé${uploaded > 1 ? 's' : ''} sur tous vos appareils`);
    if (!state.tripId && (!location.hash || location.hash === '#/' || location.hash === '#/voyages' || location.hash === '#/archives')) renderHome();
    } finally { doneListed(); }
  })().finally(() => { /* garder migrateOnce résolue pour idempotence session */ });
  return migrateOnce;
}

async function publishTrip(t) {
  if (!accountSync()) return t;
  try {
    const payload = { ...t };
    delete payload.pending; delete payload.needsUpload; delete payload.shared;
    if (!isServerTripId(payload.id)) payload.id = newTripId();
    const { trip: remote } = await upsertRemote(payload);
    const i = trips.findIndex((x) => x.id === t.id);
    if (remote.id !== t.id && i >= 0) {
      moveReminders(t.id, remote.id);
      trips[i] = { ...t, ...remote, id: remote.id, shared: true, pending: [], needsUpload: false };
      // voyage affiché : suivre le nouvel identifiant (sinon menu et ajouts visent un voyage introuvable)
      if (state.tripId === t.id) { state.tripId = remote.id; location.replace(location.hash.replace(t.id, remote.id)); }
    } else if (i >= 0) {
      trips[i] = { ...trips[i], ...remote, shared: true, pending: [], needsUpload: false };
    }
    const saved = findTrip(remote.id);
    if (saved) delete saved.aiTicket;
    persist();
    refreshUsage();
    return saved || remote;
  } catch {
    t.shared = true; t.needsUpload = true; persist(); sync.flush();
    return t;
  }
}

/* ===================== Barre d'onglets (application mobile) ===================== */
let appNav = null;
function setupAppNav() {
  if (appNav) return;
  document.body.classList.add('has-appnav');
  appNav = mountAppNav({
    getContext: () => {
      const t = state.tripId ? getTrip() : null;
      const soon = upcomingReminders(trips).filter((r) => r.at - Date.now() < 7 * 864e5).length;
      return { canCreate: !authState.tripOnly, canEditTrip: !!t && t.role !== 'viewer', badges: { reminders: soon } };
    },
    onCreate: (mode) => {
      haptic(8);
      if (mode === 'item') { app.querySelector('#addItem')?.click(); return; }
      openNewTripChoice({ onManual: () => openTripForm(), onAI: openAI });
    },
    onReselect: () => { window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); app.querySelector('#list')?.scrollTo?.({ top: 0 }); },
  });
  let lastHash = location.hash || '#/';
  // après route() (écouteur enregistré plus tard) : sens de la transition et onglet actif
  window.addEventListener('hashchange', () => {
    const next = location.hash || '#/';
    animateScreen(app, navDirection(lastHash, next));
    lastHash = next;
    appNav.update();
  });
}

/* =============================== Routage ============================== */
function mentionsSection() {
  const m = /^#\/mentions(?:\/(conditions|confidentialite))?$/.exec(location.hash);
  return m ? (m[1] || '') : null;
}
window.addEventListener('hashchange', route);
function route() {
  if (location.hash === '#/connexion') { state.tripId = null; sync.unwatch(); destroyMap(); return renderConnexion(); }
  if (location.hash === '#/parametres') { state.tripId = null; sync.unwatch(); destroyMap(); return renderSettings(); }
  if (location.hash === '#/profil') { state.tripId = null; sync.unwatch(); destroyMap(); return renderProfile(); }
  if (location.hash === '#/badges') { state.tripId = null; sync.unwatch(); destroyMap(); return renderBadges(); }
  if (location.hash === '#/rappels') { state.tripId = null; sync.unwatch(); destroyMap(); return renderReminders(); }
  if (location.hash === '#/voyages') { state.tripId = null; sync.unwatch(); destroyMap(); return renderHome(); }
  const legalSection = mentionsSection();
  if (legalSection !== null) { state.tripId = null; sync.unwatch(); destroyMap(); return renderLegal(legalSection); }
  if (location.hash === '#/archives') { state.tripId = null; sync.unwatch(); destroyMap(); return renderHome(); }
  const m = location.hash.match(/^#\/voyage\/([A-Za-z0-9_-]+)(?:\/(embarquement|element)\/([A-Za-z0-9_-]+))?$/);
  if (m && findTrip(m[1])?.preview) {
    const id = m[1];
    app.innerHTML = `<main class="home" style="padding:48px;text-align:center"><span class="spinner big"></span><p class="muted">Chargement du voyage…</p></main>`;
    loadTripBody(id).then((full) => {
      if (!location.hash.startsWith(`#/voyage/${id}`)) return;
      if (full && !full.preview) route();
      else { toast('Voyage inaccessible pour le moment', { type: 'error' }); location.hash = '#/'; }
    });
    return;
  }
  if (m && findTrip(m[1])) {
    const opened = state.tripId !== m[1];
    if (opened) {
      Object.assign(state, { tripId: m[1], day: 'all', tab: 'list', picking: false });
      lastFitKey = '';
    }
    renderTrip();
    if (opened || m[2]) {
      if (getTrip().shared) sync.watch(state.tripId); else sync.unwatch();
      prefetchDocs(getTrip());
    }
    if (m[2]) {
      // lien profond (notification) : ouvre la carte d'embarquement ou l'élément, puis URL propre
      history.replaceState(null, '', `#/voyage/${m[1]}`);
      const it = getTrip().items.find((i) => i.id === m[3]);
      if (!it) toast('Cet élément n’existe plus');
      else if (m[2] === 'embarquement' && it.attachments?.length) setTimeout(() => openDocs(it.id), 120);
      else setTimeout(() => revealItem(it.id), 150);
    }
  } else {
    if (location.hash && location.hash !== '#/') history.replaceState(null, '', location.pathname);
    state.tripId = null;
    sync.unwatch();
    destroyMap();
    renderHome();
  }
}

/* ================================ Accueil ============================== */
// Couvertures sans photo : paires pastel des palettes Sunrise et Cloud Line (le texte dessus reste foncé, voir .cover.pastel)
const GRADIENTS = [
  ['#FEE2CE', '#FCA3A4'], ['#B7E3FB', '#B7CAFA'], ['#FDD2C7', '#E78DA5'], ['#ABE0FD', '#E4C3EA'],
  ['#FEE2CE', '#E78DA5'], ['#B7CAFA', '#E4C3EA'], ['#FDD2C7', '#E4C3EA'], ['#B7E3FB', '#FCA3A4'],
];
const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);
const gradientFor = (s) => { const [a, b] = GRADIENTS[Math.abs(hash(s)) % GRADIENTS.length]; return `linear-gradient(135deg, ${a}, ${b})`; };
const coverStyle = (t) => (t.cover
  ? `background-image: linear-gradient(180deg, rgba(0,0,0,.05) 30%, rgba(0,0,0,.65)), url('${esc(t.cover)}')`
  : `background-image: ${gradientFor(t.name + (t.destination?.label || ''))}`);

function countdown(t) {
  if (!t.start) return '';
  const d = Math.round((parse(t.start) - parse(today())) / 864e5);
  const end = t.end || t.start;
  if (d > 1) return `Dans ${d} jours`;
  if (d === 1) return 'Demain';
  if (d === 0) return 'Aujourd’hui';
  if (end >= today()) return 'En cours';
  return 'Terminé';
}

function sortForHome(list) {
  return [...list].sort((a, b) => {
    const pa = (a.end || a.start || '9999') < today() ? 1 : 0, pb = (b.end || b.start || '9999') < today() ? 1 : 0;
    return pa - pb || (a.start || '9999').localeCompare(b.start || '9999');
  });
}

/** Range ou ressort un voyage. Rien n’est supprimé. Un lecteur ne peut pas le faire. */
async function setArchived(t, archived) {
  if (!t || t.role === 'viewer' || !!t.archived === !!archived) return;
  if (archived) {
    const shared = !!(t.shared || accountSync());
    const ok = await confirmDialog({
      title: 'Archiver ce voyage ?',
      text: `« ${t.name} » quitte l’accueil et rejoint les archives. Rien n’est supprimé.${shared ? ' C’est la même chose sur tous les appareils connectés à ce voyage.' : ''}`,
      ok: 'Archiver',
    });
    if (!ok || !findTrip(t.id)) return;
  }
  mutate(t.id, [{ op: 'meta', fields: { archived: !!archived } }]);
  if (!state.tripId) renderHome();
  toast(archived ? 'Voyage archivé' : 'Voyage de retour sur l’accueil');
}

function renderHome() {
  const legalSection = mentionsSection();
  if (legalSection !== null) return renderLegal(legalSection);
  if (location.hash === '#/badges') return renderBadges();
  if (location.hash === '#/parametres') return renderSettings(); // rafraîchissements (sync…) pendant les paramètres
  if (location.hash === '#/profil') return renderProfile();
  settingsFromHome = false;
  legalFrom = '';
  const archivedView = location.hash === '#/archives';
  app.dataset.view = 'home';
  document.body.dataset.view = 'home';
  destroySortables();
  const active = sortForHome(trips.filter((t) => !t.archived));
  const archived = [...trips.filter((t) => t.archived)].sort((a, b) => (b.end || b.start || '').localeCompare(a.end || a.start || ''));
  const welcome = `
        <div class="empty">
          <div class="empty-art">${emptyArt()}</div>
          <h2>Votre prochaine aventure commence ici</h2>
          <p>Créez un voyage, ajoutez vos hôtels et vos activités : la carte et l’itinéraire se construisent tout seuls.</p>
          <div class="empty-actions">
            <button class="btn" id="emptyNew">${icon('plus', 18)} Créer un voyage</button>
          </div>
          <div class="empty-actions" style="margin-top:6px">
            <button class="text-btn" id="joinBtn" style="margin-top:6px">${icon('link', 16)} Rejoindre avec un code</button>
          </div>
        </div>`;
  const quiet = `
        <div class="empty">
          <h2>Aucun voyage en cours</h2>
          <p>Les voyages déjà faits sont dans l’onglet Voyages, sous Archivés. Vous pouvez en créer un nouveau quand vous voulez.</p>
          <div class="empty-actions">
            <button class="btn" id="emptyNew">${icon('plus', 18)} Créer un voyage</button>
          </div>
        </div>`;
  const homeView = archivedView ? 'archives' : location.hash === '#/voyages' ? 'voyages' : 'home';
  tripBackHash = homeView === 'home' ? '#/' : homeView === 'voyages' ? '#/voyages' : '#/archives';
  const dateLine = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  const nowHtml = homeView === 'home' ? nowSlotHtml() : '';
  const promptHtml = homeView === 'home' ? reviewPromptHtml() : '';
  const tripsSeg = homeView === 'home' ? '' : `<div class="seg trips-seg" role="tablist" aria-label="Voyages">
        <a role="tab" href="#/voyages" class="${homeView === 'voyages' ? 'active' : ''}" aria-selected="${homeView === 'voyages'}">En cours <em>${active.length}</em></a>
        <a role="tab" href="#/archives" class="${homeView === 'archives' ? 'active' : ''}" aria-selected="${homeView === 'archives'}">Archivés <em>${archived.length}</em></a>
      </div>`;
  let homeBody;
  if (homeView === 'home') homeBody = active.length ? `<h2 class="section-title">Mes voyages</h2>${nowHtml}${promptHtml}<div class="trip-list">${active.map(tripRow).join('')}</div>` : (archived.length ? promptHtml + quiet : welcome);
  else if (homeView === 'voyages') homeBody = active.length ? `<div class="trip-grid">${active.map(tripCard).join('')}</div>` : (archived.length ? quiet : welcome);
  else homeBody = archived.length ? `<div class="trip-grid">${archived.map(tripCard).join('')}</div>` : `<div class="empty"><h2>Aucun voyage archivé</h2><p>Quand un voyage est terminé, archivez-le depuis son menu « ⋯ ». Il apparaîtra ici.</p></div>`;
  app.innerHTML = `
    <header class="topbar home-top large-title lt-${homeView}" id="homeTop">
      <div class="lt-compact">${homeView === 'home' ? `<span class="lt-plane">${icon('send', 16)}</span>Voyage` : homeView === 'archives' ? 'Voyages archivés' : 'Voyages'}</div>
    </header>
    <section class="home-hero hero-${homeView}">
      ${homeView === 'home'
        ? `<div class="hero-brand"><span class="hero-plane">${icon('send', 34)}</span><h1>Voyage</h1></div><p class="eyebrow">${dateLine}</p>`
        : `<h1 class="lt-title">Voyages</h1>${tripsSeg}`}
    </section>
    <main class="home ${homeView}-view">
      ${homeBody}
      ${(homeView === 'archives' ? archived.length : active.length || archived.length) ? `<div class="home-links"><button class="text-btn" id="joinBtn">${icon('link', 16)} Rejoindre avec un code</button></div>` : ''}
    </main>
    ${authState.tripOnly ? '' : `<button class="fab" id="newTrip">${icon('plus', 22)}<span>Créer un voyage</span></button>`}`;
  unbindLargeTitle?.();
  unbindLargeTitle = bindLargeTitle(app.querySelector('#homeTop'));
  bindNowSlot();
  app.querySelectorAll('.trip-card, .trip-row').forEach((el) => {
    const open = () => (location.hash = `#/voyage/${el.dataset.id}`);
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-del]')) { e.stopPropagation(); const t = findTrip(el.dataset.id); if (t) deleteTripFlow(t); return; }
      if (e.target.closest('[data-more]')) { e.stopPropagation(); const t = findTrip(el.dataset.id); if (t) openTripActions(t); return; }
      const arch = e.target.closest('[data-archive]');
      if (arch) { e.stopPropagation(); const t = findTrip(el.dataset.id); if (t) setArchived(t, arch.dataset.archive === '1'); return; }
      open();
    });
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === el) open(); });
  });
  const askCreate = () => openNewTripChoice({ onManual: () => openTripForm(), onAI: openAI });
  app.querySelector('#newTrip')?.addEventListener('click', askCreate);
  app.querySelector('#emptyNew')?.addEventListener('click', askCreate);
  app.querySelector('#joinBtn')?.addEventListener('click', () => openJoinSheet());
  checkNewBadges();
  // couvertures manquantes (best effort)
  trips.forEach((t) => { if (!t.preview) ensureCover(t); });
}

let unbindLargeTitle = null; // grand titre (accueil, onglets) : écouteur de défilement du dernier écran
let tripBackHash = '#/'; // « ‹ Retour » du détail d'un voyage : Accueil ou Voyages selon l'écran d'origine

// Accueil : ligne compacte d'un voyage (vignette, nom, dates, compte à rebours, options, chevron)
function tripRow(t) {
  const cd = countdown(t);
  const past = cd === 'Terminé' || !!t.archived;
  const initial = esc((t.destination?.label || t.name).trim().charAt(0).toUpperCase());
  const dest = t.destination ? t.destination.label.split(',')[0] : '';
  return `
    <article class="trip-row ${past ? 'past' : ''} ${cd === 'En cours' ? 'is-live' : ''}" data-id="${t.id}" tabindex="0" role="link" aria-label="${esc(t.name)}">
      <div class="tr-thumb${t.cover ? '' : ' pastel'}" style="${coverStyle(t)}">${t.cover ? '' : `<span>${initial}</span>`}</div>
      <div class="tr-text">
        <h3>${esc(t.name)}</h3>
        <p>${esc([t.start ? fmtRange(t.start, t.end) : 'Dates à définir', dest].filter(Boolean).join(' · '))}</p>
        ${cd ? `<span class="tr-badge ${cd === 'En cours' ? 'live' : past ? 'past' : ''}">${esc(cd)}</span>` : ''}
      </div>
      ${t.preview ? '' : `<button type="button" class="icon-btn tr-more" data-more="${t.id}" aria-label="Options pour « ${esc(t.name)} »">${icon('more', 20)}</button>`}
      <span class="tr-chev" aria-hidden="true">${icon('chevron', 18)}</span>
    </article>`;
}

// ===================== Carte « Prochaine étape » de l'accueil =====================
// Une seule carte (.now-card). Règles : nowCard() (src/now-card.js : heure + étapes, jamais de GPS) ;
// à défaut pickNow() (voyage en cours / prochain départ, src/home-now.js) ; à défaut rien.
// Rafraîchie toutes les 5 min et au retour au premier plan, sur place (sans refaire l'accueil ni rejouer l'animation).
function tripsForNow() {
  return trips.map((t) => ({
    ...t,
    items: (t.items || []).map((it) => {
      if (it.type !== 'flight') return it;
      const snap = getStoredStatus(it.id);
      if (!snap) return it;
      return { ...it, gate: it.gate || snap.gate || '', terminal: it.terminal || snap.terminal || '' };
    }),
  }));
}
function nowModel() {
  const card = nowCard(tripsForNow(), new Date(), getLang());
  if (card) return { card };
  const n = pickNow(trips.filter((t) => !t.archived), today());
  return n ? { fallback: n } : null;
}
const nowSignature = (m) => (!m ? '' : m.card ? JSON.stringify(m.card) : `fb|${m.fallback.kind}|${m.fallback.trip.id}|${nowLabel(m.fallback)}`);
let nowSig = '';
const nowIcon = { flight: 'plane', 'hotel-in': 'bed', 'hotel-out': 'bed', activity: 'ticket', next: 'clock' };

function nowInnerHtml(m, quiet) {
  if (!m) return '';
  return m.card ? nowCardHtml(m.card, quiet) : nowFallbackHtml(m.fallback, quiet);
}
function nowSlotHtml() {
  const m = nowModel();
  nowSig = nowSignature(m);
  return `<div id="nowSlot">${nowInnerHtml(m, false)}</div>`;
}
function refreshNowCard() {
  const slot = document.getElementById('nowSlot');
  if (!slot || app.dataset.view !== 'home') return;
  const m = nowModel();
  const sig = nowSignature(m);
  if (sig === nowSig) return;
  nowSig = sig;
  slot.innerHTML = nowInnerHtml(m, true); // `quiet` : pas d'animation d'entrée
}
function bindNowSlot() {
  const slot = document.getElementById('nowSlot');
  if (!slot) return;
  slot.addEventListener('click', (e) => {
    const card = e.target.closest('.now-card');
    if (!card || e.target.closest('a')) return; // « Itinéraire » / téléphone : lien natif
    const { trip, item } = card.dataset;
    const act = e.target.closest('[data-now]')?.dataset.now;
    if (act === 'add' && trip && item) { location.hash = `#/voyage/${trip}`; setTimeout(() => pickPass(item), 200); return; }
    if ((act === 'boarding' || act === 'ticket') && trip && item) { location.hash = `#/voyage/${trip}/embarquement/${item}`; return; }
    if (trip && item) location.hash = `#/voyage/${trip}/element/${item}`;
    else if (trip) location.hash = `#/voyage/${trip}`;
  });
  slot.addEventListener('keydown', (e) => {
    const card = e.target.closest?.('.now-card');
    if ((e.key === 'Enter' || e.key === ' ') && card && e.target === card) { e.preventDefault(); card.click(); }
  });
}

// Carte issue de nowCard() : vol (avec le tracé), arrivée / départ d'hôtel, activité, prochaine étape
function nowCardHtml(card, quiet) {
  const trip = trips.find((t) => t.id === card.tripId);
  const it = trip?.items?.find((i) => i.id === card.itemId);
  const showRoute = card.kind === 'flight' && it && (it.place?.code || it.place2?.code);
  const code = (p, txt) => esc(p?.code || airportShort(p, txt) || '?');
  const sub = [card.label, card.kind === 'flight' && card.flightNo].filter(Boolean).join(' · ');
  const lines = (card.lines || []).filter((l) => !(showRoute && card.airport && l.endsWith(card.airport)));
  const mapsPlatform = platform === 'ios' || /iPhone|iPad/.test(navigator.userAgent) ? 'ios' : platform;
  const actions = (card.actions || []).map((a) => {
    if (a.type === 'route' && a.route) {
      const href = routeHref(a.route, mapsPlatform);
      return href ? `<a class="nf-pass now-act" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${icon('nav', 16)} ${esc(a.label)}</a>` : '';
    }
    if (a.type === 'phone' && /^tel:\+?\d{8,15}$/.test(a.href || '')) {
      return `<a class="nf-pass now-act" href="${esc(a.href)}">${icon('phone', 16)} ${esc(a.label)}</a>`;
    }
    if (a.type === 'boarding' || a.type === 'ticket') {
      return `<button type="button" class="nf-pass" data-now="${a.type}">${icon(a.type === 'ticket' ? 'ticket' : 'qr', 18)} ${esc(a.label)}</button>`;
    }
    return '';
  });
  if (card.kind === 'flight' && !card.boarding) actions.push(`<button type="button" class="nf-pass add" data-now="add">${icon('plus', 16)} Ajouter la carte</button>`);
  return `<section class="now-card next-flight is-${esc(card.kind || 'next')}${quiet ? ' no-rise' : ''}" role="link" tabindex="0" data-trip="${esc(card.tripId || '')}" data-item="${esc(card.itemId || '')}" aria-label="${esc(card.kicker || nowTitle(getLang()))} : ${esc(card.heading || card.summary || '')}">
      <h2 class="now-head">${esc(card.kicker || nowTitle(getLang()))}</h2>
      ${sub ? `<p class="now-sub">${esc(sub)}</p>` : ''}
      ${showRoute ? `<div class="nf-route">
        <div><strong class="${it.place?.code ? '' : 'long'}">${code(it.place, it.placeText)}</strong><small>${esc(it.place?.code ? airportCity(it.place) : '')}</small></div>
        <span class="nf-line" aria-hidden="true"><i></i>${icon('plane', 18)}<i></i></span>
        <div class="to"><strong class="${it.place2?.code ? '' : 'long'}">${code(it.place2, it.place2Text)}</strong><small>${esc(it.place2?.code ? airportCity(it.place2) : '')}</small></div>
      </div>` : `<h3 class="now-title">${esc(card.heading || card.summary || '')}</h3>`}
      ${lines.length ? `<ul class="now-lines">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
      ${actions.length ? `<div class="now-actions">${actions.join('')}</div>` : ''}
    </section>`;
}

// Repli (pickNow) : voyage en cours « Jour n sur N » ou prochain départ
function nowFallbackHtml(n, quiet) {
  const t = n.trip;
  const dest = t.destination ? t.destination.label.split(',')[0] : '';
  return `
    <section class="now-card next-flight ${n.kind}${quiet ? ' no-rise' : ''}" role="link" tabindex="0" data-trip="${esc(t.id)}" aria-label="${esc(t.name)} : ${esc(nowLabel(n))}">
      <h2 class="now-head">${esc(nowTitle(getLang()))}</h2>
      <p class="now-sub">${n.kind === 'live' ? 'En cours' : esc(soonLabel(getLang()))} · <span class="nf-when"><b>${esc(nowLabel(n))}</b></span></p>
      <h3 class="now-title">${esc(t.name)}</h3>
      <div class="nf-foot">
        <div class="nf-sub"><span>${esc([t.start ? fmtRange(t.start, t.end) : '', dest].filter(Boolean).join(' · '))}</span></div>
        <span class="nf-pass now-go">Ouvrir ${icon('chevron', 16)}</span>
      </div>
    </section>`;
}

// Options d'un voyage depuis l'accueil (feuille du bas) : ouvrir, archiver / désarchiver, supprimer
function openTripActions(t) {
  const canWrite = t.role !== 'viewer' && !t.preview;
  const { el, close } = openSheet(t.name, `<div class="action-list" role="menu">
      <button type="button" role="menuitem" data-ta="open">${icon('chevron', 18)} Ouvrir le voyage</button>
      ${canWrite ? `<button type="button" role="menuitem" data-ta="archive">${icon('archive', 18)} ${t.archived ? 'Remettre sur l’accueil' : 'Archiver'}</button>` : ''}
      ${t.preview ? '' : `<button type="button" role="menuitem" class="danger" data-ta="delete">${icon('trash', 18)} Supprimer</button>`}
    </div>`);
  el.addEventListener('click', (e) => {
    const act = e.target.closest('[data-ta]')?.dataset.ta;
    if (!act) return;
    close();
    if (act === 'open') location.hash = `#/voyage/${t.id}`;
    if (act === 'archive') setArchived(t, !t.archived);
    if (act === 'delete') deleteTripFlow(t);
  });
}


function cardCounts(t) {
  const items = Array.isArray(t.items) ? t.items : [];
  if (items.length || !t.counts) {
    const h = items.filter((i) => i.type === 'hotel').length;
    const fl = items.filter((i) => i.type === 'flight').length;
    const trn = items.filter((i) => i.type === 'transport' && i.mode === 'train').length;
    return { h, fl, trn, a: items.length - h - fl - trn };
  }
  const c = t.counts;
  return { h: c.hotels || 0, fl: c.flights || 0, trn: c.trains || 0, a: c.activities || 0 };
}
function tripCard(t) {
  const { h, fl, trn, a } = cardCounts(t);
  const cd = countdown(t);
  const past = cd === 'Terminé' || !!t.archived;
  const canWrite = t.role !== 'viewer' && !t.preview;
  const archBtn = canWrite && (t.archived || tripEnded(t))
    ? `<button class="card-arch" data-archive="${t.archived ? '0' : '1'}" title="${t.archived ? 'Remettre sur l’accueil' : 'Archiver ce voyage'}" aria-label="${t.archived ? 'Désarchiver' : 'Archiver'} « ${esc(t.name)} »">${icon('archive', 16)}</button>`
    : '';
  return `
    <article class="trip-card ${past ? 'past' : ''} ${cd === 'En cours' ? 'is-live' : ''}" data-id="${t.id}" tabindex="0" role="link" aria-label="${esc(t.name)}">
      <div class="cover${t.cover ? '' : ' pastel'}" style="${coverStyle(t)}">
        ${!t.cover ? `<span class="cover-initial">${esc((t.destination?.label || t.name).trim().charAt(0).toUpperCase())}</span>` : ''}
        <div class="cover-badges">
          ${t.archived ? `<span class="pill">Archivé</span>` : (cd ? `<span class="pill ${cd === 'En cours' ? 'live' : ''}">${esc(cd)}</span>` : '')}
          ${t.shared ? `<span class="pill">${icon('cloudCheck', 13)} Sync</span>` : ''}
        </div>
        ${archBtn}
        ${t.preview ? '' : `<button class="card-del" data-del="${t.id}" title="Supprimer ce voyage" aria-label="Supprimer « ${esc(t.name)} »">${icon('trash', 16)}</button>`}
        <div class="cover-text">
          <h3>${esc(t.name)}</h3>
          <p>${esc(fmtRange(t.start, t.end))}</p>
        </div>
      </div>
      <div class="trip-card-foot">
        <span>${icon('pin', 15)} ${esc(t.destination ? t.destination.label.split(',')[0] : 'Destination à définir')}</span>
        <span class="counts">${icon('bed', 15)} ${h} <span class="sep"></span> ${icon('ticket', 15)} ${a}${fl ? ` <span class="sep"></span> ${icon('plane', 15)} ${fl}` : ''}${trn ? ` <span class="sep"></span> ${icon('train', 15)} ${trn}` : ''}</span>
      </div>
    </article>`;
}

const emptyArt = () => `<svg viewBox="0 0 220 150" width="220" height="150" aria-hidden="true">
  <defs><linearGradient id="g1" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#B7CAFA"/><stop offset="1" stop-color="#FCA3A4"/></linearGradient></defs>
  <rect x="20" y="22" width="180" height="110" rx="18" fill="url(#g1)" opacity=".16"/>
  <path d="M40 112 C70 60, 110 120, 140 70 S 190 50, 186 44" fill="none" stroke="url(#g1)" stroke-width="4" stroke-dasharray="2 9" stroke-linecap="round"/>
  <g transform="translate(36 86)"><path d="M10 0a10 10 0 0 1 10 10c0 7-10 18-10 18S0 17 0 10A10 10 0 0 1 10 0z" fill="#8b5cf6"/><circle cx="10" cy="10" r="4" fill="#fff"/></g>
  <g transform="translate(128 44)"><path d="M10 0a10 10 0 0 1 10 10c0 7-10 18-10 18S0 17 0 10A10 10 0 0 1 10 0z" fill="#f97316"/><circle cx="10" cy="10" r="4" fill="#fff"/></g>
  <g transform="translate(176 18)"><path d="M10 0a10 10 0 0 1 10 10c0 7-10 18-10 18S0 17 0 10A10 10 0 0 1 10 0z" fill="#0ea5e9"/><circle cx="10" cy="10" r="4" fill="#fff"/></g>
</svg>`;

// Ajoute des photos aux lieux connus de Wikipédia (voyage d'exemple)
async function enrichPhotos(id) {
  for (const it of [...(findTrip(id)?.items || [])]) {
    if (it.photo || !it.place?.wiki) continue;
    const url = await findPhoto(it.place.wiki);
    if (url && findTrip(id)) mutate(id, [{ op: 'patchItem', id: it.id, fields: { photo: url } }]);
  }
}

async function ensureCover(t) {
  if (t.cover || !t.destination || t._coverTried) return;
  t._coverTried = true;
  if (!t.destination.wiki) return; // pas de recherche approximative pour une destination
  const url = await findPhoto({ ...t.destination.wiki });
  if (url && findTrip(t.id) && !findTrip(t.id).cover) {
    mutate(t.id, [{ op: 'meta', fields: { cover: url } }]);
    if (!state.tripId) renderHome();
  }
}

/* ============================ Vue d'un voyage ========================== */
function renderTrip() {
  const trip = getTrip();
  if (app.dataset.view !== `trip:${trip.id}`) {
    destroyMap();
    destroySortables();
    app.dataset.view = `trip:${trip.id}`;
    document.body.dataset.view = 'trip';
    app.innerHTML = `
      <div class="trip-layout" id="layout">
        <header class="topbar trip-top">
          <button class="back-btn" id="back" aria-label="Retour : ${tripBackHash === '#/' ? 'Accueil' : 'Voyages'}">${icon('chevronLeft', 26)}<span>${tripBackHash === '#/' ? 'Accueil' : 'Voyages'}</span></button>
          <div class="title" id="tripTitle"></div>
          <div class="menu-wrap">
            <button class="icon-btn" id="menuBtn" aria-label="Plus d’options" aria-haspopup="menu">${icon('more')}</button>
            <div class="menu" id="menu" role="menu" hidden>
              <button data-act="edit" role="menuitem">${icon('edit', 18)} Modifier le voyage</button>
              <button data-act="import" role="menuitem">${icon('mail', 18)} Importer une réservation</button>
              <button data-act="share" role="menuitem">${icon('share', 18)} Partager</button>
              ${isAccountsMode(authState) ? `<button data-act="members" role="menuitem">${icon('users', 18)} Participants</button>` : ''}
              <button data-act="budget" role="menuitem">${icon('pie', 18)} Budget</button>
              <button data-act="notifs" role="menuitem">${icon('bell', 18)} Notifications</button>
              <button data-act="ics" role="menuitem">${icon('calendarPlus', 18)} Ajouter à mon calendrier</button>
              <button data-act="backup" role="menuitem">${icon('download', 18)} Sauvegarder sur le téléphone</button>
              <button data-act="offline" role="menuitem">${icon('map', 18)} Rendre disponible hors-ligne</button>
              <button data-act="restore" role="menuitem">${icon('clock', 18)} Restaurer une version</button>
              <button data-act="export" role="menuitem">${icon('download', 18)} Exporter (JSON)</button>
              <button data-act="archive" role="menuitem" id="archiveBtn">${icon('archive', 18)} <span id="archiveLabel">Archiver</span></button>
              <hr>
              <button data-act="delete" class="danger" role="menuitem">${icon('trash', 18)} <span id="delLabel"></span></button>
              <button data-act="destroy" class="danger" role="menuitem" id="destroyBtn" hidden>${icon('trash', 18)} Supprimer pour tout le monde</button>
            </div>
          </div>
        </header>
        <div class="offline-banner" id="offline" hidden>${icon('offline', 16)} Hors-ligne — vos modifications sont gardées et seront synchronisées.</div>
        <div class="offline-banner archive-banner" id="archiveBanner" hidden></div>
        ${state.insecure ? `<div class="offline-banner insecure" id="insecure">${icon('bellOff', 16)} Connexion HTTP : notifications et installation hors-ligne limitées sur téléphone. <a href="#/connexion">Activer HTTPS</a></div>` : ''}
        <nav class="day-chips" id="chips" aria-label="Filtrer par jour"></nav>
        <div class="trip-body">
          <div class="list-col">
            <div id="paneSwitchWrap"></div>
            <section class="list-pane" id="list" aria-label="Programme"></section>
          </div>
          <section class="map-pane" aria-label="Carte">
            <div id="map"></div>
            <button type="button" class="map-expand" id="mapExpand" aria-label="Agrandir la carte">${icon('expand', 18)}</button>
            <div class="map-hint" id="mapHint" hidden>${icon('pinPlus', 16)} Touchez la carte pour ajouter un lieu <button id="cancelPick">Annuler</button></div>
          </section>
        </div>
        <button class="fab" id="addItem">${icon('plus', 22)}<span>Ajouter</span></button>
        <nav class="tabbar">
          <button data-tab="list">${icon('list', 22)}<span>Programme</span></button>
          <button data-tab="hotels">${icon('bed', 22)}<span>Hôtels</span></button>
          <button data-tab="acts">${icon('ticket', 22)}<span>Activités</span></button>
          <button data-tab="map">${icon('map', 22)}<span>Carte</span></button>
        </nav>
      </div>`;
    const menu = app.querySelector('#menu');
    app.querySelector('#back').onclick = () => (location.hash = tripBackHash || '#/');
    unbindLargeTitle?.(); unbindLargeTitle = null;
    // Téléphone : la carte en tête se réduit quand on défile le programme
    {
      const lay = app.querySelector('#layout'); const lp = app.querySelector('#list'); let compact = false, raf = 0;
      lp.addEventListener('scroll', () => {
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          const next = !isDesktop() && mapCompact(lp.scrollTop, compact);
          if (next === compact) return;
          compact = next; lay.classList.toggle('map-compact', compact);
          setTimeout(() => map?.invalidateSize(), 340);
        });
      }, { passive: true });
    }
    // Téléphone : les options du voyage s'ouvrent dans une feuille du bas ; bureau : menu déroulant
    app.querySelector('#menuBtn').onclick = (e) => {
      e.stopPropagation();
      if (isDesktop()) { menu.hidden = !menu.hidden; return; }
      menu.hidden = true;
      const { el, close } = openSheet('Options du voyage', `<div class="action-list" role="menu">${menu.innerHTML.replace(/ id="[^"]*"/g, '')}</div>`);
      el.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-act]');
        if (!b) return;
        close();
        runMenuAct(b.dataset.act);
      });
    };
    app.querySelector('#mapExpand').onclick = () => setTab(state.tab === 'map' ? 'list' : 'map');
    menu.onclick = (e) => {
      const act = e.target.closest('button')?.dataset.act;
      menu.hidden = true;
      runMenuAct(act);
    };
    const runMenuAct = async (act) => {
      const t = getTrip();
      if (!t || !act) return;
      if (act === 'edit') openTripForm(t);
      if (act === 'import') openImport(t);
      if (act === 'share') openShareSheet(t);
      if (act === 'members') openMembersSheet(t, { onLeft: (id) => { forgetTrip(id); location.hash = '#/'; } });
      if (act === 'budget') openBudget(t);
      if (act === 'export') exportTrip(t);
      if (act === 'ics') exportCalendar(t);
      if (act === 'notifs') openNotifSettings();
      if (act === 'backup') saveTripToDevice(t);
      if (act === 'offline') openOfflinePack(t);
      if (act === 'restore') openRestoreSheet(t.id);
      if (act === 'archive') setArchived(t, !t.archived);
      if (act === 'delete' || act === 'destroy') deleteTripFlow(t);
    };
    app.querySelector('#addItem').onclick = () => openItemForm(null, { date: state.day !== 'all' ? state.day : undefined });
    if (!app.dataset.emptyAdd) { app.dataset.emptyAdd = '1'; app.addEventListener('click', (e) => { if (e.target.closest('#emptyAddStep') && getTrip()) openItemForm(null, {}); }); }
    app.querySelectorAll('.tabbar button').forEach((b) => (b.onclick = () => {
      const t = b.dataset.tab;
      if (t === 'map') return setTab('map');
      const pane = t === 'hotels' ? 'hotels' : t === 'acts' ? 'acts' : 'plan';
      state.tab = 'list';
      if (state.pane !== pane) { state.pane = pane; app.querySelector('#list').scrollTop = 0; updateTrip(); } else setTab('list');
    }));
    // Délégation : le bandeau Programme/Hôtels/Activités est hors de #list (évite de perdre les clics
    // après un re-rendu, p.ex. « Voir les autres ») et hors du défilement.
    app.querySelector('.list-col').addEventListener('click', (e) => {
      const b = e.target.closest('[data-pane]');
      if (!b) return;
      if (state.pane === b.dataset.pane) return;
      state.pane = b.dataset.pane;
      app.querySelector('#list').scrollTop = 0;
      updateTrip();
    });
    app.querySelector('#cancelPick').onclick = () => setPicking(false);
    app.querySelector('#list').addEventListener('scroll', (ev) => {
      if (ev.currentTarget.scrollLeft) ev.currentTarget.scrollLeft = 0;
    }, { passive: true });
    initMap();
    updateOffline();
  }
  updateTrip();
}

async function deleteTripFlow(t) {
  const forAll = !!(t.shared || accountSync());
  const ok = await confirmDialog(forAll
    ? { title: 'Supprimer ce voyage ?', text: `« ${t.name} » sera supprimé sur tous vos appareils connectés. Une copie locale récente reste restaurable un moment via « Restaurer une version ».`, ok: 'Supprimer partout', danger: true }
    : { title: 'Supprimer ce voyage ?', text: `« ${t.name} », son programme et ses documents joints seront supprimés de cet appareil.`, ok: 'Supprimer', danger: true });
  if (!ok) return;
  snapshotTrip(t, 'delete').catch(() => {});
  if (forAll) {
    try { await deleteRemote(t.id); } catch (e) {
      if (e.status !== 404) return toast(navigator.onLine ? `Suppression impossible : ${e.message}` : 'Hors-ligne : reconnectez-vous pour supprimer partout', { type: 'error' });
    }
  }
  if (state.tripId === t.id) sync.unwatch();
  forgetTrip(t.id);
  await refreshUsage();
  if (location.hash === '#/' || location.hash === '') renderHome(); else location.hash = '#/';
  toast(forAll ? 'Voyage supprimé sur tous les appareils' : 'Voyage supprimé');
}

function setTab(tab) {
  state.tab = tab;
  const lay = app.querySelector('#layout');
  if (!lay) return;
  const showMap = tab === 'map';
  lay.classList.toggle('show-map', showMap);
  const mapPane = lay.querySelector('.map-pane');
  // Sur téléphone, la carte reste montée sous la liste : inert + pointer-events évitent
  // que marqueurs et tracés invisibles captent les taps (ex. onglet Programme).
  const mapHeader = document.body.classList.contains('has-appnav'); // téléphone : carte en en-tête au-dessus de la frise
  if (mapPane) mapPane.toggleAttribute('inert', !showMap && !isDesktop() && !mapHeader);
  const exp = lay.querySelector('#mapExpand');
  if (exp) { exp.innerHTML = showMap ? `${icon('list', 18)}<span>Programme</span>` : icon('expand', 18); exp.setAttribute('aria-label', showMap ? 'Revenir au programme' : 'Agrandir la carte'); exp.classList.toggle('on', showMap); }
  if (mapHeader && !isDesktop() && map && tab !== 'map') setTimeout(() => map.invalidateSize(), 40);
  const paneTab = state.pane === 'hotels' ? 'hotels' : state.pane === 'acts' ? 'acts' : 'list';
  app.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === 'map' ? tab === 'map' : tab !== 'map' && b.dataset.tab === paneTab));
  if (tab === 'map' && map) setTimeout(() => { map.invalidateSize(); fitMap(true); }, 30);
}

function updateTrip() {
  const trip = getTrip();
  if (!trip) return;
  const days = tripDays(trip);
  if (state.day !== 'all' && !days.includes(state.day)) state.day = 'all';

  app.querySelector('#tripTitle').innerHTML = `<h1>${esc(trip.name)}</h1><p id="syncStatus"></p>`;
  app.querySelector('#delLabel').textContent = (trip.shared || accountSync()) ? 'Supprimer (tous les appareils)' : 'Supprimer le voyage';
  app.querySelector('#destroyBtn').hidden = true;
  const archiveBtn = app.querySelector('#archiveBtn');
  if (archiveBtn) archiveBtn.hidden = trip.role === 'viewer';
  const archiveLabel = app.querySelector('#archiveLabel');
  if (archiveLabel) archiveLabel.textContent = trip.archived ? 'Désarchiver' : 'Archiver';
  const archiveBanner = app.querySelector('#archiveBanner');
  if (archiveBanner) {
    if (!trip.archived) { archiveBanner.hidden = true; archiveBanner.replaceChildren(); }
    else {
      archiveBanner.hidden = false;
      archiveBanner.innerHTML = `${icon('archive', 16)} Ce voyage est archivé${trip.role === 'viewer' ? '' : ` <button type="button" class="link-btn" id="unarchiveBtn">Désarchiver</button>`}`;
      archiveBanner.querySelector('#unarchiveBtn')?.addEventListener('click', () => setArchived(getTrip(), false));
    }
  }
  renderSyncStatus();

  const chips = app.querySelector('#chips');
  const prevScroll = chips.scrollLeft;
  chips.innerHTML =
    `<button class="chip ${state.day === 'all' ? 'active' : ''}" data-day="all">Tout le voyage</button>` +
    days.map((d, i) => {
      const col = DAY_COLORS[i % DAY_COLORS.length];
      return `<button class="chip jour-chip ${state.day === d ? 'active' : ''} ${d === today() ? 'today' : ''}" data-day="${d}" style="--chip:${col}">${esc(fmtJour(i + 1, d))}</button>`;
    }).join('');
  chips.scrollLeft = prevScroll;
  chips.querySelectorAll('.chip').forEach((c) => (c.onclick = () => {
    state.day = c.dataset.day; state.focusDay = null; updateTrip();
    c.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }));

  renderPane(trip, days);
  updateMap(trip, days);
  setTab(state.tab);
  app.querySelector('#layout').classList.toggle('is-empty', !trip.items.length);
  ensureCover(trip);
}

function fmtAgo(ts) {
  if (!ts) return '';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'à l’instant';
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  return `il y a ${Math.round(s / 86400)} j`;
}

function renderSyncStatus() {
  const el = document.getElementById('syncStatus');
  const trip = getTrip();
  if (!el || !trip) return;
  const base = trip.destination ? esc(trip.destination.label.split(',')[0]) + ' · ' : '';
  if (!trip.shared) { el.innerHTML = base + esc(fmtRange(trip.start, trip.end)); return; }
  const s = {
    live: ['live', 'Sync · en direct'], polling: ['live', 'Sync · à jour'], syncing: ['sync', 'Synchronisation…'],
    offline: ['off', trip.pending?.length ? 'Hors-ligne · modifications en attente' : 'Hors-ligne'],
    missing: ['off', 'Voyage introuvable sur le serveur'], idle: ['sync', 'Synchronisé'], readonly: ['off', 'Lecture seule · modifications non enregistrées'],
  }[state.sync] || ['sync', 'Synchronisé'];
  const ago = state.lastSyncAt ? ` · sync ${fmtAgo(state.lastSyncAt)}` : '';
  el.innerHTML = `<span class="status-dot ${s[0]}"></span>${esc(s[1])}${state.sync === 'live' || state.sync === 'polling' ? `<small class="sync-ago">${esc(ago)}</small>` : ''}`;
}

function updateOffline() {
  const b = document.getElementById('offline');
  if (b) b.hidden = navigator.onLine;
}
window.addEventListener('online', () => { updateOffline(); queueRender(); });
window.addEventListener('offline', updateOffline);

/* ============================== Programme ============================== */
// Trajets terrestres du jour : un tronçon par chaîne (les vols coupent l'itinéraire).
// byKey['<id>:'] = trajet qui arrive à cet élément ; '<id>:dep' = trajet vers l'aéroport de départ.
function legsFor(trip, route) {
  const { chains } = splitRoute(route);
  const byKey = {};
  let total = { distance: 0, duration: 0 }, routed = chains.length > 0;
  for (const c of chains) {
    const r = cachedRoute(state.mode, c.map((n) => [n.pt.lat, n.pt.lon]));
    if (!r) routed = false;
    for (let k = 1; k < c.length; k++) {
      const leg = r ? { ...r.legs[k - 1], routed: true } : { distance: haversine(c[k - 1].pt, c[k].pt), routed: false };
      byKey[`${c[k].item.id}:${c[k].end}`] = leg;
      if (r) { total.distance += leg.distance; total.duration += leg.duration; }
    }
  }
  return { byKey, routed, total: routed ? total : null };
}

/* ---------------------- Trajets en voiture (totaux) ---------------------- */
// Somme des tronçons routiers (voiture) de tout le voyage, avec les mêmes itinéraires que les cartes
// des jours (cache partagé de routing.js) : chaînes de chaque jour (vols/ferries exclus) + trajet depuis la veille.
const DRIVE = 'driving';
const driveFailed = new Map(); // clé -> date de l'échec (pas d'itinéraire trouvé)
let driveSheetRepaint = null;
const ptsKey = (pts) => pts.map((p) => p.join(',')).join(';');
function driveZone(pt) {
  const { lat, lon } = pt;
  if (lat < -33 && lat > -48 && lon > 165 && lon < 179) {
    const south = lat < -40.4 && (lon < 174.3 || lat < -41.6);
    return south ? 'Île du Sud' : 'Île du Nord';
  }
  if (lat < -7 && lat > -28 && lon > -155 && lon < -134) return 'Polynésie';
  return null;
}
function requestDrive(pts) {
  const k = ptsKey(pts);
  const f = driveFailed.get(k);
  if (f && Date.now() - f < 60000) return 'failed';
  getRoute(DRIVE, pts).then((res) => {
    if (res) { driveFailed.delete(k); paneDirty = true; scheduleRouteRefresh(state.mode); }
    else { driveFailed.set(k, Date.now()); if (pendingRoutes() === 0) { paneDirty = true; scheduleRouteRefresh(state.mode); } }
  }).catch(() => driveFailed.set(k, Date.now()));
  return 'pending';
}
// Voiture de location : un tronçon compte « en voiture » entre la prise du véhicule et son retour (étapes
// « Voiture de location » du voyage). Avant la prise, après le retour, ou sur une île sans voiture de location
// (ex. Polynésie) : « trajets locaux » (taxi, navette, scooter), affichés à part. Sans aucune location dans le
// voyage, tout trajet routier compte en voiture (comportement d'origine).
function rentalCars(trip) { return trip.items.filter((i) => isCar(i) && i.date); }
function carOnAtDayStart(cars, d) { return cars.some((c) => c.date < d && (!c.arrDate || c.arrDate >= d)); }
function driveStats(trip, days = tripDays(trip)) {
  const zero = () => ({ distance: 0, duration: 0 });
  const out = { distance: 0, duration: 0, legs: 0, pending: 0, missing: 0, days: [], zones: {}, local: { distance: 0, duration: 0, legs: 0, zones: {} } };
  const cars = rentalCars(trip);
  const hasRental = cars.length > 0;
  const add = (day, pts, nodes, carFlags) => {
    const r = cachedRoute(DRIVE, pts);
    if (!r) {
      const st = requestDrive(pts);
      if (st === 'failed') { day.missing++; out.missing++; } else { day.pending++; out.pending++; }
      return;
    }
    r.legs.forEach((leg, k) => {
      if (!leg) return;
      const dist = leg.distance || 0, dur = leg.duration || 0;
      const car = carFlags[k];
      const tgt = car ? out : out.local;
      if (car) { day.distance += dist; day.duration += dur; } else { day.localDist += dist; day.localDur += dur; }
      tgt.distance += dist; tgt.duration += dur;
      if (dist > 0) { tgt.legs++; if (car) day.legs++; }
      const z = driveZone(nodes[k + 1].pt) || 'Autres';
      const zz = tgt.zones[z] || (tgt.zones[z] = zero());
      zz.distance += dist; zz.duration += dur;
    });
  };
  days.forEach((d, i) => {
    const day = { date: d, idx: i + 1, distance: 0, duration: 0, localDist: 0, localDur: 0, legs: 0, pending: 0, missing: 0 };
    let on = !hasRental || carOnAtDayStart(cars, d);
    const link = inboundLink(trip, d, days);
    if (link) add(day, [[link.from.pt.lat, link.from.pt.lon], [link.to.pt.lat, link.to.pt.lon]], [link.from, link.to], [on]);
    for (const c of splitRoute(dayPlan(trip, d).route).chains) {
      const flags = [];
      for (let k = 0; k < c.length; k++) {
        const n = c[k];
        if (hasRental && isCar(n.item)) on = n.end === 'arr' ? cars.some((x) => x !== n.item && x.date <= d && (!x.arrDate || x.arrDate > d)) : true;
        if (k < c.length - 1) flags.push(on);
      }
      add(day, c.map((n) => [n.pt.lat, n.pt.lon]), c, flags);
    }
    if (day.distance > 0 || day.localDist > 0 || day.pending || day.missing) out.days.push(day);
  });
  return out;
}
function driveStatsForPart(trip, part) {
  const items = partItems(trip, part.id);
  if (!items.some(isCar)) return { noCar: true, stats: null };
  const sub = { ...trip, items, start: part.start || trip.start, end: part.end || trip.end };
  return { noCar: false, stats: driveStats(sub, tripDays(sub)) };
}
const fmtKm = (m) => `${Math.round(m / 1000).toLocaleString('fr-FR')} km`;
const LOCAL_LABEL = 'Trajets locaux sur place (taxi, navette, scooter)';
function driveCard(trip, days) {
  const s = driveStats(trip, days);
  if (!s.days.length) return '';
  const loading = s.pending > 0;
  const nDays = s.days.filter((d) => d.distance > 0).length;
  const sub = loading ? `<span class="dc-wait"><i class="spin-dot"></i>Calcul en cours… ${s.pending} trajet${s.pending > 1 ? 's' : ''} restant${s.pending > 1 ? 's' : ''}</span>`
    : `${nDays} jour${nDays > 1 ? 's' : ''} de route${s.missing ? ` · ${s.missing} trajet${s.missing > 1 ? 's' : ''} sans itinéraire` : ''}`;
  const loc = s.local.distance > 0 ? `<span class="dc-local"><span title="${LOCAL_LABEL}">Trajets locaux (taxi, navette, scooter)</span><b>${fmtKm(s.local.distance)} · ${fmtDuration(s.local.duration)}</b></span>` : '';
  const parts = tripPartsUI(trip);
  const partRows = parts.length ? `<span class="dc-parts">${parts.map((part) => {
    const r = driveStatsForPart(trip, part);
    if (r.noCar) return `<span class="dc-part nocur"><span>${esc(part.title)}</span><b>Pas de voiture</b></span>`;
    const st = r.stats;
    const wait = st.pending ? '…' : (st.distance ? `${fmtKm(st.distance)} · ${fmtDuration(st.duration)}` : '–');
    return `<span class="dc-part"><span>${esc(part.title)}</span><b>${wait}</b></span>`;
  }).join('')}</span>` : '';
  return `<button type="button" class="drive-card ${loading ? 'loading' : ''}" id="driveBtn" aria-label="Trajets en voiture : détail">
    <span class="dc-row">
      <span class="dc-ico">${icon('car', 20)}</span>
      <span class="dc-main"><span class="dc-title">Trajets en voiture</span><span class="dc-sub">${sub}</span></span>
      <span class="dc-val"><strong>${s.distance ? fmtKm(s.distance) : '–'}</strong><small>${s.duration ? fmtDuration(s.duration) : (loading ? '…' : '–')}</small></span>
      ${icon('chevron', 14)}
    </span>${partRows}${loc}</button>`;
}
function openDriveTotals(trip) {
  const body = () => {
    const t = getTrip() && getTrip().id === trip.id ? getTrip() : trip;
    const days = tripDays(t);
    const s = driveStats(t, days);
    if (!s.days.length) return `<div class="share-intro">${icon('car', 40)}<p>Aucun trajet en voiture pour l’instant : ajoutez des lieux (hôtels, activités) avec une adresse.</p></div>`;
    const nDays = s.days.filter((d) => d.distance > 0).length;
    const max = Math.max(1, ...s.days.map((d) => d.distance + d.localDist));
    const order = ['Île du Nord', 'Île du Sud', 'Polynésie', 'Autres'];
    const zl = (zs) => Object.entries(zs).filter(([, z]) => z.distance > 0).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
    const zones = [...zl(s.zones).map(([n, z]) => [n, z, false]), ...zl(s.local.zones).map(([n, z]) => [n, z, true])];
    const status = s.pending ? `<p class="drive-note"><i class="spin-dot"></i>Calcul en cours : ${s.pending} trajet${s.pending > 1 ? 's' : ''} restant${s.pending > 1 ? 's' : ''}, les totaux vont augmenter.</p>` : '';
    const dayVal = (d) => {
      if (d.distance) return `${fmtKm(d.distance)}<small>${fmtDuration(d.duration)}${d.localDist >= 500 ? ` · +${fmtKm(d.localDist)} local` : ''}</small>`;
      if (d.localDist) return `<span class="loc">${fmtKm(d.localDist)}</span><small>local · ${fmtDuration(d.localDur)}</small>`;
      return d.pending ? '…<small>calcul…</small>' : '–<small>sans itinéraire</small>';
    };
    return `
    <div class="budget-total drive-total"><span>Total en voiture</span><strong>${s.distance ? fmtKm(s.distance) : '–'}</strong>
      <small class="drive-h">${s.duration ? `${fmtDuration(s.duration)} de route` : '–'}</small>
      ${nDays ? `<small>${nDays} jour${nDays > 1 ? 's' : ''} de route · env. ${fmtKm(s.distance / nDays)} et ${fmtDuration(s.duration / nDays)} / jour</small>` : ''}</div>
    ${s.local.distance > 0 ? `<div class="drive-local"><span>${icon('pin', 15)} ${LOCAL_LABEL}</span><strong>${fmtKm(s.local.distance)}</strong><small>${fmtDuration(s.local.duration)}</small></div>` : ''}
    ${status}
    ${(() => {
      const parts = tripPartsUI(t);
      if (!parts.length) return '';
      return `<h3 class="budget-sub">Par partie</h3><div class="drive-zones drive-parts">${parts.map((part) => {
        const r = driveStatsForPart(t, part);
        if (r.noCar) return `<div class="nocar"><span>${esc(part.title)}</span><strong>Pas de voiture</strong><small>aucune location sur cette partie</small></div>`;
        const st = r.stats;
        return `<div><span>${esc(part.title)}</span><strong>${st.distance ? fmtKm(st.distance) : '–'}</strong><small>${st.duration ? fmtDuration(st.duration) : (st.pending ? 'calcul…' : '–')}</small></div>`;
      }).join('')}</div>`;
    })()}
    ${zones.length > 1 ? `<h3 class="budget-sub">Par région</h3><div class="drive-zones">${zones.map(([n, z, loc]) => `<div class="${loc ? 'local' : ''}"><span>${esc(n)}${loc ? ' · local' : ''}</span><strong>${fmtKm(z.distance)}</strong><small>${fmtDuration(z.duration)}${loc ? ' · hors voiture' : ''}</small></div>`).join('')}</div>` : ''}
    <h3 class="budget-sub">Par jour</h3>
    <div class="budget-days drive-days">
      ${s.days.map((d) => `<div class="bd-row ${!d.distance && d.localDist ? 'local' : ''}"><span>${esc(fmtJour(d.idx, d.date))}</span><div class="bd-bar"><i style="width:${(d.distance / max) * 100}%"></i><i class="loc" style="width:${(d.localDist / max) * 100}%"></i></div><strong>${dayVal(d)}</strong></div>`).join('')}
    </div>
    <p class="tiny muted">Total en voiture : tronçons routiers entre la prise et le retour de la voiture de location, vols, ferries et excursions sans voiture (car, navette…) exclus, y compris le trajet depuis l’étape de la veille. Avant la prise, après le retour et là où aucune voiture n’est louée : trajets locaux, comptés à part. Mêmes itinéraires que la carte (Google Maps, sinon OSRM)${s.missing ? `. ${s.missing} trajet${s.missing > 1 ? 's' : ''} sans itinéraire routier ne ${s.missing > 1 ? 'sont' : 'est'} pas compté${s.missing > 1 ? 's' : ''}` : ''}.</p>`;
  };
  const sheet = openSheet('Trajets en voiture', body(), { onClose: () => { driveSheetRepaint = null; } });
  const root = document.querySelector('.sheet-backdrop:last-of-type');
  const sb = root?.querySelector('.sheet-body');
  if (sb) driveSheetRepaint = () => { if (!document.contains(sb)) { driveSheetRepaint = null; return; } const y = sb.scrollTop; sb.innerHTML = body(); sb.scrollTop = y; };
  return sheet;
}

function haversine(a, b) {
  const R = 6371e3, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

function legRow(leg) {
  if (!leg) return '';
  if (leg.routed) return `<div class="leg">${modeIcon(state.mode, 15)}<span>${fmtDuration(leg.duration)}</span><span class="dot-sep"></span><span>${fmtDistance(leg.distance)}</span></div>`;
  if (leg.distance < 30) return '';
  return `<div class="leg pending">${icon('route', 15)}<span>${fmtDistance(leg.distance)} à vol d’oiseau</span></div>`;
}

/** Trajet entre deux jours (affiché entre les en-têtes ou en tête d’un jour filtré). */
function interDayRow(toIdx, leg, { between = false } = {}) {
  if (!leg) return '';
  const label = `Trajet vers Jour ${toIdx}`;
  const detail = leg.routed
    ? `${modeIcon(state.mode, 15)} ${fmtDuration(leg.duration)} · ${fmtDistance(leg.distance)}`
    : (leg.distance < 30 ? '' : `${fmtDistance(leg.distance)} à vol d’oiseau`);
  if (!detail && !leg.routed) return '';
  return `<div class="leg inter ${between ? 'between' : 'prelude'}">${icon('route', 15)}<span>${esc(label)}</span><span class="dot-sep"></span><span>${detail}</span></div>`;
}

function legBetween(from, to) {
  const pts = [[from.pt.lat, from.pt.lon], [to.pt.lat, to.pt.lon]];
  const r = cachedRoute(state.mode, pts);
  if (r?.legs?.[0]) return { ...r.legs[0], routed: true, pts };
  return { distance: haversine(from.pt, to.pt), routed: false, pts };
}


/* -------------------- Accordion jours (vue Tout le voyage) -------------------- */
function expandKey(tripId) { return `voyage.expand.${tripId}`; }
function loadExpandedDays(tripId) {
  try {
    const raw = JSON.parse(localStorage.getItem(expandKey(tripId)) || 'null');
    return Array.isArray(raw) ? raw.filter((d) => typeof d === 'string') : null;
  } catch { return null; }
}
function saveExpandedDays(tripId, days) {
  try { localStorage.setItem(expandKey(tripId), JSON.stringify([...days])); } catch { /* */ }
}
function defaultExpanded(trip, days) {
  const set = new Set();
  const t = today();
  if (days.includes(t) && trip.start && trip.end && t >= trip.start && t <= trip.end) set.add(t);
  return set;
}
function getExpandedSet(trip, days) {
  const saved = loadExpandedDays(trip.id);
  if (saved) return new Set(saved.filter((d) => days.includes(d)));
  return defaultExpanded(trip, days);
}
function dayPlaceNames(p) {
  const names = [];
  for (const it of p.route) {
    if (it.type === 'hotel' && it === p.morning && it !== p.night) continue; // départ hôtel : moins prioritaire
    const n = it.name || it.place?.label?.split(',')[0] || it.placeText?.split(',')[0];
    if (n && !names.includes(n)) names.push(n);
  }
  return names;
}
function dayThumbs(p) {
  const out = [];
  for (const it of p.acts) {
    if (it.photo && out.length < 3) out.push(it.photo);
  }
  return out;
}
function daySummaryCard(trip, d, idx, p, opts) {
  const { sum, color, expanded } = opts;
  const names = dayPlaceNames(p);
  const shown = names.slice(0, 3);
  const extra = names.length - shown.length;
  const places = shown.length
    ? `${shown.map(esc).join(' · ')}${extra > 0 ? ` · +${extra}` : ''}`
    : '';
  const hotel = p.night?.name ? p.night.name : '';
  const thumbs = dayThumbs(p);
  const counts = daySummary(p.acts);
  return `
    <button type="button" class="day-summary" data-toggle-day="${d}" aria-expanded="${expanded ? 'true' : 'false'}" aria-controls="day-panel-${d}-${opts.partId || 'all'}" id="day-sum-${d}-${opts.partId || 'all'}">
      <div class="day-badge jour">${idx}</div>
      <div class="day-title">
        <h3>${esc(fmtJour(idx, d))}${d === today() ? ' <span class="pill today">Aujourd’hui</span>' : ''}</h3>
        <p><span class="day-weekday">${esc(fmtWeekday(d))}</span>${counts ? ` · ${counts}` : ''}</p>
        ${places ? `<div class="day-places">${places}</div>` : ''}
        <div class="day-meta">${sum ? `<span>${sum}</span>` : ''}</div>
        ${hotel ? `<div class="day-hotel">${icon('moon', 13)} ${esc(hotel)}</div>` : ''}
        ${thumbs.length ? `<div class="day-thumbs">${thumbs.map((u) => `<img src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`).join('')}</div>` : ''}
      </div>
      <span class="chev" aria-hidden="true">${icon('chevron', 18)}</span>
    </button>`;
}

/** Liste de gauche : Programme, Hôtels ou Activités, selon state.pane. */
function renderPane(trip, days) {
  if (state.pane === 'hotels' && !trip.items.some((i) => i.type === 'hotel')) state.pane = 'plan';
  const wrap = app.querySelector('#paneSwitchWrap');
  if (wrap) wrap.innerHTML = paneSwitch(trip);
  if (state.pane === 'hotels') renderHotels(trip, days);
  else if (state.pane === 'acts') renderActs(trip, days);
  else renderList(trip, days);
  driveSheetRepaint?.();
}

function partHeaderHtml(trip, part, { index, compact } = {}) {
  const days = partDays(trip, part);
  const n = days.length;
  const price = partPrice(partItems(trip, part.id));
  const dates = part.start || part.end ? fmtRange(part.start || part.end, part.end || part.start) : '';
  const meta = [dates, n ? `${n} jour${n > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
  return `<header class="part-head${compact ? ' compact' : ''}">
    ${index ? `<span class="part-index">${index}</span>` : ''}
    <div class="part-head-text">
      <h3>${esc(part.title)}</h3>
      ${meta ? `<p>${esc(meta)}</p>` : ''}
    </div>
    ${price ? `<strong class="part-total">${fmtPrice(price).replace(/,00/, '')}</strong>` : ''}
  </header>`;
}

function daySectionHtml(trip, days, d, { partId, accordion, expanded, num }) {
  const p = partId ? dayPlanForPart(trip, d, partId) : dayPlan(trip, d);
  if (partId && !p.route.length && !p.acts.length) return '';
  const idx = days.indexOf(d) + 1;
  const legs = legsFor(trip, p.route);
  const color = DAY_COLORS[(idx - 1) % DAY_COLORS.length];
  const link = inboundLinkForPart(trip, d, days, partId || '');
  const inbound = link ? legBetween(link.from, link.to) : null;
  let totDist = legs.total?.distance || 0, totDur = legs.total?.duration || 0, totOk = !!legs.total;
  if (inbound?.routed) { totDist += inbound.distance; totDur += inbound.duration; totOk = true; }
  else if (inbound && !legs.total) totOk = false;
  let rows = '';
  if (inbound && state.day !== 'all') rows += interDayRow(idx, inbound, { between: false });
  p.route.forEach((it, i) => {
    rows += legRow(legs.byKey[nodeKey(it)]);
    if (it.type === 'flight') rows += flightCard(it, d);
    else if (it.type === 'transport') rows += transportCard(it, d);
    else if (it.type === 'transfer') rows += transferCard(it, d);
    else if (it.type === 'hotel') {
      if (i === 0 && it === p.morning && !(p.route.length === 1 && it === p.night)) rows += hotelRow(it, it.checkOut === d ? 'Départ de l’hôtel' : 'Départ', 'out');
      else if (it.checkIn === d) rows += itemCard(it, null, d);
      else rows += hotelRow(it, 'Nuit à l’hôtel', 'night');
    } else rows += itemCard(it, num[it.id], d, DAY_COLORS[(days.indexOf(d)) % DAY_COLORS.length]);
  });
  const hasActs = p.acts.length > 0;
  const sum = totOk && totDur > 0 ? `${modeIcon(state.mode, 14)} ${fmtDuration(totDur)} · ${fmtDistance(totDist)}` : '';
  const between = (state.day === 'all' && inbound) ? `<div class="inter-wrap" style="--day:${color}">${interDayRow(idx, inbound, { between: true })}</div>` : '';
  const isOpen = !accordion || expanded.has(d);
  const pid = partId || 'all';
  const addPart = partId ? ` data-part="${esc(partId)}"` : '';
  if (accordion) {
    return `
      ${between}
      <section class="day accordion ${isOpen ? 'expanded' : ''}" style="--day:${color}" data-day-sec="${d}">
        ${daySummaryCard(trip, d, idx, p, { sum, color, expanded: isOpen, partId: pid })}
        <div class="day-panel" id="day-panel-${d}-${pid}" role="region" aria-labelledby="day-sum-${d}-${pid}">
          <div class="day-panel-inner">
            <div class="day-head-actions" style="justify-content:flex-end;margin:0 0 6px">
              <button class="icon-btn small add-day" data-add-day="${d}"${addPart} aria-label="Ajouter ce jour-là">${icon('plus', 18)}</button>
            </div>
            <div class="tl-list" data-day="${d}">${rows}${!hasActs ? `<div class="drop-hint">Glissez une activité ici ou <button class="link-btn" data-add-day="${d}"${addPart}>ajoutez-en une</button></div>` : ''}</div>
          </div>
        </div>
      </section>`;
  }
  return `
      ${between}
      <section class="day" style="--day:${color}">
        <header class="day-head">
          <div class="day-badge jour">${idx}</div>
          <div class="day-title"><h3>${esc(fmtJour(idx, d))}${d === today() ? ' <span class="pill today">Aujourd’hui</span>' : ''}</h3>
          <p><span class="day-weekday">${esc(fmtWeekday(d))}</span>${(() => { const c = daySummary(p.acts); return c ? ` · ${c}` : ''; })()}${sum ? ` · ${sum}` : ''}</p></div>
          <button class="icon-btn small add-day" data-add-day="${d}"${addPart} aria-label="Ajouter ce jour-là">${icon('plus', 18)}</button>
        </header>
        <div class="tl-list" data-day="${d}">${rows}${!hasActs ? `<div class="drop-hint">Glissez une activité ici ou <button class="link-btn" data-add-day="${d}"${addPart}>ajoutez-en une</button></div>` : ''}</div>
      </section>`;
}

function renderList(trip, days) {
  const list = app.querySelector('#list');
  const scroll = list.scrollTop;
  destroySortables();
  const shown = state.day === 'all' ? days : [state.day];
  const num = numbering(trip);
  const total = trip.items.reduce((s, i) => s + (Number(i.price) || 0), 0);
  const nNights = trip.start && trip.end ? Math.max(0, Math.round((parse(trip.end) - parse(trip.start)) / 864e5)) : 0;
  const placesCount = trip.items.filter((i) => i.place).length;

  let html = `
    <section class="trip-hero ${trip.cover ? 'has-cover' : ''}" style="${coverStyle(trip)}">
      <div class="trip-hero-text">
        ${countdown(trip) ? `<span class="pill">${esc(countdown(trip))}</span>` : ''}
        <h2>${esc(trip.name)}</h2>
        <p>${icon('calendar', 15)} ${esc(fmtRange(trip.start, trip.end))}${trip.destination ? ` · ${esc(trip.destination.label.split(',')[0])}` : ''}</p>
      </div>
    </section>
    <div class="stats">
      <div><strong>${days.length || '–'}</strong><span>jour${days.length > 1 ? 's' : ''}</span></div>
      <div><strong>${nNights || '–'}</strong><span>nuit${nNights > 1 ? 's' : ''}</span></div>
      <div><strong>${placesCount}</strong><span>lieu${placesCount > 1 ? 'x' : ''}</span></div>
      <button id="budgetBtn"><strong>${total ? fmtPrice(total).replace(/,00/, '') : '–'}</strong><span>budget ${icon('chevron', 12)}</span></button>
    </div>
    ${bookedLineHtml(trip.items)}
    ${driveCard(trip, days)}
    <div class="mode-row">
      <span>Trajets</span>
      <div class="seg small" role="radiogroup" aria-label="Mode de déplacement">
        ${Object.entries(MODES).map(([k, m]) => `<button data-mode="${k}" role="radio" aria-checked="${state.mode === k}" class="${state.mode === k ? 'active' : ''}">${modeIcon(k, 16)}<span>${m.label}</span></button>`).join('')}
      </div>
    </div>`;

  html += reviewCardHtml(trip);
  if (!trip.items.length) {
    html += `<div class="empty small">
      <div class="empty-art">${emptyArt()}</div>
      <h2>Programme vide</h2>
      <p>Ajoutez votre première étape : vol, train, hôtel, activité… ou touchez longuement la carte pour y épingler un lieu.</p>
      <button class="btn big-add" id="emptyAddStep">${icon('plus', 22)} Ajouter une étape</button></div>`;
  }

  const accordion = state.day === 'all' && days.length > 0;
  const expanded = accordion ? getExpandedSet(trip, days) : new Set(shown);
  if (accordion) {
    const allOpen = days.every((d) => expanded.has(d));
    html += `<div class="days-toolbar"><button type="button" id="toggleAllDays">${allOpen ? 'Tout replier' : 'Tout déplier'}</button></div>`;
  }

  const parts = tripPartsUI(trip);
  const dayOpts = { accordion, expanded, num };
  if (parts.length && state.day === 'all') {
    parts.forEach((part, pi) => {
      html += partHeaderHtml(trip, part, { index: pi + 1 });
      const pDays = shown.filter((d) => dayParts(trip, d).some((x) => x.id === part.id));
      pDays.forEach((d) => { html += daySectionHtml(trip, days, d, { ...dayOpts, partId: part.id }); });
    });
    const assigned = new Set(parts.map((p) => p.id));
    const orphans = shown.filter((d) => dayParts(trip, d).every((x) => !assigned.has(x.id)) && dayPlan(trip, d).route.length);
    if (orphans.length) {
      html += `<header class="part-head"><div class="part-head-text"><h3>Autres</h3><p>Sans partie</p></div></header>`;
      orphans.forEach((d) => { html += daySectionHtml(trip, days, d, dayOpts); });
    }
  } else if (parts.length && state.day !== 'all') {
    const dps = dayParts(trip, state.day);
    if (dps.length > 1) {
      dps.forEach((part, pi) => {
        html += partHeaderHtml(trip, part, { index: pi + 1, compact: true });
        html += daySectionHtml(trip, days, state.day, { ...dayOpts, partId: part.id });
      });
    } else {
      html += daySectionHtml(trip, days, state.day, { ...dayOpts, partId: dps[0]?.id || '' });
    }
  } else {
    shown.forEach((d) => { html += daySectionHtml(trip, days, d, dayOpts); });
  }

  const un = state.day === 'all' ? unplanned(trip) : [];
  if (un.length) {
    html += `<section class="day unplanned" style="--day:#94a3b8">
      <header class="day-head"><div class="day-badge">?</div><div class="day-title"><h3>À planifier</h3><p>Sans date — glissez-les dans une journée</p></div></header>
      <div class="tl-list" data-day="">${un.map((i) => (i.type === 'flight' ? flightCard(i, '') : i.type === 'transport' ? transportCard(i, '') : itemCard(i, null, ''))).join('')}</div></section>`;
  }
  list.innerHTML = html + (trip.items.length ? ideasHtml(trip, 'plan') : '') + '<div class="list-spacer"></div>';
  list.scrollTop = scroll;

  list.querySelector('#budgetBtn').onclick = () => openBudget(trip);
  list.querySelector('#driveBtn')?.addEventListener('click', () => openDriveTotals(trip));
  list.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  list.querySelectorAll('[data-add]').forEach((b) => (b.onclick = () => openItemForm(null, { type: b.dataset.add })));
  loadIdeas(trip, list);
  list.querySelectorAll('[data-add-day]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); openItemForm(null, { date: b.dataset.addDay, part: b.dataset.part }); }));
  // Accordion
  const persistExpand = () => {
    const open = [...list.querySelectorAll('.day.accordion.expanded')].map((s) => s.dataset.daySec).filter(Boolean);
    saveExpandedDays(trip.id, open);
  };
  list.querySelector('#toggleAllDays')?.addEventListener('click', () => {
    const secs = [...list.querySelectorAll('.day.accordion')];
    const allOpen = secs.every((s) => s.classList.contains('expanded'));
    secs.forEach((s) => {
      s.classList.toggle('expanded', !allOpen);
      const btn = s.querySelector('.day-summary');
      if (btn) btn.setAttribute('aria-expanded', String(!allOpen));
    });
    persistExpand();
    list.querySelector('#toggleAllDays').textContent = allOpen ? 'Tout déplier' : 'Tout replier';
    // Carte : tout replier → voyage entier ; tout déplier → dernier jour (le plus « récent »)
    if (allOpen) applyMapFocus(null);
    else {
      const last = secs[secs.length - 1]?.dataset.daySec;
      applyMapFocus(last || null);
    }
  });
  list.querySelectorAll('[data-toggle-day]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (state.dragging || document.body.classList.contains('is-dragging')) return;
      const sec = btn.closest('.day');
      if (!sec) return;
      const open = !sec.classList.contains('expanded');
      sec.classList.toggle('expanded', open);
      btn.setAttribute('aria-expanded', String(open));
      persistExpand();
      const all = [...list.querySelectorAll('.day.accordion')];
      const allOpen = all.every((s) => s.classList.contains('expanded'));
      const tb = list.querySelector('#toggleAllDays');
      if (tb) tb.textContent = allOpen ? 'Tout replier' : 'Tout déplier';
      // Carte filtrée sur le jour déplié (le plus récemment ouvert si plusieurs)
      if (open) applyMapFocus(btn.dataset.toggleDay);
      else if (state.focusDay === btn.dataset.toggleDay) {
        // autre jour encore ouvert → basculer dessus ; sinon voyage entier
        const other = [...list.querySelectorAll('.day.accordion.expanded')]
          .map((s) => s.dataset.daySec)
          .filter((d) => d && d !== btn.dataset.toggleDay);
        applyMapFocus(other.length ? other[other.length - 1] : null);
      }
    });
  });
  list.querySelectorAll('[data-id]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('a, .grip, [data-book]')) return;
      const act = e.target.closest('button')?.dataset.act;
      const id = el.dataset.id;
      if (act === 'edit') return openItemForm(id);
      if (act === 'docs') return openDocs(id);
      if (act === 'add-pass') return pickPass(id);
      if (act === 'remind') return openReminderSheet(id);
      focusItem(id);
    });
    el.addEventListener('mouseenter', () => markers[el.dataset.id]?.getElement()?.classList.add('hl'));
    el.addEventListener('mouseleave', () => markers[el.dataset.id]?.getElement()?.classList.remove('hl'));
  });
  bindBooked(list, trip.id);
  initSortables(list);
  markOffline(list);
}

const isBooked = (x) => !!x?.booked;
const bookedTitle = (x) => (x?.bookedRef ? ` title="N° ${esc(x.bookedRef)}"` : '');
const bookedOptAttr = (optIdx) => (Number.isInteger(optIdx) && optIdx >= 0 ? ` data-book-opt="${optIdx}"` : '');
/** Badge d’état, uniquement si déjà réservé — près du nom, pas un bouton d’action gris. */
function bookedStatusBadge(x, id, optIdx) {
  if (!isBooked(x)) return '';
  const title = `Annuler réservation${x.bookedRef ? ` (n° ${esc(x.bookedRef)})` : ''}`;
  if (!id) return `<span class="booked-badge on"${bookedTitle(x)}>${icon('check', 12)} Réservé</span>`;
  return `<button type="button" class="booked-badge on" data-book="${id}"${bookedOptAttr(optIdx)} data-act="book" aria-pressed="true" title="${esc(title)}" aria-label="${esc(title)}">${icon('check', 12)} Réservé</button>`;
}
/** Action discrète dans la rangée de boutons, seulement si ce n’est pas encore réservé. */
function bookedMarkBtn(x, id, optIdx) {
  if (isBooked(x) || !id) return '';
  return `<button type="button" class="icon-btn small booked-action" data-book="${id}"${bookedOptAttr(optIdx)} data-act="book" aria-pressed="false" title="Marquer réservé" aria-label="Marquer réservé">${icon('calendarCheck', 16)}</button>`;
}
function itemOrOptionBooked(it) {
  return isBooked(it) || (it.options || []).some(isBooked);
}
function bookedCounts(items) {
  return { n: items.filter(itemOrOptionBooked).length, t: items.length };
}
function bookedLineHtml(items, noun = 'réservés') {
  if (!items.length) return '';
  const { n, t } = bookedCounts(items);
  return `<div class="booked-line ${n ? 'has' : ''}">${icon('check', 14)} <strong>${n}/${t}</strong> ${esc(noun)}</div>`;
}
const priceEstHint = (x) => (x?.priceEstimated ? `<small class="price-est">prix à revérifier</small>` : '');

function toggleBooked(tripId, itemId, optIdx) {

  const trip = findTrip(tripId);
  const it = trip?.items.find((i) => i.id === itemId);
  if (!it) return;
  if (Number.isInteger(optIdx) && optIdx >= 0) {
    const options = (it.options || []).map((o, i) => {
      if (i !== optIdx) return o;
      const booked = !o.booked;
      return { ...o, booked, bookedRef: booked ? (o.bookedRef || '') : '' };
    });
    mutate(tripId, [{ op: 'patchItem', id: itemId, fields: { options } }]);
    return;
  }
  const booked = !it.booked;
  mutate(tripId, [{ op: 'patchItem', id: itemId, fields: { booked, bookedRef: booked ? (it.bookedRef || '') : '' } }]);
}
function bindBooked(root, tripId) {
  root.querySelectorAll('[data-book]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const opt = b.hasAttribute('data-book-opt') ? +b.dataset.bookOpt : undefined;
      toggleBooked(tripId, b.dataset.book, Number.isInteger(opt) ? opt : undefined);
    });
  });
}

function hotelRow(h, label, kind) {
  return `<div class="tl-item hotel compact ${kind}" data-id="${h.id}">
    <div class="tl-dot">${icon(kind === 'night' ? 'moon' : 'bed', 14)}</div>
    <div class="compact-body"><small>${esc(label)}</small><strong>${esc(h.name)}</strong>${bookedStatusBadge(h, h.id)}</div>
    ${h.place ? `<a class="icon-btn small" href="${esc(gmapsUrl(h.place, state.mode))}" target="_blank" rel="noopener" aria-label="Itinéraire Google Maps vers ${esc(h.name)}" title="Itinéraire Google Maps">${icon('nav', 16)}</a>` : ''}
    <button class="icon-btn small" data-act="edit" aria-label="Modifier">${icon('edit', 16)}</button>
  </div>`;
}

function itemCard(it, n, day, dayColor = '') {
  const hotel = it.type === 'hotel';
  let kicker;
  if (hotel) kicker = it.checkIn ? `Arrivée${nights(it) ? ` · ${nights(it)} nuit${nights(it) > 1 ? 's' : ''}` : ''}` : 'Hôtel · dates à définir';
  else kicker = [it.time ? it.time.replace(':', ' h ') : (it.type === 'activity' ? 'Activité' : ''), it.duration].filter(Boolean).join(' · ') || 'Activité';
  const place = it.place?.label || it.placeText;
  const dotStyle = (!hotel && dayColor) ? ` style="--dot:${dayColor}"` : '';
  return `
    <div class="tl-item ${it.type}" data-id="${it.id}">
      <div class="tl-dot"${dotStyle}>${hotel ? icon('bed', 15) : n || icon('ticket', 14)}</div>
      <article class="card">
        <div class="card-main">
          <div class="card-text">
            <div class="kicker"><span>${hotel ? icon('bed', 13) : it.time ? icon('clock', 13) : icon('ticket', 13)} ${esc(kicker)}</span>${it.price !== '' && it.price != null ? `<span class="price">${fmtPrice(it.price)}</span>` : ''}</div>
            <h4>${esc(it.name)}</h4>
            ${bookedStatusBadge(it, it.id)}${priceEstHint(it)}
            ${isNoCar(it) ? `<p class="nocar-tag" title="Excursion faite sans la voiture : non comptée dans les trajets en voiture">${icon('car', 12)} Sans voiture · non compté dans les trajets</p>` : ''}
            ${place ? `<p class="addr ${it.place ? '' : 'warn'}">${it.place ? '' : '⚠ Non localisé · '}${esc(place.split(',').slice(0, 3).join(','))}</p>` : '<p class="addr warn">Lieu à préciser</p>'}
          </div>
          ${it.photo ? `<img class="thumb" src="${esc(it.photo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
        </div>
        ${it.notes ? `<p class="notes">${esc(it.notes)}</p>` : ''}
        <div class="card-actions">
          ${it.place ? `<a class="chip-btn primary" href="${esc(gmapsUrl(it.place, state.mode))}" target="_blank" rel="noopener">${icon('nav', 14)} Itinéraire Google Maps</a>` : ''}
          ${it.attachments?.length ? `<button class="chip-btn docs" data-act="docs" data-att="${it.attachments.map((a) => a.id).join(' ')}" title="Documents joints">${icon('paperclip', 14)} ${it.attachments.length}<span class="off-dot" aria-hidden="true"></span></button>` : ''}
          ${it.link ? `<a class="icon-btn small" href="${esc(safeUrl(it.link))}" target="_blank" rel="noopener" title="Ouvrir le lien" aria-label="Ouvrir le lien">${icon('link', 16)}</a>` : ''}
          ${it.type === 'activity' && getReminder(it.id) ? bellBtn(it) : ''}
          <span class="spacer"></span>
          ${bookedMarkBtn(it, it.id)}
          <button class="icon-btn small" data-act="edit" aria-label="Modifier ${esc(it.name)}" title="Modifier">${icon('edit', 16)}</button>
          ${!hotel ? `<span class="grip" aria-label="Glisser pour déplacer" title="Glisser pour déplacer">${icon('grip', 18)}</span>` : ''}
        </div>
      </article>
    </div>`;
}

const daySummary = (acts) => {
  const f = acts.filter((a) => a.type === 'flight').length;
  const fe = acts.filter((a) => isFerry(a)).length;
  const tr = acts.filter((a) => isTrain(a)).length;
  const trf = acts.filter((a) => isTransfer(a)).length;
  const cars = acts.filter((a) => isCar(a));
  const a = acts.length - f - fe - tr - trf - cars.length;
  const carTxt = [...new Set(cars.map((c) => (c._ret ? 'restitution voiture' : 'prise de voiture')))];
  const parts = [a ? `${a} activité${a > 1 ? 's' : ''}` : '', f ? `${f} vol${f > 1 ? 's' : ''}` : '', fe ? `${fe} ferr${fe > 1 ? 'ies' : 'y'}` : '', tr ? `${tr} train${tr > 1 ? 's' : ''}` : '', trf ? `${trf} transfert${trf > 1 ? 's' : ''}` : '', ...carTxt].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Journée libre';
};

// Aéroport : code IATA (gros) + nom court
const airportCode = (p, txt) => p?.code || '';
const airportShort = (p, txt) => {
  const s = (p?.label || txt || '').split(',')[0].trim();
  return s.replace(/^A[ée]roport (international )?(de |d['’]|du )?/i, '').replace(/^Aeropuerto (de )?|^Aeroporto (de |di )?|^Airport /i, '')
    .replace(/\s+(International\s+)?(Airport|Airfield|Aerodrome)$/i, '').replace(/\s+International$/i, '') || s;
};
// Sous le code IATA : la ville (base d'aéroports : « nom, ville, pays »), sinon le nom court
const airportCity = (p, txt) => {
  const parts = (p?.label || '').split(',').map((x) => x.trim());
  return p?.code && parts.length >= 3 && parts[1] ? parts[1] : airportShort(p, txt);
};
const hm = (t) => (t ? t : '--:--');

function bellBtn(it) {
  const r = getReminder(it.id);
  const waiting = !!r && !isBookedItem(it); // rappel réglé mais étape pas encore réservée : en attente
  const on = r && !waiting && permission() === 'granted';
  const tip = waiting ? `Rappel ${leadShort(r.lead)} avant : s’activera quand ce sera marqué « Réservé »` : on ? `Rappel ${leadShort(r.lead)} avant` : 'Programmer un rappel';
  return `<button class="chip-btn bell ${on ? 'on' : ''}${waiting ? ' waiting' : ''}" data-act="remind" title="${esc(tip)}" aria-label="${esc(tip)}">${icon(on ? 'bellRing' : 'bell', 14)}${on ? `<span>${leadShort(r.lead)}</span>` : ''}${waiting ? '<span>en attente</span>' : ''}</button>`;
}

function flightCountdown(it) {
  const dep = flightDeparture(it);
  if (!dep) return '';
  const ms = dep - Date.now();
  if (ms > 0 && ms < 48 * 3600e3) return `<div class="fc-soon" data-dep="${dep.getTime()}">${icon('clock', 13)}<span> Départ dans ${inText(ms)}</span></div>`;
  return '';
}

function flightCard(it, day) {
  const passes = (it.attachments || []).filter((a) => a.kind === 'boarding' || a.kind === 'ticket');
  const docs = it.attachments || [];
  const from = airportCode(it.place, it.placeText), to = airportCode(it.place2, it.place2Text);
  const fromName = airportCity(it.place, it.placeText), toName = airportCity(it.place2, it.place2Text);
  const arr = flightArrival(it);
  const plus1 = arr?.days || 0;
  const kicker = [it.flightNo ? `Vol ${esc(it.flightNo)}` : 'Vol', !day && it.date ? esc(fmtShort(it.date)) : ''].filter(Boolean).join(' · ');
  return `
    <div class="tl-item flight" data-id="${it.id}">
      <div class="tl-dot">${icon('plane', 15)}</div>
      <article class="card flight-card">
        ${flightCountdown(it)}
        <div class="fc-top">
          <div class="kicker"><span>${icon('plane', 13)} ${kicker}</span></div>
          ${it.price !== '' && it.price != null ? `<span class="price">${fmtPrice(it.price)}</span>` : ''}
          ${bellBtn(it)}
        </div>
        <div class="fc-route">
          <div class="fc-end">
            <strong class="fc-code ${from ? '' : 'long'}">${esc(from || fromName || '?')}</strong>
            <span class="fc-time">${esc(hm(it.time))}</span>
            <small title="${esc(it.place?.label || it.placeText)}">${from ? esc(fromName) : it.place ? '' : '⚠ Non localisé'}</small>
          </div>
          <div class="fc-mid"><div class="fc-line" aria-hidden="true"><i></i>${icon('plane', 18)}<i></i></div>${arr?.minutes ? `<small class="fc-dur" title="Durée du vol">${fmtFlightTime(arr.minutes)}</small>` : ''}</div>
          <div class="fc-end to">
            <strong class="fc-code ${to ? '' : 'long'}">${esc(to || toName || '?')}</strong>
            <span class="fc-time">${esc(hm(it.arrTime))}${plus1 ? `<sup title="Arrivée ${plus1 === 1 ? 'le lendemain' : `${plus1} jours plus tard`}">+${plus1}</sup>` : ''}</span>
            <small title="${esc(it.place2?.label || it.place2Text)}">${to ? esc(toName) : it.place2 ? '' : it.place2Text ? '⚠ Non localisé' : ''}</small>
          </div>
        </div>
        ${bookedStatusBadge(it, it.id)}
        ${statusSlot(it.id)}
        ${it.notes ? `<p class="notes">${esc(it.notes)}</p>` : ''}
        <div class="fc-perf" aria-hidden="true"></div>
        <div class="fc-actions">
          ${passes.length
            ? `<button class="pass-btn" data-act="docs" data-att="${passes.map((a) => a.id).join(' ')}">${icon('qr', 19)}<span><strong>${passes.length > 1 ? `Cartes d’embarquement (${passes.length})` : esc(KIND_LABELS[passes[0].kind])}</strong><small class="pass-state">Ouvrir</small></span></button>`
            : `<button class="pass-btn add" data-act="add-pass" aria-label="Ajouter la carte d’embarquement">${icon('plus', 18)}<span><strong>Carte d’embarquement</strong><small>Ajouter · PDF, capture, photo</small></span></button>`}
          ${docs.length > passes.length ? `<button class="chip-btn docs" data-act="docs" title="Autres documents">${icon('paperclip', 14)} ${docs.length - passes.length}</button>` : ''}
          ${it.place ? `<a class="icon-btn small" href="${esc(gmapsUrl(it.place, state.mode))}" target="_blank" rel="noopener" title="Itinéraire Google Maps vers l’aéroport" aria-label="Itinéraire Google Maps vers l’aéroport de départ">${icon('nav', 16)}</a>` : ''}
          ${bookedMarkBtn(it, it.id)}
          <button class="icon-btn small" data-act="edit" aria-label="Modifier le vol" title="Modifier">${icon('edit', 16)}</button>
          <span class="grip" aria-label="Glisser pour déplacer" title="Glisser pour déplacer">${icon('grip', 18)}</span>
        </div>
      </article>
    </div>`;
}

/* ------------------------------ Transports ------------------------------ */
const placeShort = (p, txt) => (p?.label || txt || '').split(',')[0].trim();
const placeMid = (p) => (p?.label || '').split(',').slice(0, 2).join(',');
const tIcon = (it) => (isCar(it) ? 'car' : isTrain(it) ? 'train' : 'ship');
const hhmm = (t) => (t ? t.replace(':', ' h ') : '');
function transportCard(it, day) {
  const b = baseItem(it), car = isCar(b), ret = !!it._ret;
  const t = ret ? b.arrTime : b.time;
  const from = placeShort(b.place, b.placeText), to = placeShort(b.place2, b.place2Text);
  let kicker, sub, extra = '', warn = false;
  if (car) {
    kicker = `${ret ? 'Restitution' : 'Prise'} de la voiture${t ? ' · ' + hhmm(t) : ''}`;
    if (ret) {
      const p = carReturnPlace(b);
      sub = p ? placeMid(p) : b.place2Text ? '⚠ Non localisé · ' + to : 'Lieu de restitution à préciser';
      warn = !p;
      if (b.date && b.date !== b.arrDate) extra = `Prise le ${fmtDayDM(b.date)}${from ? ' · ' + from : ''}`;
    } else {
      sub = b.place ? placeMid(b.place) : from ? '⚠ Non localisé · ' + from : 'Lieu de prise à préciser';
      warn = !b.place;
      if (b.arrDate) extra = `Restitution ${b.arrDate === b.date ? 'le jour même' : 'le ' + fmtDayDM(b.arrDate)}${b.arrTime ? ' à ' + hhmm(b.arrTime) : ''}${to && to !== from ? ' · ' + to : ''}`;
    }
  } else {
    kicker = `${isTrain(b) ? 'Train' : 'Ferry'}${isTrain(b) && b.flightNo ? ' ' + b.flightNo : ''}${t ? ' · ' + hhmm(t) : ''}${b.arrTime ? ' → ' + hhmm(b.arrTime) : ''}`;
    sub = `${from || '?'} → ${to || '?'}`;
    if (isTrain(b) && b.seat) extra = b.seat;
    warn = !b.place || !b.place2;
  }
  if (!day && b.date) kicker += ' · ' + fmtShort(b.date);
  const nav = ret ? carReturnPlace(b) : b.place;
  return `
    <div class="tl-item transport ${car ? 'car' : isTrain(b) ? 'train' : 'ferry'}${ret ? ' ret' : ''}" data-id="${b.id}">
      <div class="tl-dot">${icon(tIcon(b), 15)}</div>
      <article class="card">
        <div class="card-main">
          <div class="card-text">
            <div class="kicker"><span>${icon(tIcon(b), 13)} ${esc(kicker)}</span>${!ret && b.price !== '' && b.price != null ? `<span class="price">${fmtPrice(b.price)}</span>` : ''}</div>
            <h4>${esc(b.name)}</h4>
            ${bookedStatusBadge(b, ret ? null : b.id)}
            <p class="addr ${warn ? 'warn' : ''}">${esc(sub)}</p>
            ${extra ? `<p class="addr t-extra">${icon(isTrain(b) ? 'ticket' : 'calendar', 12)} ${esc(extra)}</p>` : ''}
          </div>
        </div>
        ${b.notes && !ret ? `<p class="notes">${esc(b.notes)}</p>` : ''}
        <div class="card-actions">
          ${nav ? `<a class="chip-btn primary" href="${esc(gmapsUrl(nav, 'driving'))}" target="_blank" rel="noopener">${icon('nav', 14)} Itinéraire Google Maps</a>` : ''}
          ${b.attachments?.length ? `<button class="chip-btn docs" data-act="docs" data-att="${b.attachments.map((a) => a.id).join(' ')}" title="Documents joints">${icon('paperclip', 14)} ${b.attachments.length}<span class="off-dot" aria-hidden="true"></span></button>` : ''}
          ${b.link ? `<a class="icon-btn small" href="${esc(safeUrl(b.link))}" target="_blank" rel="noopener" title="Ouvrir le lien" aria-label="Ouvrir le lien">${icon('link', 16)}</a>` : ''}
          ${!ret && getReminder(b.id) ? bellBtn(b) : ''}
          <span class="spacer"></span>
          ${!ret ? bookedMarkBtn(b, b.id) : ''}
          <button class="icon-btn small" data-act="edit" aria-label="Modifier ${esc(b.name)}" title="Modifier">${icon('edit', 16)}</button>
          ${!ret ? `<span class="grip" aria-label="Glisser pour déplacer" title="Glisser pour déplacer">${icon('grip', 18)}</span>` : ''}
        </div>
      </article>
    </div>`;
}
function transferCard(it, day) {
  const from = placeShort(it.place, it.placeText) || it.placeText || '';
  const to = placeShort(it.place2, it.place2Text) || it.place2Text || '';
  const kicker = ['Transfert', it.time ? it.time.replace(':', ' h ') : '', it.duration, !day && it.date ? fmtShort(it.date) : ''].filter(Boolean).join(' · ');
  return `
    <div class="tl-item transfer" data-id="${it.id}">
      <div class="tl-dot">${icon('taxi', 15)}</div>
      <article class="card">
        <div class="card-main">
          <div class="card-text">
            <div class="kicker"><span>${icon('taxi', 13)} ${esc(kicker)}</span>${it.price !== '' && it.price != null ? `<span class="price">${fmtPrice(it.price)}</span>` : ''}</div>
            <h4>${esc(it.name || (from && to ? `${from} → ${to}` : 'Taxi / transfert'))}</h4>
            ${bookedStatusBadge(it, it.id)}${priceEstHint(it)}
            <p class="addr ${it.place && it.place2 ? '' : 'warn'}">${esc([from || 'Départ à préciser', to || 'Arrivée à préciser'].join(' → '))}</p>
          </div>
        </div>
        ${it.notes ? `<p class="notes">${esc(it.notes)}</p>` : ''}
        <div class="card-actions">
          ${it.place ? `<a class="chip-btn primary" href="${esc(gmapsUrl(it.place, state.mode))}" target="_blank" rel="noopener">${icon('nav', 14)} Itinéraire Google Maps</a>` : ''}
          ${it.attachments?.length ? `<button class="chip-btn docs" data-act="docs" data-att="${it.attachments.map((a) => a.id).join(' ')}" title="Documents joints">${icon('paperclip', 14)} ${it.attachments.length}<span class="off-dot" aria-hidden="true"></span></button>` : ''}
          ${it.link ? `<a class="icon-btn small" href="${esc(safeUrl(it.link))}" target="_blank" rel="noopener" title="Ouvrir le lien" aria-label="Ouvrir le lien">${icon('link', 16)}</a>` : ''}
          ${getReminder(it.id) ? bellBtn(it) : ''}
          <span class="spacer"></span>
          ${bookedMarkBtn(it, it.id)}
          <button class="icon-btn small" data-act="edit" aria-label="Modifier ${esc(it.name || 'le transfert')}" title="Modifier">${icon('edit', 16)}</button>
          <span class="grip" aria-label="Glisser pour déplacer" title="Glisser pour déplacer">${icon('grip', 18)}</span>
        </div>
      </article>
    </div>`;
}
function transferPopup(it, end) {
  const p = end === 'arr' ? it.place2 : it.place;
  const other = end === 'arr' ? it.place : it.place2;
  const from = placeShort(it.place, it.placeText);
  const to = placeShort(it.place2, it.place2Text);
  return `<div class="popup"><div class="popup-body">
    <div class="popup-type">Transfert${end === 'arr' ? ' · arrivée' : ' · départ'}</div>
    <strong>${esc(it.name || (from && to ? `${from} → ${to}` : 'Taxi / transfert'))}</strong>
    ${p ? `<div class="popup-place">${esc(p.label)}</div>` : ''}
    ${it.date ? `<div class="popup-row">${icon('calendar', 13)} ${fmtDayLong(it.date)}${it.time ? ` · ${esc(it.time)}` : ''}${it.duration ? ` · ${esc(it.duration)}` : ''}</div>` : ''}
    ${it.price !== '' && it.price != null ? `<div class="popup-row">${fmtPrice(it.price)}${it.priceEstimated ? ' · prix à revérifier' : ''}</div>` : ''}
    <div class="popup-actions">
      <button class="pbtn" data-edit="${it.id}">${icon('edit', 14)} Modifier</button>
      ${p ? `<a class="pbtn" href="${esc(gmapsUrl(p, state.mode))}" target="_blank" rel="noopener">${icon('nav', 14)} Itinéraire</a>` : ''}
    </div>
  </div></div>`;
}
function transportPopup(it, end) {

  const car = isCar(it);
  const p = end === 'arr' ? (car ? carReturnPlace(it) : it.place2) : it.place;
  const train = isTrain(it);
  const label = car ? (end === 'arr' ? 'Restitution de la voiture' : 'Prise de la voiture') : train ? (end === 'arr' ? 'Train · arrivée' : 'Train · départ') : (end === 'arr' ? 'Ferry · arrivée' : 'Ferry · départ');
  const d = end === 'arr' && car ? it.arrDate : it.date;
  const tm = end === 'arr' ? it.arrTime : it.time;
  return `<div class="popup"><div class="popup-body">
    <div class="popup-type transport${train ? ' train' : ''}">${label}${train && it.flightNo ? ` · ${esc(it.flightNo)}` : ''}</div>
    <strong>${esc(it.name)}</strong>
    ${!car ? `<div class="popup-row">${icon(tIcon(it), 13)} ${esc(placeShort(it.place, it.placeText) || '?')} → ${esc(placeShort(it.place2, it.place2Text) || '?')}</div>` : ''}
    <div class="popup-place">${esc(p.label.split(',').slice(0, 3).join(','))}</div>
    ${d ? `<div class="popup-row">${icon('calendar', 13)} ${fmtDayLong(d)}${tm ? ' · ' + esc(hhmm(tm)) : ''}</div>` : ''}
    ${train && it.seat ? `<div class="popup-row">${icon('ticket', 13)} ${esc(it.seat)}</div>` : ''}
    ${it.notes ? `<div class="popup-notes">${esc(it.notes)}</div>` : ''}
    <div class="popup-actions">
      <a class="pbtn primary" href="${esc(gmapsUrl(p, 'driving'))}" target="_blank" rel="noopener">${icon('nav', 14)} Itinéraire Google Maps</a>
      <button class="pbtn" data-edit="${it.id}">${icon('edit', 14)} Modifier</button>
    </div></div></div>`;
}
const samePlace = (a, b) => a && b && Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6;

// Indique, sur les cartes, si les documents sont disponibles sans réseau
async function markOffline(root) {
  const nodes = root.querySelectorAll('[data-att]');
  if (!nodes.length) return;
  const have = await offlineSet();
  const pend = new Set(pendingUploads().map((u) => u.id));
  nodes.forEach((n) => {
    const ids = n.dataset.att.split(' ');
    const ok = ids.every((x) => have.has(x));
    const sending = ids.some((x) => pend.has(x));
    n.classList.toggle('offline-ok', ok);
    const st = n.querySelector('.pass-state');
    if (st) st.innerHTML = sending ? `${icon('upload', 12)} Envoi en attente · disponible ici` : ok ? `${icon('cloudCheck', 12)} Disponible hors-ligne` : navigator.onLine ? 'Ouvrir · sera gardée hors-ligne' : 'Non téléchargée sur cet appareil';
    if (ok && !n.title) n.title = 'Disponible hors-ligne';
  });
}

function destroySortables() { sortables.forEach((s) => s.destroy()); sortables = []; }

function initSortables(list) {
  list.querySelectorAll('.tl-list').forEach((el) => {
    sortables.push(Sortable.create(el, {
      group: 'acts',
      handle: '.grip',
      draggable: '.tl-item.activity, .tl-item.flight, .tl-item.transport:not(.ret)',
      animation: 180,
      ghostClass: 'drag-ghost',
      chosenClass: 'drag-chosen',
      dragClass: 'drag-active',
      forceFallback: true, // rendu identique souris / tactile
      fallbackOnBody: true,
      scrollSensitivity: 90,
      scrollSpeed: 14,
      emptyInsertThreshold: 48,
      onMove: (evt) => {
        const sec = evt.to?.closest?.('.day.accordion');
        if (sec && !sec.classList.contains('expanded')) {
          sec.classList.add('expanded', 'drag-over');
          sec.querySelector('.day-summary')?.setAttribute('aria-expanded', 'true');
        }
        return true;
      },
      onStart: () => {
        state.dragging = true; vibrate(15); document.body.classList.add('is-dragging');
        // forceFallback : le clone suit le curseur → on détecte le jour sous le pointeur
        const expandUnderPointer = (clientX, clientY) => {
          if (!state.dragging) return;
          const skip = (n) => n?.classList?.contains('sortable-fallback')
            || n?.classList?.contains('drag-active')
            || n?.classList?.contains('drag-ghost')
            || n?.classList?.contains('sortable-drag');
          const stack = document.elementsFromPoint(clientX, clientY).filter((n) => !skip(n) && !n.closest?.('.sortable-fallback, .drag-active, .sortable-drag'));
          const sec = stack.map((n) => (n.classList?.contains('day') && n.classList.contains('accordion') ? n : n.closest?.('.day.accordion'))).find(Boolean);
          list.querySelectorAll('.day.accordion').forEach((s) => s.classList.toggle('drag-over', s === sec));
          if (sec && !sec.classList.contains('expanded')) {
            sec.classList.add('expanded');
            sec.querySelector('.day-summary')?.setAttribute('aria-expanded', 'true');
          }
        };
        const onMove = (ev) => {
          const x = ev.touches?.[0]?.clientX ?? ev.clientX;
          const y = ev.touches?.[0]?.clientY ?? ev.clientY;
          if (x == null) return;
          expandUnderPointer(x, y);
        };
        list._dragMove = onMove;
        document.addEventListener('pointermove', onMove, { passive: true });
        document.addEventListener('touchmove', onMove, { passive: true });
        document.addEventListener('dragover', onMove);
      },
      onEnd: (e) => {
        state.dragging = false;
        document.body.classList.remove('is-dragging');
        if (list._dragMove) {
          document.removeEventListener('pointermove', list._dragMove);
          document.removeEventListener('mousemove', list._dragMove);
          document.removeEventListener('touchmove', list._dragMove);
          document.removeEventListener('dragover', list._dragMove);
          delete list._dragMove;
        }
        list.querySelectorAll('.day.accordion').forEach((sec) => {
          sec.classList.remove('drag-over');
        });
        // Persister les jours dépliés pendant le drag
        try {
          const open = [...list.querySelectorAll('.day.accordion.expanded')].map((s) => s.dataset.daySec).filter(Boolean);
          if (getTrip()) saveExpandedDays(getTrip().id, open);
        } catch { /* */ }
        const trip = getTrip();
        const ops = [];
        for (const listEl of new Set([e.from, e.to])) {
          const day = listEl.dataset.day;
          [...listEl.querySelectorAll('.tl-item.activity, .tl-item.flight, .tl-item.transport:not(.ret)')].forEach((node, i) => {
            const it = trip.items.find((x) => x.id === node.dataset.id);
            if (it && (it.order !== i || it.date !== day)) ops.push({ op: 'patchItem', id: it.id, fields: { order: i, date: day } });
          });
        }
        if (ops.length) {
          mutate(trip.id, ops);
          if (e.from !== e.to) toast(e.to.dataset.day ? `Déplacé au ${fmtDayLong(e.to.dataset.day).toLowerCase()}` : 'Déplacé dans « À planifier »');
        } else if (state.renderQueued) updateTrip();
        state.renderQueued = false;
      },
    }));
  });
}

function setMode(mode) {
  state.mode = mode;
  localStorage.setItem('voyage.mode', mode);
  const trip = getTrip();
  renderPane(trip, tripDays(trip));
  drawRoutes();
  renderMapControls();
}

/* ================================ Carte ================================ */
function initMap() {
  map = L.map('map', { zoomControl: false, attributionControl: true, tapHold: true }).setView([46.6, 2.4], 5);
  // Mapbox GL JS si le jeton est configuré, sinon Google Maps, sinon OpenStreetMap
  map.attributionControl.setPrefix(false); // pas de mention « Leaflet » : seuls les fournisseurs de carte sont crédités
  enableCompactAttribution(map);
  baseLayers = attachBaseLayers(map, {
    osmAttribution: '&copy; contributeurs <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    osrmAttribution: '<a href="https://project-osrm.org">OSRM</a>',
  });
  routeLayer = L.layerGroup().addTo(map);
  markerLayer = L.layerGroup().addTo(map);
  clusterLayer = L.layerGroup().addTo(map);
  pickLayer = L.layerGroup().addTo(map);
  map.setMaxBounds([[-85, -900], [85, 900]]); // pas de défilement vertical hors du planisphère
  map.options.maxBoundsViscosity = 1;
  updateMinZoom();
  map.on('resize', updateMinZoom);
  map.on('zoomend', recluster);

  const Controls = L.Control.extend({
    onAdd: () => {
      const div = L.DomUtil.create('div', 'map-controls');
      L.DomEvent.disableClickPropagation(div);
      L.DomEvent.disableScrollPropagation(div);
      return div;
    },
  });
  new Controls({ position: 'topleft' }).addTo(map);
  const Right = L.Control.extend({
    onAdd: () => {
      const div = L.DomUtil.create('div', 'map-btns');
      div.innerHTML = `
        <button data-z="in" aria-label="Zoomer">${icon('plus', 18)}</button>
        <button data-z="out" aria-label="Dézoomer"><svg class="i" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14"/></svg></button>
        <button data-z="fit" aria-label="Tout afficher" title="Tout afficher">${icon('fit', 18)}</button>
        <button data-z="pick" aria-label="Ajouter un lieu depuis la carte" title="Ajouter un lieu depuis la carte">${icon('pinPlus', 18)}</button>`;
      L.DomEvent.disableClickPropagation(div);
      div.onclick = (e) => {
        const z = e.target.closest('button')?.dataset.z;
        if (z === 'in') map.zoomIn();
        if (z === 'out') map.zoomOut();
        if (z === 'fit') fitMap(true);
        if (z === 'pick') setPicking(!state.picking);
      };
      return div;
    },
  });
  new Right({ position: 'topright' }).addTo(map);
  renderMapControls();

  map.on('click', (e) => { if (state.picking) pickAt(e.latlng); });
  map.on('contextmenu', (e) => pickAt(e.latlng)); // clic droit / appui long
  // délégation : le contenu des popups peut changer après ouverture
  map.getContainer().addEventListener('click', (ev) => {
    const edit = ev.target.closest('[data-edit]');
    if (edit) { openItemForm(edit.dataset.edit); return; }
    const docs = ev.target.closest('[data-docs]');
    if (docs) { openDocs(docs.dataset.docs); return; }
    const pick = ev.target.closest('[data-pick-type]');
    if (pick) {
      const p = pickLayer._pending;
      map.closePopup(); pickLayer.clearLayers();
      openItemForm(null, { type: pick.dataset.pickType, place: p, date: state.day !== 'all' ? state.day : undefined });
    }
  });
}


function renderMapFocusBadge() {
  let el = document.getElementById('mapFocusBadge');
  if (!el) {
    const host = document.getElementById('map');
    if (!host) return;
    el = document.createElement('div');
    el.id = 'mapFocusBadge';
    el.className = 'map-focus-badge';
    el.hidden = true;
    host.appendChild(el);
  }
  const trip = getTrip();
  const mapDay = state.day === 'all' ? state.focusDay : null; // badge only for accordion focus, not chip filter
  if (!trip || !mapDay) {
    el.hidden = true;
    el.innerHTML = '';
    return;
  }
  const days = tripDays(trip);
  const idx = days.indexOf(mapDay) + 1;
  if (idx < 1) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = `<button type="button" class="map-focus-btn" aria-label="Afficher tout le voyage sur la carte">
      <span class="map-focus-label">${esc(fmtJour(idx, mapDay))}</span>
      <span class="map-focus-sep" aria-hidden="true">·</span>
      <span class="map-focus-reset">Afficher tout</span>
    </button>`;
  el.querySelector('button').onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    clearMapFocus();
  };
}

function renderMapPartsControl() {
  let el = document.getElementById('mapParts');
  if (!el) {
    const host = document.getElementById('map');
    if (!host) return;
    el = document.createElement('div');
    el.id = 'mapParts';
    el.className = 'map-parts';
    host.appendChild(el);
  }
  const trip = getTrip();
  const parts = trip ? tripPartsUI(trip) : [];
  const show = trip && parts.length && !effectiveMapDay();
  el.hidden = !show;
  if (!show) { el.innerHTML = ''; return; }
  const cur = effectiveMapPart(trip);
  const shortTitle = (t) => (t.length > 16 ? t.replace(/^Nouvelle-Zélande$/i, 'N.-Zélande') : t);
  el.innerHTML = `<div class="seg map-part-seg" role="radiogroup" aria-label="Partie du voyage">
    <button type="button" data-map-part="all" class="${cur === 'all' ? 'active' : ''}" aria-checked="${cur === 'all'}">Tout</button>
    ${parts.map((p) => `<button type="button" data-map-part="${esc(p.id)}" class="${cur === p.id ? 'active' : ''}" aria-checked="${cur === p.id}" title="${esc(p.title)}">${esc(shortTitle(p.title))}</button>`).join('')}
  </div>`;
  el.querySelectorAll('[data-map-part]').forEach((b) => (b.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setMapPart(b.dataset.mapPart);
  }));
}

function renderMapControls() {
  const div = document.querySelector('.map-controls');
  if (!div) return;
  div.innerHTML = `<div class="seg map-seg" role="radiogroup" aria-label="Mode de déplacement">${Object.entries(MODES).map(([k, m]) =>
    `<button data-mode="${k}" class="${state.mode === k ? 'active' : ''}" title="${m.label}" aria-label="${m.label}">${modeIcon(k, 17)}</button>`).join('')}</div>`;
  div.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  document.querySelector('.map-btns [data-z=pick]')?.classList.toggle('active', state.picking);
  renderMapFocusBadge();
  renderMapPartsControl();
}

function setPicking(on) {
  state.picking = on;
  document.getElementById('mapHint').hidden = !on;
  document.getElementById('map').classList.toggle('picking', on);
  renderMapControls();
  if (on && !isDesktop()) setTab('map');
  if (!on) pickLayer?.clearLayers();
}

async function pickAt(at) {
  setPicking(false);
  const latlng = at.wrap(); // coordonnées réelles (la carte peut afficher une copie décalée de 360°)
  pickLayer.clearLayers();
  vibrate(12);
  const m = L.marker(at, { icon: pinIcon(L, { kind: 'new', iconName: 'plus' }) }).addTo(pickLayer);
  const fallback = { label: `${latlng.lat.toFixed(5)}, ${latlng.lng.toFixed(5)}`, title: 'Lieu épinglé', lat: latlng.lat, lon: latlng.lng };
  m.bindPopup(`<div class="popup"><div class="popup-body"><span class="spinner"></span> Recherche de l’adresse…</div></div>`, POPUP_OPTS).openPopup();
  let place = fallback;
  try { place = await reversePlace(latlng.lat, latlng.lng); } catch { /* garde les coordonnées */ }
  pickLayer._pending = place;
  if (!pickLayer.hasLayer(m)) return;
  m.setPopupContent(`<div class="popup"><div class="popup-body">
    <div class="popup-type">Nouveau lieu</div>
    <strong>${esc(place.title || 'Lieu épinglé')}</strong>
    <div class="popup-place">${esc(place.label)}</div>
    <div class="popup-actions">
      <button class="pbtn" data-pick-type="hotel">${icon('bed', 14)} Hôtel</button>
      <button class="pbtn primary" data-pick-type="activity">${icon('ticket', 14)} Activité</button>
      <button class="pbtn" data-pick-type="transfer">${icon('taxi', 14)} Transfert</button>
    </div></div></div>`);
  m.openPopup();
}

function destroyMap() {
  if (map) { map.remove(); map = null; markerLayer = routeLayer = pickLayer = clusterLayer = null; markers = {}; baseLayers = null; }
}


function flightPopup(it, end) {
  const passes = (it.attachments || []).filter((a) => a.kind === 'boarding' || a.kind === 'ticket');
  const p = end === 'arr' ? it.place2 : it.place;
  return `<div class="popup"><div class="popup-body">
    <div class="popup-type flight">${end === 'arr' ? 'Arrivée' : 'Départ'} · ${it.flightNo ? `Vol ${esc(it.flightNo)}` : 'Vol'}</div>
    <div class="popup-flight"><strong>${esc(it.place?.code || airportShort(it.place, it.placeText))}</strong>${icon('plane', 16)}<strong>${esc(it.place2?.code || airportShort(it.place2, it.place2Text))}</strong></div>
    <div class="popup-place">${esc(p.label.split(',').slice(0, 2).join(','))}</div>
    ${it.date ? `<div class="popup-row">${icon('calendar', 13)} ${fmtDayLong(it.date)}${it.time ? ` · ${esc(it.time)}` : ''}${it.arrTime ? ` → ${esc(it.arrTime)}${arrivesNextDay(it) ? ` (+${flightArrival(it).days})` : ''}` : ''}</div>` : ''}
    <div class="popup-actions">
      ${passes.length ? `<button class="pbtn primary" data-docs="${it.id}">${icon('qr', 14)} Carte d’embarquement</button>` : ''}
      <a class="pbtn ${passes.length ? '' : 'primary'}" href="${esc(gmapsUrl(p, state.mode))}" target="_blank" rel="noopener">${icon('nav', 14)} Itinéraire</a>
      <button class="pbtn" data-edit="${it.id}">${icon('edit', 14)} Modifier</button>
    </div></div></div>`;
}

function popupHtml(it) {
  const hotel = it.type === 'hotel';
  const rows = [];
  if (hotel && it.checkIn) rows.push(`${icon('calendar', 13)} ${fmtShort(it.checkIn)}${it.checkOut ? ' → ' + fmtShort(it.checkOut) : ''}${nights(it) ? ` · ${nights(it)} nuit${nights(it) > 1 ? 's' : ''}` : ''}`);
  if (!hotel && it.date) rows.push(`${icon('calendar', 13)} ${fmtDayLong(it.date)}${it.time ? ' · ' + esc(it.time.replace(':', ' h ')) : ''}`);
  if (it.price !== '' && it.price != null) rows.push(`${icon('wallet', 13)} ${fmtPrice(it.price)}`);
  return `<div class="popup">
    ${it.photo ? `<img class="popup-photo" src="${esc(it.photo)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
    <div class="popup-body">
    <div class="popup-type ${it.type}">${hotel ? 'Hôtel' : 'Activité'}</div>
    <strong>${esc(it.name)}</strong>
    <div class="popup-place">${esc(it.place.label.split(',').slice(0, 3).join(','))}</div>
    ${rows.map((r) => `<div class="popup-row">${r}</div>`).join('')}
    ${it.notes ? `<div class="popup-notes">${esc(it.notes)}</div>` : ''}
    <div class="popup-actions">
      <a class="pbtn primary" href="${esc(gmapsUrl(it.place, state.mode))}" target="_blank" rel="noopener">${icon('nav', 14)} Itinéraire Google Maps</a>
      ${it.link ? `<a class="pbtn" href="${esc(safeUrl(it.link))}" target="_blank" rel="noopener">${icon('external', 14)} Site</a>` : ''}
      <button class="pbtn" data-edit="${it.id}">${icon('edit', 14)} Modifier</button>
    </div></div></div>`;
}

let lastBounds = null;
/* ----- Antiméridien : une seule « copie » du monde pour tout le voyage -----
   Les longitudes sont ramenées dans [W, W+360[ où W est choisi à la sortie du plus grand vide en longitude
   entre les lieux du voyage : un voyage Nouvelle-Zélande → Tahiti reste d'un seul tenant (Tahiti à -149°
   est dessinée à 211°, à droite de la NZ), et les vols prennent le chemin court au-dessus du Pacifique. */
let lonBase = -180;
function computeLonBase(trip) {
  const lons = [];
  for (const it of trip.items) for (const p of [it.place, it.place2]) if (p && Number.isFinite(p.lon)) lons.push(((p.lon % 360) + 540) % 360 - 180);
  if (lons.length < 2) return -180;
  lons.sort((a, b) => a - b);
  const wrapGap = lons[0] + 360 - lons[lons.length - 1]; // vide qui enjambe ±180°
  let gap = 0, base = -180;
  for (let i = 1; i < lons.length; i++) if (lons[i] - lons[i - 1] > gap) { gap = lons[i] - lons[i - 1]; base = lons[i]; }
  // le plus grand vide est déjà à ±180° (voyage qui ne franchit pas l'antiméridien) : longitudes inchangées
  return gap > wrapGap ? base - 1e-6 : -180;
}
const wrapLon = (lon) => lonBase + ((((lon - lonBase) % 360) + 360) % 360);
const LL = (p) => [p.lat, wrapLon(p.lon)];
const shiftCoords = (coords) => { // tracé routier : même décalage pour tout le tronçon
  if (!coords?.length) return coords;
  const d = wrapLon(coords[0][1]) - coords[0][1];
  return d ? coords.map(([a, b]) => [a, b + d]) : coords;
};

/* ----- Regroupement des épingles proches (vue « Tout le voyage ») ----- */
let clusterOn = false, clusterLayer = null;
const markerRank = (m) => m.options.zIndexOffset || 0;
function openMarker(m) {
  if (!m || !map) return;
  if (!m._map) { m._pinned = true; markerLayer.addLayer(m); m.once('popupclose', () => { m._pinned = false; recluster(); }); }
  m.openPopup();
}
function recluster() {
  if (!map || !clusterLayer) return;
  clusterLayer.clearLayers();
  const all = [...new Set(Object.values(markers))];
  const z = map.getZoom();
  if (!clusterOn || z >= CLUSTER_MAXZOOM) { for (const m of all) if (!m._map) markerLayer.addLayer(m); applySpider(); refreshMapboxOverlays(); return; }
  const list = all.map((m) => ({ m, p: map.project(m.getLatLng(), z) })).sort((a, b) => markerRank(b.m) - markerRank(a.m));
  const used = new Set();
  for (const a of list) {
    if (used.has(a)) continue;
    used.add(a);
    const group = [a];
    if (!a.m._pinned && !a.m.isPopupOpen()) {
      for (const b of list) {
        if (used.has(b) || b.m._pinned || b.m.isPopupOpen()) continue;
        if (Math.hypot(b.p.x - a.p.x, b.p.y - a.p.y) < CLUSTER_PX) { group.push(b); used.add(b); }
      }
    }
    if (group.length === 1) { if (!a.m._map) markerLayer.addLayer(a.m); continue; }
    for (const g of group) if (g.m._map) markerLayer.removeLayer(g.m);
    const lls = group.map((g) => g.m.getLatLng());
    const c = lls.reduce((s, l) => [s[0] + l.lat / lls.length, s[1] + l.lng / lls.length], [0, 0]);
    const n = group.length;
    const colors = group.map((g) => g.m.options.voyageColor).filter(Boolean);
    L.marker(c, {
      icon: L.divIcon(clusterMarkerOptions({ count: n, colors })),
      zIndexOffset: 1000, keyboard: true, title: `${n} lieux — toucher pour zoomer`,
    }).on('click', () => {
      const b = L.latLngBounds(lls);
      if (b.getNorthEast().distanceTo(b.getSouthWest()) < 30) map.flyTo(b.getCenter(), Math.min(18, z + 4), { duration: 0.5 });
      else map.flyToBounds(b, { padding: [60, 60], maxZoom: 16, duration: 0.6 });
    }).addTo(clusterLayer);
  }
  applySpider();
  refreshMapboxOverlays();
}
function updateMinZoom() {
  if (!map) return;
  const s = map.getSize();
  if (!s.x || !s.y) return;
  // pas de monde répété côte à côte ni de bandes grises : le planisphère remplit au moins la carte
  map.setMinZoom(Math.max(1, Math.ceil(Math.log2(Math.max(s.x, s.y) / 256))));
}
const POPUP_OPTS = { maxWidth: 290, minWidth: 250, autoPanPaddingTopLeft: [16, 70], autoPanPaddingBottomRight: [70, 24] };
function pointsForDay(trip, day, days) {
  const pts = [];
  const add = (pl) => { if (pl?.lat != null && pl?.lon != null) pts.push(LL(pl)); };
  for (const it of dayPlan(trip, day).route || []) {
    if (it.place) add(it.place);
    if (it.place2) add(it.place2);
  }
  const link = inboundLink(trip, day, days);
  if (link?.from?.pt) pts.push(LL(link.from.pt));
  return pts;
}
function hotelCoversDay(it, day) {
  if (!day || it?.type !== 'hotel') return false;
  const a = it.checkIn, b = it.checkOut;
  if (!a) return false;
  return !b || (a <= day && day < b) || a === day;
}
function itemMapDayKey(it, end) {
  if (!it) return '';
  if (it.type === 'hotel') return it.checkIn || '';
  if (it.type === 'transport' && end === 'arr') {
    const b = baseItem(it);
    if (isCar(b)) return b.arrDate || b.date || '';
  }
  return it.date || '';
}
function pinIsDim(it, mapDay, end) {
  if (!mapDay) return false;
  if (it.type === 'hotel') return !hotelCoversDay(it, mapDay);
  const k = itemMapDayKey(it, end);
  return !!(k && k !== mapDay);
}
function rememberHome(m, ll, meta = {}) {
  m._homeLatLng = L.latLng(ll);
  if (meta.color) m.options.voyageColor = meta.color;
  return m;
}
function applySpider() {
  if (!map) return;
  const z = map.getZoom();
  const all = [...new Set(Object.values(markers))];
  for (const m of all) {
    if (m._homeLatLng) m.setLatLng(m._homeLatLng);
  }
  if (clusterOn && z < CLUSTER_MAXZOOM) return;
  const pts = all.map((m) => {
    const ll = m._homeLatLng || m.getLatLng();
    const p = map.project(ll, z);
    return { x: p.x, y: p.y, preferHome: (m.options.zIndexOffset || 0) >= 500 };
  });
  spiderOffsets(pts, { minPx: 28, radius: 22 }).forEach((o, i) => {
    if (!o.dx && !o.dy) return;
    const m = all[i];
    const home = m._homeLatLng || m.getLatLng();
    const p = map.project(home, z);
    m.setLatLng(map.unproject(L.point(p.x + o.dx, p.y + o.dy), z));
  });
}
function updateMap(trip, days) {
  if (!map) return;
  markerLayer.clearLayers();
  markers = {};
  const num = numbering(trip);
  const mapDay = effectiveMapDay();
  const mapPart = mapDay ? 'all' : effectiveMapPart(trip);
  // Tous les jours restent visibles : le jour ciblé est mis en avant, les autres s'estompent.
  const visible = mapPart === 'all' ? trip.items : partItems(trip, mapPart);
  lonBase = computeLonBase({ items: visible });
  const dayIdx = Object.fromEntries(days.map((d, i) => [d, i]));
  const pts = [], ground = [];
  const addItemMarker = (it, only = null) => {
    if (it.type === 'transport') {
      const b = baseItem(it);
      const ends = !isCar(b) ? ['dep', 'arr'] : only || (it._ret ? ['arr'] : mapDay ? ['dep'] : ['dep', 'arr']);
      for (const end of ends) {
        const pl = end === 'arr' ? (isCar(b) ? carReturnPlace(b) : b.place2) : b.place;
        if (!pl) continue;
        if (isCar(b) && end === 'arr' && markers[b.id] && samePlace(pl, b.place)) continue; // même agence : une seule épingle
        const key = end === 'dep' ? b.id : `${b.id}:arr`;
        if (markers[key]) continue;
        const ll = LL(pl);
        const dk = end === 'arr' && isCar(b) ? b.arrDate : b.date;
        const dayCol = dk in dayIdx ? DAY_COLORS[dayIdx[dk] % DAY_COLORS.length] : '';
        const kind = isTrain(b) ? 'train' : 'transport';
        const m = rememberHome(L.marker(ll, {
          icon: pinIcon(L, { kind, iconName: tIcon(b), dayColor: dayCol, dim: pinIsDim(b, mapDay, end) }),
          riseOnHover: true, zIndexOffset: 300, title: `${b.name} · ${pl.label.split(',')[0]}`,
        }).bindPopup(transportPopup(b, end), POPUP_OPTS).addTo(markerLayer), ll, { color: dayCol });
        markers[key] = m;
        pts.push(ll); ground.push(ll);
      }
      return;
    }
    if (it.type === 'flight') {
      for (const [end, pl] of [['dep', it.place], ['arr', it.place2]]) {
        if (!pl) continue;
        const key = end === 'dep' ? it.id : `${it.id}:arr`;
        if (markers[key]) continue;
        const ll = LL(pl);
        const dayCol = it.date in dayIdx ? DAY_COLORS[dayIdx[it.date] % DAY_COLORS.length] : '';
        const m = rememberHome(L.marker(ll, {
          icon: pinIcon(L, { kind: 'flight', dayColor: dayCol, code: pl.code || '', dim: pinIsDim(it, mapDay, end) }),
          riseOnHover: true, zIndexOffset: 400, title: `${it.flightNo ? 'Vol ' + it.flightNo + ' · ' : ''}${pl.label.split(',')[0]}`,
        }).bindPopup(flightPopup(it, end), POPUP_OPTS).addTo(markerLayer), ll, { color: dayCol });
        markers[key] = m;
        pts.push(ll);
      }
      return;
    }
    if (it.type === 'transfer') {
      for (const [end, pl] of [['dep', it.place], ['arr', it.place2]]) {
        if (!pl) continue;
        const key = end === 'dep' ? it.id : `${it.id}:arr`;
        if (markers[key]) continue;
        const ll = LL(pl);
        const dayCol = it.date in dayIdx ? DAY_COLORS[dayIdx[it.date] % DAY_COLORS.length] : '';
        const m = rememberHome(L.marker(ll, {
          icon: pinIcon(L, { kind: 'transfer', dayColor: dayCol, dim: pinIsDim(it, mapDay, end) }),
          riseOnHover: true, zIndexOffset: 350, title: `${it.name || 'Transfert'} · ${pl.label.split(',')[0]}`,
        }).bindPopup(transferPopup(it, end), POPUP_OPTS).addTo(markerLayer), ll, { color: dayCol });
        markers[key] = m;
        pts.push(ll); ground.push(ll);
      }
      return;
    }
    if (!it.place || markers[it.id]) return;
    const ll = LL(it.place);
    const dayKey = it.type === 'hotel' ? (it.checkIn || '') : (it.date || '');
    const dayCol = dayKey in dayIdx ? DAY_COLORS[dayIdx[dayKey] % DAY_COLORS.length]
      : (it.type === 'activity' && it.date in dayIdx ? DAY_COLORS[dayIdx[it.date] % DAY_COLORS.length] : '');
    // Activités : icône du type + anneau du jour ; le n° reste un petit badge.
    const kind = pinKind(it);
    const m = rememberHome(L.marker(ll, {
      icon: pinIcon(L, {
        kind,
        dayColor: dayCol,
        badge: kind === 'activity' || kind === 'restaurant' ? (num[it.id] || '') : '',
        dim: pinIsDim(it, mapDay),
      }),
      riseOnHover: true, zIndexOffset: it.type === 'hotel' ? 500 : 0, title: it.name,
    }).bindPopup(popupHtml(it), POPUP_OPTS).addTo(markerLayer), ll, { color: dayCol });
    markers[it.id] = m;
    pts.push(ll); ground.push(ll);
  };
  for (const it of visible) addItemMarker(it);
  // Jour filtré (chip ou focus accordion) : point de départ du trajet inter-jours
  if (mapDay) {
    const link = inboundLink(trip, mapDay, days);
    if (link) {
      addItemMarker(link.from.item, [link.from.end || 'dep']);
      pts.push(LL(link.from.pt));
    }
  }
  // Vue d'ensemble : cadrage sur les étapes au sol ; jour ciblé : ce jour (les autres restent dessinés, estompés).
  const fitPts = mapDay ? pointsForDay(trip, mapDay, days) : (ground.length ? ground : pts);
  lastBounds = fitPts.length ? L.latLngBounds(fitPts) : null;
  clusterOn = true;
  recluster();
  drawRoutes();
  const key = (mapDay || 'all') + '|' + mapPart + '|' + fitPts.map((p) => p.join(',')).sort().join(';');
  if (key !== lastFitKey) { lastFitKey = key; fitMap(); }
  renderMapFocusBadge();
  renderMapPartsControl();
}

function dayRouteEmphasis(d, mapDay) {
  if (!mapDay) return 'quiet';
  return d === mapDay ? 'full' : 'dim';
}
function routeSegments(trip) {
  const days = tripDays(trip);
  const mapDay = effectiveMapDay();
  const mapPart = mapDay ? 'all' : effectiveMapPart(trip);
  const list = mapPart === 'all' ? days : days.filter((d) => dayParts(trip, d).some((p) => p.id === mapPart));
  const segs = [], flights = new Map();
  for (const d of list) {
    const plan = mapPart === 'all' ? dayPlan(trip, d) : dayPlanForPart(trip, d, mapPart);
    const { chains, flights: fl } = splitRoute(plan.route);
    const idx = Math.max(0, days.indexOf(d));
    const color = DAY_COLORS[idx % DAY_COLORS.length];
    const nextColor = DAY_COLORS[(idx + 1) % DAY_COLORS.length];
    const prevColor = DAY_COLORS[Math.max(0, idx - 1) % DAY_COLORS.length];
    const emphasis = dayRouteEmphasis(d, mapDay);
    const dim = emphasis === 'dim';
    for (const c of chains) segs.push({ pts: c.map((n) => [n.pt.lat, n.pt.lon]), color, colorEnd: nextColor, inter: false, dim, emphasis });
    for (const f of fl) flights.set(f.item.id, { ...f, dim, emphasis });
    // Trajet depuis la veille (ou le dernier jour avec lieux) → premier lieu du jour
    const link = inboundLinkForPart(trip, d, days, mapPart === 'all' ? '' : mapPart);
    if (link) {
      segs.push({
        pts: [[link.from.pt.lat, link.from.pt.lon], [link.to.pt.lat, link.to.pt.lon]],
        color: prevColor,
        colorEnd: color,
        inter: true,
        prelude: !!(mapDay && d === mapDay),
        dim,
        emphasis,
      });
    }
  }
  for (const it of trip.items) {
    if (mapPart !== 'all' && !mapDay && itemPartId(it) !== mapPart) continue;
    if (isJump(it) && !it.date && it.place && it.place2 && !flights.has(it.id)) {
      const emphasis = mapDay ? 'dim' : 'quiet';
      flights.set(it.id, { item: it, from: it.place, to: it.place2, kind: jumpKind(it), dim: emphasis === 'dim', emphasis });
    }
  }
  return { segs, flights: [...flights.values()] };
}

// Arc de vol : route orthodromique (grand cercle, le vrai trajet des avions : Paris → New York passe
// par le nord) + léger décalage à gauche du sens de vol pour qu'un aller-retour dessine deux arcs distincts.
function greatCircle(from, to, n = 64) {
  const r = Math.PI / 180;
  const [la1, lo1, la2, lo2] = [from.lat * r, from.lon * r, to.lat * r, to.lon * r];
  const d = 2 * Math.asin(Math.sqrt(Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2));
  const pts = [];
  let prev = null;
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    let lat, lon;
    if (d < 1e-6) { lat = from.lat; lon = from.lon; } else {
      const A = Math.sin((1 - t) * d) / Math.sin(d), B = Math.sin(t * d) / Math.sin(d);
      const x = A * Math.cos(la1) * Math.cos(lo1) + B * Math.cos(la2) * Math.cos(lo2);
      const y = A * Math.cos(la1) * Math.sin(lo1) + B * Math.cos(la2) * Math.sin(lo2);
      const z = A * Math.sin(la1) + B * Math.sin(la2);
      lat = Math.atan2(z, Math.hypot(x, y)) / r; lon = Math.atan2(y, x) / r;
    }
    // longitudes continues (passage de l'antiméridien, ex. Tokyo → Honolulu)
    if (prev != null) while (lon - prev > 180) lon -= 360;
    if (prev != null) while (lon - prev < -180) lon += 360;
    prev = lon;
    pts.push([lat, lon]);
  }
  return pts;
}
function flightArc(f) {
  const gc = greatCircle({ lat: f.from.lat, lon: wrapLon(f.from.lon) }, f.to);
  const P = gc.map((p) => map.project(p, 3));
  const a = P[0], b = P[P.length - 1], d = b.subtract(a);
  const len = Math.hypot(d.x, d.y) || 1;
  const nrm = L.point(d.y / len, -d.x / len); // à gauche du sens de vol (écran)
  const bump = Math.min(len * 0.14, 160);
  const pts = P.map((p, k) => map.unproject(p.add(nrm.multiplyBy(bump * Math.sin((Math.PI * k) / (P.length - 1)))), 3));
  const mid = Math.floor(pts.length / 2);
  const p1 = map.project(pts[mid - 1], 3), p2 = map.project(pts[mid + 1], 3);
  const angle = (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI + 90; // avion pointant vers le haut
  return { pts, apex: pts[mid], angle };
}

const planeSvg = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 2c.8 0 1.4.9 1.4 2v5.2l7.6 4.5v2l-7.6-2.3v4.9l2.2 1.6V21L12 20l-3.6 1v-1.1l2.2-1.6v-4.9L3 15.7v-2l7.6-4.5V4c0-1.1.6-2 1.4-2z"/></svg>';
let refreshTimer = null, paneDirty = false, lastPaneRefresh = 0, baseLayers = null;
// Itinéraires calculés : la carte est redessinée au fil de l'eau, mais la liste (renderPane) une seule fois
// quand tous les calculs sont terminés (au plus toutes les 10 s pendant un long calcul) : évite le clignotement.
function scheduleRouteRefresh(mode) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (state.mode !== mode) return;
    if (state.dragging) { state.renderQueued = true; return; }
    const t = getTrip();
    if (!t) return;
    drawRoutes();
    if (paneDirty && (pendingRoutes() === 0 || Date.now() - lastPaneRefresh > 10000)) {
      paneDirty = false; lastPaneRefresh = Date.now();
      renderPane(t, tripDays(t));
    }
  }, 300);
}
function onRouteResult(mode) {
  return (res) => {
    if (!getTrip() || state.mode !== mode) return;
    if (res) paneDirty = true;
    if (res || (paneDirty && pendingRoutes() === 0)) scheduleRouteRefresh(mode);
  };
}
function drawRoutes() {
  if (!map) return;
  const trip = getTrip();
  routeLayer.clearLayers();
  hookRouteStyleZoom(map, () => drawRoutes());
  const mode = state.mode;
  const dark = document.documentElement.dataset.theme === 'dark';
  const groundKind = mode === 'foot' ? 'walk' : 'drive';
  const { segs, flights } = routeSegments(trip);
  const jumpPaint = (kind, pts, extra = {}) => paintPath(routeLayer, pts, { kind, dark, map, dim: !!extra.dim, emphasis: extra.emphasis });
  for (const f of flights) {
    if (f.kind === 'ferry') {
      // traversée : trait pointillé direct + bateau au milieu
      const pts = [LL(f.from), LL(f.to)];
      jumpPaint('ferry', pts, f);
      L.marker([(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2], {
        icon: L.divIcon({ className: 'plane-wrap', html: `<div class="plane-ico ship-ico">${icon('ship', 16)}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] }),
        interactive: true, keyboard: false, title: f.item.name,
      }).on('click', () => openMarker(markers[f.item.id])).addTo(routeLayer);
      continue;
    }
    if (f.kind === 'train') {
      // train : trait plein (rail) + train au milieu
      const pts = [LL(f.from), LL(f.to)];
      jumpPaint('train', pts, f);
      L.marker([(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2], {
        icon: L.divIcon({ className: 'plane-wrap', html: `<div class="plane-ico train-ico">${icon('train', 16)}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] }),
        interactive: true, keyboard: false, title: f.item.name,
      }).on('click', () => openMarker(markers[f.item.id])).addTo(routeLayer);
      continue;
    }
    if (f.kind === 'transfer') {
      const pts = [LL(f.from), LL(f.to)];
      jumpPaint('transfer', pts, f);
      L.marker([(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2], {
        icon: L.divIcon({ className: 'plane-wrap', html: `<div class="plane-ico xfer-ico">${icon('taxi', 16)}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] }),
        interactive: true, keyboard: false, title: f.item.name || 'Transfert',
      }).on('click', () => openMarker(markers[f.item.id])).addTo(routeLayer);
      continue;
    }
    const arc = flightArc(f);
    // passage de l'antiméridien : l'arc est aussi tracé sur la copie voisine du monde, pour rejoindre chaque aéroport
    const end = arc.pts[arc.pts.length - 1].lng, shift = Math.round((end - wrapLon(f.to.lon)) / 360) * 360;
    for (const off of shift ? [0, -shift] : [0]) {
      const pts = off ? arc.pts.map((p) => [p.lat, p.lng + off]) : arc.pts;
      jumpPaint('flight', pts, f);
    }
    L.marker(arc.apex, {
      icon: L.divIcon({ className: 'plane-wrap', html: `<div class="plane-ico" style="transform: rotate(${arc.angle.toFixed(1)}deg)">${planeSvg}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] }),
      interactive: true, keyboard: false, title: f.item.flightNo ? `Vol ${f.item.flightNo}` : 'Vol',
    }).on('click', () => openMarker(markers[f.item.id])).addTo(routeLayer);
  }
  let osrmUsed = false;
  for (const seg of segs) {
    const r = cachedRoute(mode, seg.pts);
    if (r && r.src !== 'g') osrmUsed = true;
    const prelude = !!(seg.inter && seg.prelude);
    if (r) {
      if (r.src !== 'g') upgradeRoute(mode, seg.pts).then(onRouteResult(mode)); // OSRM en cache -> Google si dispo
      paintPath(routeLayer, shiftCoords(r.coords), {
        kind: groundKind, color: seg.color, colorEnd: seg.colorEnd || seg.color,
        dark, dim: !!seg.dim, emphasis: seg.emphasis, prelude, map,
      });
    } else {
      paintPath(routeLayer, shiftCoords(seg.pts), {
        kind: groundKind, color: seg.color, colorEnd: seg.colorEnd || seg.color,
        dark, pending: true, dim: !!seg.dim, emphasis: seg.emphasis, prelude, map,
      });
      getRoute(mode, seg.pts).then(onRouteResult(mode));
    }
  }
  baseLayers?.setOsrmCredit(osrmUsed);
  refreshMapboxOverlays();
}

function fitMap(animate = false) {
  if (!map) return;
  map.invalidateSize({ animate: false });
  const trip = getTrip();
  const pad = isDesktop() ? [60, 60] : [50, 50];
  if (lastBounds) {
    if (lastBounds.getNorthEast().equals(lastBounds.getSouthWest())) map.setView(lastBounds.getCenter(), 15, { animate });
    else map.fitBounds(lastBounds, { padding: pad, maxZoom: 16, animate });
  } else if (trip?.destination) map.setView([trip.destination.lat, trip.destination.lon], 12, { animate });
  else map.setView([46.6, 2.4], 5, { animate });
}

function focusItem(id) {
  const m = markers[id] || markers[`${id}:arr`];
  if (!m) {
    const it = getTrip().items.find((i) => i.id === id);
    if (it && !it.place && !it.place2) { toast(it.type === 'flight' ? 'Aéroports non localisés : modifiez le vol pour les choisir' : it.type === 'transport' ? 'Lieux non localisés : modifiez le transport pour les choisir' : 'Ce lieu n’est pas localisé : modifiez-le pour choisir une adresse'); return; }
    // élément hors du filtre de jour / focus accordion → afficher tout le voyage
    if (state.day !== 'all') { state.day = 'all'; state.focusDay = null; updateTrip(); return focusItem(id); }
    if (state.focusDay) { applyMapFocus(null); return focusItem(id); }
    return;
  }
  if (!isDesktop()) setTab('map');
  const it = getTrip().items.find((i) => i.id === id);
  if ((isJump(it) || isCar(it)) && markers[id] && markers[`${id}:arr`]) {
    // vol : on montre tout le trajet aérien
    const b = L.latLngBounds([markers[id].getLatLng(), markers[`${id}:arr`].getLatLng()]);
    setTimeout(() => { map.flyToBounds(b, { padding: [70, 70], duration: 0.7 }); setTimeout(() => openMarker(markers[id]), 750); }, 60);
    return;
  }
  setTimeout(() => { map.flyTo(m.getLatLng(), Math.max(map.getZoom(), 15), { duration: 0.6 }); setTimeout(() => openMarker(m), 650); }, 60);
}

// Fait défiler la liste jusqu'à un élément et le met en évidence (lien depuis une notification)
function revealItem(id, { map: withMap = true } = {}) {
  if (!isDesktop()) setTab('list');
  const el = app.querySelector(`.tl-item[data-id="${CSS.escape(id)}"]`);
  if (!el) { state.day = 'all'; updateTrip(); }
  const node = app.querySelector(`.tl-item[data-id="${CSS.escape(id)}"]`);
  if (!node) return;
  node.scrollIntoView({ block: 'center', behavior: 'smooth' });
  node.classList.add('flash');
  setTimeout(() => node.classList.remove('flash'), 2200);
  if (isDesktop() && withMap) focusItem(id);
}

/* ===================== Documents (cartes d'embarquement…) ===================== */
function openDocs(itemId, startId) {
  const trip = getTrip();
  const it = trip?.items.find((i) => i.id === itemId);
  if (!it?.attachments?.length) return;
  openViewer({
    trip, item: structuredClone(it), startId,
    onRemove: (att) => {
      mutate(trip.id, [{ op: 'removeAttachment', id: it.id, attId: att.id }]);
      toast('Document supprimé');
    },
  });
}

// Ajoute des fichiers à un élément : copie locale immédiate (hors-ligne), envoi au serveur si partagé
async function attachFiles(tripId, itemId, files, kind) {
  const trip = findTrip(tripId);
  const it = trip?.items.find((i) => i.id === itemId);
  if (!it) return [];
  const room = LIMITS.attachments - (it.attachments?.length || 0);
  if (files.length > room) toast(`${LIMITS.attachments} documents maximum par élément`, { type: 'error' });
  const added = [];
  for (const file of [...files].slice(0, Math.max(0, room))) {
    try {
      const prep = await prepareFile(file);
      const att = { id: newFileId(), name: prep.name, mime: prep.mime, size: prep.size, kind, at: Date.now() };
      await saveLocal(att.id, { blob: prep.blob, mime: prep.mime, name: prep.name, tripId });
      added.push(att);
    } catch (e) { toast(e.message || 'Fichier illisible', { type: 'error' }); }
  }
  if (!added.length) return [];
  mutate(tripId, added.map((att) => ({ op: 'addAttachment', id: itemId, att })));
  if (findTrip(tripId)?.shared) added.forEach((a) => enqueueUpload(tripId, a.id));
  return added;
}

function filePicker({ capture = false, multiple = true } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = capture ? 'image/*' : 'application/pdf,image/*,.heic,.heif';
    if (capture) input.setAttribute('capture', 'environment'); // appareil photo arrière sur mobile
    input.multiple = multiple && !capture;
    input.style.display = 'none';
    input.onchange = () => { resolve([...input.files]); input.remove(); };
    input.oncancel = () => { resolve([]); input.remove(); };
    document.body.appendChild(input);
    input.click();
  });
}

async function pickPass(itemId) {
  const tripId = state.tripId;
  const files = await filePicker();
  if (!files.length) return;
  const added = await attachFiles(tripId, itemId, files, 'boarding');
  if (added.length) {
    vibrate(12);
    toast(added.length > 1 ? `${added.length} cartes d’embarquement ajoutées` : 'Carte d’embarquement ajoutée · disponible hors-ligne', {
      action: { label: 'Voir', fn: () => openDocs(itemId, added[0].id) },
    });
  }
}

// Voyage partagé : télécharge à l'avance les cartes d'embarquement (aéroport sans réseau…)
const prefetchRetry = {};
function prefetchDocs(trip, attempt = 0) {
  if (!trip) return;
  const hasPdf = trip.items.some((i) => (i.attachments || []).some((a) => a.mime === 'application/pdf'));
  if (hasPdf) import('./pdfview.js').then((m) => m.warm()).catch(() => {});
  if (!trip.shared) return;
  clearTimeout(prefetchRetry[trip.id]);
  prefetchTrip(trip).then(({ n, pending }) => {
    if (n && state.tripId === trip.id) markOffline(app);
    // document annoncé mais pas encore envoyé par son auteur : on réessaie un peu plus tard
    if (pending && attempt < 8) prefetchRetry[trip.id] = setTimeout(() => prefetchDocs(findTrip(trip.id), attempt + 1), Math.min(30000, 3000 * 2 ** attempt));
  }).catch(() => {});
}

onUploadsChange(({ error }) => {
  if (error) toast(`Document non envoyé : ${error}`, { type: 'error' });
  if (state.tripId) markOffline(app);
});

/* ================================ Rappels ================================ */
// iPhone / iPad : les notifications web n'existent que pour l'app ajoutée à l'écran d'accueil (iOS 16.4+)
function iosGuideHtml(compact = false) {
  return `<div class="ios-guide">
    <p class="ios-title">${icon('phone', 18)}<span>Sur iPhone, installez d’abord Voyage sur l’écran d’accueil</span></p>
    <ol>
      <li><span class="ios-n">1</span><span>Dans Safari, touchez <b class="ios-key">${icon('iosShare', 16)} Partager</b></span></li>
      <li><span class="ios-n">2</span><span>Choisissez <b class="ios-key">${icon('plusSquare', 16)} Sur l’écran d’accueil</b>, puis <b>Ajouter</b></span></li>
      <li><span class="ios-n">3</span><span>Ouvrez Voyage depuis la nouvelle icône et activez les notifications</span></li>
    </ol>
    <p class="tiny muted">iOS 16.4 ou plus récent. Vos voyages et documents restent sur l’iPhone${compact ? ' ; en attendant, utilisez le calendrier ci-dessous' : ''}.</p>
  </div>`;
}

const fmtWhen = (ms) => {
  const d = new Date(ms), t = today(), day = iso(d);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${day === t ? 'Aujourd’hui' : day === addDays(t, 1) ? 'Demain' : fmtChip(day)} · ${hm}`;
};

function openNotifSettings() {
  let exactState = null; // Android 12+ : autorisation « Alarmes et rappels »
  const statusHtml = () => {
    const p = permission(), st = pushState();
    let cls = 'warn', ico = 'bellOff', title, sub = '', btn = '';
    if (needsInstallForNotif()) { title = 'Installez l’app pour recevoir les notifications'; sub = 'Safari ne peut pas en afficher sans installation.'; }
    else if (isNative && p === 'denied') { title = 'Notifications bloquées'; sub = 'Autorisez-les dans Réglages → Voyage → Notifications, puis revenez dans l’app.'; }
    else if (isNative && p === 'granted') { cls = 'ok'; ico = 'bellRing'; title = 'Activées, même application fermée'; sub = 'Les rappels sont programmés sur ce téléphone : ils arrivent à l’heure dite, même hors-ligne et sans serveur.'; }
    else if (p === 'unsupported') { title = 'Notifications indisponibles'; sub = 'Ce navigateur ne les gère pas : utilisez l’export calendrier des vols.'; }
    else if (p === 'denied') { title = 'Notifications bloquées'; sub = 'Autorisez-les dans les réglages du navigateur (icône à gauche de l’adresse, ou Réglages → Notifications sur téléphone).'; }
    else if (p === 'default') { cls = ''; ico = 'bell'; title = 'Notifications désactivées'; sub = 'Activez-les pour les rappels de vol et le récap de la veille.'; btn = `<button class="btn small" id="nsEnable">${icon('bellRing', 16)} Activer</button>`; }
    else if (st?.ok) { cls = 'ok'; ico = 'bellRing'; title = 'Activées, même application fermée'; sub = 'Le serveur Voyage envoie vos rappels à l’heure dite (connexion internet nécessaire à ce moment-là).'; }
    else { cls = 'ok'; ico = 'bellRing'; title = 'Activées sur cet appareil'; sub = pushSupported() && st?.error !== 'unavailable' ? 'Elles s’affichent quand Voyage est ouvert ou en arrière-plan.' : 'Elles s’affichent quand Voyage est ouvert ou en arrière-plan (envoi app fermée indisponible sur ce serveur ou ce navigateur).'; }
    const exact = isNative && p === 'granted' && exactState && exactState !== 'granted'
      ? `<div class="ns-status warn"><span class="ns-ico">${icon('bell', 22)}</span><div><strong>Heure exacte non autorisée</strong><small>Android peut retarder un rappel de quelques minutes. Autorisez « Alarmes et rappels » pour Voyage.</small></div><button class="btn small" id="nsExact">Autoriser</button></div>` : '';
    return `<div class="ns-status ${cls}"><span class="ns-ico">${icon(ico, 22)}</span><div><strong>${title}</strong><small>${sub}</small></div>${btn}</div>${exact}${needsInstallForNotif() ? iosGuideHtml() : ''}`;
  };
  const upcomingHtml = () => {
    const list = upcomingReminders(trips).filter((r) => r.until > Date.now()).slice(0, 6);
    if (!list.length) return `<p class="muted tiny ns-empty">Aucune notification programmée. Seules les étapes marquées « Réservé » en ont : touchez la cloche d’un vol réservé.</p>`;
    return `<ul class="ns-list">${list.map((r) => {
      const tid = r.url.match(/#\/voyage\/([^/]+)/)?.[1];
      const t = findTrip(tid);
      return `<li><span class="ns-kind ${r.id.startsWith('recap|') ? 'recap' : ''}">${icon(r.id.startsWith('recap|') ? 'calendar' : 'plane', 15)}</span>
        <div><strong>${esc(r.title.replace(/ · (dans .*|demain)$/, ''))}</strong><small>${esc(fmtWhen(Math.max(r.at, Date.now())))}${t ? ` · ${esc(t.name)}` : ''}</small></div>
        ${r.id.startsWith('recap|') ? '' : `<button class="icon-btn small" data-cancel="${esc(r.id)}" aria-label="Annuler ce rappel" title="Annuler ce rappel">${icon('x', 16)}</button>`}</li>`;
    }).join('')}</ul>`;
  };
  const prefs = getPrefs();
  const { el } = openSheet('Notifications', `
    <div id="nsStatus">${statusHtml()}</div>
    <h3 class="ns-h">Ce que vous recevez</h3>
    <div class="ns-group">
      <label class="ns-row"><div><strong>Rappel avant chaque nouveau vol</strong><small>Réglable vol par vol avec la cloche. Seuls les vols marqués « Réservé » déclenchent un rappel.</small></div>
        <select id="nsLead" aria-label="Rappel par défaut"><option value="0">Aucun</option>${LEADS.map((l) => `<option value="${l.v}" ${prefs.defaultLead === l.v ? 'selected' : ''}>${esc(l.label.replace(' avant', '').replace('La veille (24 h)', '24 h'))}</option>`).join('')}</select></label>
      <label class="ns-row"><div><strong>Récap la veille du départ</strong><small>À 19 h : vols, hôtel et activités réservés du lendemain, carte d’embarquement prête ou non</small></div>
        <span class="switch"><input type="checkbox" id="nsRecap" ${prefs.recap ? 'checked' : ''}><i></i></span></label>
      ${isNative ? '' : `<label class="ns-row"><div><strong>Modifications des voyages</strong><small>Quand quelqu’un d’autre change un horaire de vol, ajoute ou supprime quelque chose</small></div>
        <span class="switch"><input type="checkbox" id="nsChanges" ${prefs.changes ? 'checked' : ''}><i></i></span></label>`}
      <label class="ns-row"><div><strong>Changements de vol</strong><small>Porte, terminal, embarquement, retard ou annulation (suivi automatique)</small></div>
        <span class="switch"><input type="checkbox" id="nsFlightAlerts" ${prefs.flightAlerts !== false ? 'checked' : ''}><i></i></span></label>
    </div>
    <h3 class="ns-h">Prochaines notifications</h3>
    <div id="nsUpcoming">${upcomingHtml()}</div>
    <div class="form-actions">
      <button class="btn ghost" id="nsTest" ${notifSupported() ? '' : 'disabled'}>${icon('bell', 18)} Envoyer un test</button>
    </div>
    <p class="tiny muted">${isNative ? 'Réglages propres à ce téléphone. Les rappels sont enregistrés dans le système : ils restent programmés après un redémarrage, sans réseau.' : 'Réglages propres à cet appareil. Pour une alerte garantie même sans réseau, ajoutez aussi vos vols au calendrier (menu ⋯ d’un voyage).'}</p>`);
  const refresh = () => { if (!el.isConnected) return; el.querySelector('#nsStatus').innerHTML = statusHtml(); el.querySelector('#nsUpcoming').innerHTML = upcomingHtml(); bindEnable(); };
  const resync = () => (isNative ? syncLocalNow().then(refresh, refresh) : permission() === 'granted' && pushSupported() ? syncPush(() => trips).then(refresh, refresh) : refresh());
  const bindEnable = () => {
    el.querySelector('#nsExact')?.addEventListener('click', async () => { exactState = await openExactAlarmSettings(); refresh(); });
    bindEnableBtn();
  };
  if (isNative) {
    refreshLocalPermission().then(async (p) => { if (p === 'granted') exactState = await exactAlarmState(); refresh(); });
  }
  const bindEnableBtn = () => el.querySelector('#nsEnable')?.addEventListener('click', async () => {
    const p = await askPermission();
    if (p === 'granted') { toast('Notifications activées'); reminderTick?.(); if (isNative) exactState = await exactAlarmState(); }
    resync(); if (state.tripId) queueRender(); else renderHome();
  });
  bindEnable();
  el.querySelector('#nsLead').onchange = (e) => { setPrefs({ defaultLead: +e.target.value }); toast(+e.target.value ? `Nouveaux vols : rappel ${leadShort(+e.target.value)} avant` : 'Pas de rappel automatique pour les nouveaux vols'); };
  el.querySelector('#nsRecap').onchange = (e) => { setPrefs({ recap: e.target.checked }); resync(); };
  if (el.querySelector('#nsChanges')) el.querySelector('#nsChanges').onchange = (e) => { setPrefs({ changes: e.target.checked }); resync(); };
  el.querySelector('#nsFlightAlerts').onchange = (e) => { setPrefs({ flightAlerts: e.target.checked }); toast(e.target.checked ? 'Alertes de vol activées' : 'Alertes de vol désactivées'); };
  el.querySelector('#nsUpcoming').addEventListener('click', (e) => {
    const id = e.target.closest('[data-cancel]')?.dataset.cancel;
    if (!id) return;
    const r = getReminder(id);
    setReminder(r?.tripId, id, 0); refresh(); queueRender();
    toast('Rappel annulé', { action: r ? { label: 'Annuler', fn: () => { setReminder(r.tripId, id, r.lead); refresh(); queueRender(); } } : undefined });
  });
  el.querySelector('#nsTest').onclick = async () => {
    const p = await askPermission();
    refresh();
    if (p !== 'granted') return toast(needsInstallForNotif() ? 'Installez d’abord Voyage sur l’écran d’accueil' : 'Notifications non autorisées sur cet appareil', { type: 'error' });
    await showNotification({ title: '✈️ Voyage · notification de test', body: 'Les rappels de vol s’afficheront comme ceci et ouvriront la carte d’embarquement.', url: './', tag: 'voyage-test', hasPass: false });
    toast('Notification envoyée');
  };
  if (permission() === 'granted' && (pushSupported() || isNative)) resync();
}
function openReminderSheet(itemId) {
  const trip = getTrip();
  const it = trip.items.find((i) => i.id === itemId);
  if (!it) return;
  const dep = flightDeparture(it);
  const flight = it.type === 'flight';
  const cur = getReminder(it.id);
  const label = flight ? `vol ${it.flightNo || ''}`.trim() : `« ${it.name} »`;
  const permHtml = () => {
    const p = permission();
    if (!isBookedItem(findTrip(trip.id)?.items.find((i) => i.id === it.id))) return `<p class="perm warn">${icon('calendarCheck', 16)}<span>Ce rappel ne partira que lorsque ${flight ? 'le vol' : 'l’étape'} sera marqué${flight ? '' : 'e'} <strong>« Réservé »</strong>. <button type="button" class="link-btn" id="markBookedNow">Marquer comme réservé</button></span></p>`;
    if (needsInstallForNotif()) return iosGuideHtml(true);
    if (p === 'unsupported') return `<p class="perm warn">${icon('bell', 16)}<span>Ce navigateur ne gère pas les notifications. Utilisez le calendrier ci-dessous.</span></p>`;
    if (p === 'denied') return `<p class="perm warn">${icon('bell', 16)}<span>Notifications bloquées pour ce site. Autorisez-les dans les réglages du navigateur (icône à gauche de l’adresse), ou utilisez le calendrier.</span></p>`;
    if (isNative && p === 'denied') return `<p class="perm warn">${icon('bell', 16)}<span>Notifications bloquées pour Voyage. Autorisez-les dans les réglages du téléphone, ou utilisez le calendrier.</span></p>`;
    if (isNative && p === 'granted') return localCovers(it.id)
      ? `<p class="perm ok">${icon('check', 16)}<span>Rappel programmé sur ce téléphone : il arrivera <strong>même application fermée et hors-ligne</strong>.</span></p>`
      : `<p class="perm ok">${icon('check', 16)}<span>Notifications autorisées sur ce téléphone.</span></p>`;
    if (isNative) return `<p class="perm">${icon('bell', 16)}<span>Le téléphone vous demandera l’autorisation d’afficher des notifications.</span></p>`;
    if (p === 'granted') return pushCovers(it.id)
      ? `<p class="perm ok">${icon('check', 16)}<span>Rappel programmé : il arrivera <strong>même application fermée</strong>.</span></p>`
      : `<p class="perm ok">${icon('check', 16)}<span>Notifications autorisées sur cet appareil.</span></p>`;
    return `<p class="perm">${icon('bell', 16)}<span>Votre navigateur vous demandera l’autorisation d’afficher des notifications.</span></p>`;
  };
  const opensPass = flight && it.attachments?.some((a) => a.kind === 'boarding' || a.kind === 'ticket') ? ', et ouvre directement la carte d’embarquement' : '';
  const noteHtml = () => isNative
    ? `Le rappel est enregistré dans <strong>ce téléphone</strong> : il s’affiche à l’heure prévue, même app fermée, en mode avion ou sans serveur${opensPass}.`
    : pushCovers(it.id)
    ? `Le serveur Voyage enverra la notification à <strong>cet appareil</strong> à l’heure prévue, même téléphone verrouillé${opensPass}. Une connexion internet est nécessaire à ce moment-là : par sécurité, vous pouvez aussi ajouter ${flight ? 'le vol' : 'l’activité'} à votre calendrier.`
    : `Le rappel s’affiche sur <strong>cet appareil</strong> tant que Voyage est ouvert ou en arrière-plan${opensPass}. Pour une alerte garantie même téléphone verrouillé et app fermée, ajoutez aussi ${flight ? 'le vol' : 'l’activité'} à votre calendrier.`;
  const refresh = () => { if (!el.isConnected) return; el.querySelector('#permBox').innerHTML = permHtml(); el.querySelector('#remindNote').innerHTML = noteHtml(); };
  const { el, close } = openSheet('Rappel', `
    <div class="remind-head">
      <span class="remind-ico">${icon('bellRing', 24)}</span>
      <div><strong>Me rappeler le ${esc(label)}</strong>
      <small>${dep ? `Départ ${esc(fmtDayLong(it.date).toLowerCase())} à ${esc(it.time.replace(':', ' h '))}` : 'Date ou heure de départ manquante'}</small></div>
    </div>
    ${dep ? `
    <div class="lead-list" role="radiogroup" aria-label="Quand me rappeler">
      ${[{ v: 0, label: 'Pas de rappel' }, ...LEADS].map((l) => `<button type="button" role="radio" data-lead="${l.v}" aria-checked="${(cur?.lead || 0) === l.v}">${esc(l.label)}<span class="radio"></span></button>`).join('')}
    </div>
    <div id="permBox">${permHtml()}</div>
    <p class="tiny muted remind-note" id="remindNote">${noteHtml()}</p>
    <div class="form-actions remind-actions">
      <button class="btn ghost" id="testNotif" ${notifSupported() ? '' : 'disabled'}>${icon('bell', 18)} Tester</button>
      <button class="btn" id="icsBtn">${icon('calendarPlus', 18)} Ajouter au calendrier</button>
    </div>` : `<p class="muted">Indiquez la date et l’heure de départ pour programmer un rappel.</p>
    <div class="form-actions"><button class="btn" id="editIt">${icon('edit', 18)} Modifier ${flight ? 'le vol' : 'l’activité'}</button></div>`}
  `);
  el.querySelector('#editIt')?.addEventListener('click', () => { close(); openItemForm(it.id); });
  el.addEventListener('click', (e) => {
    if (!e.target.closest('#markBookedNow')) return;
    toggleBooked(trip.id, it.id); // cocher « Réservé » programme le rappel déjà réglé
    toast('Marqué comme réservé : le rappel est actif');
    reminderTick?.(); refresh(); if (isNative) syncLocalNow().then(refresh, refresh);
  });
  el.querySelectorAll('[data-lead]').forEach((b) => (b.onclick = async () => {
    const lead = +b.dataset.lead;
    el.querySelectorAll('[data-lead]').forEach((x) => x.setAttribute('aria-checked', x === b));
    if (lead) {
      const p = await askPermission();
      el.querySelector('#permBox').innerHTML = permHtml();
      if (p !== 'granted') { toast('Notifications non autorisées : ajoutez plutôt le rappel à votre calendrier', { type: 'error', duration: 4500 }); }
    }
    setReminder(trip.id, it.id, lead);
    reminderTick?.();
    queueRender();
    if (isNative) syncLocalNow().then(refresh, refresh);
    else if (permission() === 'granted' && pushSupported()) syncPush(() => trips).then(refresh, refresh);
    else refresh();
    const booked = isBookedItem(findTrip(trip.id)?.items.find((i) => i.id === it.id));
    if (lead && !booked) toast('Rappel enregistré : il s’activera quand ce sera marqué « Réservé »');
    else if (lead && permission() === 'granted') toast(`Rappel programmé ${leadShort(lead)} avant le départ`);
    else if (!lead) toast('Rappel désactivé');
  }));
  el.querySelector('#testNotif')?.addEventListener('click', async () => {
    const p = await askPermission();
    el.querySelector('#permBox').innerHTML = permHtml();
    if (p !== 'granted') return toast('Notifications non autorisées sur cet appareil', { type: 'error' });
    const c = notifContent(trip, it, Math.min(Date.now(), dep.getTime() - (getReminder(it.id)?.lead || 180) * 60000));
    c.title = `Test · ${c.title}`;
    c.tag = `voyage-test-${it.id}`;
    try { await showNotification(c); toast('Notification envoyée'); } catch (e) { toast(`Échec : ${e.message}`, { type: 'error' }); }
  });
  el.querySelector('#icsBtn')?.addEventListener('click', () => {
    downloadIcs(flight ? `vol-${it.flightNo || it.name}` : it.name, buildIcs(trip, [it], () => getReminder(it.id)?.lead || (flight ? 180 : 60)));
    toast('Fichier calendrier téléchargé : ouvrez-le pour l’ajouter');
  });
}

function exportCalendar(trip) {
  const items = trip.items.filter((i) => i.type !== 'hotel' && i.date && i.time);
  if (!items.length) return toast('Aucun vol ni activité avec une date et une heure', { type: 'error' });
  downloadIcs(trip.name, buildIcs(trip, items, (i) => getReminder(i.id)?.lead || (i.type === 'flight' ? 180 : 0)));
  toast(`${items.length} événement${items.length > 1 ? 's' : ''} exporté${items.length > 1 ? 's' : ''} : ouvrez le fichier pour les ajouter`);
}


/* ============================== Sécurité / mot de passe ============================== */
async function fetchAuthStatus() {
  try {
    const r = await fetch('./api/auth/status', { cache: 'no-store' });
    if (!r.ok) return authState;
    authState = { ...authState, ...(await r.json()) };
  } catch { /* offline */ }
  return authState;
}

/** Efface les voyages en cache. Les tuiles de carte restent : les supprimer bloque la déconnexion. */
async function wipeDeviceCache() {
  try { await clearAllLocal(); } catch { /* */ }
  try { await clearLocalNotifications(); } catch { /* */ }
  try {
    const reg = await navigator.serviceWorker?.getRegistration?.();
    reg?.active?.postMessage({ type: 'clear-caches' });
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== 'voyage-tiles-v1').map((k) => caches.delete(k)));
  } catch { /* */ }
}

/** Confirmation avant de fermer la session de cet appareil, ou de toutes. */
function confirmLogout(all, { after } = {}) {
  const accounts = isAccountsMode(authState);
  const { el: dlg, close: closeDlg } = openSheet(all ? 'Déconnecter tous les appareils' : 'Se déconnecter', `
    <p>${accounts ? 'Vous devrez vous reconnecter pour rouvrir Voyage en ligne.' : 'Vous devrez ressaisir le mot de passe pour rouvrir Voyage en ligne.'}</p>
    <label class="row-check"><input type="checkbox" id="wipeLocal" checked>
      <span>Effacer aussi les voyages en cache sur cet appareil (IndexedDB / fichiers hors-ligne)</span></label>
    <p class="tiny muted">Recommandé sur un appareil partagé. Sur votre téléphone perso, vous pouvez laisser décoché pour rouvrir hors-ligne.</p>
    <div class="form-actions">
      <button class="btn ghost" data-close>Annuler</button>
      <button class="btn danger" id="confirmLogout">${icon('logOut', 18)} Déconnecter</button>
    </div>`);
  dlg.querySelector('#confirmLogout').onclick = async () => {
    const wipe = dlg.querySelector('#wipeLocal').checked;
    const btn = dlg.querySelector('#confirmLogout');
    btn.disabled = true;
    await Promise.all([
      fetch(all ? './api/auth/logout-all' : './api/auth/logout', { method: 'POST' }).catch(() => {}),
      accounts ? forgetGoogleSession(authState.providers) : Promise.resolve(),
      wipe ? wipeDeviceCache() : Promise.resolve(),
    ]);
    if (wipe) trips = [];
    closeDlg();
    if (after) after();
    goLogin();
  };
}

async function openSecuritySettings() {
  await fetchAuthStatus();
  let settings = { sessions: [] };
  try {
    const r = await fetch('./api/auth/settings', { cache: 'no-store' });
    if (r.ok) settings = await r.json();
  } catch { /* */ }
  const accounts = isAccountsMode(authState);
  const { el, close } = openSheet('Compte', `
    ${accounts ? accountSectionHtml(authState, settings) : '<p class="muted tiny">Le même mot de passe ouvre tous vos voyages sur chaque appareil. Les appareils déjà connectés restent utilisables hors-ligne.</p>'}
    <h3 class="ns-h">Session</h3>
    <p class="tiny muted">${(settings.sessions || []).length} appareil(s) connecté(s).</p>
    <button class="btn ghost block" id="logoutAllBtn">Déconnecter tous les appareils</button>
  `);
  if (accounts) wireAccountSection(el, authState, { onDeleted: async () => {
    try { await Promise.all([clearAllLocal(), forgetGoogleSession(authState.providers)]); } catch { /* */ }
    trips = []; close(); goLogin();
  } });
  el.querySelector('#logoutAllBtn').onclick = () => confirmLogout(true, { after: close });
}

/* ============================ Formulaire voyage ============================ */
/* ====================== « Organise-le pour moi » (IA) ====================== */
// Disponibilité : hors-ligne / non connecté (app native) → message clair, sans appeler le serveur.
async function aiStatus() {
  if (authState.tripOnly) return { ok: false, message: AI_OFFLINE_MSG };
  if (API_BASE && !authState.authenticated) return { ok: false, message: AI_OFFLINE_MSG };
  try {
    const r = await fetch('./api/ai/status', { cache: 'no-store' });
    if (r.status === 401 || r.status === 403) return { ok: false, message: AI_OFFLINE_MSG };
    const d = await r.json().catch(() => null);
    if (d?.usage) noteUsage(d.usage);
    if (!r.ok || !d || !d.enabled) return { ok: false, message: AI_DISABLED_MSG, retry: false };
    if (d.usage?.limit && d.usage.remaining === 0) return { ok: false, message: aiLimitMessage(d.usage.limit), retry: false };
    return { ok: true, mock: !!d.mock };
  } catch {
    return { ok: false, message: AI_OFFLINE_MSG };
  }
}

function openAI() {
  if (blockIfAiLimit()) return;
  openAIPlanner({
    status: aiStatus,
    usage: noteUsage,
    manual: (prefill) => openTripForm(null, prefill),
    profile: buildProfile(trips),
    create: async (raw) => {
      const t = { ...normalizeTrip(raw), id: accountSync() ? newTripId() : uid(), cover: '', ...(raw.aiTicket ? { aiTicket: raw.aiTicket } : {}) };
      trips.push(t); persist();
      location.hash = `#/voyage/${t.id}`;
      if (accountSync()) publishTrip(t).then((pub) => {
        if (pub?.id && pub.id !== t.id && state.tripId === t.id) location.replace(`#/voyage/${pub.id}`);
      });
      enrichPhotos(t.id);
      const d = t.destination;
      if (d) findPhoto({ ...(d.wiki || {}), name: d.label.split(',')[0], lat: d.lat, lon: d.lon })
        .then((url) => { const cur = findTrip(t.id) || findTrip(state.tripId); if (url && cur && !cur.cover) mutate(cur.id, [{ op: 'meta', fields: { cover: url } }]); })
        .catch(() => {});
      return t;
    },
    journey: (t, opts) => openTripJourney(t, opts),
  });
}

/* ===================== Parcours animé + choix des hôtels (après l'IA) ===================== */
// Hôtels et photos : Google Places relayé par le serveur (/api/places/hotels, /api/places/photo) ; la clé reste côté serveur.
async function placesJson(url) {
  const r = await fetch(url, { cache: 'no-store' });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(d?.error || 'Google indisponible'), { code: d?.code || (r.status === 503 ? 'places_unavailable' : 'error'), status: r.status });
  return d;
}
async function openTripJourney(t, { style = 'moyen', mock = false, startDelay = 0 } = {}) {
  const [{ openJourney }, { chooseHotelFields }] = await Promise.all([import('./journey.js'), import('./hotelroute.js')]);
  const tripOf = (itemId) => findTrip(t.id) || findTrip(state.tripId) || trips.find((x) => (x.items || []).some((i) => i.id === itemId));
  openJourney(t, {
    startDelay,
    style,
    // même fond que la carte du voyage (Google Maps via le chargeur commun, repli OpenStreetMap automatique)
    baseLayers: (m) => {
      m.attributionControl?.setPrefix(false);
      enableCompactAttribution(m);
      return attachBaseLayers(m, {
        osmAttribution: '&copy; contributeurs <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        osrmAttribution: '<a href="https://project-osrm.org">OSRM</a>',
      });
    },
    fetchHotels: async (stop) => {
      const q = new URLSearchParams({ lat: stop.lat.toFixed(5), lon: stop.lon.toFixed(5), city: stop.city, style });
      return (await placesJson(`./api/places/hotels?${q}`)).hotels || [];
    },
    photoSrc: async (name, w) => {
      const r = await fetch(`./api/places/photo?${new URLSearchParams({ name, w: String(w) })}`);
      if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) return '';
      return URL.createObjectURL(await r.blob());
    },
    // tracé routier de l'animation : OSRM (gratuit) directement, sans passer par Google Routes (payant) pour un simple décor
    road: async (a, b) => {
      const r = await fetch(`${MODES.driving.url}${a.lon.toFixed(5)},${a.lat.toFixed(5)};${b.lon.toFixed(5)},${b.lat.toFixed(5)}?overview=simplified&geometries=geojson&steps=false`, { signal: AbortSignal.timeout(3500) });
      const d = r.ok ? await r.json() : null;
      const c = d?.routes?.[0]?.geometry?.coordinates;
      return Array.isArray(c) && c.length > 1 ? c.map(([lon, lat]) => [lat, lon]) : null;
    },
    onChoose: (stop, chosen, others) => {
      const cur = tripOf(stop.itemId);
      const item = cur?.items.find((i) => i.id === stop.itemId);
      if (!item) return;
      mutate(cur.id, [{ op: 'patchItem', id: item.id, fields: chooseHotelFields(item, chosen, others, { style, nights: stop.nights }) }]);
    },
    onClose: ({ chosen }) => {
      toast(mock ? 'Voyage de démonstration créé (mode test)' : chosen ? `${chosen} hôtel${chosen > 1 ? 's' : ''} ajouté${chosen > 1 ? 's' : ''} : vérifiez prix et disponibilités avant de réserver` : 'Voyage créé : vérifiez les horaires avant de réserver', { duration: 4500 });
    },
  });
}
if (typeof window !== 'undefined') {
  window.__voyageOpenJourney = (opts) => {
    const t = getTrip();
    return t ? openTripJourney(t, opts || {}) : Promise.resolve(null);
  };
  window.__voyageRedrawRoutes = () => { if (map && routeLayer) drawRoutes(); };
  window.__voyageSetView = (lat, lng, zoom) => {
    if (!map) return false;
    map.setView([lat, lng], zoom, { animate: false });
    return true;
  };
}

/* ============================ Partage par code ============================ */
// Instantané en lecture seule : la personne qui reçoit le code ajoute une COPIE du voyage à ses voyages.
const shareBase = () => API_BASE || location.origin;
async function shareRequest(url, opts) {
  try {
    const r = await fetch(url, opts);
    const data = await r.json().catch(() => null);
    return { status: r.status, ok: r.ok, data };
  } catch { return { status: 0, ok: false, data: null }; }
}
const shareErr = (r) => shareErrorMessage(r.status, { native: isNative, serverMsg: r.data?.error || '' });
async function copyText(text, okMsg = 'Copié') {
  try { await navigator.clipboard.writeText(text); toast(okMsg); return true; } catch { /* repli */ }
  const ta = Object.assign(document.createElement('textarea'), { value: text });
  ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;opacity:0';
  document.body.appendChild(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* */ }
  ta.remove();
  toast(ok ? okMsg : 'Copie impossible : sélectionnez le texte', ok ? {} : { type: 'error' });
  return ok;
}
async function shareOut({ title, text, url }) {
  if (isNative) {
    try { const { Share } = await import('@capacitor/share'); await Share.share({ title, text, url, dialogTitle: 'Partager le voyage' }); return; } catch (e) { if (/cancel/i.test(e?.message || '')) return; }
  } else if (navigator.share) {
    try { await navigator.share({ title, text, url }); return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  copyText(`${text}\n${url}`, 'Code et lien copiés');
}

function openShareSheet(t) {
  if (!t) return;
  const { el } = openSheet('Partager le voyage', `
    <div class="share-sheet" id="shBody">
      <p class="share-lead">Créez un code : la personne qui le saisit (ou ouvre le lien) ajoute une copie de « ${esc(t.name)} » à ses voyages. Vos modifications suivantes ne lui seront pas envoyées.</p>
      <div class="ns-group">
        <label class="ns-row"><div><strong>Inclure les prix</strong><small>Prix de chaque étape et budget</small></div>
          <span class="switch"><input type="checkbox" role="switch" id="shPrices" checked><i></i></span></label>
        <label class="ns-row"><div><strong>Inclure les notes</strong><small>Vérifiez qu’elles ne contiennent rien de privé</small></div>
          <span class="switch"><input type="checkbox" role="switch" id="shNotes" checked><i></i></span></label>
      </div>
      <p class="share-private">${icon('lock', 14)} Jamais partagés : documents joints, cartes d’embarquement, numéros de confirmation.</p>
      <p class="share-err" id="shErr" role="alert" hidden></p>
      <div class="form-actions"><button class="btn" id="shCreate">${icon('link', 18)} Créer le code</button></div>
    </div>`);
  const body = el.querySelector('#shBody');
  el.querySelector('#shCreate').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Création…';
    const payload = { trip: { ...t, items: t.items }, prices: el.querySelector('#shPrices').checked, notes: el.querySelector('#shNotes').checked };
    const r = await shareRequest('./api/share', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (!r.ok || !r.data?.code) {
      const err = el.querySelector('#shErr');
      err.textContent = shareErr(r); err.hidden = false;
      btn.disabled = false; btn.innerHTML = `${icon('link', 18)} Réessayer`;
      return;
    }
    vibrate(12);
    const code = r.data.code, display = formatShareCode(code), url = shareLink(shareBase(), code);
    const until = new Date(r.data.expiresAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
    body.innerHTML = `
      <p class="share-lead">Donnez ce code ou envoyez le lien. Dans Voyage : « Rejoindre avec un code ».</p>
      <button class="share-code" id="shCode" aria-label="Copier le code ${esc(display)}">${esc(display)}<small>${icon('copy', 14)} Toucher pour copier</small></button>
      <div class="share-link"><span>${esc(url)}</span><button class="icon-btn small" id="shCopyLink" aria-label="Copier le lien" title="Copier le lien">${icon('copy', 16)}</button></div>
      <p class="share-private">${icon('clock', 14)} Valable jusqu’au ${esc(until)} · copie en lecture seule</p>
      <div class="form-actions"><button class="btn" id="shOut">${icon('share', 18)} Partager…</button></div>`;
    body.querySelector('#shCode').onclick = () => copyText(display, 'Code copié');
    body.querySelector('#shCopyLink').onclick = () => copyText(url, 'Lien copié');
    body.querySelector('#shOut').onclick = () => shareOut({ title: `Voyage · ${t.name}`, text: `Rejoins mon voyage « ${t.name} » dans Voyage avec le code ${display}`, url });
  };
}

function openJoinSheet(prefill = '') {
  const { el, close } = openSheet('Rejoindre avec un code', `
    <div class="share-sheet" id="jBody">
      <form id="jForm" autocomplete="off">
        <p class="share-lead">Saisissez le code reçu (ex. K7P-4QX) ou collez le lien.</p>
        <input id="jCode" class="share-input" inputmode="text" autocapitalize="characters" spellcheck="false" maxlength="80" placeholder="K7P-4QX" aria-label="Code de partage" value="${esc(prefill ? formatShareCode(prefill) : '')}">
        <p class="share-err" id="jErr" role="alert" hidden></p>
        <div class="form-actions"><button class="btn" id="jGo" type="submit">Voir le voyage</button></div>
      </form>
    </div>`);
  const input = el.querySelector('#jCode');
  const err = el.querySelector('#jErr');
  input.addEventListener('input', () => {
    if (/[/?]/.test(input.value)) return; // lien collé : on le garde tel quel
    const pos = input.value.length; input.value = typingShareCode(input.value); input.setSelectionRange(pos + 1, pos + 1);
    err.hidden = true;
  });
  const lookup = async () => {
    const code = parseShareCode(input.value);
    if (!code) { err.textContent = 'Code à 6 caractères, par exemple K7P-4QX'; err.hidden = false; return; }
    const btn = el.querySelector('#jGo');
    btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Recherche…';
    const r = await shareRequest(`./api/share/${code}`);
    if (!r.ok || !r.data?.trip) {
      err.textContent = shareErr(r); err.hidden = false;
      btn.disabled = false; btn.textContent = 'Voir le voyage';
      return;
    }
    showPreview(r.data);
  };
  el.querySelector('#jForm').addEventListener('submit', (e) => { e.preventDefault(); lookup(); });
  if (prefill) lookup(); else setTimeout(() => input.focus(), 250);

  function showPreview(d) {
    const s = d.trip;
    const counts = previewCounts(s);
    const dates = s.start ? fmtRange(s.start, s.end) : 'Dates à définir';
    el.querySelector('#jBody').innerHTML = `
      <div class="share-preview">
        ${s.cover ? `<img class="share-cover" src="${esc(s.cover)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : `<div class="share-cover none">${icon('nav', 30)}</div>`}
        <div class="share-meta">
          <h3>${esc(s.name)}</h3>
          <p>${icon('calendar', 15)} ${esc(dates)}</p>
          ${s.destination?.label ? `<p>${icon('pin', 15)} ${esc(s.destination.label)}</p>` : ''}
          <p>${icon('route', 15)} ${counts.total} élément${counts.total > 1 ? 's' : ''} · ${esc(counts.text)}</p>
        </div>
      </div>
      <p class="share-private">${icon('copy', 14)} Une copie sera ajoutée à vos voyages : vous pourrez la modifier librement.</p>
      <div class="form-actions"><button class="btn ghost" data-close>Annuler</button><button class="btn" id="jAdd">${icon('plus', 18)} Ajouter à mes voyages</button></div>`;
    el.querySelector('#jAdd').onclick = () => { close(); importSharedTrip(s); };
  }
}

function importSharedTrip(snap) {
  const t = { ...normalizeTrip({ ...snap, id: accountSync() ? newTripId() : uid() }), pending: [] };
  trips.push(t); persist();
  vibrate(15);
  toast(`« ${t.name} » ajouté à vos voyages`);
  location.hash = `#/voyage/${t.id}`;
  if (accountSync()) publishTrip(t).then((pub) => {
    if (pub?.id && pub.id !== t.id && state.tripId === t.id) location.replace(`#/voyage/${pub.id}`);
  });
  if (!t.cover) ensureCover(t);
}

/** Code dans l'adresse (/s/<code>, ?partage=) ou reçu par lien profond (appli native) → aperçu. */
function openSharedFromUrl(url) {
  let code = null;
  try { code = url ? parseShareCode(url) : codeFromLocation(location); } catch { code = null; }
  if (!code || authState.tripOnly) return false;
  if (!url && (location.search || /\/s\//.test(location.pathname))) history.replaceState(null, '', (/\/s\//.test(location.pathname) ? '/' : location.pathname) + (location.hash || '#/'));
  openJoinSheet(code);
  return true;
}

function maybeShowWelcome() {
  if (isOnboarded() || authState.tripOnly) return;
  if (trips.length) { markOnboarded(); return; } // utilisateur existant : pas d'accueil
  if (state.tripId || mentionsSection() !== null || location.hash === '#/connexion' || location.hash === '#/parametres' || location.hash === '#/profil' || location.hash === '#/archives') return;
  const welcome = () => showWelcome({ onCreate: () => openNewTripChoice({ onManual: () => openTripForm(), onAI: openAI }), onJoin: () => openJoinSheet() });
  showLanguageSelector(welcome);
}

function openTripForm(trip, prefill = null) {
  const editing = !!trip;
  const init = trip || prefill || {};
  let dest = init.destination || null;
  let destWiki = null;
  const { el, close } = openSheet(editing ? 'Modifier le voyage' : 'Nouveau voyage', `
    <form class="form" novalidate>
      <label>Nom du voyage<input name="name" required maxlength="120" placeholder="Ex. Road trip en Andalousie" value="${esc(init.name)}" enterkeyhint="next"></label>
      <label class="ac">Destination<span class="input-icon">${icon('search', 18)}<input name="dest" autocomplete="off" placeholder="Ville, région, pays…" value="${esc(dest?.label)}"></span></label>
      <p class="hint ${dest ? 'ok' : ''}" id="destHint">${dest ? `${icon('check', 14)} Destination localisée` : 'Choisissez une suggestion pour centrer la carte.'}</p>
      <div class="row">
        <label>Début${dateFieldHtml('start', init.start)}</label>
        <label>Fin${dateFieldHtml('end', init.end)}</label>
      </div>
      <p class="error" id="err" hidden></p>
      <div class="form-actions">
        <button type="button" class="btn ghost" data-close>Annuler</button>
        <button type="submit" class="btn">${editing ? 'Enregistrer' : 'Créer le voyage'}</button>
      </div>
    </form>`);
  const f = el.querySelector('form');
  const hint = el.querySelector('#destHint');
  attachAutocomplete(f.dest, {
    onPick: (r) => {
      dest = r && { label: r.label, lat: r.lat, lon: r.lon, ...(r.wikipedia || r.wikidata ? { wiki: { wikipedia: r.wikipedia, wikidata: r.wikidata } } : {}) };
      destWiki = r && { wikipedia: r.wikipedia, wikidata: r.wikidata };
      hint.innerHTML = dest ? `${icon('check', 14)} Destination localisée` : 'Choisissez une suggestion pour centrer la carte.';
      hint.classList.toggle('ok', !!dest);
      if (r && !f.name.value.trim()) f.name.value = `Voyage à ${r.title}`;
    },
  });
  f.start.addEventListener('change', () => { if (f.start.value && (!f.end.value || f.end.value < f.start.value)) f.end.value = f.start.value; });
  // calendrier de période : nouveau voyage = pas de date passée ; un voyage existant (même passé) reste modifiable
  const tripCal = () => ({ title: 'Dates du voyage', mode: 'range', pair: ['start', 'end'], min: editing ? '' : localToday(), maxDays: 366 });
  bindDateField(f, 'start', { label: () => 'Début du voyage', open: tripCal });
  bindDateField(f, 'end', { label: () => 'Fin du voyage', open: tripCal });
  if (!editing && isDesktop()) setTimeout(() => f.name.focus(), 280);
  f.onsubmit = (e) => {
    e.preventDefault();
    const err = el.querySelector('#err');
    const fail = (m) => { err.textContent = m; err.hidden = false; };
    const name = f.name.value.trim();
    if (!name) return fail('Donnez un nom à votre voyage.');
    if (f.dest.value.trim() && !dest) return fail('Choisissez la destination dans la liste de suggestions (ou videz le champ).');
    if (f.start.value && f.end.value && f.end.value < f.start.value) return fail('La date de fin doit être après la date de début.');
    if (f.start.value && f.end.value && (parse(f.end.value) - parse(f.start.value)) / 864e5 > 365) return fail('Un voyage ne peut pas dépasser un an.');
    const destChanged = JSON.stringify(dest) !== JSON.stringify(trip?.destination || null);
    const fields = { name, destination: dest, start: f.start.value, end: f.end.value };
    if (destChanged) fields.cover = '';
    const coverJob = destChanged && dest ? findPhoto({ ...(destWiki || {}), name: dest.label.split(',')[0], lat: dest.lat, lon: dest.lon }) : null;
    let id = trip?.id;
    if (editing) { mutate(id, [{ op: 'meta', fields }]); toast('Voyage mis à jour'); }
    else {
      const t = { id: accountSync() ? newTripId() : uid(), createdAt: Date.now(), items: [], cover: '', ...(prefill?.travelers ? { travelers: prefill.travelers } : {}), ...fields };
      id = t.id;
      trips.push(t); persist();
      location.hash = `#/voyage/${t.id}`;
      if (accountSync()) publishTrip(t).then((pub) => {
        if (pub?.id && pub.id !== id && state.tripId === id) location.replace(`#/voyage/${pub.id}`);
      });
    }
    close();
    coverJob?.then((url) => { if (url && findTrip(id)) { mutate(id, [{ op: 'meta', fields: { cover: url } }]); if (!state.tripId) renderHome(); } });
  };
}

/* ============================ Formulaire élément ============================ */
const placeFrom = (r) => r && {
  label: r.label, lat: r.lat, lon: r.lon,
  ...(r.wikipedia || r.wikidata ? { wiki: { wikipedia: r.wikipedia, wikidata: r.wikidata } } : {}),
  ...(r.code ? { code: r.code } : {}),
  ...(r.tz ? { tz: r.tz } : {}),
};

// Aéroports : base hors-ligne d'abord (codes IATA), sinon Nominatim (coordonnées immédiates → aéroport de la base le plus proche)
async function airportSearch(q, { signal } = {}) {
  const { searchAirports, nearestAirport } = await import('./airports.js');
  const local = await searchAirports(q);
  if (local.length) return local;
  const res = await searchPlaces(/a[ée]roport|airport/i.test(q) ? q : `aéroport ${q}`, { signal, osm: true });
  const out = [];
  for (const r of res.filter((x) => x.type === 'aerodrome' || x.kind === 'aeroway')) out.push((await nearestAirport(r.lat, r.lon, 4)) || r);
  return out;
}

const autoFlightName = (flightNo, a, b) => {
  if (flightNo) return `Vol ${flightNo}`;
  const x = a?.code || (a ? airportShort(a) : ''), y = b?.code || (b ? airportShort(b) : '');
  return x || y ? `Vol ${x || '?'} → ${y || '?'}` : 'Vol';
};
const autoTransportName = (m, a, b) => (m === 'car' ? 'Voiture de location' : `${m === 'train' ? 'Train' : 'Ferry'} ${placeShort(a) || '?'} → ${placeShort(b) || '?'}`);
const autoTransferName = (a, b) => `Transfert ${placeShort(a) || a?.label?.split(',')[0] || '?'} → ${placeShort(b) || b?.label?.split(',')[0] || '?'}`;

const DEFAULT_KIND = { flight: 'boarding', hotel: 'booking', activity: 'ticket', transport: 'booking' };

function openItemForm(id, preset = {}) {
  const trip = getTrip();
  const it = id ? trip.items.find((i) => i.id === id) : null;
  if (id && !it) return toast('Cet élément a été supprimé entre-temps');
  const days = tripDays(trip);
  const defDay = preset.date ?? (state.day !== 'all' ? state.day : trip.start || '');
  let type = it?.type || preset.type || 'activity';
  let tmode = it?.mode || preset.mode || 'ferry';
  if (type === 'train') { type = 'transport'; tmode = 'train'; }
  const kindCls = () => `form type-${type} k-${type === 'transport' ? tmode : type}`;
  const typeKey = () => (type === 'transport' && tmode === 'train' ? 'train' : type);
  let place = it?.place || placeFrom(preset.place) || null;
  let place2 = it?.place2 || null;
  let photo = it?.photo || '';
  let photoKey = 0;
  const itemId = it?.id || uid();
  // documents : copie de travail ; les changements sont appliqués à l'enregistrement
  const atts = structuredClone(it?.attachments || []);
  const origKinds = Object.fromEntries(atts.map((a) => [a.id, a.kind]));
  const thumbs = new Map();
  const presetName = preset.name || (preset.place && preset.place.title !== 'Lieu épinglé' ? preset.place.title : '');
  const rem = it ? getReminder(it.id) : null;
  const dayChips = (name) => days.length ? `<div class="quick-days" data-for="${name}">${days.map((d, i) => `<button type="button" data-d="${d}">${esc(fmtJour(i + 1, d))}</button>`).join('')}</div>` : '';
  const kindOptions = (k) => Object.entries(KIND_LABELS).map(([v, l]) => `<option value="${v}" ${v === k ? 'selected' : ''}>${esc(l)}</option>`).join('');

  const formTitle = it
    ? (type === 'flight' ? 'Modifier le vol' : type === 'transport' ? (tmode === 'train' ? 'Modifier le train' : tmode === 'car' ? 'Modifier la location' : 'Modifier le ferry') : type === 'transfer' ? 'Modifier le transfert' : 'Modifier')
    : 'Ajouter au programme';
  const { el, close } = openSheet(formTitle, `
    <form class="${kindCls()}" novalidate>
      ${it ? '' : `<button type="button" class="ib-entry" data-import>${icon('mail', 20)}<span><strong>Importer une réservation</strong><small>Depuis l’e-mail de confirmation, un PDF ou une capture d’écran</small></span>${icon('chevron', 18)}</button>`}
      <div class="seg big types" role="radiogroup" aria-label="Type">
        <button type="button" role="radio" data-type="hotel">${icon('bed', 18)} Hôtel</button>
        <button type="button" role="radio" data-type="activity">${icon('ticket', 18)} Activité</button>
        <button type="button" role="radio" data-type="flight">${icon('plane', 18)} Vol</button>
        <button type="button" role="radio" data-type="train">${icon('train', 18)} Train</button>
        <button type="button" role="radio" data-type="transport">${icon('ship', 18)} Ferry · voiture</button>
        <button type="button" role="radio" data-type="transfer">${icon('taxi', 18)} Transfert</button>
      </div>
      <div class="seg tmode only-transport" role="radiogroup" aria-label="Type de transport">
        <button type="button" role="radio" data-tmode="ferry">${icon('ship', 17)} Ferry</button>
        <button type="button" role="radio" data-tmode="train" hidden>${icon('train', 17)} Train</button>
        <button type="button" role="radio" data-tmode="car">${icon('car', 17)} Voiture de location</button>
      </div>
      <div class="photo-preview not-flight" id="photoPrev" hidden></div>
      <div class="row lbl-train"><label><span>N° de train <small>(facultatif)</small></span><input name="trainNo" maxlength="16" placeholder="Ex. TGV 6201" autocapitalize="characters" autocomplete="off" spellcheck="false" value="${esc(it?.mode === 'train' ? it.flightNo : '')}"></label>
        <label><span>Voiture · place <small>(facultatif)</small></span><input name="seat" maxlength="40" placeholder="Ex. Voiture 12 · place 54" value="${esc(it?.seat || '')}"></label></div>
      <label class="only-flight"><span>Numéro de vol <small>(facultatif)</small></span><input name="flightNo" maxlength="16" placeholder="Ex. AF 1234" autocapitalize="characters" autocomplete="off" spellcheck="false" value="${esc(it?.flightNo)}"></label>
      <label class="not-flight"><span><span class="not-transport not-transfer">Nom</span><span class="only-transport"><span class="not-train">Compagnie ou description</span><span class="lbl-train">Compagnie</span> <small>(facultatif)</small></span><span class="only-transfer">Nom ou compagnie <small>(facultatif)</small></span></span><input name="name" required maxlength="200" placeholder="Nom de l’hôtel ou de l’activité" value="${esc(it?.name || presetName)}"></label>
      <label class="ac"><span class="not-flight not-transport not-transfer">Lieu ou adresse</span><span class="only-flight">Aéroport de départ</span><span class="lbl-ferry">Port de départ</span><span class="lbl-train">Gare de départ</span><span class="lbl-car">Lieu de prise du véhicule</span><span class="only-transfer">Lieu de départ</span><span class="input-icon">${icon('search', 18)}<input name="place" autocomplete="off" placeholder="Rechercher un lieu, une adresse…" value="${esc(it?.place?.label || it?.placeText || place?.label || preset.placeText)}"></span></label>
      <p class="hint" id="placeHint"></p>
      <div class="only-p2 group">
        <label class="ac"><span class="lbl-flight">Aéroport d’arrivée</span><span class="lbl-ferry">Port d’arrivée</span><span class="lbl-train">Gare d’arrivée</span><span class="lbl-car">Lieu de restitution <small>(vide = même lieu)</small></span><span class="only-transfer">Lieu d’arrivée</span><span class="input-icon">${icon('search', 18)}<input name="place2" autocomplete="off" placeholder="Ville ou code (ex. LIS)" value="${esc(it?.place2?.label || it?.place2Text)}"></span></label>
        <p class="hint" id="place2Hint"></p>
      </div>
      <div class="only-hotel">
        <div class="row">
          <label>Arrivée${dateFieldHtml('checkIn', it?.checkIn ?? defDay)}</label>
          <label>Départ${dateFieldHtml('checkOut', it?.checkOut || (defDay ? (trip.end > defDay ? trip.end : addDays(defDay, 1)) : ''))}</label>
        </div>
        <p class="hint" id="nightsHint"></p>
        ${dayChips('checkIn')}
      </div>
      <div class="only-timed group">
        <div class="row timed">
          <label><span><span class="not-car">Date</span><span class="lbl-car">Date de prise</span></span>${dateFieldHtml('date', it ? it.date : defDay)}</label>
          <label><span><span class="not-flight not-transport">Heure <small>(facultatif)</small></span><span class="only-flight">Décollage</span><span class="lbl-ferry">Départ</span><span class="lbl-train">Départ</span><span class="lbl-car">Heure de prise</span></span><input type="time" name="time" value="${esc(it?.time)}"></label>
          <label class="show-arr"><span><span class="lbl-flight">Atterrissage</span><span class="lbl-ferry">Arrivée</span><span class="lbl-train">Arrivée</span></span><input type="time" name="arrTime" value="${esc(it?.mode === 'car' ? '' : it?.arrTime)}"></label>
        </div>
        <div class="row timed lbl-car">
          <label>Date de restitution${dateFieldHtml('arrDate', it?.mode === 'car' ? it.arrDate : '')}</label>
          <label>Heure de restitution<input type="time" name="retTime" value="${esc(it?.mode === 'car' ? it.arrTime : '')}"></label>
        </div>
        <label class="only-duration"><span>Durée <small>(facultatif)</small></span><input name="duration" maxlength="80" placeholder="Ex. 45 min" value="${esc(it?.duration || '')}"></label>
        <p class="hint only-flight" id="arrHint"></p>
        ${dayChips('date')}
        <label class="remind-field"><span>${icon('bell', 15)} Rappel <small>(notification sur cet appareil, étapes réservées)</small></span>
          <select name="remind">
            <option value="0">Aucun rappel</option>
            ${LEADS.map((l) => `<option value="${l.v}" ${(rem?.lead ?? (!it && type === 'flight' ? 180 : 0)) === l.v ? 'selected' : ''}>${esc(l.label)}</option>`).join('')}
          </select>
        </label>
        <p class="hint remind-booked-hint"${it?.booked ? ' hidden' : ''}>Le rappel ne partira que lorsque l’étape sera marquée « Réservé » (case plus bas).</p>
      </div>
      <div class="row">
        <label><span><span class="only-hotel">Prix total</span><span class="not-hotel">Prix</span> <small>(€)</small></span><input type="number" min="0" step="0.01" inputmode="decimal" name="price" placeholder="0" value="${esc(it?.price)}"></label>
        <label><span>Lien <small>(facultatif)</small></span><input type="url" name="link" inputmode="url" placeholder="https://…" value="${esc(it ? it.link : preset.link)}"></label>
      </div>
      ${it?.priceEstimated ? '<p class="hint price-est-form">Prix à revérifier (recalculé automatiquement selon le nombre de nuits).</p>' : ''}
      <label>Notes<textarea name="notes" rows="3" maxlength="4000" placeholder="Numéro de réservation, siège, terminal, code d’accès…">${esc(it ? it.notes : preset.notes)}</textarea></label>
      <label class="booked-row"><input type="checkbox" name="booked"${it?.booked ? ' checked' : ''}><span><strong>Marquer comme réservé</strong><small>Cochez si c’est déjà réservé</small></span></label>
      <label class="booked-ref"${it?.booked ? '' : ' hidden'}><span>N° de confirmation <small>(facultatif)</small></span><input name="bookedRef" maxlength="80" placeholder="Ex. ABC123" value="${esc(it?.bookedRef || '')}" autocomplete="off"></label>
      <section class="att-section" aria-label="Documents">
        <div class="att-head"><strong>${icon('paperclip', 16)} Documents</strong><small><span class="only-flight">Carte d’embarquement, billet…</span><span class="not-flight">Billets, réservations…</span> · gardés hors-ligne sur cet appareil</small></div>
        <div class="att-list" id="attList"></div>
        <div class="att-add">
          <button type="button" class="btn ghost small" id="attCam">${icon('camera', 18)} Prendre une photo</button>
          <button type="button" class="btn ghost small" id="attFile">${icon('file', 18)} Choisir un fichier</button>
        </div>
      </section>
      <p class="error" id="err" hidden></p>
      <div class="form-actions">
        ${it ? `<button type="button" class="btn ghost danger" id="del">${icon('trash', 18)} Supprimer</button>` : '<button type="button" class="btn ghost" data-close>Annuler</button>'}
        <button type="submit" class="btn">${it ? 'Enregistrer' : 'Ajouter'}</button>
      </div>
    </form>`, { onClose: () => thumbs.forEach((u) => URL.revokeObjectURL(u)) });
  const f = el.querySelector('form');
  // calendriers : centrés sur la période du voyage (signalée), dates hors voyage et passées permises comme avant
  const tripMark = trip.start ? { start: trip.start, end: trip.end || trip.start } : null;
  const isCar = () => type === 'transport' && tmode === 'car';
  const hotelCal = () => ({ title: 'Dates de l’hébergement', mode: 'range', pair: ['checkIn', 'checkOut'], allowSame: false, nights: true, endDefault: (d) => addDays(d, 1), mark: tripMark });
  const carCal = () => ({ title: 'Location de voiture', mode: 'range', pair: ['date', 'arrDate'], mark: tripMark });
  const dateTitle = () => ({ flight: 'Date du vol', transfer: 'Date du transfert', transport: tmode === 'train' ? 'Date du train' : 'Date de la traversée', activity: 'Date de l’activité' }[type] || 'Date');
  bindDateField(f, 'checkIn', { label: () => 'Date d’arrivée', open: hotelCal });
  bindDateField(f, 'checkOut', { label: () => 'Date de départ', open: hotelCal });
  bindDateField(f, 'date', { label: () => (isCar() ? 'Date de prise du véhicule' : dateTitle()), open: () => (isCar() ? carCal() : { title: dateTitle(), mode: 'single', mark: tripMark }) });
  bindDateField(f, 'arrDate', { label: () => 'Date de restitution', open: carCal });
  const bookedRefLbl = f.querySelector('.booked-ref');
  const remindHint = f.querySelector('.remind-booked-hint');
  f.booked.addEventListener('change', () => { bookedRefLbl.hidden = !f.booked.checked; if (remindHint) remindHint.hidden = f.booked.checked; });
  const hint = el.querySelector('#placeHint');
  const hint2 = el.querySelector('#place2Hint');
  const prev = el.querySelector('#photoPrev');
  const renderPhoto = () => {
    prev.hidden = !photo;
    prev.innerHTML = photo ? `<img src="${esc(photo)}" alt="" referrerpolicy="no-referrer" onerror="this.parentElement.hidden=true"><button type="button" class="photo-x" aria-label="Retirer la photo">${icon('x', 16)}</button><span class="photo-credit">Photo : Wikimedia</span>` : '';
    prev.querySelector('.photo-x')?.addEventListener('click', () => { photo = ''; renderPhoto(); });
  };
  const loadPhoto = (r) => {
    if (type === 'flight' || type === 'transport' || type === 'transfer') return;
    const k = ++photoKey;
    findPhoto({ wikipedia: r.wikipedia, wikidata: r.wikidata, name: r.title || f.name.value, lat: r.lat, lon: r.lon })
      .then((url) => { if (k === photoKey && url) { photo = url; renderPhoto(); } });
  };
  const setType = (t) => {
    type = t;
    f.className = kindCls();
    f.querySelectorAll('[data-type]').forEach((b) => { const on = b.dataset.type === typeKey(); b.classList.toggle('active', on); b.setAttribute('aria-checked', on); });
    f.querySelectorAll('[data-tmode]').forEach((b) => { b.classList.toggle('active', b.dataset.tmode === tmode); b.setAttribute('aria-checked', b.dataset.tmode === tmode); });
    const car = t === 'transport' && tmode === 'car';
    const train = t === 'transport' && tmode === 'train';
    f.place.placeholder = t === 'flight' ? 'Ville ou code (ex. CDG)' : train ? 'Gare (ex. Paris Gare de Lyon)' : t === 'transport' ? (car ? 'Agence, aéroport, ville…' : 'Port ou terminal (ex. Wellington)') : t === 'transfer' ? 'Adresse, aéroport, hôtel…' : 'Rechercher un lieu, une adresse…';
    f.place2.placeholder = t === 'flight' ? 'Ville ou code (ex. LIS)' : train ? 'Gare (ex. Marseille Saint-Charles)' : car ? 'Agence, aéroport, ville…' : t === 'transfer' ? 'Adresse, aéroport, hôtel…' : 'Port ou terminal (ex. Picton)';
    f.name.placeholder = train ? 'Ex. SNCF · TGV inOui' : t === 'transport' ? (car ? 'Ex. Avis · SUV 7 places' : 'Ex. Interislander') : t === 'transfer' ? 'Ex. Taxi aéroport · Super Shuttle' : 'Nom de l’hôtel ou de l’activité';
    setHint();
  };
  const setHint = () => {
    const typed = f.place.value.trim();
    const okTxt = type === 'flight' ? (place?.code ? `${icon('check', 14)} ${esc(place.code)} · localisé sur la carte` : `${icon('check', 14)} Localisé`) : `${icon('check', 14)} Localisé — apparaîtra sur la carte`;
    hint.innerHTML = place ? okTxt : typed ? '⚠ Choisissez une suggestion pour l’afficher sur la carte' : '';
    hint.className = `hint ${place ? 'ok' : typed ? 'warn' : ''}`;
    const typed2 = f.place2.value.trim();
    hint2.innerHTML = place2 ? `${icon('check', 14)} ${place2.code ? esc(place2.code) + ' · ' : ''}localisé sur la carte` : typed2 ? '⚠ Choisissez une suggestion pour l’afficher sur la carte' : '';
    hint2.className = `hint ${place2 ? 'ok' : typed2 ? 'warn' : ''}`;
  };
  const arrHint = () => {
    const h = el.querySelector('#arrHint');
    const a = flightArrival({ type: 'flight', date: f.date.value || today(), time: f.time.value, arrTime: f.arrTime.value, place, place2 });
    const parts = [];
    if (a?.days) parts.push(`${icon('moonStar', 14)} Arrivée ${a.days === 1 ? 'le lendemain' : `à J+${a.days}`}${f.date.value ? ` (${esc(fmtShort(a.date))})` : ''}`);
    if (a?.minutes) parts.push(`${parts.length ? '' : icon('clock', 14) + ' '}durée ${fmtFlightTime(a.minutes)}`);
    h.innerHTML = parts.length ? parts.join(' · ') + ' · heures locales' : 'Heures locales de chaque aéroport, comme sur le billet.';
  };
  const nightsHint = () => {
    const n = f.checkIn.value && f.checkOut.value ? Math.round((parse(f.checkOut.value) - parse(f.checkIn.value)) / 864e5) : 0;
    el.querySelector('#nightsHint').textContent = n > 0 ? `${n} nuit${n > 1 ? 's' : ''}` : '';
  };
  const markDays = () => el.querySelectorAll('.quick-days').forEach((q) => q.querySelectorAll('button').forEach((b) => b.classList.toggle('active', f[q.dataset.for].value === b.dataset.d)));

  // ---- documents ----
  const attList = el.querySelector('#attList');
  const renderAtts = () => {
    attList.innerHTML = atts.length ? atts.map((a) => `
      <div class="att-row" data-att-id="${a.id}">
        <span class="att-thumb">${thumbs.get(a.id) ? `<img src="${thumbs.get(a.id)}" alt="">` : icon(a.mime === 'application/pdf' ? 'file' : 'image', 20)}${a.mime === 'application/pdf' ? '<i>PDF</i>' : ''}</span>
        <div class="att-info"><strong title="${esc(a.name)}">${esc(a.name)}</strong>
          <span class="att-meta"><select data-kind aria-label="Type de document">${kindOptions(a.kind)}</select><span class="att-size">${a.size ? fmtSize(a.size) : ''}</span></span></div>
        <button type="button" class="icon-btn small" data-rm aria-label="Retirer ${esc(a.name)}">${icon('x', 16)}</button>
      </div>`).join('') : `<p class="att-empty">${type === 'flight' ? 'Ajoutez votre carte d’embarquement (PDF reçu par e-mail, capture d’écran de l’appli de la compagnie ou photo) : elle restera accessible sans réseau à l’aéroport.' : 'Aucun document.'}</p>`;
    atts.forEach(async (a) => {
      if (thumbs.has(a.id) || a.mime === 'application/pdf' || a.mime === 'image/heic') return;
      const rec = await getLocal(a.id).catch(() => null);
      if (rec?.blob && !thumbs.has(a.id)) { thumbs.set(a.id, URL.createObjectURL(rec.blob)); renderAtts(); }
    });
  };
  attList.addEventListener('change', (e) => {
    const row = e.target.closest('[data-att-id]');
    const a = atts.find((x) => x.id === row?.dataset.attId);
    if (a && e.target.matches('[data-kind]')) a.kind = e.target.value;
  });
  attList.addEventListener('click', (e) => {
    const row = e.target.closest('[data-att-id]');
    if (!row || !e.target.closest('[data-rm]')) return;
    const k = atts.findIndex((x) => x.id === row.dataset.attId);
    if (k >= 0) atts.splice(k, 1);
    renderAtts();
  });
  const addFiles = async (files) => {
    if (!files.length) return;
    const room = LIMITS.attachments - atts.length;
    if (files.length > room) toast(`${LIMITS.attachments} documents maximum par élément`, { type: 'error' });
    for (const file of files.slice(0, Math.max(0, room))) {
      attList.insertAdjacentHTML('beforeend', '<div class="att-row loading"><span class="spinner"></span> Préparation…</div>');
      try {
        const prep = await prepareFile(file);
        const a = { id: newFileId(), name: prep.name, mime: prep.mime, size: prep.size, kind: DEFAULT_KIND[type], at: Date.now() };
        await saveLocal(a.id, { blob: prep.blob, mime: prep.mime, name: prep.name, tripId: trip.id });
        if (prep.mime.startsWith('image/') && prep.mime !== 'image/heic') thumbs.set(a.id, URL.createObjectURL(prep.blob));
        atts.push(a);
      } catch (err) { toast(err.message || 'Fichier illisible', { type: 'error' }); }
      renderAtts();
    }
  };
  el.querySelector('#attCam').onclick = async () => addFiles(await filePicker({ capture: true }));
  el.querySelector('#attFile').onclick = async () => addFiles(await filePicker());

  setType(type); renderPhoto(); nightsHint(); markDays(); arrHint(); renderAtts();
  if (preset.place && !photo) loadPhoto(preset.place);
  f.querySelectorAll('[data-tmode]').forEach((b) => (b.onclick = () => { tmode = b.dataset.tmode; setType(type); }));
  f.querySelectorAll('[data-type]').forEach((b) => (b.onclick = () => {
    const was = type;
    if (b.dataset.type === 'train') { tmode = 'train'; setType('transport'); } else { if (b.dataset.type === 'transport' && tmode === 'train') tmode = 'ferry'; setType(b.dataset.type); }
    if (type === 'flight' && was !== 'flight' && !it && f.remind.value === '0') f.remind.value = String(getPrefs().defaultLead || 0);
    atts.forEach((a) => { if (!(a.id in origKinds) && a.kind === DEFAULT_KIND[was]) a.kind = DEFAULT_KIND[type]; });
    renderAtts();
  }));
  attachAutocomplete(f.place, {
    near: () => trip.destination || (trip.items.find((i) => i.place)?.place) || null,
    search: (q, o) => (type === 'flight' ? airportSearch(q, o) : searchPlaces(q, { ...o, near: trip.destination || trip.items.find((i) => i.place)?.place || null })),
    onPick: (r) => {
      place = placeFrom(r); arrHint();
      if (r && (type === 'hotel' || type === 'activity')) {
        if (!f.name.value.trim()) f.name.value = r.title;
        photo = ''; renderPhoto(); loadPhoto(r);
        if (/hotel|hostel|guest_house|motel|apartment/.test(r.type) && !it) setType('hotel');
      }
      setHint();
    },
  });
  attachAutocomplete(f.place2, {
    search: (q, o) => (type === 'flight' ? airportSearch(q, o) : searchPlaces(q, { ...o, near: place || trip.destination || trip.items.find((i) => i.place)?.place || null })),
    onPick: (r) => { place2 = placeFrom(r); setHint(); arrHint(); } });
  // vols enregistrés avant l'ajout des fuseaux : on complète depuis la base d'aéroports
  if ((place?.code && !place.tz) || (place2?.code && !place2.tz)) import('./airports.js').then(async ({ loadAirports }) => {
    const list = await loadAirports();
    const tzOf = (c) => list.find((x) => x.code === c)?.tz;
    if (place?.code && !place.tz && tzOf(place.code)) place = { ...place, tz: tzOf(place.code) };
    if (place2?.code && !place2.tz && tzOf(place2.code)) place2 = { ...place2, tz: tzOf(place2.code) };
    arrHint();
  }).catch(() => {});
  f.flightNo.addEventListener('input', () => {
    const v = f.flightNo.value.toUpperCase().replace(/[^A-Z0-9 ]/g, '');
    if (v !== f.flightNo.value) f.flightNo.value = v;
  });
  el.querySelectorAll('.quick-days').forEach((q) => q.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-d]');
    if (!b) return;
    const input = f[q.dataset.for];
    input.value = b.dataset.d;
    input.dispatchEvent(new Event('change'));
    markDays();
  }));
  f.date.addEventListener('change', () => { markDays(); arrHint(); });
  f.time.addEventListener('change', arrHint);
  f.arrTime.addEventListener('change', arrHint);
  f.checkIn.addEventListener('change', () => {
    if (f.checkIn.value && (!f.checkOut.value || f.checkOut.value <= f.checkIn.value)) f.checkOut.value = addDays(f.checkIn.value, 1);
    nightsHint(); markDays();
  });
  f.checkOut.addEventListener('change', nightsHint);
  if (!it && !presetName && isDesktop()) setTimeout(() => (type === 'flight' ? f.flightNo : f.name).focus(), 280);

  el.querySelector('[data-import]')?.addEventListener('click', () => { close(); setTimeout(() => openImport(trip), 200); });
  el.querySelector('#del')?.addEventListener('click', async () => {
    const snapshot = structuredClone(trip.items.find((i) => i.id === id) || it);
    close();
    mutate(trip.id, [{ op: 'deleteItem', id }]);
    const r = getReminder(id);
    setReminder(trip.id, id, 0);
    toast(`« ${snapshot.name} » supprimé`, { action: { label: 'Annuler', fn: () => { mutate(trip.id, [{ op: 'upsertItem', item: snapshot }]); if (r) setReminder(trip.id, id, r.lead); } } });
  });

  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = el.querySelector('#err');
    const fail = (m) => { err.textContent = m; err.hidden = false; err.scrollIntoView({ block: 'nearest' }); };
    const flight = type === 'flight', tr = type === 'transport', xfer = type === 'transfer', car = tr && tmode === 'car';
    const train = tr && tmode === 'train';
    const flightNo = flight ? f.flightNo.value.trim().replace(/\s+/g, ' ') : train ? f.trainNo.value.trim().replace(/\s+/g, ' ') : '';
    const pA = place || (f.place.value.trim() ? { label: f.place.value } : null), pB = place2 || (f.place2.value.trim() ? { label: f.place2.value } : null);
    const name = flight ? autoFlightName(flightNo, pA, pB) : train ? (f.name.value.trim() || autoTransportName('train', pA, pB)) : tr ? (f.name.value.trim() || autoTransportName(tmode, pA, pB)) : xfer ? (f.name.value.trim() || autoTransferName(pA, pB)) : f.name.value.trim();
    if (car && f.date.value && f.arrDate.value && f.arrDate.value < f.date.value) return fail('La restitution doit être après la prise du véhicule.');
    if (xfer && !f.place.value.trim() && !f.place2.value.trim() && !f.name.value.trim()) return fail('Indiquez au moins un lieu de départ, d’arrivée, ou un nom.');
    if (!name) return fail('Le nom est obligatoire.');
    if (flight && !f.place.value.trim() && !f.place2.value.trim() && !flightNo) return fail('Indiquez au moins le numéro de vol ou un aéroport.');
    if (train && !f.place.value.trim() && !f.place2.value.trim() && !flightNo && !f.name.value.trim()) return fail('Indiquez au moins une gare, un numéro de train ou une compagnie.');
    if (type === 'hotel' && f.checkIn.value && f.checkOut.value && f.checkOut.value < f.checkIn.value) return fail('La date de départ doit être après l’arrivée.');
    if (f.price.value !== '' && !(+f.price.value >= 0)) return fail('Le prix doit être un nombre positif.');
    const timed = type !== 'hotel';
    const current = getTrip().items.find((i) => i.id === itemId);
    const data = {
      id: itemId, type, mode: tr ? tmode : '', name, place, photo: place && !flight && !tr && !xfer ? photo : '',
      placeText: place ? '' : f.place.value.trim(),
      checkIn: type === 'hotel' ? f.checkIn.value : '',
      checkOut: type === 'hotel' ? f.checkOut.value : '',
      date: timed ? f.date.value : '',
      time: timed ? f.time.value : '',
      flightNo,
      seat: train ? f.seat.value.trim() : '',
      place2: flight || tr || xfer ? place2 : null,
      place2Text: (flight || tr || xfer) && !place2 ? f.place2.value.trim() : '',
      arrTime: car ? f.retTime.value : flight || tr ? f.arrTime.value : '',
      arrDate: car ? f.arrDate.value : '',
      price: f.price.value === '' ? '' : Math.round(+f.price.value * 100) / 100,
      link: f.link.value.trim(),
      notes: f.notes.value.trim(),
      order: current?.order ?? 0,
      part: current?.part || preset.part || inferPart(getTrip(), { type, checkIn: type === 'hotel' ? f.checkIn.value : '', date: timed ? f.date.value : '' }),
      options: current?.options || [],
      tag: current?.tag || '',
      duration: (type === 'activity' || type === 'transfer' || type === 'hotel') ? (f.duration?.value.trim() || '') : '',
      booked: f.booked.checked,
      bookedRef: f.booked.checked ? f.bookedRef.value.trim() : '',
      priceEstimated: !!(current?.priceEstimated && String(current.price ?? '') === String(f.price.value === '' ? '' : Math.round(+f.price.value * 100) / 100)),
    };
    const reschedule = !current || current.date !== data.date || current.time !== data.time || current.type !== data.type;
    const ops = [];
    if (timed && reschedule) ops.push(...autoPlace(getTrip(), data));
    // élément existant : patch sans toucher aux documents (ajouts simultanés d'autres personnes préservés)
    ops.unshift(current ? { op: 'patchItem', id: itemId, fields: data } : { op: 'upsertItem', item: { ...data, attachments: [] } });
    const before = new Map((current?.attachments || []).map((a) => [a.id, a]));
    for (const [aid] of before) if (!atts.some((a) => a.id === aid)) ops.push({ op: 'removeAttachment', id: itemId, attId: aid });
    const newOnes = [];
    for (const a of atts) {
      if (!before.has(a.id)) { ops.push({ op: 'addAttachment', id: itemId, att: a }); newOnes.push(a.id); }
      else if (before.get(a.id).kind !== a.kind) ops.push({ op: 'removeAttachment', id: itemId, attId: a.id }, { op: 'addAttachment', id: itemId, att: a });
    }
    mutate(trip.id, ops);
    if (trip.shared) newOnes.forEach((fid) => enqueueUpload(trip.id, fid));
    // rappel (propre à cet appareil)
    const lead = timed ? +f.remind.value : 0;
    const hadLead = getReminder(itemId)?.lead || 0;
    setReminder(trip.id, itemId, lead);
    close();
    vibrate(10);
    const what = { hotel: 'Hôtel ajouté', activity: 'Activité ajoutée', flight: 'Vol ajouté', transport: car ? 'Location de voiture ajoutée' : train ? 'Train ajouté' : 'Ferry ajouté' }[type];
    toast(it ? 'Modifications enregistrées' : `${what}${place || ((flight || tr) && place2) ? '' : type === 'activity' ? ' (non localisée)' : ' (non localisé)'}`);
    if (!it && (isDesktop() || state.tab === 'list')) setTimeout(() => revealItem(itemId, { map: false }), 280);
    if (lead && lead !== hadLead) {
      const p = await askPermission();
      if (p === 'granted') { reminderTick?.(); schedulePushSync(() => trips, 200); scheduleLocalSync(200); if (!data.date || !data.time) toast('Rappel enregistré : ajoutez la date et l’heure pour qu’il se déclenche'); }
      else if (needsInstallForNotif()) toast('Sur iPhone, installez Voyage sur l’écran d’accueil pour recevoir les rappels', { duration: 5000 });
      else toast('Notifications non autorisées : le rappel ne pourra pas s’afficher', { type: 'error', duration: 4500 });
      queueRender();
    }
  };
}

/* ===================== Import d'une réservation (e-mail, PDF, capture) ===================== */
// Les réservations vérifiées deviennent des éléments : hôtel sur ses nuits, vol / train / activité le jour indiqué.
function openImport(trip = getTrip(), shared = null) {
  if (!trip) return;
  if (shared?.error === 'tooBig') toast('Fichier trop volumineux (6 Mo au maximum)', { type: 'error' });
  openImportBooking({ trip, shared, onManual: () => openItemForm(null, {}), onAdd: (bookings) => addImportedBookings(trip.id, bookings) });
}
async function addImportedBookings(tripId, bookings) {
  const t = findTrip(tripId);
  if (!t) throw new Error('Ce voyage n’est plus disponible.');
  // aéroports : base hors-ligne de l'app (code IATA → lieu avec coordonnées et fuseau)
  const airports = {};
  const codes = [...new Set(bookings.filter((b) => b.type === 'vol').flatMap((b) => [b.from_code, b.to_code]).filter((c) => /^[A-Z]{3}$/.test(c || '')))];
  if (codes.length) {
    try {
      const { searchAirports } = await import('./airports.js');
      for (const c of codes) { const [a] = await searchAirports(c, 1); if (a?.code === c) airports[c] = { label: a.label, lat: a.lat, lon: a.lon, code: a.code, ...(a.tz ? { tz: a.tz } : {}) }; }
    } catch { /* lieux « à préciser » */ }
  }
  const items = bookings.map((b) => bookingToItem(b, { airport: (c) => airports[c] || null }));
  // lieux : géocodage rapide (au plus 6, 5 s chacun) ; sinon le lieu reste « à préciser »
  let looked = 0;
  for (const it of items) {
    for (const [field, textField] of [['place', 'placeText'], ['place2', 'place2Text']]) {
      if (it[field] || !it[textField] || looked >= 6 || it.type === 'flight') continue;
      looked++;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        const [hit] = await geocodePlace(it[textField], { signal: ctrl.signal, ...(t.destination?.lat != null ? { near: t.destination } : {}) });
        if (hit && Number.isFinite(hit.lat) && Number.isFinite(hit.lon)) { it[field] = { label: hit.label || it[textField], lat: hit.lat, lon: hit.lon }; it[textField] = ''; }
      } catch { /* */ } finally { clearTimeout(timer); }
    }
  }
  const work = { ...t, items: [...t.items] };
  const ops = [];
  let added = 0, dup = 0;
  for (const data of items) {
    if (isDuplicate(work, data)) { dup++; continue; }
    const item = { ...data, id: uid(), order: 0, part: inferPart(work, data) };
    ops.push({ op: 'upsertItem', item: { ...item, attachments: [] } });
    if (item.type !== 'hotel') ops.push(...autoPlace(work, item));
    work.items.push(item);
    added++;
  }
  if (ops.length) mutate(t.id, ops);
  if (dup) toast(dup > 1 ? `${dup} réservations déjà présentes ignorées` : 'Réservation déjà présente dans le voyage : ignorée');
  // ouvre le jour de la (première) réservation ajoutée
  const first = bookingDays(bookings.find((b) => bookingDays(b).length) || {})[0];
  if (added && state.tripId === t.id) {
    const days = tripDays(findTrip(t.id));
    state.day = first && days.includes(first) ? first : 'all';
    state.tab = 'list'; state.pane = 'plan';
    updateTrip();
  }
  return added;
}
/** Contenu reçu par « Partager » : voyage ouvert, sinon choix du voyage. */
function onSharedBooking(shared) {
  const open = getTrip();
  if (open) return openImport(open, shared);
  const list = trips.slice().sort((a, b) => String(b.start || '').localeCompare(String(a.start || '')));
  if (!list.length) return toast('Créez d’abord un voyage pour y importer la réservation');
  if (list.length === 1) { location.hash = `#/voyage/${list[0].id}`; return setTimeout(() => openImport(findTrip(list[0].id), shared), 300); }
  const { el, close } = openSheet('Ajouter à quel voyage ?', `<div class="ib-pick">${list.map((x) => `<button class="ib-pick-row" data-id="${esc(x.id)}">${icon('map', 18)}<span><strong>${esc(x.name)}</strong><small>${esc(fmtRange(x.start, x.end) || '')}</small></span></button>`).join('')}</div>`);
  el.querySelectorAll('[data-id]').forEach((b) => (b.onclick = () => { close(); location.hash = `#/voyage/${b.dataset.id}`; setTimeout(() => openImport(findTrip(b.dataset.id), shared), 300); }));
}

// Place une activité dans sa journée selon son heure (sinon à la fin) — renvoie les opérations d'ordre
function autoPlace(trip, item) {
  const others = trip.items.filter((i) => i.type !== 'hotel' && i.date === item.date && i.id !== item.id).sort((a, b) => a.order - b.order);
  let pos = others.length;
  if (item.time) {
    const k = others.findIndex((o) => o.time && o.time > item.time);
    if (k >= 0) pos = k;
  }
  const seq = [...others.slice(0, pos), item, ...others.slice(pos)];
  const ops = [];
  seq.forEach((a, i) => {
    if (a === item) item.order = i;
    else if (a.order !== i) ops.push({ op: 'patchItem', id: a.id, fields: { order: i } });
  });
  return ops;
}

/* ================================ Budget ================================ */
/* ===================== Idées d'activités (Wikivoyage) ===================== */
// Remplace l'ancienne mise en avant des hôtels dans le parcours « Je construis mon voyage » :
// idées « À voir / À faire » de la destination ; un appui ouvre le formulaire Activité prérempli.
// Visible dans le Programme (toujours, en version compacte repliable) et dans l'onglet Activités.
const IDEAS_SHOW = { empty: 6, plan: 3, acts: 6 };
const ideasOpen = new Set();
const IDEAS_CITY = 'voyage.ideasCity.v1';
const IDEAS_FOLD = 'voyage.ideasFolded.v1';
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } };
const ideasFolded = (id) => lsGet(IDEAS_FOLD, []).includes(id);
const setIdeasFolded = (id, on) => { const s = new Set(lsGet(IDEAS_FOLD, [])); if (on) s.add(id); else s.delete(id); lsSet(IDEAS_FOLD, [...s].slice(-50)); };
/** Destination des idées : ville choisie dans le bloc, sinon déduite du voyage (src/suggestions.js). */
function ideasDest(trip) {
  const chosen = lsGet(IDEAS_CITY, {})[trip.id];
  return chosen?.label ? { ...chosen, from: 'chosen' } : ideasDestination(trip);
}
function ideasHtml(trip, mode = 'plan') {
  const d = ideasDest(trip);
  const foldable = mode === 'plan';
  const folded = foldable && ideasFolded(trip.id);
  return `<section class="ideas ideas-${mode}${folded ? ' folded' : ''}" data-ideas="${mode}" aria-labelledby="ideasTitle-${mode}">
    <header class="ideas-head"><span class="ideas-ic">${icon('sparkles', 18)}</span>
      <div><h3 id="ideasTitle-${mode}">Idées d’activités${d ? ` à ${esc(d.label.split(',')[0])}` : ''}</h3><p class="ideas-sub">${d ? 'Touchez une idée pour l’ajouter au programme.' : 'Indiquez une ville pour voir des idées.'}</p></div>
      ${foldable ? `<button type="button" class="icon-btn small ideas-fold" aria-expanded="${!folded}" aria-label="${folded ? 'Afficher les idées' : 'Masquer les idées'}">${icon('chevron', 18)}</button>` : ''}
    </header>
    <div class="ideas-body">
      <div class="ideas-list"${d ? ' aria-busy="true"' : ''}>${d ? '<div class="idea skel"><span></span><span></span></div>'.repeat(foldable ? 2 : 3) : ''}</div>
      <form class="ideas-city" ${d ? 'hidden' : ''} novalidate>
        <span class="input-icon">${icon('search', 17)}<input name="city" maxlength="80" placeholder="Ville (ex. Lisbonne)" aria-label="Ville pour les idées d’activités" autocomplete="off" enterkeyhint="search"></span>
        <button type="submit" class="btn small">Chercher</button>
      </form>
      <p class="ideas-src"></p>
    </div>
  </section>`;
}
const ideasToken = new WeakMap();
async function loadIdeas(trip, root) {
  const sec = root.querySelector('[data-ideas]');
  if (!sec) return;
  const mode = sec.dataset.ideas;
  const d = ideasDest(trip);
  const box = sec.querySelector('.ideas-list');
  const form = sec.querySelector('.ideas-city');
  const src = sec.querySelector('.ideas-src');
  const sub = sec.querySelector('.ideas-sub');
  const tok = {}; ideasToken.set(sec, tok);
  sec.querySelector('.ideas-fold')?.addEventListener('click', (e) => {
    const on = !sec.classList.contains('folded');
    sec.classList.toggle('folded', on); setIdeasFolded(trip.id, on);
    e.currentTarget.setAttribute('aria-expanded', String(!on));
    e.currentTarget.setAttribute('aria-label', on ? 'Afficher les idées' : 'Masquer les idées');
  });
  const showForm = (prefill = '') => { form.hidden = false; if (prefill && !form.city.value) form.city.value = ''; };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const q = form.city.value.trim();
    if (q.length < 2) { form.city.focus(); return; }
    const btn = form.querySelector('button'); btn.disabled = true; btn.textContent = 'Recherche…';
    let r = null;
    try { r = (await geocodePlace(q))?.[0] || null; } catch { /* géocodage indisponible : la recherche par nom suffit */ }
    const city = r ? { label: r.title || q, lat: r.lat, lon: r.lon } : { label: q };
    const all = lsGet(IDEAS_CITY, {}); all[trip.id] = city; lsSet(IDEAS_CITY, all);
    const cur = findTrip(trip.id);
    // voyage sans destination : la ville choisie devient sa destination (carte centrée, synchronisée)
    if (cur && !cur.destination && r) mutate(trip.id, [{ op: 'meta', fields: { destination: { label: r.label, lat: r.lat, lon: r.lon } } }]);
    else rerenderIdeas(trip.id, root);
  };
  if (!d) { box.innerHTML = ''; return; }
  sub.textContent = 'Recherche d’idées…';
  let res, failed = false;
  try { res = await fetchActivitySuggestions(d); } catch { failed = true; }
  if (!sec.isConnected || ideasToken.get(sec) !== tok) return;
  box.removeAttribute('aria-busy');
  const changeBtn = `<button type="button" class="link-btn ideas-change">Autre ville</button>`;
  if (failed) {
    sub.textContent = 'Touchez une idée pour l’ajouter au programme.';
    box.innerHTML = `<p class="ideas-empty">${icon('offline', 16)} ${navigator.onLine === false ? 'Hors-ligne : les idées reviendront avec le réseau.' : 'Impossible de charger les idées pour le moment.'} <button type="button" class="link-btn ideas-retry">Réessayer</button></p>`;
    box.querySelector('.ideas-retry').onclick = () => rerenderIdeas(trip.id, root);
    return;
  }
  if (!res?.items?.length) {
    sub.textContent = 'Essayez avec le nom d’une ville.';
    box.innerHTML = `<p class="ideas-empty">Aucune idée trouvée pour « ${esc(d.label.split(',')[0])} ».</p>`;
    showForm();
    return;
  }
  sub.textContent = 'Touchez une idée pour l’ajouter au programme.';
  // ville déduite (lieux, nom) : on affiche le nom de l'article Wikivoyage trouvé
  if ((d.from === 'items' || d.from === 'name') && res.source?.title) sec.querySelector('h3').textContent = `Idées d’activités à ${res.source.title.replace(/\s*\(.*\)$/, '')}`;
  const cur = findTrip(trip.id) || trip;
  const have = new Set(cur.items.map((i) => suggestionKey(i.name)));
  const items = personalize(res.items.filter((x) => !have.has(suggestionKey(x.name))), buildProfile(trips));
  const max = IDEAS_SHOW[mode] || 3;
  const open = ideasOpen.has(trip.id);
  const shown = open ? items : items.slice(0, max);
  box.innerHTML = shown.map((x, k) => `
    <button type="button" class="idea" data-idea="${k}">
      <span class="idea-kind ${x.kind}">${icon(x.kind === 'voir' ? 'pin' : 'ticket', 16)}</span>
      <span class="idea-txt"><strong>${esc(x.name)}</strong>${x.description ? `<small>${esc(x.description.slice(0, 180))}</small>` : ''}
        <em>${x.forYou ? '<b class="for-you">Pour toi</b> ' : ''}${x.kind === 'voir' ? 'À voir' : 'À faire'}${x.dist != null ? ` · ${x.dist < 1 ? Math.round(x.dist * 1000) + ' m' : String(x.dist).replace('.', ',') + ' km'}` : ''}</em></span>
      <span class="idea-add" aria-hidden="true">${icon('plus', 18)}</span>
    </button>`).join('')
    + (items.length > max ? `<button type="button" class="hopts-more ideas-more${open ? ' open' : ''}" aria-expanded="${open}">${open ? 'Réduire' : `Voir les ${items.length - max} autres idées`}</button>` : '')
    + (items.length ? '' : '<p class="ideas-empty">Toutes les idées sont déjà dans votre programme.</p>');
  src.innerHTML = `${res.source ? `Idées : <a href="${esc(res.source.url)}" target="_blank" rel="noopener">Wikivoyage · ${esc(res.source.title)}</a> (CC BY-SA) · ` : ''}${changeBtn}`;
  src.querySelector('.ideas-change').onclick = () => { form.hidden = !form.hidden; if (!form.hidden) form.city.focus(); };
  box.querySelectorAll('[data-idea]').forEach((b) => (b.onclick = () => {
    vibrate(8);
    openItemForm(null, { ...suggestionToPreset(shown[+b.dataset.idea], d), date: state.day !== 'all' ? state.day : undefined });
  }));
  box.querySelector('.ideas-more')?.addEventListener('click', () => {
    if (ideasOpen.has(trip.id)) ideasOpen.delete(trip.id); else ideasOpen.add(trip.id);
    rerenderIdeas(trip.id, root);
  });
}
function rerenderIdeas(tripId, root) {
  const sec = root.querySelector('[data-ideas]');
  const t = findTrip(tripId);
  if (!sec || !t) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = ideasHtml(t, sec.dataset.ideas);
  sec.replaceWith(tmp.firstElementChild);
  loadIdeas(t, root);
}

/* ========================= Onglet Hôtels (choix par étape) ========================= */
const paneSwitch = (trip) => {
  const hasH = trip.items.some((i) => i.type === 'hotel');
  const hasA = true; // toujours : l'onglet Activités donne accès aux idées d'activités
  if (!hasH && !hasA) return '';
  const n = 1 + (hasH ? 1 : 0) + (hasA ? 1 : 0);
  return `<div class="seg pane-switch cols-${n}" role="tablist" aria-label="Vue">
      <button type="button" data-pane="plan" class="${state.pane === 'plan' ? 'active' : ''}" role="tab">${icon('list', 16)} Programme</button>
      ${hasH ? `<button type="button" data-pane="hotels" class="${state.pane === 'hotels' ? 'active' : ''}" role="tab">${icon('bed', 16)} Hôtels</button>` : ''}
      ${hasA ? `<button type="button" data-pane="acts" class="${state.pane === 'acts' ? 'active' : ''}" role="tab">${icon('ticket', 16)} Activités</button>` : ''}
    </div>`;
};

const optionOf = (h) => ({ name: h.name, place: h.place, placeText: h.placeText || '', price: h.price, notes: h.notes || '', link: h.link || '', photo: h.photo || '', tag: h.tag || '', duration: h.duration || '', booked: !!h.booked, bookedRef: h.bookedRef || '', priceEstimated: !!h.priceEstimated });
const tagClass = (t) => {
  const k = (t || '').toLowerCase();
  if (/atyp|insol|original/.test(k)) return 'atyp';
  if (/tr[eè]s/.test(k)) return 'top';
  if (/charme/.test(k)) return 'charm';
  if (/confort/.test(k)) return 'comfort';
  if (/airbnb/.test(k)) return 'airbnb';
  return 'good';
};
const HOTEL_OPTS_SHOW = 2;
const hotelsOptsOpen = new Set();
const actsOptsOpen = new Set();
const ddmm = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');
const hotelCity = (x) => { const parts = (x.place?.label || x.placeText || '').split(',').map((v) => v.trim()).filter(Boolean); return parts.length > 2 ? parts.slice(1, -1).join(', ') : parts[parts.length > 1 ? 1 : 0] || ''; };
// La note de Patrick commence par « Étape X, Ville (n nuits). » : on l'affiche en titre, pas en double dans la description
const stageLine = (notes) => { const m = /^(Étape[^.]*\.)\s*/.exec(notes || ''); return m ? [m[1].replace(/\.$/, ''), notes.slice(m[0].length)] : ['', notes || '']; };

async function chooseHotel(tripId, hotelId, idx) {
  const trip = findTrip(tripId);
  const h = trip?.items.find((i) => i.id === hotelId);
  const o = h?.options?.[idx];
  if (!o) return;
  if (h.booked) {
    const ref = h.bookedRef ? ` (n° ${h.bookedRef})` : '';
    const ok = await confirmDialog({
      title: 'Déjà réservé',
      text: `« ${h.name} » est déjà réservé${ref}. Si vous choisissez « ${o.name} », il remplace celui-ci dans le plan. La réservation reste attachée à « ${h.name} », elle n’est pas transférée.`,
      ok: 'Choisir quand même',
      danger: true,
    });
    if (!ok) return;
  }
  const before = { ...optionOf(h), options: h.options };
  const options = h.options.filter((_, k) => k !== idx);
  options.splice(idx, 0, optionOf(h)); // l'ancien hôtel prend la place de l'option choisie
  mutate(tripId, [{ op: 'patchItem', id: hotelId, fields: { ...optionOf(o), options } }]);
  const diff = (+o.price || 0) - (+before.price || 0);
  toast(`« ${o.name} » choisi${diff ? ` · ${diff > 0 ? '+' : '−'}${fmtPrice(Math.abs(diff))}` : ''}`, {
    action: { label: 'Annuler', fn: () => mutate(tripId, [{ op: 'patchItem', id: hotelId, fields: before }]) },
  });
}

function openNightChange(tripId, hotelId, delta) {
  const trip = findTrip(tripId);
  const h = trip?.items.find((i) => i.id === hotelId);
  if (!trip || !h) return;
  const n = nights(h);
  if (!h.checkIn || !h.checkOut) return toast('Indiquez d’abord les dates d’arrivée et de départ de cet hôtel.');
  if (n + delta < 1) return toast('Il faut au moins une nuit à cette étape.');
  const borrow = nightBorrowSide(trip, hotelId);
  const plus = delta > 0;
  const title = plus ? 'Ajouter une nuit' : 'Retirer une nuit';
  const borrowLabel = !borrow ? '' : (
    plus
      ? (borrow.side === 'next' ? 'Prendre sur l’étape suivante' : 'Prendre sur l’étape précédente')
      : (borrow.side === 'next' ? 'Rendre à l’étape suivante' : 'Rendre à l’étape précédente')
  );
  const borrowOk = borrow && nights(borrow.neighbor) - (plus ? 1 : -1) >= 1 && (plus ? nights(borrow.neighbor) > 1 : true);
  const borrowWhy = !borrow
    ? 'Pas d’étape voisine.'
    : (!borrowOk ? `« ${borrow.neighbor.name} » n’a plus qu’une nuit.` : '');
  const borrowHint = borrow
    ? (plus
      ? `Une nuit est prise à « ${borrow.neighbor.name} ». La durée totale du voyage ne change pas.`
      : `Une nuit est rendue à « ${borrow.neighbor.name} ». La durée totale du voyage ne change pas.`)
    : '';
  const { el, close } = openSheet(title, `
    <p class="confirm-text">« ${esc(h.name)} » · ${n} nuit${n > 1 ? 's' : ''} (${esc(ddmm(h.checkIn))} → ${esc(ddmm(h.checkOut))}).</p>
    <div class="night-choices">
      <button type="button" class="btn night-choice" data-mode="shift">
        <strong>Décaler la suite</strong>
        <small>${plus ? 'Cette étape gagne une nuit et toutes les étapes suivantes avancent d’un jour. Le voyage s’allonge.' : 'Cette étape perd une nuit et toutes les étapes suivantes reculent d’un jour. Le voyage raccourcit.'}</small>
      </button>
      <button type="button" class="btn ghost night-choice" data-mode="borrow" ${borrowOk ? '' : 'disabled'}>
        <strong>${esc(borrowLabel || 'Prendre sur l’étape voisine')}</strong>
        <small>${esc(borrowOk ? borrowHint : borrowWhy)}</small>
      </button>
    </div>`);
  const run = async (mode) => {
    const plan = planNightChange(findTrip(tripId) || trip, hotelId, delta, mode);
    if (!plan.ok) return toast(plan.error);
    close();
    if (plan.warnings.length) {
      const ok = await confirmDialog({
        title: 'Attention aux dates fixes',
        text: plan.warnings.join('\n\n'),
        ok: 'Continuer',
        danger: true,
      });
      if (!ok) return;
    }
    mutate(tripId, plan.ops);
    toast(plan.summary, { action: { label: 'Annuler', fn: () => mutate(tripId, plan.inverse) } });
  };
  el.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => { if (!b.disabled) run(b.dataset.mode); }));
}

function renderHotels(trip, days) {

  const list = app.querySelector('#list');
  destroySortables();
  const trav = trip.travelers || 1;
  const pp = (v) => (trav > 1 && +v ? `<small>${fmtPrice(+v / trav)} / pers.</small>` : '');
  let hotels = trip.items.filter((i) => i.type === 'hotel').sort((a, b) => (a.checkIn || '').localeCompare(b.checkIn || ''));
  const numOf = new Map(hotels.map((h, k) => [h.id, k + 1]));
  if (state.day !== 'all') hotels = hotels.filter((h) => h.checkIn && h.checkIn <= state.day && (!h.checkOut || h.checkOut > state.day || h.checkIn === state.day));
  const price = (v) => (v === '' || v == null ? '–' : fmtPrice(+v));
  const allHotels = trip.items.filter((i) => i.type === 'hotel');
  const cur = allHotels.reduce((s, h) => s + (+h.price || 0), 0);
  const cheapest = allHotels.reduce((s, h) => {
    const ps = [h, ...(h.options || [])].filter((x) => x.price !== '' && x.price != null).map((x) => +x.price);
    return s + (ps.length ? Math.min(...ps) : 0);
  }, 0);
  const withOpts = allHotels.filter((h) => h.options?.length).length;

  const card = (h, o, idx, compact = false) => {
    const x = o || h;
    const [, desc] = stageLine(x.notes);
    const diff = o && h.price !== '' && o.price !== '' ? +o.price - +h.price : null;
    return `<article class="hopt ${o ? '' : 'current'}">
      <div class="hopt-head">
        <div>${x.tag ? `<span class="htag ${tagClass(x.tag)}">${esc(x.tag)}</span>` : ''}<h4>${esc(x.name)}</h4>${bookedStatusBadge(x, h.id, o ? idx : undefined)}<p>${icon('pin', 13)} ${esc(hotelCity(x))}</p></div>
        <div class="hopt-price"><strong>${price(x.price)}</strong>${pp(x.price)}${diff ? `<em class="${diff < 0 ? 'down' : 'up'}">${diff < 0 ? '−' : '+'}${fmtPrice(Math.abs(diff))}</em>` : ''}${priceEstHint(x)}</div>
      </div>
      ${desc && !compact ? `<p class="hopt-desc">${esc(desc)}</p>` : ''}
      <div class="hopt-actions">
        ${x.link ? `<a class="btn ghost small" href="${esc(safeUrl(x.link))}" target="_blank" rel="noopener">${icon('external', 15)} Site</a>` : ''}
        ${x.place?.lat != null ? `<button type="button" class="btn ghost small" data-hmap="${h.id}" data-hidx="${o ? idx : -1}">${icon('map', 15)} Carte</button>` : ''}
        ${bookedMarkBtn(x, h.id, o ? idx : undefined)}
        ${o ? `<button type="button" class="btn small primary" data-choose="${h.id}" data-idx="${idx}">${icon('check', 15)} Choisir</button>` : `<span class="hopt-badge">${icon('check', 14)} Dans le plan</span>`}
      </div>
    </article>`;
  };

  const html = `
    <section class="hotels-head">
      <h2>Choix des hôtels</h2>
      <p>${withOpts ? `Pour chaque étape, comparez les propositions et touchez « Choisir » : le plan, la carte et le budget se mettent à jour.` : `Aucune autre proposition d’hôtel pour l’instant.`}</p>
      <div class="hotels-sum">
        <div><span>Hôtels choisis</span><strong>${fmtPrice(cur)}</strong>${pp(cur)}</div>
        ${withOpts && Number.isFinite(cheapest) && cheapest < cur ? `<div><span>Le moins cher partout</span><strong>${fmtPrice(cheapest)}</strong><small class="down">−${fmtPrice(cur - cheapest)}</small></div>` : ''}
      </div>
      ${bookedLineHtml(allHotels, 'hôtels réservés')}
    </section>
    ${(() => {
      const stageHtml = (h) => {
        const n = nights(h);
        const [stage] = stageLine(h.notes);
        const opts = h.options || [];
        const open = hotelsOptsOpen.has(h.id);
        const collapsed = !open && opts.length > HOTEL_OPTS_SHOW;
        const shown = collapsed ? opts.slice(0, HOTEL_OPTS_SHOW) : opts;
        const hidden = opts.length - shown.length;
        const more = hidden > 0
          ? `<button type="button" class="hopts-more" data-more="${h.id}" aria-expanded="false">Voir les ${hidden} autres</button>`
          : (open && opts.length > HOTEL_OPTS_SHOW
            ? `<button type="button" class="hopts-more open" data-more="${h.id}" aria-expanded="true">Réduire</button>`
            : '');
        return `<section class="hstage">
        <header><span class="hnum">${numOf.get(h.id)}</span><div class="hstage-text"><h3>${esc(stage || `Étape ${numOf.get(h.id)}`)}</h3>
          <p>${esc(ddmm(h.checkIn))}${h.checkOut ? ` → ${esc(ddmm(h.checkOut))}` : ''}${n ? ` · ${n} nuit${n > 1 ? 's' : ''}` : ''}${opts.length ? ` · ${opts.length + 1} choix` : ''}</p></div>
          <div class="hstage-nights" role="group" aria-label="Modifier le nombre de nuits">
            <button type="button" class="btn ghost small" data-nights="-1" data-hid="${h.id}" ${n <= 1 ? 'disabled' : ''} aria-label="Retirer une nuit">−1 nuit</button>
            <button type="button" class="btn ghost small" data-nights="1" data-hid="${h.id}" aria-label="Ajouter une nuit">+1 nuit</button>
          </div></header>
        ${card(h, null, -1)}
        ${shown.map((o, k) => card(h, o, k, collapsed)).join('')}
        ${more}
      </section>`;
      };
      const parts = tripPartsUI(trip);
      if (!hotels.length) return '<p class="muted hotels-empty">Aucun hôtel ce jour-là.</p>';
      if (!parts.length || state.day !== 'all') return hotels.map(stageHtml).join('');
      const blocks = parts.map((part, pi) => {
        const hs = hotels.filter((h) => itemPartId(h) === part.id);
        return hs.length ? partHeaderHtml(trip, part, { index: pi + 1 }) + hs.map(stageHtml).join('') : '';
      });
      const rest = hotels.filter((h) => !parts.some((part) => part.id === itemPartId(h)));
      if (rest.length) blocks.push((blocks.some(Boolean) ? `<header class="part-head"><div class="part-head-text"><h3>Autres</h3></div></header>` : '') + rest.map(stageHtml).join(''));
      return blocks.join('') || hotels.map(stageHtml).join('');
    })()}
    <div class="list-spacer"></div>`;
  const scroll = list.scrollTop;
  list.innerHTML = html;
  list.scrollTop = scroll;
  list.querySelectorAll('[data-choose]').forEach((b) => (b.onclick = () => chooseHotel(trip.id, b.dataset.choose, +b.dataset.idx)));
  bindBooked(list, trip.id);
  list.querySelectorAll('[data-nights]').forEach((b) => (b.onclick = () => openNightChange(trip.id, b.dataset.hid, +b.dataset.nights)));
  list.querySelectorAll('[data-more]').forEach((b) => (b.onclick = () => {
    const id = b.dataset.more;
    if (hotelsOptsOpen.has(id)) hotelsOptsOpen.delete(id); else hotelsOptsOpen.add(id);
    renderHotels(getTrip() && getTrip().id === trip.id ? getTrip() : trip, days);
  }));
  list.querySelectorAll('.hopt-desc').forEach((p) => (p.onclick = () => p.classList.toggle('open')));
  list.querySelectorAll('[data-hmap]').forEach((b) => (b.onclick = () => {
    const h = trip.items.find((i) => i.id === b.dataset.hmap);
    const x = +b.dataset.hidx >= 0 ? h.options[+b.dataset.hidx] : h;
    if (!map || x?.place?.lat == null) return;
    if (state.tab !== 'map' && window.matchMedia('(max-width: 900px)').matches) setTab('map');
    setTimeout(() => {
      map.setView(LL(x.place), 15, { animate: true });
      L.popup({ closeButton: true, autoPan: true }).setLatLng(LL(x.place))
        .setContent(`<strong>${esc(x.name)}</strong><br>${esc(price(x.price))}${+b.dataset.hidx >= 0 ? ' · proposition' : ' · dans le plan'}`).openOn(map);
    }, 60);
  }));
}

function renderActs(trip, days) {
  const list = app.querySelector('#list');
  destroySortables();
  const trav = trip.travelers || 1;
  const pp = (v) => (trav > 1 && +v ? `<small>${fmtPrice(+v / trav)} / pers.</small>` : '');
  const hm = (t) => (t ? t.replace(':', ' h ') : '');
  const dayIdx = Object.fromEntries(days.map((d, i) => [d, i + 1]));
  let acts = trip.items.filter((i) => i.type === 'activity')
    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || '') || (a.order || 0) - (b.order || 0));
  const numOf = new Map(acts.map((a, k) => [a.id, k + 1]));
  if (state.day !== 'all') acts = acts.filter((a) => a.date === state.day);
  const price = (v) => (v === '' || v == null ? '–' : fmtPrice(+v));
  const allActs = trip.items.filter((i) => i.type === 'activity');
  const cur = allActs.reduce((s, a) => s + (+a.price || 0), 0);
  const cheapest = allActs.reduce((s, a) => {
    const ps = [a, ...(a.options || [])].filter((x) => x.price !== '' && x.price != null).map((x) => +x.price);
    return s + (ps.length ? Math.min(...ps) : 0);
  }, 0);
  const withOpts = allActs.filter((a) => a.options?.length).length;

  const card = (a, o, idx, compact = false) => {
    const x = o || a;
    const [, desc] = stageLine(x.notes);
    const diff = o && a.price !== '' && o.price !== '' ? +o.price - +a.price : null;
    const sub = [hotelCity(x) || x.placeText, x.duration].filter(Boolean).join(' · ');
    return `<article class="hopt acts ${o ? '' : 'current'}">
      <div class="hopt-head">
        <div>${x.tag ? `<span class="htag ${tagClass(x.tag)}">${esc(x.tag)}</span>` : ''}<h4>${esc(x.name)}</h4>${bookedStatusBadge(x, a.id, o ? idx : undefined)}${sub ? `<p>${x.place || x.placeText ? icon('pin', 13) : icon('clock', 13)} ${esc(sub)}</p>` : ''}</div>
        <div class="hopt-price"><strong>${price(x.price)}</strong>${pp(x.price)}${diff ? `<em class="${diff < 0 ? 'down' : 'up'}">${diff < 0 ? '−' : '+'}${fmtPrice(Math.abs(diff))}</em>` : ''}${priceEstHint(x)}</div>
      </div>
      ${desc && !compact ? `<p class="hopt-desc">${esc(desc)}</p>` : ''}
      <div class="hopt-actions">
        ${x.link ? `<a class="btn ghost small" href="${esc(safeUrl(x.link))}" target="_blank" rel="noopener">${icon('external', 15)} Site</a>` : ''}
        ${x.place?.lat != null ? `<button type="button" class="btn ghost small" data-amap="${a.id}" data-aidx="${o ? idx : -1}">${icon('map', 15)} Carte</button>` : ''}
        ${bookedMarkBtn(x, a.id, o ? idx : undefined)}
        ${o ? `<button type="button" class="btn small primary" data-achoose="${a.id}" data-idx="${idx}">${icon('check', 15)} Choisir</button>` : `<span class="hopt-badge">${icon('check', 14)} Dans le plan</span>`}
      </div>
    </article>`;
  };

  const slotHtml = (a) => {
    const [stage] = stageLine(a.notes);
    const opts = a.options || [];
    const open = actsOptsOpen.has(a.id);
    const collapsed = !open && opts.length > HOTEL_OPTS_SHOW;
    const shown = collapsed ? opts.slice(0, HOTEL_OPTS_SHOW) : opts;
    const hidden = opts.length - shown.length;
    const more = hidden > 0
      ? `<button type="button" class="hopts-more" data-amore="${a.id}" aria-expanded="false">Voir les ${hidden} autres</button>`
      : (open && opts.length > HOTEL_OPTS_SHOW
        ? `<button type="button" class="hopts-more open" data-amore="${a.id}" aria-expanded="true">Réduire</button>`
        : '');
    const title = stage || (a.time ? hm(a.time) : (a.date ? fmtDayDM(a.date) : `Activité ${numOf.get(a.id)}`));
    const meta = [
      a.time && stage ? hm(a.time) : '',
      a.duration,
      opts.length ? `${opts.length + 1} choix` : '',
    ].filter(Boolean).join(' · ');
    return `<section class="hstage acts">
      <header><span class="hnum">${numOf.get(a.id)}</span><div><h3>${esc(title)}</h3>
        ${meta ? `<p>${esc(meta)}</p>` : ''}</div></header>
      ${card(a, null, -1)}
      ${shown.map((o, k) => card(a, o, k, collapsed)).join('')}
      ${more}
    </section>`;
  };

  const byDayHtml = (listActs) => {
    if (!listActs.length) return '';
    const blocks = [];
    let last = null;
    for (const a of listActs) {
      const d = a.date || '';
      if (d && d !== last && (state.day === 'all' || listActs.some((x) => x.date && x.date !== d))) {
        const n = dayIdx[d];
        const label = n ? fmtJour(n, d) : (d ? `${fmtWeekday(d)} ${fmtDayDM(d)}` : 'Sans date');
        blocks.push(`<header class="astage-day"><h3>${esc(label.replace(' : ', ' · '))}</h3>${d ? `<p>${esc(fmtWeekday(d))}</p>` : ''}</header>`);
        last = d;
      } else if (!d && last !== '') {
        blocks.push(`<header class="astage-day"><h3>Sans date</h3></header>`);
        last = '';
      }
      blocks.push(slotHtml(a));
    }
    return blocks.join('');
  };

  const html = `
    ${allActs.length ? `    <section class="hotels-head">
      <h2>Choix des activités</h2>
      <p>${withOpts ? `Pour chaque activité, comparez les propositions et touchez « Choisir » : le plan, la carte et le budget se mettent à jour.` : `Aucune autre proposition d’activité pour l’instant.`}</p>
      <div class="hotels-sum">
        <div><span>Activités choisies</span><strong>${fmtPrice(cur)}</strong>${pp(cur)}</div>
        ${withOpts && Number.isFinite(cheapest) && cheapest < cur ? `<div><span>Le moins cher partout</span><strong>${fmtPrice(cheapest)}</strong><small class="down">−${fmtPrice(cur - cheapest)}</small></div>` : ''}
      </div>
      ${bookedLineHtml(allActs, 'activités réservées')}
    </section>` : ''}
    ${(() => {
      if (!acts.length) return `<p class="muted hotels-empty">${allActs.length ? 'Aucune activité ce jour-là.' : 'Aucune activité pour l’instant : piochez dans les idées ci-dessous.'}</p>`;
      const parts = tripPartsUI(trip);
      if (!parts.length || state.day !== 'all') return byDayHtml(acts);
      const blocks = parts.map((part, pi) => {
        const as = acts.filter((a) => itemPartId(a) === part.id);
        return as.length ? partHeaderHtml(trip, part, { index: pi + 1 }) + byDayHtml(as) : '';
      });
      const rest = acts.filter((a) => !parts.some((part) => part.id === itemPartId(a)));
      if (rest.length) blocks.push((blocks.some(Boolean) ? `<header class="part-head"><div class="part-head-text"><h3>Autres</h3></div></header>` : '') + byDayHtml(rest));
      return blocks.join('') || byDayHtml(acts);
    })()}
    ${trip.items.length ? ideasHtml(trip, 'acts') : ''}
    <div class="list-spacer"></div>`;
  const scroll = list.scrollTop;
  list.innerHTML = html;
  list.scrollTop = scroll;
  loadIdeas(trip, list);
  list.querySelectorAll('[data-achoose]').forEach((b) => (b.onclick = () => chooseHotel(trip.id, b.dataset.achoose, +b.dataset.idx)));
  bindBooked(list, trip.id);
  list.querySelectorAll('[data-amore]').forEach((b) => (b.onclick = () => {
    const id = b.dataset.amore;
    if (actsOptsOpen.has(id)) actsOptsOpen.delete(id); else actsOptsOpen.add(id);
    renderActs(getTrip() && getTrip().id === trip.id ? getTrip() : trip, days);
  }));
  list.querySelectorAll('.hopt-desc').forEach((p) => (p.onclick = () => p.classList.toggle('open')));
  list.querySelectorAll('[data-amap]').forEach((b) => (b.onclick = () => {
    const a = trip.items.find((i) => i.id === b.dataset.amap);
    const x = +b.dataset.aidx >= 0 ? a.options[+b.dataset.aidx] : a;
    if (!map || x?.place?.lat == null) return;
    if (state.tab !== 'map' && window.matchMedia('(max-width: 900px)').matches) setTab('map');
    setTimeout(() => {
      map.setView(LL(x.place), 15, { animate: true });
      L.popup({ closeButton: true, autoPan: true }).setLatLng(LL(x.place))
        .setContent(`<strong>${esc(x.name)}</strong><br>${esc(price(x.price))}${+b.dataset.aidx >= 0 ? ' · proposition' : ' · dans le plan'}${x.duration ? ` · ${esc(x.duration)}` : ''}`).openOn(map);
    }, 60);
  }));
}

function openBudget(trip) {
  const actsKey = `voyage.budgetActs.${trip.id}`;
  let withActs = localStorage.getItem(actsKey) !== '0';
  let trav = trip.travelers || 1;
  const hasPrice = (i) => i.price !== '' && i.price != null && !isNaN(i.price);
  const allPriced = trip.items.filter(hasPrice);
  if (!allPriced.length) {
    return openSheet('Budget', `<div class="share-intro">${icon('wallet', 40)}<p>Aucun prix renseigné pour l’instant. Ajoutez un prix à vos hôtels et activités pour suivre votre budget.</p></div>`);
  }
  const ddmm = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');
  const when = (i) => (i.type === 'hotel' ? i.checkIn : i.date) || '';
  const pp = (v, main) => (trav > 1 ? `<small class="pp">${fmtPrice(v / trav)}${main ? ' par personne' : ' / pers.'}</small>` : '');
  const GROUPS = [
    { key: 'flight', label: 'Vols', ic: 'plane', test: (i) => i.type === 'flight' },
    { key: 'hotel', label: 'Hébergement', ic: 'bed', test: (i) => i.type === 'hotel' },
    { key: 'transport', label: 'Trains, ferries et voitures', ic: 'train', test: (i) => i.type === 'transport' },
    { key: 'transfer', label: 'Transferts', ic: 'taxi', test: (i) => i.type === 'transfer' },
    { key: 'activity', label: 'Activités', ic: 'ticket', test: (i) => i.type === 'activity' },
  ];

  const body = () => {
    const priced = allPriced.filter((i) => withActs || i.type !== 'activity');
    const sum = (f) => priced.filter(f).reduce((s, i) => s + +i.price, 0);
    const total = sum(() => true);
    const hotels = sum((i) => i.type === 'hotel');
    const transport = sum((i) => i.type === 'flight' || i.type === 'transport');
    const xfers = sum((i) => i.type === 'transfer');
    const acts = total - hotels - transport - xfers;
    const actsAll = allPriced.filter((i) => i.type === 'activity').reduce((s, i) => s + +i.price, 0);
    const totalNights = trip.items.filter((i) => i.type === 'hotel').reduce((s, h) => s + nights(h), 0);
    const byDay = {};
    for (const i of priced) {
      if (i.type === 'hotel') {
        const n = nights(i);
        if (n && i.checkIn) for (let k = 0; k < n; k++) { const d = addDays(i.checkIn, k); byDay[d] = (byDay[d] || 0) + i.price / n; }
        else byDay[i.checkIn || ''] = (byDay[i.checkIn || ''] || 0) + +i.price;
      } else byDay[i.date || ''] = (byDay[i.date || ''] || 0) + +i.price;
    }
    const max = Math.max(1, ...Object.values(byDay));
    const days = tripDays(trip);
    const pct = (v) => (total ? Math.round((v / total) * 100) : 0);
    const groupHtml = (g) => {
      const list = trip.items.filter(g.test).sort((a, b) => when(a).localeCompare(when(b)) || (a.time || '').localeCompare(b.time || ''));
      if (!list.length) return '';
      const off = g.key === 'activity' && !withActs;
      const gsum = list.filter(hasPrice).reduce((s, i) => s + +i.price, 0);
      const rows = list.map((i) => {
        const n = i.type === 'hotel' ? nights(i) : 0;
        const sub = i.type === 'hotel' ? (n ? `${n} nuit${n > 1 ? 's' : ''}` : '') : i.type === 'transport' && i.mode === 'car' && i.arrDate ? `jusqu’au ${ddmm(i.arrDate)}` : '';
        const price = hasPrice(i) ? `<strong>${+i.price ? fmtPrice(+i.price) : (i.type === 'activity' ? 'Gratuit' : 'Inclus')}</strong>${+i.price ? pp(+i.price) : ''}` : '<strong class="muted">–</strong>';
        return `<div class="bl-row ${hasPrice(i) ? '' : 'noprice'}"><span class="bl-date">${esc(ddmm(when(i)))}</span><span class="bl-name">${esc(i.name || 'Sans nom')}${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="bl-price">${price}</span></div>`;
      }).join('');
      return `<details class="bl-group ${off ? 'off' : ''}" open>
        <summary>${icon(g.ic, 16)}<span>${g.label}${off ? ' <em>(non comptées)</em>' : ''}</span><b>${fmtPrice(gsum)}</b>${pp(gsum)}</summary>
        ${rows}</details>`;
    };
    const missing = trip.items.filter((i) => !hasPrice(i) && (withActs || i.type !== 'activity')).length;
    return `
    <div class="budget-trav">
      <span>${icon('users', 18)} Voyageurs</span>
      <div class="stepper" role="group" aria-label="Nombre de voyageurs">
        <button type="button" data-trav="-1" aria-label="Un voyageur de moins" ${trav <= 1 ? 'disabled' : ''}>−</button>
        <output>${trav}</output>
        <button type="button" data-trav="1" aria-label="Un voyageur de plus">+</button>
      </div>
    </div>
    ${bookedLineHtml(trip.items)}
    ${actsAll ? `<div class="seg budget-acts" role="radiogroup" aria-label="Activités">
      <button type="button" data-acts="1" class="${withActs ? 'active' : ''}" aria-checked="${withActs}">Avec activités</button>
      <button type="button" data-acts="0" class="${withActs ? '' : 'active'}" aria-checked="${!withActs}">Sans activités</button>
    </div>` : ''}
    <div class="budget-total"><span>Total estimé${withActs ? '' : ' sans les activités'}</span><strong>${fmtPrice(total)}</strong>${pp(total, true).replace('class="pp"', 'class="pp-main"')}${days.length ? `<small>soit ${fmtPrice(total / days.length)} / jour</small>` : ''}${actsAll ? `<small class="acts-diff">${withActs ? `dont ${fmtPrice(actsAll)} d’activités` : `+ ${fmtPrice(actsAll)} avec les activités`}</small>` : ''}</div>
    ${(() => {
      const parts = tripPartsUI(trip);
      if (!parts.length) return '';
      return `<h3 class="budget-sub">Par partie</h3><div class="budget-parts">${parts.map((part) => {
        const tot = partItems(trip, part.id).filter(hasPrice).filter((i) => withActs || i.type !== 'activity').reduce((s, i) => s + +i.price, 0);
        const n = partDays(trip, part).length;
        const dates = part.start || part.end ? fmtRange(part.start || part.end, part.end || part.start) : '';
        return `<div><span>${esc(part.title)}</span><small>${esc([dates, n ? `${n} jour${n > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · '))}</small><strong>${fmtPrice(tot)}</strong>${pp(tot)}</div>`;
      }).join('')}</div>`;
    })()}
    <div class="budget-bar"><span class="b-hotel" style="width:${pct(hotels)}%"></span><span class="b-act" style="width:${pct(acts)}%"></span><span class="b-flight" style="width:${pct(transport)}%"></span>${xfers ? `<span class="b-xfer" style="width:${pct(xfers)}%"></span>` : ''}</div>
    <div class="budget-legend ${transport || xfers ? 'three' : ''}${xfers && transport ? ' four' : ''}">
      <div><span class="sw b-hotel"></span>Hébergement<strong>${fmtPrice(hotels)}</strong>${pp(hotels)}<small>${pct(hotels)} %${totalNights ? ` · ${fmtPrice(hotels / totalNights)} / nuit` : ''}</small></div>
      <div class="${withActs ? '' : 'off'}"><span class="sw b-act"></span>Activités<strong>${fmtPrice(acts)}</strong>${pp(acts)}<small>${withActs ? `${pct(acts)} %` : 'non comptées'}</small></div>
      ${transport ? `<div><span class="sw b-flight"></span>Transport<strong>${fmtPrice(transport)}</strong>${pp(transport)}<small>${pct(transport)} %</small></div>` : ''}
      ${xfers ? `<div><span class="sw b-xfer"></span>Transferts<strong>${fmtPrice(xfers)}</strong>${pp(xfers)}<small>${pct(xfers)} %</small></div>` : ''}
    </div>
    <h3 class="budget-sub">Détail des prix</h3>
    <div class="budget-list">${GROUPS.map(groupHtml).join('')}</div>
    <h3 class="budget-sub">Par jour</h3>
    <div class="budget-days">
      ${[...days, ...(byDay[''] ? [''] : [])].map((d) => `<div class="bd-row"><span>${d ? esc(fmtJour(days.indexOf(d) + 1, d)) : 'Sans date'}</span><div class="bd-bar"><i style="width:${((byDay[d] || 0) / max) * 100}%"></i></div><strong>${byDay[d] ? fmtPrice(byDay[d]) : '–'}</strong></div>`).join('')}
    </div>
    <p class="tiny muted">${missing ? `${missing} élément${missing > 1 ? 's' : ''} sans prix ne ${missing > 1 ? 'sont' : 'est'} pas compté${missing > 1 ? 's' : ''}. ` : ''}Le prix d’un hôtel est réparti sur ses nuits.</p>`;
  };

  const sheet = openSheet('Budget', body());
  const root = document.querySelector('.sheet-backdrop:last-of-type');
  if (!root) return sheet;
  const sb = root.querySelector('.sheet-body');
  const repaint = () => {
    const open = [...sb.querySelectorAll('.bl-group')].map((d) => d.open);
    sb.innerHTML = body();
    sb.querySelectorAll('.bl-group').forEach((d, k) => { if (open[k] === false) d.open = false; });
  };
  sb.addEventListener('click', (e) => {
    const t = e.target.closest('[data-trav]');
    if (t) {
      const n = Math.min(50, Math.max(1, trav + +t.dataset.trav));
      if (n === trav) return;
      trav = n; repaint();
      mutate(trip.id, [{ op: 'meta', fields: { travelers: n } }]);
      return;
    }
    const a = e.target.closest('[data-acts]');
    if (a) {
      withActs = a.dataset.acts === '1';
      localStorage.setItem(actsKey, withActs ? '1' : '0');
      repaint();
    }
  });
  return sheet;
}

/* ================================= Export ================================= */
function exportTrip(trip) {
  const { pending, shared, _coverTried, ...rest } = trip;
  // les fichiers ne sont pas dans le JSON : on n'exporte pas de références orphelines
  const clean = { ...rest, items: rest.items.map(({ attachments, ...i }) => i) };
  const blob = new Blob([JSON.stringify({ app: 'voyage', version: 2, exportedAt: new Date().toISOString(), trip: clean }, null, 2)], { type: 'application/json' });
  saveBlob(blob, `${trip.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'voyage'}.json`)
    .catch((e) => toast(`Export impossible : ${e.message}`, { type: 'error' }));
  toast(trip.items.some((i) => i.attachments?.length) ? 'Voyage exporté (sans les documents joints)' : 'Voyage exporté');
}

/* =============================== Démarrage =============================== */
window.addEventListener('resize', () => map?.invalidateSize());
document.addEventListener('click', () => { const m = document.getElementById('menu'); if (m) m.hidden = true; });


/* =============================== Paramètres =============================== */
const THEME_LABELS = { auto: 'Automatique', light: 'Clair', dark: 'Sombre' };
function setTheme(t) {
  if (!THEMES.includes(t)) return;
  theme = t;
  localStorage.setItem(THEME_KEY, t);
  applyTheme();
}
/* ============================ Notes de voyage ============================ */
const tripEnded = (t) => { const e = t.end || t.start; return !!e && e < today(); };
function reviewCardHtml(t) {
  if (!tripEnded(t)) return '';
  const r = t.review;
  return r?.stars
    ? `<button type="button" class="review-card done" data-review>${'★'.repeat(r.stars)}${'☆'.repeat(5 - r.stars)}<span>Votre note · modifier</span></button>`
    : `<button type="button" class="review-card" data-review>${icon('sparkles', 18)}<span><strong>Note ton voyage</strong><small>2 minutes pour des recommandations plus justes la prochaine fois</small></span>${icon('chevron', 18)}</button>`;
}
function reviewPromptHtml() {
  const t = trips.filter((x) => !x.archived && tripEnded(x) && !x.review).sort((a, b) => (b.end || b.start).localeCompare(a.end || a.start))[0];
  return t ? `<button type="button" class="review-card home" data-review-trip="${esc(t.id)}">${icon('sparkles', 18)}<span><strong>Comment était « ${esc(t.name)} » ?</strong><small>Notez-le pour améliorer vos prochaines recommandations</small></span>${icon('chevron', 18)}</button>` : '';
}
const REVIEW_PACE = [['trop-charge', 'Trop chargé'], ['bon-rythme', 'Bon rythme'], ['pas-assez', 'Pas assez rempli']];
const REVIEW_BUDGET = [['budget-ok', 'Budget OK'], ['trop-cher', 'Trop cher']];
function openReviewSheet(t) {
  if (!t) return;
  const r = { stars: 0, items: {}, tags: [], comment: '', ...(t.review || {}) };
  r.items = { ...(r.items || {}) }; r.tags = [...(r.tags || [])];
  const rateable = t.items.filter((i) => i.type === 'activity' || i.type === 'hotel').slice(0, 40);
  const chip = (k, label) => `<button type="button" class="rv-chip ${r.tags.includes(k) ? 'on' : ''}" data-tag="${k}" aria-pressed="${r.tags.includes(k)}">${esc(label)}</button>`;
  const body = () => `
    <div class="rv">
      <div class="rv-stars" role="radiogroup" aria-label="Note globale">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" class="${n <= r.stars ? 'on' : ''}" aria-label="${n} étoile${n > 1 ? 's' : ''}">★</button>`).join('')}</div>
      ${rateable.length ? `<h3 class="ns-h">Les étapes <small>(facultatif)</small></h3><ul class="rv-items">${rateable.map((i) => `
        <li><span>${icon(i.type === 'hotel' ? 'bed' : isRestaurant(i) ? 'clock' : 'ticket', 15)} ${esc(i.name)}</span>
          <button type="button" data-it="${i.id}" data-v="5" class="${r.items[i.id] === 5 ? 'on' : ''}" aria-label="J’ai aimé">👍</button>
          <button type="button" data-it="${i.id}" data-v="1" class="${r.items[i.id] === 1 ? 'on' : ''}" aria-label="Pas aimé">👎</button></li>`).join('')}</ul>` : ''}
      <h3 class="ns-h">Rythme et budget</h3><div class="rv-chips">${REVIEW_PACE.map(([k, l]) => chip(k, l)).join('')}${REVIEW_BUDGET.map(([k, l]) => chip(k, l)).join('')}</div>
      <h3 class="ns-h">J’ai aimé</h3><div class="rv-chips">${Object.entries(INTEREST_LABELS).map(([k, l]) => chip(k, l)).join('')}</div>
      <textarea id="rvComment" rows="2" maxlength="1000" placeholder="Un mot sur ce voyage (facultatif)">${esc(r.comment)}</textarea>
      <div class="form-actions"><button class="btn ghost" data-close>Plus tard</button><button class="btn" id="rvSave">Enregistrer</button></div>
    </div>`;
  const { el, close } = openSheet(`Note ton voyage · ${t.name}`, body());
  el.addEventListener('click', (e) => {
    const st = e.target.closest('[data-star]'), it = e.target.closest('[data-it]'), tg = e.target.closest('[data-tag]');
    if (st) { r.stars = +st.dataset.star; el.querySelectorAll('[data-star]').forEach((b) => b.classList.toggle('on', +b.dataset.star <= r.stars)); vibrate(8); }
    if (it) { const v = +it.dataset.v; r.items[it.dataset.it] = r.items[it.dataset.it] === v ? 0 : v; if (!r.items[it.dataset.it]) delete r.items[it.dataset.it];
      it.parentElement.querySelectorAll('[data-it]').forEach((b) => b.classList.toggle('on', r.items[it.dataset.it] === +b.dataset.v)); vibrate(6); }
    if (tg) { const k = tg.dataset.tag; const pace = REVIEW_PACE.map((x) => x[0]), bud = REVIEW_BUDGET.map((x) => x[0]);
      const group = pace.includes(k) ? pace : bud.includes(k) ? bud : null; // un seul choix pour rythme / budget
      if (r.tags.includes(k)) r.tags = r.tags.filter((x) => x !== k); else r.tags = [...r.tags.filter((x) => !group?.includes(x)), k];
      el.querySelectorAll('[data-tag]').forEach((b) => { b.classList.toggle('on', r.tags.includes(b.dataset.tag)); b.setAttribute('aria-pressed', String(r.tags.includes(b.dataset.tag))); }); vibrate(6); }
    if (e.target.closest('#rvSave')) {
      r.comment = el.querySelector('#rvComment').value.trim();
      if (!r.stars && !r.tags.length && !Object.keys(r.items).length && !r.comment) { toast('Choisissez au moins une note', { type: 'error' }); return; }
      mutate(t.id, [{ op: 'meta', fields: { review: { ...r, at: Date.now() } } }]);
      close(); vibrate(15); toast('Merci ! Vos prochaines idées en tiendront compte');
    }
  });
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-review], [data-review-trip]');
  if (b) openReviewSheet(b.dataset.reviewTrip ? findTrip(b.dataset.reviewTrip) : getTrip());
});

/* ================================ Badges ================================ */
let badgesFrom = '';
const BADGES_SEEN = 'voyage.badgesSeen';
const TIER_LABEL = { bronze: 'Bronze', argent: 'Argent', or: 'Or' };
const fmtNum = (n) => Number(n).toLocaleString('fr-FR');
function readSeen() { try { const v = JSON.parse(localStorage.getItem(BADGES_SEEN)); return Array.isArray(v) ? v : null; } catch { return null; } }

/** Toast quand un badge (ou un niveau) est débloqué ; retour haptique selon le réglage. */
function checkNewBadges() {
  if (trips.some((t) => t.preview)) return;
  const list = computeBadges(trips, today());
  const seen = readSeen();
  const fresh = newlyUnlocked(list, seen || []);
  if (!fresh.length) return;
  try { localStorage.setItem(BADGES_SEEN, JSON.stringify(list.filter((b) => b.unlocked).map((b) => b.uid))); } catch { /* */ }
  const msg = fresh.length === 1 ? `Nouveau badge : ${fresh[0].name}${fresh[0].tier ? ` (${TIER_LABEL[fresh[0].tier]})` : ''}` : `${fresh.length} nouveaux badges débloqués`;
  vibrate(20);
  toast(`🏅 ${msg}`, { action: { label: 'Voir', fn: () => { badgesFrom = 'home'; location.hash = '#/badges'; } } });
}

function badgesHtml() {
  const list = computeBadges(trips, today());
  const got = list.filter((b) => b.unlocked).length;
  try { localStorage.setItem(BADGES_SEEN, JSON.stringify(list.filter((b) => b.unlocked).map((b) => b.uid))); } catch { /* */ }
  const card = (b) => `
    <li class="badge ${b.unlocked ? 'on ' + b.tier : 'off'}">
      <span class="badge-ic">${icon(b.icon, 24)}</span>
      <strong>${esc(b.name)}</strong>
      <small>${esc(b.desc)}</small>
      ${b.unlocked ? `<span class="badge-tier">${esc(TIER_LABEL[b.tier])}${b.max > 1 ? ` · ${b.level}/${b.max}` : ''}</span>` : ''}
      ${b.next ? `<span class="badge-bar" aria-hidden="true"><i style="width:${Math.round(b.progress * 100)}%"></i></span><span class="badge-prog">${fmtNum(Math.min(b.value, b.next))}/${fmtNum(b.next)} ${esc(b.unit)}</span>` : ''}
    </li>`;
  const section = (cat, title) => `<h2 class="ns-h">${title}</h2><ul class="badge-grid">${list.filter((b) => b.cat === cat).map(card).join('')}</ul>`;
  return `
    <p class="badges-sum"><strong>${got}</strong> / ${list.length} badges · seuls les voyages terminés comptent pour les badges de voyage</p>
    ${section('voyage', 'Voyages')}
    ${section('organisation', 'Organisation')}`;
}

function renderBadges() {
  app.dataset.view = 'settings';
  document.body.dataset.view = 'home';
  destroySortables();
  app.innerHTML = `
    <header class="topbar prefs-top">
      <button class="back-btn" id="backHome" aria-label="Retour : Profil">${icon('chevronLeft', 26)}<span>Profil</span></button>
      <div class="brand"><h1 class="set-title">Badges</h1></div>
    </header>
    <main class="home settings-page badges-page">${badgesHtml()}</main>`;
  app.querySelector('#backHome').onclick = () => { if (badgesFrom) history.back(); else location.hash = '#/profil'; };
}

function renderLegal(section) {
  app.dataset.view = 'settings';
  document.body.dataset.view = 'home';
  destroySortables();
  destroyMap();
  app.innerHTML = `
    <header class="topbar prefs-top">
      <button class="back-btn" id="backHome" aria-label="Retour">${icon('chevronLeft', 26)}<span>Retour</span></button>
      <div class="brand"><h1 class="set-title">${esc(LEGAL_TITLE)}</h1></div>
    </header>
    <main class="home settings-page legal-page">
      ${legalBodyHtml({ link: (s) => `#/mentions/${s.id}` })}
    </main>`;
  app.querySelector('#backHome').onclick = () => { if (legalFrom) history.back(); else location.hash = '#/parametres'; };
  if (section) requestAnimationFrame(() => app.querySelector('#' + section)?.scrollIntoView());
  else window.scrollTo(0, 0);
}

function tasteHtml() {
  const p = buildProfile(trips);
  if (!hasProfile(p)) return `<div class="ns-row"><div><strong>Pas encore de goûts</strong><small>Notez un voyage terminé (« Note ton voyage ») : les idées d’activités et le questionnaire s’adapteront.</small></div></div>`;
  const lab = (k) => esc(INTEREST_LABELS[k] || k);
  const line = (t, v) => (v ? `<div class="ns-row"><div><strong>${t}</strong><small>${v}</small></div></div>` : '');
  return line(`D’après ${p.rated} voyage${p.rated > 1 ? 's' : ''} noté${p.rated > 1 ? 's' : ''}${p.avgStars ? ` · ${String(p.avgStars).replace('.', ',')} ★ en moyenne` : ''}`, '')
    + line('Vous aimez', p.liked.slice(0, 6).map(lab).join(', '))
    + line('Moins votre truc', p.disliked.slice(0, 6).map(lab).join(', '))
    + line('Rythme préféré', { tranquille: 'Tranquille', equilibre: 'Équilibré', intense: 'Intense' }[p.pace] || '')
    + line('Budget', p.budget === 'sensible' ? 'Attention aux prix (voyages jugés trop chers)' : p.budget === 'ok' ? 'Budgets jugés corrects' : '')
    + line('Lieux adorés', esc(p.loved.slice(0, 5).map((x) => x.name).join(', ')))
    + line('À ne plus proposer', esc(p.avoidPlaces.slice(0, 5).map((x) => x.name).join(', ')))
    + `<button type="button" class="ns-row set-link" id="tasteReset"><span class="set-ic">${icon('trash', 18)}</span><div><strong>Réinitialiser mes goûts</strong><small>Efface les notes de tous les voyages</small></div></button>`;
}

const DISPLAY_NAME_KEY = 'voyage.displayName';
function displayNameKey() {
  const id = isAccountsMode(authState) && authState.user?.id;
  return id ? `${DISPLAY_NAME_KEY}.${id}` : DISPLAY_NAME_KEY;
}
function cleanDisplayName(raw) {
  return String(raw ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}
function readDisplayName() {
  let stored = null;
  try { stored = localStorage.getItem(displayNameKey()); } catch { /* */ }
  if (stored != null) return stored;
  return isAccountsMode(authState) ? String(authState.user?.name || '') : '';
}
function writeDisplayName(name) {
  try { localStorage.setItem(displayNameKey(), name); } catch { /* */ }
}

function prefsRow(id, ic, title, sub) {
  return `<button type="button" class="ns-row set-link" id="${id}"><span class="set-ic">${icon(ic, 18)}</span><div><strong>${title}</strong>${sub ? `<small>${sub}</small>` : ''}</div>${icon('chevron', 18)}</button>`;
}

function renderPrefsShell(title, body, who = '', { root = false, backLabel = 'Profil' } = {}) {
  app.dataset.view = 'settings';
  document.body.dataset.view = 'home';
  destroySortables();
  app.innerHTML = `
    <header class="topbar prefs-top large-title" id="prefsTop">
      ${root ? '' : `<button class="back-btn" id="backHome" aria-label="Retour : ${backLabel}">${icon('chevronLeft', 26)}<span>${backLabel}</span></button>`}
      <div class="lt-compact">${title}</div>
    </header>
    <section class="home-hero prefs-hero">
      ${who && root ? `<div class="profile-head"><span class="avatar" aria-hidden="true">${esc(who.trim().charAt(0).toUpperCase())}</span><div><h1 class="lt-title">${title}</h1><p class="set-who">${esc(who)}</p></div></div>`
        : `<h1 class="lt-title">${title}</h1>${who ? `<p class="set-who">${esc(who)}</p>` : ''}`}
    </section>
    <main class="home settings-page">
      ${body}
    </main>`;
  unbindLargeTitle?.();
  unbindLargeTitle = bindLargeTitle(app.querySelector('#prefsTop'));
  app.querySelector('#backHome')?.addEventListener('click', () => { if (settingsFromHome) history.back(); else location.hash = '#/profil'; });
}

// Onglet Rappels : rappels programmés sur cet appareil + réglages des notifications
function renderReminders() {
  const list = upcomingReminders(trips);
  const waiting = waitingReminders(trips);
  const perm = permission();
  const when = (ms) => new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
  const rows = list.slice(0, 60).map((r) => `<button type="button" class="ns-row set-link rem-row" data-url="${esc(r.url || '')}">
      <span class="set-ic ${r.kind === 'recap' ? 'recap' : ''}">${icon(r.kind === 'recap' ? 'calendar' : r.hasPass ? 'ticket' : 'bell', 18)}</span>
      <div><strong>${esc(r.title)}</strong><small>${esc(when(r.at))}${r.body ? ` · ${esc(String(r.body).split('\n')[0])}` : ''}</small></div>${icon('chevron', 18)}</button>`).join('');
  renderPrefsShell('Rappels', `
      <div class="ns-group">${prefsRow('remSettings', perm === 'granted' ? 'bellRing' : 'bell', 'Réglages des notifications', perm === 'granted' ? 'Activées sur cet appareil · étapes réservées uniquement' : 'Autoriser les notifications (étapes réservées uniquement)')}</div>
      <h2 class="ns-h">À venir</h2>
      ${list.length ? `<div class="ns-group">${rows}</div>`
        : `<div class="empty small"><h2>Aucun rappel programmé</h2><p>Les rappels ne concernent que les étapes marquées « Réservé ». Cochez une étape réservée, puis touchez sa cloche pour être prévenu avant le départ.</p></div>`}
      ${waiting.length ? `<h2 class="ns-h">En attente de réservation</h2>
        <p class="tiny muted rem-wait-note">Ces rappels sont réglés mais ne partiront qu’une fois l’étape marquée « Réservé ».</p>
        <div class="ns-group">${waiting.map((w) => `<button type="button" class="ns-row set-link rem-row waiting" data-url="${esc(`./#/voyage/${w.tripId}/element/${w.itemId}`)}">
          <span class="set-ic">${icon('bell', 18)}</span>
          <div><strong>${esc(w.item.type === 'flight' ? `Vol ${w.item.flightNo || w.item.name}`.trim() : w.item.name)}</strong><small>Rappel ${esc(leadShort(w.lead))} avant · pas encore réservé</small></div>${icon('chevron', 18)}</button>`).join('')}</div>` : ''}
  `, '', { root: true });
  app.dataset.view = 'reminders';
  app.querySelector('#remSettings').onclick = () => openNotifSettings();
  app.querySelectorAll('.rem-row').forEach((b) => b.addEventListener('click', () => {
    const hash = b.dataset.url ? new URL(b.dataset.url, location.href).hash : '';
    if (hash.startsWith('#/voyage/')) location.hash = hash;
  }));
}

function renderProfile() {
  const who = readDisplayName();
  const nameHint = isAccountsMode(authState) && authState.authenticated
    ? 'Visible par les participants de vos voyages.'
    : 'Enregistré sur cet appareil.';
  const accountSub = isAccountsMode(authState) ? 'Adresse, mot de passe, autres appareils' : 'Autres appareils';
  renderPrefsShell('Profil', `
      <h2 class="ns-h">Nom</h2>
      <form id="nameForm" class="ns-group ns-name">
        <label class="ns-row">
          <span class="set-ic">${icon('user', 18)}</span>
          <span class="ns-name-field">
            <strong>Nom d’utilisateur</strong>
            <input id="displayName" name="name" type="text" maxlength="120" autocomplete="nickname" enterkeyhint="done" placeholder="Comment on vous appelle" value="${esc(who)}">
            <small>${nameHint}</small>
          </span>
        </label>
        <div class="ns-name-actions"><button type="submit" class="btn" id="nameSave">Enregistrer</button></div>
      </form>
      <h2 class="ns-h">Mes goûts</h2>
      <div class="ns-group">${tasteHtml()}</div>
      <h2 class="ns-h">Badges</h2>
      <div class="badges-embed">${badgesHtml()}</div>
      ${authState.authenticated ? `<h2 class="ns-h">Compte</h2><div class="ns-group">${prefsRow('setAccount', 'lock', 'Compte et appareils', accountSub)}</div>` : ''}
      <h2 class="ns-h">Application</h2>
      <div class="ns-group">
        ${prefsRow('profSettings', 'settings', 'Paramètres', 'Langue, thème, retour haptique, suivi des vols')}
        ${prefsRow('profNotif', 'bell', 'Notifications', 'Rappels de vol, récap la veille du départ')}
        ${prefsRow('profJoin', 'link', 'Rejoindre un voyage', 'Avec un code de partage')}
        ${prefsRow('profLegal', 'file', 'Conditions et confidentialité', '')}
        ${authState.authenticated ? `<button type="button" class="ns-row set-link danger-row" id="profLogout"><span class="set-ic">${icon('logOut', 18)}</span><div><strong>Se déconnecter</strong></div></button>` : ''}
      </div>
  `, who, { root: true });
  app.querySelector('#profSettings').onclick = () => { settingsFromHome = true; location.hash = '#/parametres'; };
  app.querySelector('#profNotif').onclick = () => openNotifSettings();
  app.querySelector('#profJoin').onclick = () => openJoinSheet();
  app.querySelector('#profLegal').onclick = () => { legalFrom = 'settings'; location.hash = '#/mentions'; };
  app.querySelector('#profLogout')?.addEventListener('click', () => confirmLogout(false));
  app.querySelector('#nameForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = app.querySelector('#displayName');
    const btn = app.querySelector('#nameSave');
    const name = cleanDisplayName(input.value);
    input.value = name;
    btn.disabled = true;
    writeDisplayName(name);
    try {
      if (isAccountsMode(authState) && authState.authenticated && authState.user?.id) {
        const d = await updateAccountName(name);
        if (d?.user) {
          authState = { ...authState, user: { ...authState.user, ...d.user } };
          writeDisplayName(String(d.user.name || ''));
        }
      }
      toast('Nom d’utilisateur enregistré');
      renderProfile();
    } catch (err) {
      const offline = err?.message === 'Failed to fetch' || err?.name === 'TypeError';
      toast(offline ? 'Enregistré sur cet appareil. Serveur injoignable.' : `Enregistré sur cet appareil. ${err?.message || 'Erreur'}`, { type: 'error', duration: 6000 });
      btn.disabled = false;
    }
  });
  app.querySelector('#tasteReset')?.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'Réinitialiser mes goûts ?', text: 'Les notes de tous vos voyages seront effacées. Les recommandations repartiront de zéro.', ok: 'Réinitialiser', danger: true }))) return;
    trips.filter((t) => t.review).forEach((t) => mutate(t.id, [{ op: 'meta', fields: { review: null } }]));
    toast('Goûts réinitialisés');
    renderProfile();
  });
  app.querySelector('#setAccount')?.addEventListener('click', () => openSecuritySettings());
}

function renderSettings() {
  renderPrefsShell('Paramètres', `
      <h2 class="ns-h">Apparence</h2>
      <div class="ns-group">
        <button type="button" class="ns-row set-link" id="setLang"><span class="set-ic">${icon('globe', 18)}</span><div><strong>Langue</strong><small>${languageLabel()}</small></div>${icon('chevron', 18)}</button>
        <div class="ns-row set-theme">
          <div><strong id="themeLbl">Thème</strong><small>Clair par défaut. « Automatique » suit le réglage du téléphone.</small></div>
          <div class="seg big three" role="radiogroup" aria-labelledby="themeLbl">
            ${THEMES.map((t) => `<button type="button" role="radio" data-set-theme="${t}" class="${t === theme ? 'active' : ''}" aria-checked="${t === theme}">${icon({ auto: 'auto', light: 'sun', dark: 'moon' }[t], 17)} ${THEME_LABELS[t]}</button>`).join('')}
          </div>
        </div>
      </div>
      <h2 class="ns-h">Interactions</h2>
      <div class="ns-group">
        <label class="ns-row"><span class="set-ic">${icon('vibrate', 18)}</span><div><strong>Retour haptique</strong><small>Petites vibrations quand vous choisissez, glissez ou validez.</small></div>
          <span class="switch"><input type="checkbox" role="switch" id="setHaptics" ${hapticsEnabled() ? 'checked' : ''} aria-label="Retour haptique"><i></i></span></label>
      </div>
      <h2 class="ns-h">Général</h2>
      <div class="ns-group">
        ${aiUsageLabel() ? `<p class="tiny muted" style="margin:0 4px 10px">${esc(aiUsageLabel())}</p>` : ''}
        ${prefsRow('setNotif', 'bell', 'Notifications', 'Rappels de vol, récap la veille du départ')}
        ${prefsRow('setFlight', 'plane', 'Suivi des vols', 'Clé FlightByte, porte et retards')}
        ${prefsRow('setLegal', 'file', 'Conditions et confidentialité', 'Conditions d’utilisation et politique de confidentialité')}
      </div>
  `);
  app.querySelectorAll('[data-set-theme]').forEach((b) => b.addEventListener('click', () => {
    setTheme(b.dataset.setTheme);
    app.querySelectorAll('[data-set-theme]').forEach((x) => { x.classList.toggle('active', x === b); x.setAttribute('aria-checked', String(x === b)); });
    vibrate(8);
  }));
  app.querySelector('#setHaptics').addEventListener('change', (e) => {
    setHapticsEnabled(e.target.checked);
    if (e.target.checked) haptic(12); // aperçu
  });
  app.querySelector('#setLang').onclick = () => showLanguageSelector(() => renderSettings(), { force: true });
  app.querySelector('#setNotif').onclick = () => openNotifSettings();
  app.querySelector('#setFlight').onclick = () => openFlightTrackingSettings().then(() => startAutoTracking(trips));
  app.querySelector('#setLegal').onclick = () => { legalFrom = 'settings'; location.hash = '#/mentions'; };
}

/* ======================== Connexion téléphone / HTTPS LAN ======================== */
async function renderConnexion() {
  document.body.dataset.view = 'home';
  let lan = null;
  try { lan = await (await fetch('./api/lan', { cache: 'no-store' })).json(); } catch { /* serveur distant ou offline */ }
  const urls = lan?.urls || {};
  const phoneUrl = urls.lanHttps || urls.lanHttp || location.origin + '/';
  const qrSrc = lan ? `./qr.svg?u=${encodeURIComponent(phoneUrl)}` : '';
  app.innerHTML = `
    <header class="top">
      <button class="back-btn" id="backHome" aria-label="Retour">${icon('chevronLeft', 26)}<span>Retour</span></button>
      <div class="brand"><strong>Ouvrir sur le téléphone</strong></div>
    </header>
    <main class="home connexion-page">
      ${state.insecure ? `<div class="perm warn">${icon('bellOff', 18)}<span>Vous êtes en <strong>HTTP</strong>. Sur un téléphone, installez le certificat puis ouvrez l’adresse <strong>HTTPS</strong> pour les notifications et le mode hors-ligne complet.</span></div>` : `<div class="perm ok">${icon('check', 18)}<span>Connexion sécurisée (HTTPS) — notifications et PWA disponibles.</span></div>`}
      <section class="conn-card">
        <h2>Même Wi-Fi que ce PC</h2>
        ${qrSrc ? `<img class="conn-qr" src="${qrSrc}" alt="QR code" width="200" height="200">` : `<p class="muted">QR indisponible (pas de serveur Voyage local).</p>`}
        <p class="conn-url"><a href="${esc(phoneUrl)}">${esc(phoneUrl)}</a></p>
        ${urls.lanHttp && urls.lanHttps ? `<p class="tiny muted">HTTP (limité) : <a href="${esc(urls.lanHttp)}">${esc(urls.lanHttp)}</a></p>` : ''}
      </section>
      ${lan?.https ? `
      <section class="conn-card">
        <h2>1. Installer le certificat (une fois)</h2>
        <p>Nécessaire pour que le téléphone fasse confiance à <em>votre PC</em> en HTTPS.</p>
        <a class="btn" href="./ca.crt" download="Voyage-Local-CA.crt">${icon('download', 18)} Télécharger le certificat</a>
        <details class="conn-steps"><summary>Android (Chrome)</summary>
          <ol>
            <li>Téléchargez le certificat ci-dessus.</li>
            <li>Paramètres → Sécurité → Chiffrement et identifiants → <strong>Installer un certificat</strong> → <strong>Certificat CA</strong>.</li>
            <li>Ouvrez ensuite l’adresse <strong>HTTPS</strong> (QR ci-dessus).</li>
          </ol>
        </details>
        <details class="conn-steps"><summary>iPhone (Safari)</summary>
          <ol>
            <li>Téléchargez le certificat → <strong>Autoriser</strong>.</li>
            <li>Réglages → Général → <strong>VPN et gestion de l’appareil</strong> → installer le profil Voyage.</li>
            <li>Réglages → Général → À propos → <strong>Réglages des certificats</strong> → activer <strong>Voyage Local CA</strong>.</li>
            <li>Revenez à Safari et ouvrez l’adresse <strong>HTTPS</strong>.</li>
          </ol>
        </details>
      </section>` : `<section class="conn-card"><p class="muted">HTTPS local désactivé sur ce serveur (<code>LOCAL_HTTPS=off</code> ou erreur de certificat).</p></section>`}
      <section class="conn-card">
        <h2>Windows — rappel</h2>
        <p class="tiny">Sur le PC, double-cliquez <strong>Lancer Voyage.bat</strong>. Si Windows demande le pare-feu, autorisez Node.js pour les <strong>réseaux privés</strong>. Guide complet : fichier <code>HEBERGER-SUR-MON-PC.md</code>.</p>
      </section>
    </main>`;
  app.querySelector('#backHome').onclick = () => (location.hash = '#/');
}

async function offerRestoreFromLocal(tripId) {
  if (!tripId) return;
  const t = findTrip(tripId);
  if (!t) return;
  const snaps = await listSnapshots(tripId);
  const ok = await confirmDialog({
    title: 'Voyage introuvable sur le serveur',
    text: `Le serveur ne connaît plus « ${t.name} ». Il reste une copie sur cet appareil${snaps.length ? ` (et ${snaps.length} version${snaps.length > 1 ? 's' : ''} sauvegardée${snaps.length > 1 ? 's' : ''})` : ''}. Recréer le voyage partagé à partir de cette copie ?`,
    ok: 'Restaurer sur le serveur',
  });
  if (!ok) return;
  try {
    if (!(await serverAvailable())) return toast('Toujours hors-ligne', { type: 'error' });
    const { id, items, name, destination, start, end, cover } = t;
    const remote = await createRemote({ name, destination, start, end, cover, items });
    const i = trips.findIndex((x) => x.id === id);
    trips[i] = { ...remote, shared: true, pending: [] };
    persist();
    const files = remote.items.flatMap((it) => (it.attachments || []).map((a) => a.id));
    files.forEach((f) => enqueueUpload(remote.id, f));
    flushUploads();
    location.replace(`#/voyage/${remote.id}`);
    toast('Voyage rétabli sur le serveur');
  } catch (e) {
    toast(`Impossible de restaurer : ${e.message}`, { type: 'error' });
  }
}

async function saveTripToDevice(trip) {
  toast('Préparation de la sauvegarde…');
  try {
    const { blob, name, fileCount } = await exportVoyageFile(trip);
    downloadBlob(blob, name);
    toast(`Sauvegarde téléchargée (${fileCount} document${fileCount > 1 ? 's' : ''})`);
  } catch (e) { toast(e.message || 'Échec', { type: 'error' }); }
}

async function openRestoreSheet(tripId) {
  const snaps = await listSnapshots(tripId);
  if (!snaps.length) return toast('Aucune version sauvegardée sur cet appareil');
  const { el, close } = openSheet('Restaurer une version', `
    <p class="tiny muted">Copies enregistrées automatiquement sur cet appareil (indépendamment du serveur).</p>
    <div class="lead-list">${snaps.map((s) => `
      <button type="button" data-snap="${esc(s.key)}">
        <span>${esc(new Date(s.at).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }))}<small>${esc(s.reason || 'auto')} · ${s.trip.items?.length || 0} éléments</small></span>
        <span class="radio"></span>
      </button>`).join('')}</div>`);
  el.querySelectorAll('[data-snap]').forEach((b) => (b.onclick = async () => {
    const snap = await getSnapshot(b.dataset.snap);
    if (!snap?.trip) return;
    const ok = await confirmDialog({ title: 'Remplacer le voyage local ?', text: 'La version actuelle sur cet appareil sera remplacée par cette copie. Les autres participants ne sont pas affectés tant que vous ne synchronisez pas.', ok: 'Restaurer', danger: true });
    if (!ok) return;
    const i = trips.findIndex((t) => t.id === tripId);
    if (i < 0) return;
    const prev = trips[i];
    trips[i] = { ...snap.trip, id: tripId, shared: prev.shared, pending: prev.shared ? [] : undefined };
    persist();
    close();
    queueRender();
    toast('Version restaurée sur cet appareil');
  }));
}

async function openOfflinePack(trip) {
  const est = estimateTiles(trip);
  const st = await storageEstimate();
  const nTiles = await cachedTileCount();
  const { el, close } = openSheet('Disponible hors-ligne', `
    <p>Enregistre sur <strong>cet appareil</strong> : programme, cartes d’embarquement, et tuiles de carte de la zone du voyage.</p>
    <div class="ns-status ok"><span class="ns-ico">${icon('map', 22)}</span><div>
      <strong>${est.count ? `${est.count.toLocaleString('fr-FR')} tuiles` : 'Aucun lieu sur la carte'}</strong>
      <small>${est.count ? `≈ ${fmtSize(est.bytes)} (zoom 11–14)` : 'Ajoutez des lieux ou des vols pour cibler la zone.'}${nTiles ? ` · ${nTiles} déjà en cache` : ''}</small>
    </div></div>
    ${st ? `<p class="tiny muted">Stockage utilisé : ${fmtSize(st.usage)} / ${fmtSize(st.quota)}${st.persisted ? ' · protégé' : ''}.</p>` : ''}
    <div class="off-progress" hidden><div class="off-bar"><i style="width:0%"></i></div><small id="offPct">0 %</small></div>
    <div class="form-actions">
      <button class="btn ghost" data-close>Plus tard</button>
      <button class="btn" id="offGo" ${est.count ? '' : 'disabled'}>${icon('download', 18)} Télécharger</button>
    </div>`);
  // précharge aussi les documents
  prefetchTrip(trip, ['boarding', 'ticket', 'booking', 'other']).then((r) => {
    if (r.n) toast(`${r.n} document${r.n > 1 ? 's' : ''} prêt${r.n > 1 ? 's' : ''} hors-ligne`);
  });
  let ctrl;
  el.querySelector('#offGo').onclick = async () => {
    const btn = el.querySelector('#offGo');
    btn.disabled = true;
    el.querySelector('.off-progress').hidden = false;
    ctrl = new AbortController();
    try {
      await prefetchTiles(trip, {
        signal: ctrl.signal,
        onProgress: ({ done, total }) => {
          const p = total ? Math.round((done / total) * 100) : 100;
          el.querySelector('.off-bar i').style.width = p + '%';
          el.querySelector('#offPct').textContent = `${p} % · ${done}/${total}`;
        },
      });
      toast('Zone enregistrée pour consultation hors-ligne');
      close();
    } catch (e) {
      if (e.name !== 'AbortError') toast('Téléchargement interrompu', { type: 'error' });
      btn.disabled = false;
    }
  };
}


var reminderTick = null;

// Itinéraires Google (même clé que le fond de carte) ; repli OSRM automatique
setGoogleProvider(() => loadGoogle());
onGoogleDead(() => disableGoogleRouting());

async function boot() {
  app.innerHTML = `<main class="home" style="padding:48px;text-align:center"><span class="spinner big"></span><p class="muted">Chargement…</p></main>`;
  initNativeShell();
  // lien reçu par e-mail (/connexion-email#…) ou d'invitation (/invitation#…) — mode comptes
  await handleAuthLink();
  await fetchAuthStatus();
  // Mode comptes (web et app) : écran de connexion Google / Apple / e-mail intégré à l'application.
  // App native en mode mot de passe : la page /login du serveur n'est pas accessible, écran intégré.
  // Hors-ligne (serveur injoignable) : on continue avec les données locales.
  if (isAccountsMode(authState) && !authState.authenticated) {
    hideSplash();
    if (await showAccountLogin(authState)) await fetchAuthStatus();
  } else if (API_BASE && (authState.setupRequired || (authState.configured && !authState.authenticated))) {
    hideSplash();
    if (await showNativeLogin({ setupRequired: !!authState.setupRequired })) await fetchAuthStatus();
  }
  if (API_BASE || isAccountsMode(authState)) {
    let relogging = false;
    addEventListener('voyage:unauthorized', async () => {
      if (relogging || document.querySelector('.native-login')) return;
      relogging = true;
      if (await (isAccountsMode(authState) ? showAccountLogin(authState) : showNativeLogin())) location.reload();
      relogging = false;
    });
  }
  // Mode comptes : un autre utilisateur se connecte sur cet appareil → les voyages en cache du précédent sont effacés
  if (isAccountsMode(authState) && switchedUser(authState.user)) { try { await clearAllLocal(); } catch { /* */ } }
  const invited = isAccountsMode(authState) && authState.authenticated ? await acceptPendingInvite() : null;
  onAuthLink(async (url) => {
    const kind = await handleAuthLink(url);
    if (kind === 'login') location.reload();
    else if (kind === 'invite' && authState.authenticated) { const d = await acceptPendingInvite(); if (d?.tripId) { migrateOnce = null; await syncAccountTrips(); location.hash = `#/voyage/${d.tripId}`; } }
  });
  try { trips = await loadTrips(); } catch { trips = []; }
  if (authState.tripOnly) {
    trips = trips.filter((x) => x.id === authState.tripOnly);
  } else if (accountSync()) {
    // L'accueil s'affiche dès la liste. Les voyages complets arrivent en parallèle derrière.
    const job = syncAccountTrips();
    await accountTripsListed();
    job.catch(() => {});
  }
  startAutoTracking(trips);
  const params = new URLSearchParams(location.search);
  // ancien lien /t/<id> (?trip=) : ouvre simplement le voyage du compte s'il existe
  const linkedId = params.get('trip');
  if (linkedId) history.replaceState(null, '', location.pathname + (/^[A-Za-z0-9_-]{22,64}$/.test(linkedId) && findTrip(linkedId) ? `#/voyage/${linkedId}` : location.hash));
  if (invited?.tripId) history.replaceState(null, '', `#/voyage/${invited.tripId}`);
  if (!authState.tripOnly) setupAppNav();
  route();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshNowCard(); });
  setInterval(refreshNowCard, NOW_REFRESH_MS);
  if (isNative) {
    import('@capacitor/app').then(({ App }) => {
      App.addListener('appStateChange', ({ isActive }) => { if (isActive) refreshNowCard(); });
    }).catch(() => {});
  }
  hideSplash();
  // lien de partage (/s/<code>, ?partage=) : aperçu « Ajouter à mes voyages » (sans écran de bienvenue)
  if (!openSharedFromUrl()) maybeShowWelcome();
  onShareLink((url) => openSharedFromUrl(url));
  // « Partager » → Voyage (Android) ou share_target (PWA) : écran « Importer une réservation »
  if (!authState.tripOnly) initShareTarget(onSharedBooking).catch(() => {});

  // pas de service worker dans l'app native : les fichiers sont déjà embarqués dans l'app
  if ('serviceWorker' in navigator && import.meta.env.PROD && !isNative) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data?.type === 'fired' && e.data.id && e.data.key) { markFired(e.data.id, e.data.key); return; }
    if (e.data?.type !== 'open' || typeof e.data.url !== 'string') return;
    const hash = new URL(e.data.url, location.href).hash;
    if (!hash.startsWith('#/voyage/')) return;
    if (location.hash === hash) route(); else location.hash = hash;
  });

  setUploadGate((tripId) => !findTrip(tripId)?.pending?.length);
  reminderTick = startReminderLoop(() => trips);
  onRemindersChange(() => { schedulePushSync(() => trips, 400); scheduleLocalSync(300); });
  if (isNative) {
    // toucher un rappel → carte d'embarquement / élément (comme le clic sur une notification web push)
    initLocalNotifications({
      onDelivered: markFired,
      onOpen: (url) => {
        const hash = new URL(url, location.href).hash;
        if (!hash.startsWith('#/voyage/')) return;
        if (location.hash === hash) route(); else location.hash = hash;
      },
    }).then(() => scheduleLocalSync(0)).catch(() => {});
    // retour dans l'app (autorisation changée dans les réglages, heure passée…) : resynchronise
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduleLocalSync(500); });
  }
  setTimeout(() => syncPush(() => trips, { force: true }), 3000);
  addEventListener('online', () => schedulePushSync(() => trips, 2000));
  flushUploads();
  const gcWhenReady = () => {
    if (trips.some((t) => t.preview)) { setTimeout(gcWhenReady, 2000); return; }
    gcLocal(trips).catch(() => {});
  };
  setTimeout(gcWhenReady, 8000);
  setTimeout(() => {
    if (!navigator.onLine || navigator.connection?.saveData || !import.meta.env.PROD) return;
    (window.requestIdleCallback || setTimeout)(() => import('./pdfview.js').then((m) => m.warm()).catch(() => {}));
  }, 12000);
  setInterval(() => {
    document.querySelectorAll('.fc-soon[data-dep]').forEach((n) => {
      const ms = +n.dataset.dep - Date.now();
      if (ms <= 0) n.remove(); else n.lastChild.textContent = ` Départ dans ${inText(ms)}`;
    });
  }, 30000);
  // stockage persistant (évite que le navigateur efface cartes d'embarquement)
  if (!(await getMeta('persistAsked'))) {
    const { persisted } = await requestPersistent();
    if (persisted) console.info('Voyage : stockage protégé sur cet appareil');
  }
}

boot().catch((e) => {
  console.error(e);
  app.innerHTML = `<main class="home" style="padding:32px"><p>Impossible de démarrer : ${esc(e.message || e)}</p><button class="btn" onclick="location.reload()">Réessayer</button></main>`;
});
