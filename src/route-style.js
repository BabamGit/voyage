// Rendu Leaflet des styles de tracés. Les overlays restent en 2D (pitch 0).
import L from 'leaflet';
import { simplifyLatLngs } from './geo-simplify.js';
import { icon } from './icons.js';
import {
  readRouteStyleId, lineOptionsFor, shiftColor,
  MODE_LINE_COLORS, JOURNEY_LINE_COLORS, colorStopsAlong, pointsAlong,
  pathLengthMeters,
} from './route-style-config.js';

export {
  readRouteStyleId, DEFAULT_ROUTE_STYLE, ROUTE_STYLES, ROUTE_STYLE_STORAGE_KEY,
  isRouteStyleId, resolveRouteStyle, lineOptionsFor,
} from './route-style-config.js';

const CHEVRON_SVG = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2 3.2 6 1.2 10 3.2" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/><path d="M2 7.2 6 5.2 10 7.2" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const MODE_ICON = { drive: 'car', walk: 'walk', flight: 'plane', train: 'train', ferry: 'ship', transfer: 'taxi' };

/** Un seul canevas pour tous les tracés d'une carte (bien plus fluide que des path SVG au zoom). */
export function routeCanvasRenderer(map) {
  if (map?._voyageRouteRenderer) return map._voyageRouteRenderer;
  const renderer = L.canvas({ padding: 0.6 });
  if (map) map._voyageRouteRenderer = renderer;
  return renderer;
}

function poly(layer, pts, opts = {}) {
  if (!pts || pts.length < 2) return null;
  const map = opts.map || layer?._map;
  const { map: _ignore, ...rest } = opts;
  return L.polyline(pts, {
    interactive: false,
    renderer: rest.renderer || routeCanvasRenderer(map),
    smoothFactor: rest.smoothFactor ?? 1,
    ...rest,
  }).addTo(layer);
}

function displayPts(kind, pts) {
  if ((kind === 'drive' || kind === 'walk') && pts.length > 80) {
    return simplifyLatLngs(pts, { meters: 8, maxPoints: 220 });
  }
  return pts;
}

function isDarkTheme() {
  try { return document.documentElement.dataset.theme === 'dark'; } catch { return false; }
}

function chevronSpacingMeters(map, px = 80) {
  if (!map) return 700;
  try {
    const a = map.containerPointToLatLng([0, 0]);
    const b = map.containerPointToLatLng([0, px]);
    return Math.max(90, map.distance(a, b));
  } catch { return 700; }
}

function addChevrons(layer, pts, color, map) {
  const spacing = chevronSpacingMeters(map);
  for (const p of pointsAlong(pts, spacing)) {
    const m = L.marker([p.lat, p.lng], {
      icon: L.divIcon({
        className: 'route-chevron-wrap',
        html: `<span class="route-chevron" style="color:${color};transform:rotate(${p.bearing.toFixed(1)}deg)">${CHEVRON_SVG}</span>`,
        iconSize: [16, 16],
        iconAnchor: [8, 8],
      }),
      interactive: false,
      keyboard: false,
      zIndexOffset: 200,
    });
    m.addTo(layer);
  }
}

function addModeIcons(layer, pts, kind, color) {
  const name = MODE_ICON[kind] || 'car';
  const total = pathLengthMeters(pts);
  const step = Math.max(2800, total / 2);
  let ptsList = pointsAlong(pts, step).slice(0, 3);
  if (!ptsList.length && total > 700) {
    const mid = pointAtDistance(pts, total / 2);
    if (mid) ptsList = [mid];
  }
  for (const p of ptsList) {
    L.marker([p.lat, p.lng], {
      icon: L.divIcon({
        className: 'route-mode-wrap',
        html: `<span class="route-mode-ico" style="background:${color}">${icon(name, 13)}</span>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      }),
      interactive: false,
      keyboard: false,
      zIndexOffset: 180,
    }).addTo(layer);
  }
}

/**
 * Trace un chemin stylé dans `layer`.
 * kind : drive | walk | flight | train | ferry | transfer
 * color / colorEnd : teinte du jour (colorEnd sert au dégradé).
 */
export function paintPath(layer, pts, {
  kind = 'drive',
  color,
  colorEnd,
  dark,
  dim = false,
  pending = false,
  prelude = false,
  emphasis,
  styleId,
  map = null,
} = {}) {
  if (!pts || pts.length < 2) return;
  const id = styleId || readRouteStyleId();
  const isDark = dark ?? isDarkTheme();
  const opt = lineOptionsFor(id, kind, { dark: isDark, dim, pending, prelude, emphasis });
  const ink = color || opt.line.color || MODE_LINE_COLORS[kind] || '#6366f1';
  const className = `route-line route-line-${id} route-kind-${kind}`;
  const cap = { lineCap: opt.line.lineCap, lineJoin: opt.line.lineJoin, dashArray: opt.line.dashArray };
  const line = displayPts(kind, pts);
  const draw = (extra) => poly(layer, line, { map, ...cap, ...extra });

  if (opt.glow) {
    draw({ className: className + ' route-glow', color: ink, weight: opt.glow.weight, opacity: opt.glow.opacity });
  }
  if (opt.outline) {
    draw({ className: className + ' route-outline', color: opt.outline.color, weight: opt.outline.weight, opacity: opt.outline.opacity });
  }

  if (opt.rails === 'double') {
    poly(layer, line, { map, className, color: ink, weight: opt.line.weight, opacity: opt.line.opacity, lineCap: 'butt', lineJoin: 'round' });
    poly(layer, line, { map, className, color: isDark ? '#0b1020' : '#ffffff', weight: Math.max(1.1, opt.line.weight - 2.1), opacity: 0.95, lineCap: 'butt', lineJoin: 'round' });
  } else if (opt.gradient) {
    const end = colorEnd || shiftColor(ink, kind === 'flight' ? 0.28 : 0.22);
    const start = shiftColor(ink, kind === 'flight' ? -0.08 : -0.06);
    const pieces = colorStopsAlong(line, start, end);
    for (const piece of pieces) {
      poly(layer, piece.pts, { map, className, color: piece.color, weight: opt.line.weight, opacity: opt.line.opacity, ...cap });
    }
  } else {
    draw({ className, color: ink, weight: opt.line.weight, opacity: opt.line.opacity });
  }

  if (opt.chevrons) addChevrons(layer, pts, ink, map);
  if (opt.modeIcons) addModeIcons(layer, pts, kind, ink);
}

/**
 * Trait qui suit le véhicule. Pendant le mouvement : une ou deux polylignes
 * (lueur + cœur ; la lueur est omise si light) mises à jour en place.
 * À l'arrêt : le même tracé, figé, sans reconstruire les calques
 * (reconstruire le halo à chaque image faisait sauter les pointillés).
 */
export function createJourneyTrail(map, mode, { light = false } = {}) {
  const group = L.layerGroup().addTo(map);
  const color = JOURNEY_LINE_COLORS[mode] || JOURNEY_LINE_COLORS.car;
  const renderer = routeCanvasRenderer(map);
  const plane = mode === 'plane';
  const train = mode === 'train';
  const glow = light ? null : L.polyline([], {
    interactive: false, renderer, color: plane ? '#7dd3fc' : color,
    weight: plane ? 7 : 8, opacity: plane ? 0.28 : 0.2,
    lineCap: 'round', lineJoin: 'round',
  }).addTo(group);
  const core = L.polyline([], {
    interactive: false, renderer, color: plane ? '#f8fafc' : color,
    weight: plane ? (light ? 2.2 : 2.4) : (train ? (light ? 2.6 : 3.2) : (light ? 3 : 3.8)),
    opacity: 0.95,
    ...(train ? { dashArray: '8 7' } : {}),
    lineCap: 'round', lineJoin: 'round',
  }).addTo(group);
  const draw = (pts) => {
    if (!pts || pts.length < 2) return;
    if (glow) glow.setLatLngs(pts);
    core.setLatLngs(pts);
  };
  const tune = () => {
    if (!plane) return;
    const close = map.getZoom() >= 9;
    if (glow) glow.setStyle({ weight: close ? 4 : 7, opacity: close ? 0.16 : 0.28 });
    core.setStyle({ weight: close ? (light ? 1.6 : 1.8) : (light ? 2.2 : 2.4) });
  };
  map.on('zoomend', tune);
  tune();
  return {
    update: draw,
    finish(pts) { draw(pts); tune(); },
    remove() { try { map.off('zoomend', tune); group.remove(); } catch { /* */ } },
  };
}

/** Recalcule les chevrons au changement de zoom (espacement en pixels). */
export function hookRouteStyleZoom(map, redraw) {
  if (!map || map._voyageRouteStyleZoom || typeof redraw !== 'function') return;
  map._voyageRouteStyleZoom = true;
  let t = 0;
  map.on('zoomend', () => {
    if (readRouteStyleId() !== 'fleches') return;
    clearTimeout(t);
    t = setTimeout(redraw, 80);
  });
}
