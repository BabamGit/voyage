// Attribution Leaflet compacte (bouton « i »), crédits toujours dans le DOM (ToS Mapbox).
// Le logo Mapbox (mapboxgl-ctrl-logo) n'est pas touché.

const BTN = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 11v6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="7.5" r="1.1" fill="currentColor"/></svg>';

/** Construit le HTML du bandeau compact. Les liens d'origine restent tels quels dans le corps. */
export function buildAttributionContent(innerHtml, { open = false } = {}) {
  const body = String(innerHtml ?? '');
  const expanded = open ? 'true' : 'false';
  const state = open ? 'is-open' : 'is-collapsed';
  return {
    html: `<button type="button" class="voyage-attrib-btn" aria-expanded="${expanded}" aria-controls="voyage-attrib-body" aria-label="Sources de la carte" title="Sources de la carte">${BTN}</button><span class="voyage-attrib-body" id="voyage-attrib-body">${body}</span>`,
    state,
    body,
  };
}

export function decorateAttribution(container, { open } = {}) {
  if (!container) return container;
  const keepOpen = open ?? container.classList.contains('is-open');
  const had = container.querySelector('.voyage-attrib-body');
  const inner = had ? had.innerHTML : container.innerHTML;
  if (!String(inner).trim()) {
    container.classList.add('voyage-attrib');
    return container;
  }
  const built = buildAttributionContent(inner, { open: keepOpen });
  container.classList.add('voyage-attrib');
  container.classList.toggle('is-open', keepOpen);
  container.classList.toggle('is-collapsed', !keepOpen);
  container.innerHTML = built.html;
  if (!container._voyageDelegated) {
    container._voyageDelegated = true;
    container.addEventListener('click', (e) => {
      const btn = e.target.closest?.('.voyage-attrib-btn');
      if (!btn || !container.contains(btn)) return;
      e.preventDefault();
      e.stopPropagation();
      const next = !container.classList.contains('is-open');
      container.classList.toggle('is-open', next);
      container.classList.toggle('is-collapsed', !next);
      container.querySelector('.voyage-attrib-btn')?.setAttribute('aria-expanded', String(next));
    });
  }
  return container;
}

export function enableCompactAttribution(map) {
  const ctrl = map?.attributionControl;
  if (!ctrl || ctrl._voyageCompact) return ctrl;
  ctrl._voyageCompact = true;
  const orig = ctrl._update.bind(ctrl);
  ctrl._update = function updateCompact() {
    orig();
    decorateAttribution(this._container);
  };
  decorateAttribution(ctrl._container);
  map.on('click', () => {
    const el = ctrl._container;
    if (!el?.classList.contains('is-open')) return;
    el.classList.remove('is-open');
    el.classList.add('is-collapsed');
    el.querySelector('.voyage-attrib-btn')?.setAttribute('aria-expanded', 'false');
  });
  return ctrl;
}
