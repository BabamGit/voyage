// Styles de tracés d'itinéraire (purs, testables en Node, sans Leaflet).
// Choix : constante DEFAULT_ROUTE_STYLE (halo) pour tout le monde.
// En développement uniquement (import.meta.env.DEV), ?routeStyle=<id> permet d'essayer
// un autre style. Le localStorage n'est jamais lu : même rendu pour tous.
// Id : classique | halo | mode | fleches | degrade

import { allowStyleOverrides } from './mapbox-config.js';

/** Ancienne clé de stockage : volontairement ignorée (rendu unique pour tous). */
export const ROUTE_STYLE_STORAGE_KEY = 'voyage.routeStyle';

/** Style de tracé unique en production : Halo. */
export const DEFAULT_ROUTE_STYLE = 'halo';

export const MODE_LINE_COLORS = {
  flight: '#0284c7',
  train: '#7c3aed',
  ferry: '#0d9488',
  transfer: '#d97706',
};

/** Teintes plus claires pour les sauts sans halo, lisibles sur le fond sombre. */
export const MODE_LINE_COLORS_DARK = {
  flight: '#38bdf8',
  train: '#c4b5fd',
  ferry: '#2dd4bf',
  transfer: '#fbbf24',
};

/** Variante des sauts dans le style Halo : « dots » (défaut) ou « rails ». */
export const DEFAULT_HALO_JUMP_VARIANT = 'dots';

export function readHaloJumpVariant(source = {}) {
  const raw = source.jumpVariant
    || (typeof document !== 'undefined' ? document.documentElement?.dataset?.haloJump : '');
  return raw === 'rails' ? 'rails' : DEFAULT_HALO_JUMP_VARIANT;
}

export function jumpLineColor(kind, dark) {
  const map = dark ? MODE_LINE_COLORS_DARK : MODE_LINE_COLORS;
  return map[kind] || MODE_LINE_COLORS[kind] || null;
}

/** Couleurs du parcours animé (fond sombre). */
export const JOURNEY_LINE_COLORS = {
  car: '#a5b4fc',
  plane: '#7dd3fc',
  train: '#c4b5fd',
};

export const ROUTE_STYLES = {
  classique: { id: 'classique', label: 'Classique' },
  halo: { id: 'halo', label: 'Halo' },
  mode: { id: 'mode', label: 'Par mode' },
  fleches: { id: 'fleches', label: 'Flèches' },
  degrade: { id: 'degrade', label: 'Dégradé' },
};

export function isRouteStyleId(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(ROUTE_STYLES, id);
}

export function resolveRouteStyle(id) {
  return ROUTE_STYLES[isRouteStyleId(id) ? id : DEFAULT_ROUTE_STYLE];
}

/** Lecture du style de tracé. En production : toujours le défaut. En dev : ?routeStyle= si valide. */
export function readRouteStyleId(source = {}) {
  if (allowStyleOverrides(source)) {
    const search = source.search ?? (typeof location !== 'undefined' ? location.search : '');
    let fromUrl = '';
    try { fromUrl = new URLSearchParams(search).get('routeStyle') || ''; } catch { /* */ }
    if (isRouteStyleId(fromUrl)) return fromUrl;
  }
  return DEFAULT_ROUTE_STYLE;
}

export function outlineColor(dark) {
  return dark ? '#0b1020' : '#ffffff';
}

export function clamp(n, a, b) {
  return Math.min(b, Math.max(a, n));
}

export function hexToRgb(hex) {
  const h = String(hex || '').trim().replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function rgbToHex(r, g, b) {
  const c = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function lerpColor(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  if (!A || !B) return a || b;
  const u = clamp(Number(t) || 0, 0, 1);
  return rgbToHex(A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u, A[2] + (B[2] - A[2]) * u);
}

/** Éclaircit (amt > 0) ou assombrit (amt < 0) une couleur hex. */
export function shiftColor(hex, amt) {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  return rgbToHex(rgb[0] + amt * 255, rgb[1] + amt * 255, rgb[2] + amt * 255);
}

export function metersBetween(a, b) {
  const r = Math.PI / 180, R = 6371000;
  const dLat = (b[0] - a[0]) * r, dLon = (b[1] - a[1]) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

export function pathLengthMeters(pts) {
  if (!pts || pts.length < 2) return 0;
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += metersBetween(pts[i - 1], pts[i]);
  return s;
}

/** Point + cap (degrés, 0 = nord) à une distance donnée le long de la polyligne. */
export function pointAtDistance(pts, dist) {
  if (!pts || pts.length < 2) return null;
  let left = Math.max(0, dist);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const seg = metersBetween(a, b);
    if (left <= seg || i === pts.length - 1) {
      const t = seg > 0 ? clamp(left / seg, 0, 1) : 0;
      const lat = a[0] + (b[0] - a[0]) * t;
      const lng = a[1] + (b[1] - a[1]) * t;
      return { lat, lng, bearing: bearingDeg(a, b), t };
    }
    left -= seg;
  }
  return null;
}

export function bearingDeg(a, b) {
  const φ1 = a[0] * Math.PI / 180, φ2 = b[0] * Math.PI / 180, Δλ = (b[1] - a[1]) * Math.PI / 180;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

/** Échantillons régulièrement espacés, en retrait des extrémités (marqueurs). */
export function pointsAlong(pts, spacingMeters) {
  const total = pathLengthMeters(pts);
  const step = Math.max(40, Number(spacingMeters) || 0);
  if (!pts || pts.length < 2 || total < step * 0.55) return [];
  const out = [];
  const start = Math.min(step, total * 0.2);
  for (let d = start; d < total - step * 0.35; d += step) {
    const p = pointAtDistance(pts, d);
    if (p) out.push(p);
  }
  return out;
}

/**
 * Découpe une polyligne en tronçons colorés (dégradé Leaflet : une couleur par morceau,
 * pas un vrai stroke en dégradé SVG, que Leaflet ne gère pas nativement).
 */
export function colorStopsAlong(pts, colorA, colorB, { maxMeters = 350, maxPieces = 160 } = {}) {
  const total = pathLengthMeters(pts);
  if (!pts || pts.length < 2) return [];
  if (total < 50 || colorA === colorB) return [{ pts, color: colorA }];
  const step = Math.max(maxMeters, total / maxPieces);
  const pieces = [];
  let chunk = [pts[0]];
  let acc = 0, travelled = 0;
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1], b = pts[i];
    let rest = metersBetween(a, b);
    while (rest > 1e-6) {
      const room = step - acc;
      if (rest <= room + 1e-6) {
        chunk.push(b);
        acc += rest;
        travelled += rest;
        rest = 0;
      } else {
        const t = room / rest;
        const mid = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        chunk.push(mid);
        travelled += room;
        const midT = clamp((travelled - step / 2) / total, 0, 1);
        pieces.push({ pts: chunk, color: lerpColor(colorA, colorB, midT) });
        chunk = [mid];
        acc = 0;
        a = mid;
        rest -= room;
      }
    }
  }
  if (chunk.length >= 2) pieces.push({ pts: chunk, color: lerpColor(colorA, colorB, 1) });
  return pieces.length ? pieces : [{ pts, color: colorA }];
}

/**
 * Options de trait pour un style + un type de segment.
 * kind : drive | walk | flight | train | ferry | transfer
 */
export function lineOptionsFor(styleId, kind, { dark = false, dim = false, pending = false, prelude = false, jumpVariant, emphasis } = {}) {
  const id = isRouteStyleId(styleId) ? styleId : DEFAULT_ROUTE_STYLE;
  const k = kind || 'drive';
  const ink = MODE_LINE_COLORS[k] || null;
  const outline = outlineColor(dark);
  // dim : autre jour (jour sélectionné) ≈ 0,2. quiet : vue d'ensemble, plus légère. full : jour ciblé.
  const tone = dim ? 'dim' : (emphasis === 'full' || emphasis === 'quiet' ? emphasis : 'quiet');
  const dimF = tone === 'dim' ? 0.2 : 1;
  const quiet = tone === 'quiet';
  const capJoin = { lineCap: 'round', lineJoin: 'round' };

  const base = () => {
    if (pending && !prelude) {
      return {
        glow: null,
        outline: null,
        line: { weight: prelude ? 2.5 : 3, opacity: prelude ? 0.5 : 0.7, dashArray: prelude ? '10 10' : '6 9', ...capJoin },
        chevrons: false,
        modeIcons: false,
        gradient: false,
      };
    }
    if (k === 'flight') {
      return {
        glow: null,
        outline: { color: outline, weight: 6, opacity: 0.8 * dimF },
        line: { weight: 2.5, opacity: 0.95 * dimF, dashArray: '2 8', ...capJoin },
        chevrons: false, modeIcons: false, gradient: false,
      };
    }
    if (k === 'train') {
      return {
        glow: null,
        outline: { color: outline, weight: 7, opacity: 0.85 * dimF },
        line: { weight: 4, opacity: 0.95 * dimF, dashArray: null, ...capJoin },
        chevrons: false, modeIcons: false, gradient: false,
      };
    }
    if (k === 'ferry') {
      return {
        glow: null,
        outline: { color: outline, weight: 6, opacity: 0.8 * dimF },
        line: { weight: 3, opacity: 0.95 * dimF, dashArray: '1 8', ...capJoin },
        chevrons: false, modeIcons: false, gradient: false,
      };
    }
    if (k === 'transfer') {
      return {
        glow: null,
        outline: { color: outline, weight: 6, opacity: 0.8 * dimF },
        line: { weight: 3, opacity: 0.95 * dimF, dashArray: '6 7', ...capJoin },
        chevrons: false, modeIcons: false, gradient: false,
      };
    }
    // drive / walk (classique : identiques)
    if (prelude) {
      return {
        glow: null,
        outline: { color: outline, weight: 6, opacity: 0.55 * dimF },
        line: { weight: 3.2, opacity: 0.55 * dimF, dashArray: '10 10', ...capJoin },
        chevrons: false, modeIcons: false, gradient: false,
      };
    }
    return {
      glow: null,
      outline: { color: outline, weight: 8, opacity: (dim ? 0.25 : 0.85) },
      line: { weight: 4.5, opacity: (dim ? 0.22 : 0.95), dashArray: null, ...capJoin },
      chevrons: false, modeIcons: false, gradient: false,
    };
  };

  let opt = base();
  if (id === 'classique') return opt;

  if (id === 'halo') {
    // Vols / trains / ferries : trait fin, sans halo ni lueur (le halo reste pour la route).
    if (k === 'flight' || k === 'train' || k === 'ferry') {
      const variant = readHaloJumpVariant({ jumpVariant });
      const rails = variant === 'rails';
      const isFlight = k === 'flight';
      const jumpColor = jumpLineColor(k, dark);
      if (isFlight) {
        return {
          glow: null,
          outline: null,
          line: {
            color: jumpColor,
            weight: 2.2,
            opacity: (quiet ? 0.7 : 0.96) * dimF,
            // défaut : pointillés ronds ; variante rails : tirets simples
            dashArray: rails ? '6 7' : '1.2 8',
            lineCap: rails ? 'butt' : 'round',
            lineJoin: 'round',
          },
          chevrons: false, modeIcons: false, gradient: false, rails: false,
        };
      }
      // Train / ferry : défaut = tirets fins ; variante = double trait façon rails
      return {
        glow: null,
        outline: null,
        line: {
          color: jumpColor,
          weight: rails ? 3.4 : 2.4,
          opacity: (quiet ? 0.7 : 0.96) * dimF,
          dashArray: rails ? null : '9 7',
          lineCap: rails ? 'butt' : 'butt',
          lineJoin: 'round',
        },
        chevrons: false, modeIcons: false, gradient: false,
        rails: rails ? 'double' : false,
      };
    }
    // Traits plus fins et halo plus doux : les jours se lisent les uns sur les autres.
    const lineW = (k === 'walk' || k === 'drive') ? (quiet ? 3.6 : 4.4) : (quiet ? 3 : 3.6);
    const lineOp = (quiet ? 0.72 : 0.95) * dimF;
    opt = {
      glow: { weight: lineW + 7, opacity: (quiet ? 0.1 : 0.16) * dimF },
      outline: { color: outline, weight: lineW + 3.2, opacity: (dark ? 0.42 : 0.5) * (quiet ? 0.7 : 1) * dimF },
      line: { ...opt.line, weight: lineW, opacity: lineOp, dashArray: opt.line.dashArray, ...capJoin },
      chevrons: false, modeIcons: false, gradient: false,
    };
    if (pending && !prelude) {
      opt.glow = { weight: 8, opacity: 0.1 * dimF };
      opt.outline = { color: outline, weight: 5.5, opacity: 0.35 * dimF };
    }
    return opt;
  }

  if (id === 'mode') {
    const dashes = {
      drive: null,
      walk: '0.01 12',
      train: '14 8',
      ferry: '12 8',
      transfer: '8 7',
      flight: '3 9',
    };
    const weights = { drive: 4.6, walk: 6.2, train: 4, ferry: 3.4, transfer: 3.2, flight: 2.2 };
    const w = weights[k] || 4.5;
    const dash = dashes[k] !== undefined ? dashes[k] : null;
    const dotted = k === 'walk';
    opt = {
      glow: null,
      outline: (pending || dotted) ? null : { color: outline, weight: w + 3.2, opacity: 0.75 * dimF },
      line: { weight: w, opacity: (pending ? 0.7 : 0.95) * dimF, dashArray: pending && k === 'drive' ? '6 9' : dash, ...capJoin },
      chevrons: false,
      modeIcons: !pending && (k === 'drive' || k === 'walk'),
      gradient: false,
    };
    return opt;
  }

  if (id === 'fleches') {
    const w = k === 'flight' ? 1.8 : 2.2;
    opt = {
      glow: null,
      outline: pending ? null : { color: outline, weight: w + 3.2, opacity: 0.72 * dimF },
      line: { weight: w, opacity: (pending ? 0.7 : 0.95) * dimF, dashArray: pending ? '6 9' : null, ...capJoin },
      chevrons: !pending,
      modeIcons: false,
      gradient: false,
    };
    return opt;
  }

  if (id === 'degrade') {
    const w = k === 'flight' ? 3.2 : 4.8;
    opt = {
      glow: null,
      outline: pending ? null : { color: outline, weight: w + 3.5, opacity: 0.8 * dimF },
      line: { weight: w, opacity: (pending ? 0.7 : 0.95) * dimF, dashArray: pending ? '6 9' : null, ...capJoin },
      chevrons: false,
      modeIcons: false,
      gradient: !pending,
    };
    return opt;
  }

  return opt;
  // ink reserved for callers
  void ink;
}
