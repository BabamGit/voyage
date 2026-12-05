// Fond de carte et itinéraires Google Maps (Maps JavaScript API), chargés seulement après connexion.
// La clé n'est jamais intégrée au build : le serveur la fournit via /api/config/maps (session requise).
// Tout échec (pas de clé, hors-ligne, script bloqué, clé refusée) => repli OpenStreetMap / OSRM.
import L from 'leaflet';
import { tryAttachMapbox, MAPBOX_ATTRIBUTION } from './mapbox.js';
import { GOOGLE_HIDE_ROAD_NUMBERS } from './mapbox-config.js';

let loadP = null;
let dead = false;
const deadFns = new Set();

export const googleDead = () => dead;
export function onGoogleDead(fn) { deadFns.add(fn); return () => deadFns.delete(fn); }

function kill(why) {
  if (dead) return;
  dead = true;
  console.warn(`Voyage : Google Maps indisponible (${why}), repli OpenStreetMap`);
  for (const fn of deadFns) { try { fn(why); } catch { /* */ } }
}

async function fetchKey() {
  const r = await fetch('./api/config/maps', { cache: 'no-store', credentials: 'same-origin' });
  if (!r.ok) return null;
  const d = await r.json().catch(() => ({}));
  return typeof d.key === 'string' && d.key ? d.key : null;
}

function injectScript(key) {
  return new Promise((resolve, reject) => {
    const cb = '__voyageGmapsReady';
    const timer = setTimeout(() => reject(new Error('délai dépassé')), 20000);
    window[cb] = () => { clearTimeout(timer); try { delete window[cb]; } catch { window[cb] = undefined; } resolve(); };
    const s = document.createElement('script');
    const q = new URLSearchParams({ key, v: 'weekly', loading: 'async', language: 'fr', callback: cb });
    s.src = `https://maps.googleapis.com/maps/api/js?${q}`;
    s.async = true;
    s.onerror = () => { clearTimeout(timer); reject(new Error('script non chargé')); };
    document.head.appendChild(s);
  });
}

/** Charge Google Maps une seule fois. Résout { Route } ou null (=> OpenStreetMap / OSRM). */
export function loadGoogle() {
  if (dead) return Promise.resolve(null);
  if (loadP) return loadP;
  if (!navigator.onLine) return Promise.resolve(null); // réessayé au prochain appel, une fois en ligne
  loadP = (async () => {
    let key;
    try { key = await fetchKey(); } catch { loadP = null; return null; } // réseau : on réessaiera
    if (!key) return null; // pas de clé configurée : OpenStreetMap uniquement
    // Appelé par Google si la clé est refusée (référent, API non activée, facturation…)
    window.gm_authFailure = () => kill('clé refusée');
    await injectScript(key);
    await google.maps.importLibrary('maps');
    const { Route } = await google.maps.importLibrary('routes');
    if (dead) return null;
    return { Route };
  })().catch((e) => { kill(e?.message || 'erreur'); return null; });
  return loadP;
}

let mutantP = null;
function loadMutant() {
  if (!mutantP) {
    window.L = window.L || L; // le greffon GoogleMutant s'appuie sur L global
    mutantP = import('./vendor/googlemutant/Leaflet.GoogleMutant.mjs').then(() => L.gridLayer.googleMutant);
  }
  return mutantP;
}

/**
 * Fond de carte : OpenStreetMap tout de suite, remplacé par Google dès que ses premières tuiles sont chargées.
 * Retour automatique sur OpenStreetMap si Google échoue ou si l'appareil passe hors-ligne.
 */
export function attachBaseLayers(map, { osmAttribution, osrmAttribution }) {
  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: osmAttribution, updateWhenZooming: false, updateWhenIdle: true, keepBuffer: 2 });
  // Crédit OSRM : seulement quand le fond OpenStreetMap est affiché ET qu'au moins un trajet vient d'OSRM
  let osrmWanted = false, osrmShown = false;
  const syncCredits = () => {
    const want = !!(osrmAttribution && osrmWanted && (map.hasLayer(osm) || mapboxOn));
    if (want === osrmShown || !map.attributionControl) return;
    osrmShown = want;
    if (want) map.attributionControl.addAttribution(osrmAttribution); else map.attributionControl.removeAttribution(osrmAttribution);
  };
  osm.on('add remove', () => setTimeout(syncCredits, 0));
  osm.addTo(map);
  let gLayer = null, gReady = false, disposed = false, mapboxOn = false, mapboxAttrOn = false;

  const showOsm = () => {
    if (mapboxOn || disposed) return;
    if (!map.hasLayer(osm)) osm.addTo(map);
    if (gLayer && map.hasLayer(gLayer)) map.removeLayer(gLayer);
  };
  const showGoogle = () => {
    if (mapboxOn || disposed || !gLayer || dead || !navigator.onLine) return;
    if (!map.hasLayer(gLayer)) gLayer.addTo(map);
    if (gReady && map.hasLayer(osm)) map.removeLayer(osm);
  };
  const hideRaster = () => {
    if (gLayer && map.hasLayer(gLayer)) map.removeLayer(gLayer);
    if (map.hasLayer(osm)) map.removeLayer(osm);
  };
  const setMapboxCredit = (on) => {
    if (!map.attributionControl || on === mapboxAttrOn) return;
    mapboxAttrOn = on;
    if (on) map.attributionControl.addAttribution(MAPBOX_ATTRIBUTION);
    else map.attributionControl.removeAttribution(MAPBOX_ATTRIBUTION);
  };
  const offDead = onGoogleDead(() => { showOsm(); gLayer = null; });
  const onOffline = () => showOsm();
  const onOnline = () => { if (gLayer) showGoogle(); else start(); };
  addEventListener('offline', onOffline);
  addEventListener('online', onOnline);
  map.on('unload', () => {
    disposed = true; offDead();
    removeEventListener('offline', onOffline); removeEventListener('online', onOnline);
  });

  async function start() {
    const lib = await loadGoogle();
    if (!lib || disposed || dead || gLayer) return;
    let Mutant;
    try { Mutant = await loadMutant(); } catch (e) { kill('greffon carte : ' + (e?.message || e)); return; }
    if (disposed || dead || gLayer) return;
    gLayer = Mutant({ type: 'roadmap', maxZoom: 19, zIndex: 2, attribution: '', styles: GOOGLE_HIDE_ROAD_NUMBERS, updateWhenZooming: false, updateWhenIdle: true, keepBuffer: 2 });
    // aucune tuile Google au bout de 20 s : on reste (ou revient) sur OpenStreetMap
    // (on ne compte que le temps où la carte est visible et l'appareil en ligne)
    let waited = 0, watchdog = null;
    const tick = () => {
      if (gReady || disposed || dead) return;
      const size = map.getSize();
      if (navigator.onLine && size.x > 0 && size.y > 0 && gLayer && map.hasLayer(gLayer)) waited += 2000;
      if (waited >= 20000) return kill('tuiles non chargées');
      watchdog = setTimeout(tick, 2000);
    };
    watchdog = setTimeout(tick, 2000);
    gLayer.once('load', () => {
      clearTimeout(watchdog);
      if (dead || disposed) return;
      gReady = true;
      showGoogle();
    });
    showGoogle();
  }
  start();

  // Fond Mapbox (chargé à la demande) au-dessus d'OSM/Google quand le jeton et WebGL sont disponibles.
  // Les marqueurs et tracés restent en Leaflet. Repli OSM / Google en cas d'échec.
  const getDark = () => document.documentElement.dataset.theme === 'dark';
  tryAttachMapbox(map, {
    getDark,
    onReady: () => {
      if (disposed) return;
      mapboxOn = true;
      hideRaster();
      setMapboxCredit(true);
      syncCredits();
    },
    onFallback: (why) => {
      if (disposed || why === 'unload' || why === 'remove') return;
      mapboxOn = false;
      setMapboxCredit(false);
      if (gLayer && gReady && navigator.onLine) showGoogle();
      else showOsm();
      syncCredits();
    },
  });

  return { osm, setOsrmCredit: (v) => { osrmWanted = !!v; syncCredits(); } };
}
