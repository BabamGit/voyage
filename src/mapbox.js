// Fond de carte Mapbox GL JS, chargé à la demande.
// En 2D (standard / streets) : sous les calques Leaflet (marqueurs, tracés).
// En 3D / globe / relief : calques Mapbox natifs (Leaflet ne suit pas le pitch).
// Le parcours animé reste en caméra 2D (animation Leaflet).
import L from 'leaflet';
import {
  isPublicMapboxToken, parseMapsConfig, shouldUseMapbox, mapboxStyleUrl,
  leafletToMapboxZoom, mapboxToLeafletZoom, MAPBOX_ATTRIBUTION,
  readMapboxPresetId, resolveMapboxPreset, styleUrlForPreset, basemapConfigFor,
  presetNeedsNativeOverlays, fogForPreset, hideNumericBasemapLabels,
  quietMinorSettlementLabels,
} from './mapbox-config.js';

export {
  isPublicMapboxToken, parseMapsConfig, shouldUseMapbox, mapboxStyleUrl,
  leafletToMapboxZoom, MAPBOX_ATTRIBUTION, readMapboxPresetId, resolveMapboxPreset,
};

export function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl'));
  } catch { return false; }
}

const themeFns = new Set();
/** Appelé par applyTheme : bascule lightPreset / style sombre. */
export function syncMapboxTheme(dark) {
  for (const fn of themeFns) { try { fn(!!dark); } catch { /* */ } }
}

const registry = new Set();

function currentPreset(inJourney) {
  const preset = resolveMapboxPreset(readMapboxPresetId());
  if (inJourney && presetNeedsNativeOverlays(preset)) {
    // Animation Leaflet du parcours : on garde Standard (ou le style), mais caméra 2D.
    return { ...preset, pitch: 0, bearing: 0, projection: 'mercator', terrain: false, fog: false, nativeOverlays: false, id: preset.id + ':journey' };
  }
  return preset;
}

async function fetchToken() {
  const r = await fetch('./api/config/maps', { cache: 'no-store', credentials: 'same-origin' });
  if (!r.ok) return null;
  const d = await r.json().catch(() => ({}));
  return parseMapsConfig(d).mapbox;
}

let glModP = null;
function loadGl() {
  if (!glModP) {
    glModP = Promise.all([
      import('mapbox-gl'),
      import('mapbox-gl/dist/mapbox-gl.css'),
    ]).then(([m]) => m.default || m);
  }
  return glModP;
}

function mark(host, state, reason, presetId) {
  if (!host) return;
  host.classList.toggle('map-mapbox', state === 'on');
  if (state === 'on') {
    host.dataset.mapbox = 'on';
    if (presetId) host.dataset.mapboxPreset = presetId;
  } else {
    host.dataset.mapbox = reason || 'fallback';
    delete host.dataset.mapboxPreset;
  }
}

function isStyleError(e) {
  const status = e?.error?.status ?? e?.status;
  const msg = String(e?.error?.message || e?.message || '');
  if (status === 401 || status === 403) return status === 403 ? 'url-restriction' : 'token';
  if (/not authorized|unauthorized|401/i.test(msg)) return 'token';
  if (/403|forbidden|url restriction|origin|referr/i.test(msg)) return 'url-restriction';
  return null;
}

const DEM_SRC = 'voyage-dem';

function touchFragmentLayer(gl, fragment, id) {
  const layer = fragment.getOwnLayer?.(id) || fragment.getLayer?.(id);
  if (layer && gl.style?._changes?.updateLayer) gl.style._changes.updateLayer(layer);
  return layer;
}

function applyNumericLabelHiding(gl) {
  if (!gl || gl._voyageNumericLabelsHidden) return;
  let style;
  try { style = gl.getStyle(); } catch { return; }
  const numeric = hideNumericBasemapLabels(style);
  const minor = quietMinorSettlementLabels(numeric.style || style);
  if (!numeric.hiddenIds.length && !minor.tunedIds.length) return;
  try {
    // Standard expose the layers on the imported `basemap` fragment, not on
    // the root style. map.setLayoutProperty / map.setImportData do not reach
    // them in the production GL JS 3.36 build (setImportData lives on Style
    // and needs the debug module). Hide / retune via the fragment, then mark
    // the root change list so the next render picks it up.
    const importId = minor.importId || numeric.importId || 'basemap';
    const importData = minor.importData || numeric.importData;
    const fragment = typeof gl.style?.getFragmentStyle === 'function'
      ? gl.style.getFragmentStyle(importId)
      : null;
    if (fragment && typeof fragment.setLayoutProperty === 'function') {
      for (const id of numeric.hiddenIds) {
        try {
          fragment.setLayoutProperty(id, 'visibility', 'none', { validate: false });
          touchFragmentLayer(gl, fragment, id);
        } catch { /* calque absent du fragment */ }
      }
      for (const id of minor.tunedIds) {
        try {
          const tuned = (importData?.layers || []).find((layer) => layer && layer.id === id);
          if (tuned?.filter && typeof fragment.setFilter === 'function') {
            fragment.setFilter(id, tuned.filter);
          }
          touchFragmentLayer(gl, fragment, id);
        } catch { /* calque absent du fragment */ }
      }
      try { gl._update?.(true); } catch { /* */ }
    } else if (typeof gl.style?.setImportData === 'function' && importData) {
      gl.style.setImportData(importId, importData);
    } else {
      for (const id of numeric.hiddenIds) {
        try { gl.setLayoutProperty(id, 'visibility', 'none'); } catch { /* calque absent */ }
      }
      for (const id of minor.tunedIds) {
        try {
          const tuned = (importData?.layers || []).find((layer) => layer && layer.id === id);
          if (tuned?.filter && typeof gl.setFilter === 'function') gl.setFilter(id, tuned.filter);
        } catch { /* calque absent */ }
      }
    }
    gl._voyageNumericLabelsHidden = true;
  } catch { /* style pas encore prêt */ }
}

function applyStyleConfig(gl, preset, dark) {
  const cfg = basemapConfigFor(preset, dark);
  const set = (key, val) => { try { gl.setConfigProperty('basemap', key, val); } catch { /* style sans import Standard */ } };
  for (const [key, val] of Object.entries(cfg)) {
    if (val !== undefined && val !== null) set(key, val);
  }
  try {
    if (preset.projection === 'globe') gl.setProjection('globe');
    else gl.setProjection('mercator');
  } catch { /* */ }
  const fog = fogForPreset(preset, dark);
  try { gl.setFog(fog); } catch { /* */ }
  if (preset.terrain) {
    try {
      if (!gl.getSource(DEM_SRC)) {
        gl.addSource(DEM_SRC, { type: 'raster-dem', url: 'mapbox://mapbox.mapbox-terrain-dem-v1', tileSize: 512, maxzoom: 14 });
      }
      gl.setTerrain({ source: DEM_SRC, exaggeration: preset.exaggeration || 1.4 });
    } catch { /* */ }
  } else {
    try { gl.setTerrain(null); } catch { /* */ }
  }
}

function applyCamera(gl, leafletMap, preset) {
  const c = leafletMap.getCenter();
  gl.jumpTo({
    center: [c.lng, c.lat],
    zoom: leafletToMapboxZoom(leafletMap.getZoom()),
    bearing: preset.bearing || 0,
    pitch: preset.pitch || 0,
  });
}

/* ----------------------- Overlays natifs (miroir Leaflet) ----------------------- */
function anchorOf(icon) {
  const size = icon?.options?.iconSize;
  const anc = icon?.options?.iconAnchor;
  if (!size || !anc) return 'bottom';
  const w = size.x ?? size[0], h = size.y ?? size[1];
  const ax = anc.x ?? anc[0], ay = anc.y ?? anc[1];
  if (Math.abs(ay - h / 2) < 5 && Math.abs(ax - w / 2) < 5) return 'center';
  if (Math.abs(ay - h) < 8) return 'bottom';
  return 'bottom';
}

function walkLayers(layer, out) {
  if (!layer) return;
  if (typeof layer.eachLayer === 'function' && !(layer instanceof L.Marker) && !(layer instanceof L.Polyline)) {
    layer.eachLayer((ch) => walkLayers(ch, out));
    return;
  }
  if (layer instanceof L.Marker) out.markers.push(layer);
  else if (layer instanceof L.Polyline && !(layer instanceof L.Polygon)) out.lines.push(layer);
}

function clearNativeOverlays(entry) {
  for (const m of entry.mbMarkers) { try { m.remove(); } catch { /* */ } }
  entry.mbMarkers = [];
  const gl = entry.gl;
  if (!gl) return;
  for (const id of entry.lineIds) {
    try { if (gl.getLayer(id)) gl.removeLayer(id); } catch { /* */ }
    try { if (gl.getSource(id)) gl.removeSource(id); } catch { /* */ }
  }
  entry.lineIds = [];
}

function parseDash(dash, weight) {
  if (!dash) return null;
  const parts = String(dash).split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));
  if (parts.length < 2) return null;
  const w = Math.max(1, weight || 3);
  return parts.map((n) => Math.max(0, n / w));
}

function mirrorOverlays(entry) {
  const { gl, mapboxgl, leafletMap } = entry;
  if (!gl || !mapboxgl || !leafletMap || !entry.native) return;
  clearNativeOverlays(entry);
  const collected = { markers: [], lines: [] };
  walkLayers(leafletMap, collected);
  // Ne pas reprendre le fond OSM / Google (TileLayer).
  let i = 0;
  for (const line of collected.lines) {
    const latlngs = line.getLatLngs?.() || [];
    const flat = Array.isArray(latlngs[0]) && typeof latlngs[0][0] !== 'number'
      ? latlngs.flat()
      : latlngs;
    const coords = flat.map((p) => {
      const lat = p.lat ?? p[0], lng = p.lng ?? p[1];
      return [lng, lat];
    }).filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]));
    if (coords.length < 2) continue;
    const id = `voyage-line-${i++}`;
    const opt = line.options || {};
    try {
      gl.addSource(id, { type: 'geojson', data: { type: 'Feature', geometry: { type: 'LineString', coordinates: coords } } });
      const paint = {
        'line-color': opt.color || '#2563eb',
        'line-width': opt.weight || 3,
        'line-opacity': opt.opacity ?? 1,
      };
      const dash = parseDash(opt.dashArray, opt.weight);
      if (dash) paint['line-dasharray'] = dash;
      gl.addLayer({
        id,
        type: 'line',
        source: id,
        layout: { 'line-cap': opt.lineCap || 'round', 'line-join': opt.lineJoin || 'round' },
        paint,
      });
      entry.lineIds.push(id);
    } catch { /* style pas encore prêt */ }
  }
  for (const marker of collected.markers) {
    const ll = marker.getLatLng?.();
    const icon = marker.options?.icon;
    if (!ll || !icon?.options) continue;
    const el = document.createElement('div');
    el.className = icon.options.className || '';
    el.innerHTML = icon.options.html || '';
    const size = icon.options.iconSize;
    if (size) {
      el.style.width = (size.x ?? size[0]) + 'px';
      el.style.height = (size.y ?? size[1]) + 'px';
    }
    try {
      const m = new mapboxgl.Marker({ element: el, anchor: anchorOf(icon), pitchAlignment: 'viewport', rotationAlignment: 'viewport' })
        .setLngLat([ll.lng, ll.lat])
        .addTo(gl);
      entry.mbMarkers.push(m);
    } catch { /* */ }
  }
}

function setNativeClass(host, on) {
  host?.classList.toggle('map-mapbox-native', !!on);
}

/** À appeler après updateMap / drawRoutes / recluster. */
export function refreshMapboxOverlays() {
  for (const entry of registry) {
    if (entry.dead || !entry.native || !entry.ready) continue;
    try { mirrorOverlays(entry); } catch { /* */ }
  }
}

export function mapboxUsesNativeOverlays() {
  for (const entry of registry) {
    if (!entry.dead && entry.native && entry.ready) return true;
  }
  return false;
}

/** Accès démo / captures (pas de jeton). */
export function getMapboxDebugState() {
  for (const entry of registry) {
    if (entry.dead || !entry.ready) continue;
    return { map: entry.gl, preset: entry.preset, ready: true, native: entry.native };
  }
  return { map: null, preset: null, ready: false, native: false };
}

/**
 * Tente d'ajouter un fond Mapbox GL sous la carte Leaflet.
 * hooks : { getDark, onReady, onFallback(reason) }
 */
export function tryAttachMapbox(map, hooks = {}) {
  return (async () => {
    const host = map?.getContainer?.();
    if (!host) { hooks.onFallback?.('error'); return null; }

    const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    if (!online) { mark(host, 'off', 'offline'); hooks.onFallback?.('offline'); return null; }
    if (!hasWebGL()) { mark(host, 'off', 'webgl'); hooks.onFallback?.('webgl'); return null; }

    let token;
    try { token = await fetchToken(); } catch { mark(host, 'off', 'network'); hooks.onFallback?.('network'); return null; }
    if (!shouldUseMapbox({ token, online: true, webgl: true })) {
      mark(host, 'off', 'no-token'); hooks.onFallback?.('no-token'); return null; }

    let mapboxgl;
    try { mapboxgl = await loadGl(); } catch { mark(host, 'off', 'load'); hooks.onFallback?.('load'); return null; }
    if (!map.getContainer?.()?.isConnected) { hooks.onFallback?.('error'); return null; }

    mapboxgl.accessToken = token;

    const container = L.DomUtil.create('div', 'mapbox-basemap');
    container.setAttribute('aria-hidden', 'true');
    host.insertBefore(container, host.firstChild);

    const inJourney = !!host.closest('.rj');
    const darkNow = () => !!(inJourney || hooks.getDark?.());
    let preset = currentPreset(inJourney);

    const c0 = map.getCenter();
    const dark0 = darkNow();
    const gl = new mapboxgl.Map({
      container,
      style: styleUrlForPreset(preset, dark0),
      center: [c0.lng, c0.lat],
      zoom: leafletToMapboxZoom(map.getZoom()),
      pitch: preset.pitch || 0,
      bearing: preset.bearing || 0,
      interactive: !!preset.nativeOverlays,
      attributionControl: false,
      logoPosition: 'bottom-left',
      fadeDuration: 0,
      pitchWithRotate: false,
      boxZoom: false,
      dragRotate: false,
      // Sur les téléphones le dpr atteint souvent 3–3.5 : deux cartes à cette densité saturent le GPU.
      pixelRatio: Math.min(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1, 2),
      config: { basemap: basemapConfigFor(preset, dark0) },
    });

    const entry = {
      gl, mapboxgl, leafletMap: map, host, preset, native: !!preset.nativeOverlays,
      ready: false, dead: false, mbMarkers: [], lineIds: [],
    };
    registry.add(entry);

    let ready = false;
    let syncLock = 0;

    const cleanup = (reason, notify) => {
      if (entry.dead) return;
      entry.dead = true;
      clearTimeout(timer);
      themeFns.delete(onTheme);
      registry.delete(entry);
      clearNativeOverlays(entry);
      map.off('move', sync);
      map.off('resize', onResize);
      if (entry._syncRaf) { cancelAnimationFrame(entry._syncRaf); entry._syncRaf = 0; }
      map.off('unload', onUnload);
      setNativeClass(host, false);
      try { gl.remove(); } catch { /* */ }
      try { container.remove(); } catch { /* */ }
      mark(host, 'off', reason);
      if (typeof window !== 'undefined' && window.__voyageMapbox?.map === gl) window.__voyageMapbox = null;
      if (notify) hooks.onFallback?.(reason);
    };

    // Un seul jumpTo par frame : 'move' couvre déjà le zoom ; 'zoom'+'zoomend' doublaie le travail.
    const sync = () => {
      if (entry.dead || syncLock || entry._syncRaf) return;
      entry._syncRaf = requestAnimationFrame(() => {
        entry._syncRaf = 0;
        if (entry.dead || syncLock) return;
        syncLock++;
        try { applyCamera(gl, map, entry.preset); } catch { /* pas encore prêt */ }
        syncLock--;
      });
    };

    const onResize = () => { if (!entry.dead) { try { gl.resize(); } catch { /* */ } sync(); } };
    const onUnload = () => cleanup('unload', false);

    const onGlMove = () => {
      if (entry.dead || !entry.native || syncLock) return;
      syncLock++;
      try {
        const c = gl.getCenter();
        map.setView([c.lat, c.lng], mapboxToLeafletZoom(gl.getZoom()), { animate: false });
      } catch { /* */ }
      syncLock--;
    };

    const applyAll = (p, dark) => {
      applyStyleConfig(gl, p, dark);
      applyNumericLabelHiding(gl);
      applyCamera(gl, map, p);
    };

    const onTheme = (isDark) => {
      if (entry.dead) return;
      const dark = inJourney || isDark;
      const nextUrl = styleUrlForPreset(entry.preset, dark);
      const cur = (typeof gl.getStyle === 'function' && gl.getStyle()?.sprite) ? '' : '';
      void cur;
      // Standard : on change le lightPreset sans recharger le style. streets : setStyle.
      if (entry.preset.classic) {
        try {
          gl._voyageNumericLabelsHidden = false;
          gl.setStyle(nextUrl);
          gl.once('style.load', () => applyAll(entry.preset, dark));
        } catch { /* */ }
      } else {
        applyAll(entry.preset, dark);
        try { mirrorOverlays(entry); } catch { /* */ }
      }
    };

    const timer = setTimeout(() => { if (!ready && !entry.dead) cleanup('timeout', true); }, 18000);

    const onStyleReady = () => {
      if (entry.dead) return;
      applyAll(entry.preset, darkNow());
      if (entry.native) {
        setNativeClass(host, true);
        try { mirrorOverlays(entry); } catch { /* */ }
      }
    };

    gl.on('load', () => {
      if (entry.dead) return;
      ready = entry.ready = true;
      clearTimeout(timer);
      mark(host, 'on', null, entry.preset.id);
      try { gl.resize(); } catch { /* */ }
      onStyleReady();
      if (typeof window !== 'undefined') window.__voyageMapbox = getMapboxDebugState();
      hooks.onReady?.();
    });
    gl.on('style.load', () => { if (ready && !entry.dead) onStyleReady(); });
    gl.on('error', (e) => { const why = isStyleError(e); if (why) cleanup(why, true); });

    if (preset.nativeOverlays) {
      gl.on('move', onGlMove);
    }

    map.on('move', sync);
    map.on('resize', onResize);
    map.on('unload', onUnload);
    themeFns.add(onTheme);

    return { remove: () => cleanup('remove', false), gl, preset };
  })();
}
