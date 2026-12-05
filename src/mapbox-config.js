// Réglages Mapbox purs (sans Leaflet ni mapbox-gl) : testables en Node.
// Jeton public uniquement (pk.) : un jeton secret ne doit jamais être utilisé côté client.
//
// Choix du style : constante DEFAULT_MAPBOX_PRESET (voyage) pour tout le monde.
// En développement uniquement (import.meta.env.DEV), ?mapbox=<id> permet d'essayer
// une autre ambiance. Le localStorage n'est jamais lu : même rendu pour tous.
// Id : voyage | pastel | minimal | carnet
//      | streets | standard | standard-night | standard-3d | satellite | terrain | globe

export const MAPBOX_STYLE_LIGHT = 'mapbox://styles/mapbox/streets-v12';
export const MAPBOX_STYLE_DARK = 'mapbox://styles/mapbox/dark-v11';
export const MAPBOX_STYLE_STANDARD = 'mapbox://styles/mapbox/standard';
export const MAPBOX_STYLE_STANDARD_SATELLITE = 'mapbox://styles/mapbox/standard-satellite';
export const MAPBOX_ATTRIBUTION = '&copy; <a href="https://www.mapbox.com/about/maps/">Mapbox</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
/** Ancienne clé de stockage : volontairement ignorée (rendu unique pour tous). */
export const MAPBOX_PRESET_STORAGE_KEY = 'voyage.mapboxPreset';

/** Préréglage par défaut : Standard personnalisé « Voyage », jour / crépuscule, overlays Leaflet. */
export const DEFAULT_MAPBOX_PRESET = 'voyage';

/**
 * nativeOverlays : pitch, globe ou terrain cassent l'alignement des marqueurs Leaflet.
 * Dans ce cas le fond et les calques (marqueurs + tracés) passent en Mapbox natif.
 * Le parcours animé (journey.js) force une caméra 2D pour rester synchronisé.
 */
const FLAT_STANDARD = {
  styleUrl: MAPBOX_STYLE_STANDARD,
  pitch: 0,
  bearing: 0,
  projection: 'mercator',
  terrain: false,
  nativeOverlays: false,
  show3dBuildings: true,
  showPoi: false,
  showTransitLabels: false,
  showPlaceLabels: true,
  showRoadLabels: true,
};

/** Libellés et POI allégés : les marqueurs / tracés de l'app restent lisibles. */
const LABELS_QUIET = {
  showPointOfInterestLabels: false,
  showTransitLabels: false,
  showPlaceLabels: true,
  showRoadLabels: true,
  showLandmarkIcons: false,
  showLandmarkIconLabels: false,
  show3dBuildings: true,
  densityPointOfInterestLabels: 1,
};

export const MAPBOX_PRESETS = {
  // --- Ambiances Standard personnalisées (pitch 0, overlays Leaflet) ---
  voyage: {
    id: 'voyage',
    label: 'Voyage',
    ...FLAT_STANDARD,
    lightPreset: { light: 'day', dark: 'dusk' },
    basemap: {
      shared: {
        theme: 'default',
        font: 'Inter',
        ...LABELS_QUIET,
      },
      // Palette app : indigo --primary #4f46e5, fond #f6f7fb / #0a0f1d.
      // Eau et autoroutes volontairement moins saturées que les tracés (#6366f1, #0ea5e9, #f97316).
      light: {
        colorLand: '#f4f5fb',
        colorWater: '#c3cce8',
        colorGreenspace: '#c9dbc8',
        colorMotorways: '#9aa3d6',
        colorTrunks: '#b4bad8',
        colorRoads: '#eceef6',
        colorBuildings: '#e4e6f2',
        colorCommercial: '#ece8f8',
        colorIndustrial: '#e6e9f0',
        colorEducation: '#e8eef8',
        colorPlaceLabels: '#64748b',
        colorRoadLabels: '#94a3b8',
        colorAdminBoundaries: '#c7cbe0',
      },
      dark: {
        colorLand: '#243044',
        colorWater: '#2e4060',
        colorGreenspace: '#2a4038',
        colorMotorways: '#6b74a8',
        colorTrunks: '#5a6288',
        colorRoads: '#323a50',
        colorBuildings: '#2c3448',
        colorCommercial: '#2a2c50',
        colorIndustrial: '#2a3344',
        colorEducation: '#243048',
        colorPlaceLabels: '#8b95ab',
        colorRoadLabels: '#6b7388',
        colorAdminBoundaries: '#4a5680',
      },
    },
  },
  pastel: {
    id: 'pastel',
    label: 'Pastel',
    ...FLAT_STANDARD,
    lightPreset: { light: 'day', dark: 'dusk' },
    basemap: {
      shared: {
        theme: 'faded',
        font: 'Manrope',
        ...LABELS_QUIET,
      },
      light: {
        colorLand: '#f5f2f8',
        colorWater: '#d5e4ee',
        colorGreenspace: '#dcecd8',
        colorMotorways: '#e0c4d0',
        colorTrunks: '#e4d4c8',
        colorRoads: '#f0ecf4',
        colorBuildings: '#ebe6f0',
        colorCommercial: '#f0e8f0',
        colorIndustrial: '#ece8ec',
        colorEducation: '#e8eef0',
        colorPlaceLabels: '#5c6478',
        colorRoadLabels: '#8a90a0',
        colorAdminBoundaries: '#d4cce0',
      },
      dark: {
        colorLand: '#262830',
        colorWater: '#334458',
        colorGreenspace: '#303c34',
        colorMotorways: '#6a5864',
        colorTrunks: '#5e564e',
        colorRoads: '#32343c',
        colorBuildings: '#2c2e38',
        colorCommercial: '#322e3c',
        colorIndustrial: '#2e3038',
        colorEducation: '#2c3440',
        colorPlaceLabels: '#b8c0d0',
        colorRoadLabels: '#8e96a4',
        colorAdminBoundaries: '#5a5868',
      },
    },
  },
  minimal: {
    id: 'minimal',
    label: 'Minimal',
    ...FLAT_STANDARD,
    lightPreset: { light: 'day', dark: 'night' },
    basemap: {
      shared: {
        theme: 'monochrome',
        font: 'Inter',
        ...LABELS_QUIET,
        showPedestrianRoads: false,
      },
      light: {
        colorLand: '#f3f4f6',
        colorWater: '#d4d8de',
        colorGreenspace: '#e4e6e8',
        colorMotorways: '#c4c8cc',
        colorTrunks: '#d0d3d6',
        colorRoads: '#ececee',
        colorBuildings: '#e6e7ea',
        colorCommercial: '#ececee',
        colorIndustrial: '#e8e9ec',
        colorEducation: '#eceeef',
        colorPlaceLabels: '#64748b',
        colorRoadLabels: '#94a3b8',
        colorAdminBoundaries: '#cbd5e1',
      },
      dark: {
        colorLand: '#22242c',
        colorWater: '#2c3038',
        colorGreenspace: '#26282c',
        colorMotorways: '#4a4e56',
        colorTrunks: '#40444c',
        colorRoads: '#2c2e34',
        colorBuildings: '#282a30',
        colorCommercial: '#2a2c32',
        colorIndustrial: '#2a2c30',
        colorEducation: '#2a2c32',
        colorPlaceLabels: '#9aa3b2',
        colorRoadLabels: '#7a8290',
        colorAdminBoundaries: '#4a5060',
      },
    },
  },
  carnet: {
    id: 'carnet',
    label: 'Carnet',
    ...FLAT_STANDARD,
    lightPreset: { light: 'day', dark: 'dusk' },
    basemap: {
      shared: {
        theme: 'default',
        font: 'EB Garamond',
        ...LABELS_QUIET,
      },
      // Papier crème, eau en lavis, routes ocre (pas l'orange des activités #f97316).
      light: {
        colorLand: '#f4efe4',
        colorWater: '#c5d2cc',
        colorGreenspace: '#c9d4ae',
        colorMotorways: '#c4a06a',
        colorTrunks: '#d2b892',
        colorRoads: '#ece4d4',
        colorBuildings: '#e6dcc8',
        colorCommercial: '#eadcc8',
        colorIndustrial: '#e4dcd0',
        colorEducation: '#e8e0d0',
        colorPlaceLabels: '#4a3f33',
        colorRoadLabels: '#7a6e5e',
        colorAdminBoundaries: '#c8b8a0',
      },
      dark: {
        colorLand: '#2a241c',
        colorWater: '#2e3a38',
        colorGreenspace: '#303424',
        colorMotorways: '#7a684c',
        colorTrunks: '#6a5a44',
        colorRoads: '#3a3428',
        colorBuildings: '#322c22',
        colorCommercial: '#3a3226',
        colorIndustrial: '#343028',
        colorEducation: '#363028',
        colorPlaceLabels: '#d4c8b4',
        colorRoadLabels: '#a89880',
        colorAdminBoundaries: '#6a5e4c',
      },
    },
  },

  streets: {
    id: 'streets',
    label: 'Rues (classique)',
    classic: true,
    pitch: 0,
    bearing: 0,
    projection: 'mercator',
    terrain: false,
    nativeOverlays: false,
  },
  standard: {
    id: 'standard',
    label: 'Standard (jour / crépuscule)',
    styleUrl: MAPBOX_STYLE_STANDARD,
    lightPreset: { light: 'day', dark: 'dusk' },
    show3dBuildings: true,
    showPoi: false,
    showTransitLabels: false,
    showPlaceLabels: true,
    showRoadLabels: true,
    pitch: 0,
    bearing: 0,
    projection: 'mercator',
    terrain: false,
    nativeOverlays: false,
  },
  'standard-night': {
    id: 'standard-night',
    label: 'Standard nuit',
    styleUrl: MAPBOX_STYLE_STANDARD,
    lightPreset: 'night',
    show3dBuildings: true,
    showPoi: false,
    showTransitLabels: false,
    showPlaceLabels: true,
    showRoadLabels: true,
    pitch: 0,
    bearing: 0,
    projection: 'mercator',
    terrain: false,
    nativeOverlays: false,
  },
  'standard-3d': {
    id: 'standard-3d',
    label: 'Standard incliné 3D',
    styleUrl: MAPBOX_STYLE_STANDARD,
    lightPreset: { light: 'day', dark: 'dusk' },
    show3dBuildings: true,
    showPoi: false,
    showTransitLabels: false,
    showPlaceLabels: true,
    showRoadLabels: true,
    pitch: 52,
    bearing: -28,
    projection: 'mercator',
    terrain: false,
    nativeOverlays: true,
  },
  satellite: {
    id: 'satellite',
    label: 'Satellite + relief 3D',
    styleUrl: MAPBOX_STYLE_STANDARD_SATELLITE,
    lightPreset: { light: 'day', dark: 'dusk' },
    pitch: 55,
    bearing: -22,
    projection: 'mercator',
    terrain: true,
    exaggeration: 1.4,
    nativeOverlays: true,
  },
  terrain: {
    id: 'terrain',
    label: 'Relief 3D',
    styleUrl: MAPBOX_STYLE_STANDARD,
    lightPreset: { light: 'day', dark: 'dusk' },
    show3dBuildings: true,
    showPoi: false,
    showTransitLabels: false,
    showPlaceLabels: true,
    showRoadLabels: true,
    pitch: 62,
    bearing: 24,
    projection: 'mercator',
    terrain: true,
    exaggeration: 1.65,
    nativeOverlays: true,
  },
  globe: {
    id: 'globe',
    label: 'Globe',
    styleUrl: MAPBOX_STYLE_STANDARD,
    lightPreset: { light: 'day', dark: 'dusk' },
    show3dBuildings: true,
    showPoi: false,
    showTransitLabels: false,
    showPlaceLabels: true,
    showRoadLabels: true,
    pitch: 15,
    bearing: 0,
    projection: 'globe',
    fog: true,
    terrain: false,
    nativeOverlays: true,
  },
};

export function isMapboxPresetId(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(MAPBOX_PRESETS, id);
}

export function resolveMapboxPreset(id) {
  return MAPBOX_PRESETS[isMapboxPresetId(id) ? id : DEFAULT_MAPBOX_PRESET];
}

/** Surcharges d’URL (?mapbox=) : uniquement en `npm run dev`. Jamais en production. */
export function allowStyleOverrides(source = {}) {
  if (typeof source.dev === 'boolean') return source.dev;
  try { return !!(import.meta.env && import.meta.env.DEV); } catch { return false; }
}

/** Lecture de l'ambiance. En production : toujours le défaut. En dev : ?mapbox= si valide. */
export function readMapboxPresetId(source = {}) {
  if (allowStyleOverrides(source)) {
    const search = source.search ?? (typeof location !== 'undefined' ? location.search : '');
    let fromUrl = '';
    try { fromUrl = new URLSearchParams(search).get('mapbox') || ''; } catch { /* */ }
    if (isMapboxPresetId(fromUrl)) return fromUrl;
  }
  return DEFAULT_MAPBOX_PRESET;
}

export function lightPresetFor(preset, dark) {
  const lp = preset?.lightPreset;
  if (!lp) return null;
  if (typeof lp === 'string') return lp;
  return dark ? (lp.dark || 'dusk') : (lp.light || 'day');
}

export function styleUrlForPreset(preset, dark) {
  if (preset?.classic) return dark ? MAPBOX_STYLE_DARK : MAPBOX_STYLE_LIGHT;
  return preset?.styleUrl || MAPBOX_STYLE_STANDARD;
}

export function presetNeedsNativeOverlays(preset) {
  return !!preset?.nativeOverlays;
}

/**
 * Propriétés `config.basemap` / `setConfigProperty('basemap', …)` réellement
 * supportées par Mapbox Standard + GL JS ≥ 3.17 (projet en 3.36).
 * Assemblage : lightPreset, drapeaux historiques du préréglage, puis basemap.shared + light/dark.
 */
export function basemapConfigFor(preset, dark) {
  const cfg = {};
  const lp = lightPresetFor(preset, dark);
  if (lp) cfg.lightPreset = lp;
  if (preset && 'show3dBuildings' in preset) cfg.show3dBuildings = !!preset.show3dBuildings;
  if (preset && 'showPoi' in preset) cfg.showPointOfInterestLabels = !!preset.showPoi;
  if (preset && 'showTransitLabels' in preset) cfg.showTransitLabels = !!preset.showTransitLabels;
  if (preset && 'showPlaceLabels' in preset) cfg.showPlaceLabels = !!preset.showPlaceLabels;
  if (preset && 'showRoadLabels' in preset) cfg.showRoadLabels = !!preset.showRoadLabels;
  const bm = preset?.basemap;
  if (bm && typeof bm === 'object') {
    const tone = dark ? bm.dark : bm.light;
    Object.assign(cfg, bm.shared || {}, (tone && typeof tone === 'object') ? tone : {});
  }
  return cfg;
}

/** Jeton d'accès public Mapbox (pk.). Refuse les jetons secrets (sk.) et toute autre forme. */
export function isPublicMapboxToken(k) {
  return typeof k === 'string' && /^pk\.[A-Za-z0-9._-]{10,500}$/.test(k.trim());
}

/** Extrait le jeton Mapbox d'une réponse /api/config/maps. */
export function parseMapsConfig(data) {
  const raw = typeof data?.mapbox === 'string' ? data.mapbox.trim() : '';
  return { mapbox: isPublicMapboxToken(raw) ? raw : null };
}

/** Conditions minimales pour tenter le fond Mapbox GL JS. */
export function shouldUseMapbox({ token, online, webgl } = {}) {
  return !!(token && online && webgl);
}

/** Styles classiques rues (repli / préréglage streets). */
export function mapboxStyleUrl(dark) {
  return dark ? MAPBOX_STYLE_DARK : MAPBOX_STYLE_LIGHT;
}

/** Mapbox GL utilise des tuiles 512 px : son zoom 0 = zoom Leaflet 1. */
export function leafletToMapboxZoom(z) {
  const n = Number(z);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, n - 1);
}

export function mapboxToLeafletZoom(z) {
  const n = Number(z);
  if (!Number.isFinite(n)) return 1;
  return n + 1;
}

export function fogForPreset(preset, dark) {
  if (!preset?.fog) return null;
  if (dark) {
    return {
      color: 'rgb(30, 41, 70)',
      'high-color': 'rgb(36, 64, 140)',
      'horizon-blend': 0.12,
      'space-color': 'rgb(8, 10, 24)',
      'star-intensity': 0.55,
    };
  }
  return {
    color: 'rgb(186, 210, 235)',
    'high-color': 'rgb(120, 170, 230)',
    'horizon-blend': 0.08,
    'space-color': 'rgb(180, 210, 245)',
    'star-intensity': 0.12,
  };
}


/**
 * Mapbox Standard (GL JS 3.36) n’expose pas de config « numéros de rue » ou « blasons »
 * séparée : `showRoadLabels: false` cacherait aussi les noms de rues, ce qu’on ne veut pas.
 * On repère donc les calques symboles (id, source-layer, text-field, icon) typiques des
 * housenum / shields, pour les masquer sur le fragment Standard (`setLayoutProperty` du fragment, pas le style racine).
 */
const NUMERIC_ID_RE = /housenum|house-?num|house_num|housenumber|house-number|building-number|block-number|address-?number|addr-?num|road-?(number|num|shield|ref)|route-?(number|shield|ref)|highway-?(number|shield)|motorway-shield|number-shield|shield-label|box-shield|exit-shield|junction-number|road-exit|ref-label/i;
const HOUSE_SOURCE_RE = /housenum|house_?num|housenumber/i;
const SHIELD_RE = /shield/i;
const NAME_RE = /\bname(_[a-z]+)?\b/i;
const NUM_FIELD_RE = /house_num|housenum|house_number|\bref\b|shield/i;

function fieldJson(layer) {
  return JSON.stringify(layer?.layout?.['text-field'] ?? '');
}

function iconJson(layer) {
  return JSON.stringify(layer?.layout?.['icon-image'] ?? '');
}

function sourceLayerOf(layer) {
  return String(layer?.['source-layer'] || layer?.sourceLayer || '');
}

/** Vrai si le calque est un numéro de rue / blason de route, pas un nom de voie ou de lieu. */
export function isNumericBasemapLabelLayer(layer) {
  if (!layer || layer.type !== 'symbol') return false;
  const id = String(layer.id || '');
  const sl = sourceLayerOf(layer);
  if (HOUSE_SOURCE_RE.test(id) || HOUSE_SOURCE_RE.test(sl)) return true;
  if (SHIELD_RE.test(id) || SHIELD_RE.test(sl)) return true;
  if (NUMERIC_ID_RE.test(id)) return true;
  const text = fieldJson(layer);
  const icon = iconJson(layer);
  if (NUM_FIELD_RE.test(text) && !NAME_RE.test(text)) return true;
  if (SHIELD_RE.test(icon) && !NAME_RE.test(text)) return true;
  return false;
}

function hideLayers(layers) {
  const hiddenIds = [];
  const next = (layers || []).map((layer) => {
    if (!isNumericBasemapLabelLayer(layer)) return layer;
    hiddenIds.push(layer.id);
    const layout = { ...(layer.layout || {}), visibility: 'none' };
    return { ...layer, layout };
  });
  return { layers: next, hiddenIds };
}

/**
 * Applique le masquage sur un style sérialisé (racine ou import `basemap`).
 * Ne touche pas à `showRoadLabels`. Retourne les ids masqués et le style à réinjecter.
 */
export function hideNumericBasemapLabels(style) {
  if (!style || typeof style !== 'object') {
    return { hiddenIds: [], style, importId: null, importData: null };
  }
  const imports = Array.isArray(style.imports) ? style.imports : [];
  const idx = imports.findIndex((imp) => imp && imp.id === 'basemap' && imp.data && Array.isArray(imp.data.layers));
  if (idx >= 0) {
    const imp = imports[idx];
    const { layers, hiddenIds } = hideLayers(imp.data.layers);
    if (!hiddenIds.length) return { hiddenIds: [], style, importId: null, importData: null };
    const importData = { ...imp.data, layers };
    const nextImports = imports.slice();
    nextImports[idx] = { ...imp, data: importData };
    return { hiddenIds, style: { ...style, imports: nextImports }, importId: 'basemap', importData };
  }
  if (Array.isArray(style.layers)) {
    const { layers, hiddenIds } = hideLayers(style.layers);
    if (!hiddenIds.length) return { hiddenIds: [], style, importId: null, importData: null };
    return { hiddenIds, style: { ...style, layers }, importId: null, importData: null };
  }
  return { hiddenIds: [], style, importId: null, importData: null };
}


/**
 * Petites villes / villages : le calque réel Standard est
 * `settlement-minor-label`. Pas de clé Standard dédiée, et le source
 * `place_label` n’expose pas de population — seulement `symbolrank`,
 * `filterrank`, `class` et `type`. On ajoute un filtre par zoom :
 * aux zooms régionaux, seules les villes de taille moyenne restent
 * (Versailles, Chartres, Melun, Meaux, Fontainebleau…) ; les petites
 * communes (Antony, Massy, Draveil, Linas…) disparaissent vers z10 ;
 * à partir de z12 le filtre Standard d’origine s’applique à nouveau.
 * Les villes majeures et les quartiers restent inchangés.
 */
export const MINOR_SETTLEMENT_CLOSE_ZOOM = 12;
const MINOR_SETTLEMENT_ID_RE = /settlement-minor|(?:^|-)(?:place-)?(?:village|hamlet)(?:-label)?$|(?:^|-)place-town(?:-label)?$/i;

/** Filtre additionnel (AND) sur settlement-minor-label. */
export function minorSettlementRankFilter() {
  // z < 7 : inchangé (filtre Standard).
  // 7 ≤ z < 10 : villes moyennes = symbolrank ≤ 11, ou ≤ 12 si filterrank ≤ 1.
  // 10 ≤ z < 12 : aucun libellé mineur (les grandes villes restent sur settlement-major-label).
  // z ≥ 12 : tout le filtre Standard, donc villages et petites villes de près.
  return [
    'step', ['zoom'],
    true,
    7, ['any',
      ['<=', ['get', 'symbolrank'], 11],
      ['all', ['<=', ['get', 'symbolrank'], 12], ['<=', ['get', 'filterrank'], 1]],
    ],
    10, false,
    MINOR_SETTLEMENT_CLOSE_ZOOM, true,
  ];
}

/**
 * Évalue la règle additionnelle (sans le filtre Standard déjà présent sur le calque).
 * Utile pour les tests : une ville moyenne à z8, une petite commune à z10, tout à z12.
 */
export function allowsMinorSettlementAtZoom(props, zoom) {
  const z = Number(zoom);
  if (!Number.isFinite(z)) return false;
  if (z < 7) return true;
  if (z >= MINOR_SETTLEMENT_CLOSE_ZOOM) return true;
  if (z >= 10) return false;
  const sr = Number(props?.symbolrank);
  const fr = Number(props?.filterrank);
  if (sr <= 11) return true;
  if (sr <= 12 && fr <= 1) return true;
  return false;
}

export function isMinorSettlementLabelLayer(layer) {
  if (!layer || layer.type !== 'symbol') return false;
  const id = String(layer.id || '');
  if (/settlement-major|settlement-subdivision|place-city|place-suburb|place-neighbour|neighborhood|country-label|state-label|continent-label/i.test(id)) {
    return false;
  }
  return MINOR_SETTLEMENT_ID_RE.test(id);
}

function appendRankFilter(filter) {
  const extra = minorSettlementRankFilter();
  if (!filter) return extra;
  if (Array.isArray(filter) && filter[0] === 'all') {
    const already = filter.some((part) => Array.isArray(part) && part[0] === 'step'
      && JSON.stringify(part) === JSON.stringify(extra));
    if (already) return filter;
    return [...filter, extra];
  }
  return ['all', filter, extra];
}

function tuneMinorSettlementLayers(layers) {
  const tunedIds = [];
  const next = (layers || []).map((layer) => {
    if (!isMinorSettlementLabelLayer(layer)) return layer;
    const filter = appendRankFilter(layer.filter);
    if (JSON.stringify(filter) === JSON.stringify(layer.filter)) return layer;
    tunedIds.push(layer.id);
    return { ...layer, filter };
  });
  return { layers: next, tunedIds };
}

/**
 * Ajoute le filtre de rang sur un style sérialisé (racine ou import `basemap`).
 * Ne touche pas au minzoom, ni aux villes majeures, ni aux quartiers.
 */
export function quietMinorSettlementLabels(style) {
  if (!style || typeof style !== 'object') {
    return { tunedIds: [], style, importId: null, importData: null };
  }
  const imports = Array.isArray(style.imports) ? style.imports : [];
  const idx = imports.findIndex((imp) => imp && imp.id === 'basemap' && imp.data && Array.isArray(imp.data.layers));
  if (idx >= 0) {
    const imp = imports[idx];
    const { layers, tunedIds } = tuneMinorSettlementLayers(imp.data.layers);
    if (!tunedIds.length) return { tunedIds: [], style, importId: 'basemap', importData: imp.data };
    const importData = { ...imp.data, layers };
    const nextImports = imports.slice();
    nextImports[idx] = { ...imp, data: importData };
    return { tunedIds, style: { ...style, imports: nextImports }, importId: 'basemap', importData };
  }
  if (Array.isArray(style.layers)) {
    const { layers, tunedIds } = tuneMinorSettlementLayers(style.layers);
    if (!tunedIds.length) return { tunedIds: [], style, importId: null, importData: null };
    return { tunedIds, style: { ...style, layers }, importId: null, importData: null };
  }
  return { tunedIds: [], style, importId: null, importData: null };
}

/** Styles Google Maps (Mutant) : cache les icônes de route (blasons) ; les noms restent. */
export const GOOGLE_HIDE_ROAD_NUMBERS = [
  { featureType: 'road', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
];
