// Rythme et caméra du parcours animé (pur, sans Leaflet).

export function clamp01(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / ((edge1 - edge0) || 1));
  return t * t * (3 - 2 * t);
}

/**
 * Vol : lent au décollage, croisière, ralentissement à l'atterrissage.
 * flightEase(0) = 0 et flightEase(1) = 1, monotone.
 */
export function flightEase(p) {
  const x = clamp01(p);
  const climb = 0.16;
  const land = 0.84;
  if (x <= climb) return 0.07 * (x / climb) ** 2;
  if (x >= land) {
    const t = (x - land) / (1 - land);
    return 0.93 + 0.07 * (1 - (1 - t) ** 2);
  }
  return 0.07 + 0.86 * ((x - climb) / (land - climb));
}

/** Train et voiture : léger départ et arrivée, vitesse constante entre les deux. */
export function groundEase(p) {
  const x = clamp01(p);
  if (x < 0.08) return 0.04 * (x / 0.08) ** 2;
  if (x > 0.92) {
    const t = (x - 0.92) / 0.08;
    return 0.96 + 0.04 * (1 - (1 - t) ** 2);
  }
  return 0.04 + 0.92 * ((x - 0.08) / 0.84);
}

/** Interpolation d'angle par le plus court chemin (degrés). */
export function lerpAngle(a, b, t) {
  const d = ((b - a + 540) % 360) - 180;
  return a + d * t;
}

/**
 * Caméra du vol : gros plan sur le départ, plan large sur la route, gros plan sur l'arrivée.
 * Les trois poids sont positifs et leur somme vaut 1.
 */
export function flightCamera(p) {
  const x = clamp01(p);
  const wideIn = smoothstep(0.06, 0.26, x);
  const wideOut = 1 - smoothstep(0.68, 0.88, x);
  const wide = wideIn * wideOut;
  const end = smoothstep(0.66, 0.9, x);
  const start = (1 - wideIn) * (1 - end);
  const sum = start + wide + end || 1;
  return { start: start / sum, wide: wide / sum, end: end / sum };
}

/** Taille de l'avion : 1 au sol, plus grand en croisière. */
export function planeScale(p) {
  return 1 + Math.sin(Math.PI * clamp01(p)) * 0.48;
}

/** Même courbe, plus petite sur téléphone pour ne pas couvrir la carte. */
export function planeScaleFor(p, light) {
  const full = planeScale(p);
  return light ? 1 + (full - 1) * 0.4 : full;
}

/**
 * Téléphone, écran étroit, peu de cœurs ou économie de données : parcours allégé
 * (moins de calques, caméra moins souvent, photos plus petites).
 */
export function lightJourney({ width = 1200, coarse = false, saveData = false, cores = 8 } = {}) {
  return !!(coarse || saveData || width <= 760 || cores <= 4);
}

/**
 * Voiture (icône vue de côté, museau à droite) : jamais à l'envers.
 * heading = cap en degrés depuis le nord, sens horaire. Vers l'ouest on retourne l'icône à l'horizontale
 * (flip) au lieu de la faire pivoter ; l'inclinaison reste faible (±maxTilt°).
 * prevFlip donne un peu d'hystérésis quand la route monte plein nord ou descend plein sud.
 */
export function carPose(heading, prevFlip = false, maxTilt = 14) {
  const h = ((heading % 360) + 360) % 360;
  const east = Math.sin((h * Math.PI) / 180);
  const flip = Math.abs(east) < 0.18 ? !!prevFlip : east < 0;
  // angle de la route par rapport à l'horizontale, dans le sens où l'icône regarde
  let a = flip ? h - 270 : h - 90;
  a = ((a + 540) % 360) - 180;
  if (a > 90) a = 180 - a;
  else if (a < -90) a = -180 - a;
  const tilt = Math.max(-maxTilt, Math.min(maxTilt, a * 0.3));
  return { flip, tilt };
}
