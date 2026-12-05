// Parcours animé après la génération IA : « Décoller » → l'avion (ou le train) part de l'aéroport de départ,
// puis la route se dessine jusqu'à chaque étape ; à chaque étape, choix de l'hôtel façon « augments » (3 cartes).
// Données réelles : étapes = hébergements du voyage ; hôtels = Google Places relayé par le serveur (photos comprises,
// la clé ne quitte jamais le serveur). Si Google est indisponible, le parcours continue sans suggestions d'hôtel.
import L from 'leaflet';
import { icon } from './icons.js';
import { esc, vibrate } from './ui.js';
import { routeStops, departureLeg, pathPoints, legDuration, kmBetween, priceLevelText, fmtRating, fmtCount, starsOf, estimateNightly, fmtEuro } from './hotelroute.js';
import { createJourneyTrail, routeCanvasRenderer } from './route-style.js';
import { flightEase, groundEase, flightCamera, planeScaleFor, lerpAngle, lightJourney, carPose } from './journey-motion.js';

const fmtDay = (s) => { try { return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' }).format(new Date(s + 'T12:00:00')); } catch { return s; } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

function bearing(a, b) {
  const φ1 = a[0] * Math.PI / 180, φ2 = b[0] * Math.PI / 180, Δλ = (b[1] - a[1]) * Math.PI / 180;
  const y = Math.sin(Δλ) * Math.cos(φ2), x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

/** Rééchantillonne une polyligne à pas constant (vitesse régulière du véhicule). */
function resample(coords, n = 160) {
  if (coords.length < 2) return coords;
  const d = [0];
  for (let i = 1; i < coords.length; i++) d.push(d[i - 1] + kmBetween({ lat: coords[i - 1][0], lon: coords[i - 1][1] }, { lat: coords[i][0], lon: coords[i][1] }));
  const total = d[d.length - 1] || 1, out = [];
  let j = 1;
  for (let k = 0; k <= n; k++) {
    const target = (total * k) / n;
    while (j < d.length - 1 && d[j] < target) j++;
    const seg = d[j] - d[j - 1] || 1, t = Math.max(0, Math.min(1, (target - d[j - 1]) / seg));
    out.push([coords[j - 1][0] + (coords[j][0] - coords[j - 1][0]) * t, coords[j - 1][1] + (coords[j][1] - coords[j - 1][1]) * t]);
  }
  return out;
}

/**
 * Glisser horizontal au doigt sur `el` : onMove(dx) pendant le geste, onSwipe(+1 suivant / -1 précédent) au-delà
 * de 40 px, onEnd() sinon. Un geste vertical est laissé au défilement. Renvoie un test « vient de glisser »
 * pour ignorer le clic qui suit un glissement.
 */
function attachSwipe(el, { onMove, onSwipe, onEnd }) {
  let x0 = null, y0 = 0, dx = 0, horiz = null, last = 0;
  el.addEventListener('touchstart', (e) => { if (e.touches.length !== 1) return; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; horiz = null; }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (x0 === null) return;
    const t = e.touches[0]; dx = t.clientX - x0;
    if (horiz === null && (Math.abs(dx) > 8 || Math.abs(t.clientY - y0) > 8)) horiz = Math.abs(dx) > Math.abs(t.clientY - y0);
    if (horiz) { if (e.cancelable) e.preventDefault(); onMove?.(dx); }
  }, { passive: false });
  const end = () => {
    if (x0 === null) return;
    x0 = null;
    if (horiz && Math.abs(dx) > 40) { last = Date.now(); onSwipe(dx < 0 ? 1 : -1); } else if (horiz) { last = Date.now(); onEnd?.(); }
  };
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', end);
  return () => Date.now() - last < 400;
}

/**
 * hooks :
 *  - style : budget du questionnaire (petit / moyen / confort), pour l'estimation du prix par nuit
 *  - baseLayers(map) : fond de carte de l'app (Google Maps si disponible, sinon OpenStreetMap)
 *  - startDelay : délai (ms) avant le départ automatique de l'animation (le temps de la transition)
 *  - fetchHotels(stop) → Promise<hotel[]> (lève une erreur { code: 'places_disabled' } si Google n'est pas configuré)
 *  - photoSrc(name, width) → Promise<string> (URL blob d'une photo relayée par le serveur)
 *  - road(a, b) → Promise<[[lat, lon]…] | null> (tracé routier, facultatif)
 *  - onChoose(stop, chosen, others) ; onClose({ chosen, skipped })
 */
export function openJourney(trip, hooks = {}) {
  const lite = lightJourney({
    width: window.innerWidth,
    coarse: (() => { try { return matchMedia('(pointer: coarse)').matches; } catch { return false; } })(),
    saveData: !!navigator.connection?.saveData,
    cores: navigator.hardwareConcurrency || 8,
  });
  // photos Google facturées à la requête : plus petites sur téléphone (la carte fait ~360 px)
  const CARD_W = lite ? 480 : 640, FULL_W = lite ? 960 : 1280;
  const stops = routeStops(trip);
  const dep = departureLeg(trip);
  const blobs = new Set();
  const chosen = new Map(); // itemId → hôtel
  let placesOff = false, closed = false, raf = 0;

  const wrap = document.createElement('div');
  wrap.className = lite ? 'rj rj-lite' : 'rj';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-label', 'Parcours du voyage');
  wrap.innerHTML = `
    <div class="rj-map"></div>
    <div class="rj-top">
      <div class="rj-status" aria-live="polite"><span class="rj-status-ico">${icon('plane', 18)}</span><span class="rj-status-txt"></span></div>
      <button class="rj-x" data-x aria-label="Passer le parcours">${icon('x', 20)}</button>
    </div>
    <div class="rj-pick" hidden></div>
    <div class="rj-modal" hidden></div>`;
  document.body.appendChild(wrap);
  requestAnimationFrame(() => { wrap.classList.add('open'); try { map.invalidateSize({ animate: false }); } catch { /* */ } });

  const $ = (sel) => wrap.querySelector(sel);
  let statusOn = false;
  const setStatus = (text, ico = 'route') => {
    const txt = $('.rj-status-txt');
    const same = txt.textContent === text;
    txt.textContent = text;
    $('.rj-status-ico').innerHTML = icon(ico, 18);
    if (!statusOn || same) { statusOn = true; return; }
    txt.classList.remove('swap');
    void txt.offsetWidth;
    txt.classList.add('swap');
  };

  const map = L.map($('.rj-map'), {
    zoomControl: false, attributionControl: true, dragging: true, tapHold: false,
    zoomSnap: lite ? 1 : 0, zoomDelta: lite ? 1 : 0.5,
    fadeAnimation: !lite, markerZoomAnimation: !lite,
  });
  map.attributionControl.setPrefix(false);
  // même fond que la carte du voyage : Google Maps (clé côté serveur, chargeur commun) avec repli OpenStreetMap ; assombri en CSS
  let base = null;
  try { base = hooks.baseLayers?.(map) || null; } catch { base = null; }
  if (!base) L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    updateWhenIdle: lite, updateWhenZooming: !lite, keepBuffer: lite ? 1 : 2,
  }).addTo(map);
  const pin = (p, cls, html = '') => L.marker([p.lat, p.lon], { icon: L.divIcon({ className: 'rj-pin-wrap', html: `<span class="rj-pin ${cls}">${html}</span>`, iconSize: [22, 22], iconAnchor: [11, 11] }), interactive: false, keyboard: false }).addTo(map);
  const vehicle = (name) => L.marker([0, 0], { icon: L.divIcon({ className: 'rj-veh-wrap', html: `<span class="rj-veh rj-veh-${name}">${icon(name, name === 'plane' ? 32 : 22)}</span>`, iconSize: [40, 40], iconAnchor: [20, 20] }), zIndexOffset: 2000, interactive: false, keyboard: false });

  // vue de départ : aéroport/gare de départ et étapes
  const all = [...(dep ? [dep.from, dep.to] : []), ...stops];
  const frame = lite
    ? { paddingTopLeft: L.point(28, 96), paddingBottomRight: L.point(28, 72), maxZoom: 8, animate: false }
    : { padding: L.point(60, 60), maxZoom: 9, animate: false };
  try { map.fitBounds(L.latLngBounds(all.map((p) => [p.lat, p.lon])), frame); } catch { map.setView([46.6, 2.4], 5); }
  if (dep) pin(dep.from, 'start', icon(dep.mode, 12));
  const stopMarkers = stops.map((s, i) => pin(s, 'stop', String(i + 1)));
  // les étapes restent cachées jusqu'au départ, puis apparaissent une à une (jamais visibles puis effacées : pas de clignotement)
  const spanOf = (m) => m?.getElement()?.querySelector('.rj-pin');
  if (!reduced()) stopMarkers.forEach((m) => spanOf(m)?.classList.add('pre'));
  const showStops = () => {
    stopMarkers.forEach((m, i) => {
      const el = spanOf(m);
      if (!el) return;
      el.classList.remove('pre');
      if (reduced()) return;
      el.style.animationDelay = `${Math.min(i, 8) * 70}ms`;
      el.classList.add('in');
    });
  };
  const popPin = (marker) => {
    const el = marker?.getElement()?.querySelector('.rj-pin');
    if (!el || reduced()) return;
    el.classList.remove('pre', 'in', 'pop');
    void el.offsetWidth;
    el.classList.add('pop');
  };

  const first = stops[0];
  setStatus(dep ? `Départ : ${dep.from.name}` : `Première étape : ${first?.city || ''}`, dep ? dep.mode : 'route');

  function close() {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(raf);
    document.removeEventListener('keydown', onKey);
    wrap.classList.remove('open');
    setTimeout(() => { try { map.remove(); } catch { /* */ } wrap.remove(); for (const u of blobs) URL.revokeObjectURL(u); }, 260);
    hooks.onClose?.({ chosen: chosen.size, skipped: stops.length - chosen.size });
  }
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    if (!$('.rj-modal').hidden) closeModal(); else close();
  };
  document.addEventListener('keydown', onKey);
  wrap.querySelectorAll('[data-x]').forEach((b) => (b.onclick = close));

  /* ------------------------------ Animations ------------------------------ */
  // Aperçu en pointillés de toute la route : on voit où l'on va pendant que le trait plein se dessine.
  function ghostLine(pts, mode) {
    const color = mode === 'plane' ? '#7dd3fc' : (mode === 'train' ? '#c4b5fd' : '#a5b4fc');
    return L.polyline(pts, {
      interactive: false,
      renderer: routeCanvasRenderer(map),
      color,
      weight: mode === 'plane' ? 2 : 2.4,
      opacity: 0.42,
      dashArray: mode === 'plane' ? '1.4 9' : '6 8',
      lineCap: mode === 'plane' ? 'round' : 'butt',
      lineJoin: 'round',
    }).addTo(map);
  }

  // Avance un véhicule le long de `pts`. follow = la carte suit (voiture). camera 'flight' = décollage, plan large, atterrissage.
  function animate(pts, { mode, duration, follow, zoom, camera, onProgress }) {
    return new Promise((resolve) => {
      const v = vehicle(mode);
      v.setLatLng(pts[0]);
      v.addTo(map);
      const ghost = ghostLine(pts, mode);
      const trail = createJourneyTrail(map, mode, { light: lite });
      const n = pts.length - 1;
      let t0 = 0;
      let heading = bearing(pts[0], pts[Math.min(1, n)]);
      let carFlip = false;
      const alongOf = mode === 'plane' ? flightEase : groundEase;
      const bounds = L.latLngBounds(pts);
      let endZoom = map.getZoom();
      let flightPhase = 'wide';
      if (camera === 'flight') {
        let wideZoom = map.getZoom();
        const flightPad = lite ? L.point(28, 108) : L.point(78, 108);
        try { wideZoom = map.getBoundsZoom(bounds, false, flightPad); } catch { /* */ }
        if (!Number.isFinite(wideZoom)) wideZoom = map.getZoom() || 5;
        wideZoom = Math.max(3, Math.min(lite ? 6 : 6.8, wideZoom));
        if (lite) wideZoom = Math.max(3, Math.round(wideZoom));
        endZoom = lite ? Math.round(Math.min(wideZoom + 1.6, 9)) : Math.min(wideZoom + 2.2, 10);
        // un seul cadrage au départ (les tuiles ont le temps de s'afficher), puis un plan sur l'arrivée
        const flyOpt = lite
          ? { paddingTopLeft: L.point(28, 108), paddingBottomRight: L.point(28, 80), maxZoom: wideZoom, duration: reduced() ? 0 : 0.8 }
          : { padding: [78, 108], maxZoom: wideZoom, duration: reduced() ? 0 : 0.8 };
        map.flyToBounds(bounds, flyOpt);
      } else if (follow) {
        map.setView(pts[0], zoom, { animate: false });
      }
      const cam0 = map.getCenter();
      let camLat = cam0.lat, camLon = cam0.lng;
      let lastCam = 0;
      let frame = 0;
      // un seul tableau réutilisé : Leaflet copie les coordonnées à l'appel, pas de slice à chaque image
      const pos = [pts[0][0], pts[0][1]];
      const drawn = [pts[0]];
      let committed = 0;
      const syncDrawn = (i) => {
        while (committed < i) {
          committed += 1;
          drawn[committed] = pts[committed];
        }
        drawn[committed + 1] = pos;
        drawn.length = committed + 2;
      };
      const lockDrag = camera === 'flight' || !!follow;
      if (lockDrag) map.dragging?.disable();
      const drop = () => {
        try { ghost.remove(); } catch { /* */ }
        try { v.remove(); } catch { /* */ }
        if (lockDrag) map.dragging?.enable();
      };
      const step = (ts) => {
        if (closed) { drop(); return resolve(); }
        if (!t0) t0 = ts;
        const p = Math.min(1, (ts - t0) / duration);
        const f = alongOf(p) * n;
        const i = Math.min(n - 1, Math.floor(f));
        const r = f - i;
        pos[0] = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * r;
        pos[1] = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * r;
        frame += 1;
        syncDrawn(i);
        if (!lite || (frame & 1) === 1 || p >= 1) trail.update(drawn);
        v.setLatLng(pos);
        heading = lerpAngle(heading, bearing(pts[i], pts[i + 1]), mode === 'plane' ? 0.1 : 0.25);
        const el = v.getElement()?.querySelector('.rj-veh');
        if (el && mode === 'plane') el.style.transform = `rotate(${(heading - 45).toFixed(2)}deg) scale(${planeScaleFor(p, lite).toFixed(3)})`;
        else if (el && mode === 'car') {
          // icône vue de côté : on la retourne vers l'ouest (jamais à l'envers), inclinaison légère seulement
          const pose = carPose(heading, carFlip);
          carFlip = pose.flip;
          el.style.transform = `rotate(${pose.tilt.toFixed(1)}deg)`;
          el.classList.toggle('flip', pose.flip);
        }
        else if (el) el.classList.toggle('flip', pts[i + 1][1] < pts[i][1]);
        if (camera === 'flight') {
          if (flightPhase === 'wide' && flightCamera(p).end > 0.55) {
            flightPhase = 'end';
            map.flyTo(pts[n], endZoom, { duration: reduced() ? 0 : 1.05 });
          }
        } else if (follow) {
          const ahead = pts[Math.min(n, i + 8)];
          const aimLat = pos[0] + (ahead[0] - pos[0]) * 0.45;
          const aimLon = pos[1] + (ahead[1] - pos[1]) * 0.45;
          if (lite) {
            if (ts - lastCam >= 100 || p >= 1) {
              lastCam = ts;
              map.panTo([aimLat, aimLon], { animate: false });
            }
          } else {
            camLat += (aimLat - camLat) * 0.16;
            camLon += (aimLon - camLon) * 0.16;
            map.setView([camLat, camLon], zoom, { animate: false });
          }
        }
        onProgress?.(p);
        if (p < 1) raf = requestAnimationFrame(step);
        else { drop(); trail.finish(pts); resolve(); }
      };
      raf = requestAnimationFrame(step);
    });
  }

  async function departure() {
    if (!dep) return null;
    const plane = dep.mode === 'plane';
    const pts = pathPoints(dep.from, dep.to, plane ? (lite ? 72 : 140) : (lite ? 64 : 100), plane ? 0.18 : 0);
    setStatus(plane ? `Décollage de ${dep.from.name}…` : `Départ en train de ${dep.from.name}…`, dep.mode);
    const quick = reduced();
    if (!plane || quick) {
      const fit = lite
        ? { paddingTopLeft: L.point(28, 108), paddingBottomRight: L.point(28, 80), maxZoom: 7, duration: quick ? 0 : 1.1 }
        : { padding: [70, 70], maxZoom: 8, duration: quick ? 0 : 1.1 };
      try { map.flyToBounds(L.latLngBounds(pts), fit); } catch { /* */ }
      await wait(quick ? 50 : 1200);
    }
    let approached = false;
    await animate(pts, {
      mode: dep.mode,
      duration: quick ? 300 : legDuration(dep.from, dep.to, 'plane'),
      camera: plane && !quick ? 'flight' : undefined,
      onProgress: (p) => {
        if (plane && !approached && p > 0.78) { approached = true; setStatus(`Approche de ${dep.to.name}`, 'pin'); }
      },
    });
    const landed = pin(dep.to, 'start', icon(dep.mode, 12));
    popPin(landed);
    if (!quick) vibrate(10);
    setStatus(plane ? `Atterrissage à ${dep.to.name}` : `Arrivée à ${dep.to.name}`, 'pin');
    await wait(quick ? 50 : 900);
    return dep.to;
  }

  async function drive(from, to) {
    if (kmBetween(from, to) < 0.3) return;
    setStatus(`En route vers ${to.city}…`, 'car');
    let coords = null;
    try { coords = await Promise.race([hooks.road?.(from, to), wait(4000).then(() => null)]); } catch { coords = null; }
    if (closed) return;
    if (coords) base?.setOsrmCredit?.(true);
    const pts = resample(coords && coords.length > 1 ? [[from.lat, from.lon], ...coords, [to.lat, to.lon]] : pathPoints(from, to, 2), lite ? 80 : 180);
    let zoom = lite ? 8 : 10;
    try {
      const z = map.getBoundsZoom(L.latLngBounds(pts), false, L.point(lite ? 36 : 80, lite ? 96 : 80));
      if (Number.isFinite(z)) zoom = Math.max(lite ? 6 : 7, Math.min(lite ? 10 : 12, z + (lite ? 1 : 2)));
    } catch { /* */ }
    if (lite) zoom = Math.round(zoom);
    const quick = reduced();
    map.flyTo(pts[0], zoom, { duration: quick ? 0 : 0.9 });
    await wait(quick ? 50 : 1000);
    await animate(pts, { mode: 'car', duration: quick ? 300 : legDuration(from, to, 'car'), follow: true, zoom });
  }

  /* ------------------------------ Choix de l'hôtel ------------------------------ */
  const photoCache = new Map();
  function photoUrl(name, w) {
    const k = name + '|' + w;
    if (!photoCache.has(k)) photoCache.set(k, Promise.resolve(hooks.photoSrc?.(name, w)).then((u) => { if (u) blobs.add(u); return u || ''; }).catch(() => ''));
    return photoCache.get(k);
  }
  const fill = (img, name, w) => photoUrl(name, w).then((u) => {
    const box = img.closest('.rj-ph');
    if (!img.isConnected) return;
    if (!u) { if (!img.getAttribute('src')) box?.classList.add('none'); return; }
    img.onload = () => { box?.classList.add('ready'); box?.classList.remove('none'); };
    img.onerror = () => { if (!box?.classList.contains('ready')) box?.classList.add('none'); };
    img.src = u;
    if (img.complete && img.naturalWidth) img.onload();
  });

  // Hôtels d'une étape : une seule requête par étape, lancée en avance (étape 1 pendant le vol, étape suivante
  // pendant le choix et la route) avec la 1re photo de chaque hôtel : à l'arrivée, cartes et photos sont prêtes.
  const hotelsFor = new Map();
  function loadHotels(i) {
    const s = stops[i];
    if (!s || placesOff) return Promise.resolve(null);
    if (!hotelsFor.has(i)) {
      const p = Promise.resolve(hooks.fetchHotels?.(s)).then((list) => {
        const top = (list || []).slice(0, 3);
        for (const h of top) if (h.photos?.[0]) photoUrl(h.photos[0].name, CARD_W);
        return top;
      });
      p.catch((e) => { if (e?.code === 'places_disabled') placesOff = true; hotelsFor.delete(i); });
      hotelsFor.set(i, p);
    }
    return hotelsFor.get(i);
  }

  function cardHtml(h, i, stop) {
    const pl = priceLevelText(h.priceLevel);
    const est = estimateNightly({ aiNightly: stop.aiNightly, priceLevel: h.priceLevel, style: hooks.style });
    const n = h.photos.length;
    const rating = Number.isFinite(h.rating)
      ? `<span class="rj-stars" aria-label="Note Google ${fmtRating(h.rating)} sur 5">${starsOf(h.rating)}</span><span class="rj-rate">${fmtRating(h.rating)}</span>${Number.isFinite(h.ratings) ? `<span class="rj-count">(${fmtCount(h.ratings)} avis)</span>` : ''}`
      : '<span class="rj-count">Pas encore de note Google</span>';
    return `
      <article class="rj-card entering" style="animation-delay:${i * 0.12}s" data-i="${i}" tabindex="0" aria-label="${esc(h.name)} : voir les photos">
        <div class="rj-ph">${n ? '<img alt="" decoding="async" draggable="false">' : ''}<span class="rj-ph-ico">${icon('bed', 30)}</span>
          ${n > 1 ? `<span class="rj-dots" aria-hidden="true">${h.photos.map((_, k) => `<i class="${k ? '' : 'on'}"></i>`).join('')}</span><span class="rj-ph-n">${icon('image', 14)} <span><b>1</b>/${n}</span></span>` : ''}
          <span class="rj-check" aria-hidden="true">${icon('check', 18)}</span></div>
        <div class="rj-info">
          <h3>${esc(h.name)}</h3>
          <div class="rj-meta">${rating}</div>
          <div class="rj-price"><strong>≈ ${fmtEuro(est)}</strong> / nuit <span class="rj-est">prix estimé</span>${pl ? `<span class="rj-pl" title="Niveau de prix Google">${pl}</span>` : ''}</div>
          <div class="rj-sub"><span class="rj-addr">${esc(h.address)}</span></div>
          <button class="rj-choose" data-choose="${i}">${icon('check', 18)} <span>Choisir cet hôtel</span></button>
        </div>
      </article>`;
  }

  function pickHotel(stop, isLast) {
    return new Promise((resolve) => {
      const box = $('.rj-pick');
      let hotels = [];
      let sel = -1;
      const nights = stop.nights ? `${stop.nights} nuit${stop.nights > 1 ? 's' : ''}` : '';
      const dates = stop.checkIn && stop.checkOut ? `du ${fmtDay(stop.checkIn)} au ${fmtDay(stop.checkOut)}` : '';
      box.innerHTML = `
        <div class="rj-pick-in">
          <header class="rj-pick-head">
            <p class="rj-kicker">${icon('bed', 15)} Étape ${stops.indexOf(stop) + 1} / ${stops.length}</p>
            <h2>Hôtels à ${esc(stop.city)}</h2>
            <p class="rj-pick-sub">${esc([nights, dates].filter(Boolean).join(' · '))}${nights || dates ? ' · ' : ''}touchez une carte pour voir les photos</p>
          </header>
          <div class="rj-cards" aria-live="polite">${'<div class="rj-card rj-skel"><div class="rj-ph"></div><div class="rj-info"><i></i><i></i></div></div>'.repeat(3)}</div>
          <footer class="rj-pick-foot">
            <button class="rj-next" data-next disabled>${isLast ? 'Terminer' : 'Étape suivante'} ${icon(isLast ? 'check' : 'chevron', 18)}</button>
            <div class="rj-foot-row"><button class="rj-skip" data-skip>Passer cette étape</button><span class="rj-credit">Hôtels et photos : Google Maps</span></div>
          </footer>
        </div>`;
      box.hidden = false;
      requestAnimationFrame(() => box.classList.add('open'));
      const cards = box.querySelector('.rj-cards');
      const next = box.querySelector('[data-next]');
      const done = (h) => {
        box.classList.remove('open');
        setTimeout(() => { box.hidden = true; box.innerHTML = ''; resolve(h ? { h, others: hotels.filter((x) => x !== h) } : null); }, 280);
      };
      box.querySelector('[data-skip]').onclick = () => done(null);
      next.onclick = () => done(sel >= 0 ? hotels[sel] : null);

      const select = (i) => {
        sel = i;
        cards.querySelectorAll('.rj-card').forEach((c) => {
          const on = +c.dataset.i === i;
          c.classList.toggle('selected', on);
          const b = c.querySelector('.rj-choose span');
          if (b) b.textContent = on ? 'Hôtel choisi' : 'Choisir cet hôtel';
          c.querySelector('.rj-choose')?.setAttribute('aria-pressed', String(on));
        });
        next.disabled = false;
        vibrate(12);
      };

      const empty = (msg) => {
        cards.innerHTML = `<div class="rj-empty">${icon('bed', 30)}<p>${esc(msg)}</p></div>`;
        next.disabled = false;
      };
      if (placesOff) return empty('Suggestions d’hôtels indisponibles : l’hébergement proposé par l’IA est conservé.');
      const idx = stops.indexOf(stop);
      loadHotels(idx).then((list) => {
        if (closed) return;
        loadHotels(idx + 1); // étape suivante préparée pendant le choix et la route
        hotels = (list || []).slice(0, 3);
        if (!hotels.length) return empty('Aucun hôtel trouvé ici : l’hébergement proposé par l’IA est conservé.');
        cards.innerHTML = hotels.map((h, i) => cardHtml(h, i, stop)).join('');
        cards.querySelectorAll('.rj-card').forEach((c) => {
          const i = +c.dataset.i, h = hotels[i];
          const ph = c.querySelector('.rj-ph');
          const img = ph.querySelector('img');
          let cur = 0;
          if (img) fill(img, h.photos[0].name, CARD_W);
          // carrousel : glisser sur la photo de la carte (photos suivantes chargées seulement à la demande)
          const show = (k, dir) => {
            cur = (k + h.photos.length) % h.photos.length;
            ph.querySelectorAll('.rj-dots i').forEach((d, j) => d.classList.toggle('on', j === cur));
            const b = ph.querySelector('.rj-ph-n b'); if (b) b.textContent = String(cur + 1);
            img.style.transition = 'none';
            img.style.transform = `translateX(${dir > 0 ? 40 : -40}%)`;
            img.style.opacity = '0';
            ph.classList.remove('ready');
            fill(img, h.photos[cur].name, CARD_W);
            requestAnimationFrame(() => requestAnimationFrame(() => { img.style.transition = ''; img.style.transform = ''; img.style.opacity = ''; }));
            if (h.photos.length > 1) photoUrl(h.photos[(cur + dir + h.photos.length) % h.photos.length].name, CARD_W);
          };
          const swiped = img && h.photos.length > 1 ? attachSwipe(ph, {
            onMove: (dx) => { img.style.transition = 'none'; img.style.transform = `translateX(${dx}px)`; },
            onSwipe: (dir) => show(cur + dir, dir),
            onEnd: () => { img.style.transition = ''; img.style.transform = ''; },
          }) : () => false;
          c.onclick = (e) => {
            if (e.target.closest('[data-choose]')) { e.stopPropagation(); select(i); return; }
            if (swiped()) return;
            openModal(h, cur, () => select(i), () => sel === i);
          };
          c.onkeydown = (e) => { if (e.key === 'Enter' && e.target === c) c.click(); };
        });
      }).catch((e) => {
        if (closed) return;
        if (e?.code === 'places_disabled' || e?.code === 'places_unavailable') placesOff = e.code === 'places_disabled';
        empty('Suggestions d’hôtels indisponibles pour le moment : l’hébergement proposé par l’IA est conservé.');
      });
    });
  }

  /* ------------------------------ Photos plein écran ------------------------------ */
  let modalIdx = 0, modalHotel = null, modalChoose = null, modalIsSel = null;
  function renderModal(dir = 0) {
    const m = $('.rj-modal'), h = modalHotel, ph = h.photos[modalIdx];
    const n = h.photos.length;
    m.innerHTML = `
      <div class="rj-modal-top"><div class="rj-modal-title"><strong>${esc(h.name)}</strong><span>${n ? `${modalIdx + 1} / ${n}` : ''}</span></div>
        <button class="rj-modal-x" data-mx aria-label="Fermer les photos">${icon('x', 22)}</button></div>
      <div class="rj-modal-stage">
        ${ph ? `<div class="rj-ph rj-ph-big ${dir > 0 ? 'from-right' : dir < 0 ? 'from-left' : ''}"><img alt="Photo ${modalIdx + 1} de ${esc(h.name)}" draggable="false"><span class="rj-ph-ico">${icon('image', 34)}</span></div>` : `<div class="rj-empty">${icon('image', 34)}<p>Pas de photo disponible</p></div>`}
        ${n > 1 ? `<button class="rj-nav prev" data-prev aria-label="Photo précédente">${icon('chevronLeft', 26)}</button><button class="rj-nav next" data-nxt aria-label="Photo suivante">${icon('chevron', 26)}</button>` : ''}
      </div>
      <div class="rj-modal-foot">
        ${ph?.author ? `<p class="rj-author">Photo : ${esc(ph.author)} · Google Maps</p>` : '<p class="rj-author">Google Maps</p>'}
        <button class="rj-choose big ${modalIsSel() ? 'on' : ''}" data-mchoose>${icon('check', 18)} ${modalIsSel() ? 'Hôtel choisi' : 'Choisir cet hôtel'}</button>
      </div>`;
    if (ph) {
      // la version « carte » (déjà chargée) s'affiche tout de suite, la grande la remplace dès qu'elle arrive
      const img = m.querySelector('img');
      photoUrl(ph.name, CARD_W).then((u) => { if (u && img.isConnected && !img.src) { img.src = u; img.closest('.rj-ph').classList.add('ready'); } });
      fill(img, ph.name, FULL_W);
    }
    m.querySelector('[data-mx]').onclick = closeModal;
    m.querySelector('[data-prev]')?.addEventListener('click', () => step(-1));
    m.querySelector('[data-nxt]')?.addEventListener('click', () => step(1));
    m.querySelector('[data-mchoose]').onclick = () => { modalChoose(); closeModal(); };
    // préchargement de la photo suivante
    if (n > 1) photoUrl(h.photos[(modalIdx + 1) % n].name, FULL_W);
  }
  function step(dir) {
    const n = modalHotel?.photos.length || 0;
    if (n < 2) return;
    modalIdx = (modalIdx + dir + n) % n; renderModal(dir);
  }
  function openModal(h, idx, onChoose, isSel) {
    modalHotel = h; modalIdx = idx; modalChoose = onChoose; modalIsSel = isSel;
    const m = $('.rj-modal');
    renderModal();
    m.hidden = false;
    requestAnimationFrame(() => m.classList.add('open'));
  }
  function closeModal() {
    const m = $('.rj-modal');
    m.classList.remove('open');
    setTimeout(() => { m.hidden = true; m.innerHTML = ''; }, 200);
  }
  // glisser à gauche / à droite dans le plein écran : la photo suit le doigt
  attachSwipe($('.rj-modal'), {
    onMove: (dx) => { const im = $('.rj-modal .rj-ph-big img'); if (im) { im.style.transition = 'none'; im.style.transform = `translateX(${dx}px)`; } },
    onSwipe: (dir) => step(dir),
    onEnd: () => { const im = $('.rj-modal .rj-ph-big img'); if (im) { im.style.transition = ''; im.style.transform = ''; } },
  });

  /* ------------------------------ Déroulé ------------------------------ */
  async function run() {
    loadHotels(0).catch(() => {}); // hôtels de la 1re étape préparés pendant le vol
    showStops();
    let here = await departure();
    for (let i = 0; i < stops.length && !closed; i++) {
      const s = stops[i];
      if (here) await drive(here, s);
      else { setStatus(`Arrivée à ${s.city}`, 'pin'); map.flyTo([s.lat, s.lon], 12, { duration: reduced() ? 0 : 1.2 }); await wait(reduced() ? 50 : 1300); }
      if (closed) return;
      popPin(stopMarkers[i]);
      setStatus(`Arrivée à ${s.city} : choisissez votre hôtel`, 'bed');
      const res = await pickHotel(s, i === stops.length - 1);
      if (closed) return;
      const h = res?.h;
      if (h) {
        chosen.set(s.itemId, h);
        try { hooks.onChoose?.(s, h, res.others); } catch (e) { console.error(e); }
        pin({ lat: h.lat, lon: h.lon }, 'hotel', icon('check', 12));
        here = { lat: h.lat, lon: h.lon };
      } else here = { lat: s.lat, lon: s.lon };
    }
    if (closed) return;
    finish();
  }

  function finish() {
    setStatus('Parcours terminé !', 'check');
    try { map.flyToBounds(L.latLngBounds(all.map((p) => [p.lat, p.lon])), { padding: [60, 60], maxZoom: 10, duration: reduced() ? 0 : 1.2 }); } catch { /* */ }
    const box = $('.rj-pick');
    const list = stops.map((s, i) => {
      const h = chosen.get(s.itemId);
      return `<li><span class="rj-n">${i + 1}</span><span><strong>${esc(s.city)}</strong><small>${h ? esc(h.name) : 'Hébergement proposé par l’IA conservé'}</small></span>${h ? icon('check', 18, 'rj-ok') : ''}</li>`;
    }).join('');
    box.innerHTML = `
      <div class="rj-pick-in rj-end">
        <header class="rj-pick-head"><p class="rj-kicker">${icon('sparkles', 15)} Parcours terminé</p><h2>Vos hôtels</h2>
          <p class="rj-pick-sub">${chosen.size ? 'Ajoutés au voyage. Les autres suggestions restent disponibles en options. Prix et disponibilités à vérifier avant de réserver.' : 'Aucun hôtel choisi : le programme de l’IA est conservé.'}</p></header>
        <ol class="rj-sum">${list}</ol>
        <footer class="rj-pick-foot"><button class="rj-next" data-x>Voir mon voyage ${icon('chevron', 18)}</button></footer>
      </div>`;
    box.hidden = false;
    requestAnimationFrame(() => box.classList.add('open'));
    box.querySelector('[data-x]').onclick = close;
  }

  // démarrage automatique (le bouton « Décoller » est sur la page de chargement du questionnaire)
  setTimeout(() => { if (!closed) run().catch((e) => { console.error(e); close(); }); }, Math.max(0, +hooks.startDelay || 0));
  return { close, stops, departure: dep };
}
