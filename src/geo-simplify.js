// Réduction d'une polyligne lat/lon (Douglas-Peucker), en conservant les extrémités.
// Tolérance en mètres : assez basse pour rester invisible au zoom rue, assez haute
// pour couper les tracés Google/OSRM « haute qualité » (souvent un point tous les 2–5 m).

function douglas(points, epsSq) {
  if (points.length <= 2) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const a = points[s], b = points[e];
    const dx = b.x - a.x, dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy || 1e-12;
    let maxD = 0, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const p = points[i];
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
      const mx = a.x + t * dx, my = a.y + t * dy;
      const d = (p.x - mx) ** 2 + (p.y - my) ** 2;
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > epsSq && idx >= 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function toXY(p, mLat, mLon) {
  const la = Array.isArray(p) ? +p[0] : +p.lat;
  const lo = Array.isArray(p) ? +p[1] : +(p.lng ?? p.lon);
  return { x: lo * mLon, y: la * mLat, p };
}

/**
 * @param {Array} pts points [lat, lon] ou {lat, lng}
 * @param {{ meters?: number, maxPoints?: number }} [opts]
 */
export function simplifyLatLngs(pts, { meters = 8, maxPoints = 220 } = {}) {
  if (!Array.isArray(pts) || pts.length <= 2) return pts;
  const mid = pts[Math.floor(pts.length / 2)];
  const lat = Array.isArray(mid) ? +mid[0] : +mid.lat;
  const mLat = 111320;
  const mLon = Math.max(1e-6, 111320 * Math.cos((lat * Math.PI) / 180));
  const xy = pts.map((p) => toXY(p, mLat, mLon));
  let tol = Math.max(1, meters);
  let out = douglas(xy, tol * tol);
  while (out.length > maxPoints && tol < meters * 24) {
    tol *= 1.5;
    out = douglas(xy, tol * tol);
  }
  if (out.length > maxPoints) {
    const step = Math.ceil((out.length - 1) / (maxPoints - 1));
    out = out.filter((_, i) => i % step === 0 || i === out.length - 1);
  }
  return out.map((o) => o.p);
}
