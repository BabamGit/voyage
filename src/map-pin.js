// Épingles rondes de la carte : icône du type, anneau de la couleur du jour, n° en badge.
import { icon } from './icons.js';
import { isRestaurant } from './preferences.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const FOOD_RE = /restaurant|d[ée]jeuner|d[îi]ner|brasserie|bistro|caf[ée]|burger|pizzeria|trattoria|repas|food|cuisine/i;

const KIND_ICON = {
  hotel: 'bed',
  restaurant: 'utensils',
  activity: 'ticket',
  flight: 'plane',
  train: 'train',
  transport: 'car',
  transfer: 'taxi',
  generic: 'pin',
};

/** Type visuel d'une étape (hôtel, restaurant, activité, transport…). */
export function pinKind(it, { train = false, transportIcon } = {}) {
  if (!it) return 'generic';
  if (it.type === 'hotel') return 'hotel';
  if (it.type === 'flight') return 'flight';
  if (it.type === 'transfer') return 'transfer';
  if (it.type === 'transport') {
    if (train) return 'train';
    if (transportIcon === 'ship') return 'transport';
    return 'transport';
  }
  if (it.type === 'activity') {
    if (isRestaurant(it) || FOOD_RE.test(`${it.name || ''} ${it.tag || ''}`)) return 'restaurant';
    return 'activity';
  }
  return 'generic';
}

export function pinIconName(kind, fallback) {
  return fallback || KIND_ICON[kind] || KIND_ICON.generic;
}

/**
 * Icône Leaflet : disque 30 px, zone tactile 40 px.
 * badge : n° d'ordre (activités), affiché petit ; code : code IATA en plus de l'avion.
 */
/** Options L.divIcon (sans importer Leaflet, pour rester testable en Node). */
export function pinMarkerOptions({
  kind = 'generic',
  dayColor = '',
  badge = '',
  code = '',
  dim = false,
  iconName,
} = {}) {
  const name = pinIconName(kind, iconName);
  const ink = dayColor || 'var(--primary)';
  const inner = icon(name, 15);
  const codeHtml = code ? `<b class="pin-code">${esc(code)}</b>` : '';
  const badgeHtml = badge !== '' && badge != null
    ? `<span class="pin-badge">${esc(String(badge))}</span>` : '';
  return {
    className: `pin-wrap${dim ? ' dim' : ''}`,
    html: `<div class="pin-hit"><div class="pin pin-${kind}" style="--pin-day:${ink}">${inner}${codeHtml}${badgeHtml}</div></div>`,
    iconSize: [PIN_HIT_PX, PIN_HIT_PX],
    iconAnchor: [PIN_HIT_PX / 2, PIN_HIT_PX / 2],
    popupAnchor: [0, -18],
  };
}

export function pinIcon(L, opts) {
  return L.divIcon(pinMarkerOptions(opts));
}

/** Groupes de points trop proches (distance en pixels). */
export function overlapGroups(pts, minPx = 28) {
  const used = new Set();
  const groups = [];
  for (let i = 0; i < pts.length; i++) {
    if (used.has(i)) continue;
    const group = [i];
    used.add(i);
    for (let j = i + 1; j < pts.length; j++) {
      if (used.has(j)) continue;
      if (Math.hypot(pts[j].x - pts[i].x, pts[j].y - pts[i].y) < minPx) {
        group.push(j);
        used.add(j);
      }
    }
    groups.push(group);
  }
  return groups;
}

/**
 * Décale les épingles qui se recouvrent en couronne autour du barycentre.
 * pts : { x, y, preferHome? } en pixels. Retourne { dx, dy } pour chaque index.
 */
export function spiderOffsets(pts, { minPx = 28, radius = 22 } = {}) {
  const out = pts.map(() => ({ dx: 0, dy: 0 }));
  for (const group of overlapGroups(pts, minPx)) {
    if (group.length < 2) continue;
    const n = group.length;
    const r = radius + (n > 4 ? 6 : 0);
    const home = group.find((i) => pts[i].preferHome);
    const start = -Math.PI / 2;
    group.forEach((i, k) => {
      if (home != null && i === home) return;
      const idx = home != null && k > group.indexOf(home) ? k - 1 : k;
      const denom = home != null ? n - 1 : n;
      const a = start + (2 * Math.PI * idx) / Math.max(1, denom);
      out[i] = { dx: Math.cos(a) * r, dy: Math.sin(a) * r };
    });
  }
  return out;
}

export const PIN_HIT_PX = 40;

/** Distance max (px) pour regrouper : plus petite = moins de gros paquets. */
export const CLUSTER_PX = 22;
/** En dessous de ce zoom, on peut regrouper ; au-delà, épingles individuelles. */
export const CLUSTER_MAXZOOM = 13;
export const CLUSTER_HIT_PX = 40;
export const CLUSTER_DISC_PX = 30;
export const CLUSTER_DOTS_MAX = 3;

/** Couleurs distinctes d'un groupe, dans l'ordre, bornées. */
export function clusterColors(colors, max = CLUSTER_DOTS_MAX) {
  const out = [];
  const seen = new Set();
  for (const c of colors || []) {
    const v = String(c || '').trim();
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
    if (out.length >= max) break;
  }
  return out;
}

/** Options L.divIcon d'un regroupement : disque discret + petit compteur, points empilés. */
export function clusterMarkerOptions({ count, colors = [] } = {}) {
  const n = Math.max(0, Math.round(Number(count) || 0));
  const dots = clusterColors(colors);
  const stack = dots.map((c, i) =>
    `<i class="pin-cluster-dot" style="--pin-day:${esc(c)};--dot:${i}"></i>`
  ).join('');
  return {
    className: 'pin-cluster-wrap',
    html: `<div class="pin-hit"><div class="pin-cluster">${stack}<b>${esc(String(n))}</b></div></div>`,
    iconSize: [CLUSTER_HIT_PX, CLUSTER_HIT_PX],
    iconAnchor: [CLUSTER_HIT_PX / 2, CLUSTER_HIT_PX / 2],
  };
}

