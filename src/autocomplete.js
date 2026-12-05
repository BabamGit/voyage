// Autocomplétion d'adresses (Google Places via le serveur, repli Nominatim) avec anti-rebond, annulation et navigation clavier
import { searchPlaces, resolvePlace, newSearchSession } from './geocode.js';
import { esc } from './ui.js';
import { icon } from './icons.js';

export function attachAutocomplete(input, { onPick, near, search, delay }) {
  const box = document.createElement('div');
  box.className = 'suggestions';
  box.hidden = true;
  box.setAttribute('role', 'listbox');
  input.parentElement.appendChild(box);
  input.setAttribute('aria-autocomplete', 'list');
  let timer, ctrl, results = [], active = -1, session = null, picking = 0;

  const render = (html) => { box.innerHTML = html; box.hidden = !html; };
  // Résultat Google sans coordonnées : on les récupère (Place Details, fin de session) avant onPick
  const choose = async (r) => {
    if (!r) return;
    input.value = r.label; render('');
    const mine = ++picking;
    if (r.placeId && !(Number.isFinite(r.lat) && Number.isFinite(r.lon))) {
      input.setAttribute('aria-busy', 'true');
      try { r = await resolvePlace(r, { session }); } catch { /* */ }
      input.removeAttribute('aria-busy');
      if (mine !== picking || input.value !== r.label) return; // l'utilisateur a retapé entre-temps
    }
    session = null;
    onPick(r);
  };
  const attribution = (list) => (list.every((r) => r.airport) ? 'Aéroports © OurAirports'
    : list.some((r) => r.source === 'google') ? '<span class="sugg-google">Google Maps</span>'
      : 'Recherche © OpenStreetMap · Nominatim');

  input.addEventListener('input', () => {
    onPick(null);
    picking++;
    clearTimeout(timer);
    ctrl?.abort();
    const q = input.value.trim();
    if (q.length < (search ? 2 : 3)) return render('');
    render(`<div class="sugg-info"><span class="spinner"></span> Recherche…</div>`);
    timer = setTimeout(async () => {
      ctrl = new AbortController();
      session ||= newSearchSession();
      try {
        results = await (search ? search(q, { signal: ctrl.signal, session }) : searchPlaces(q, { signal: ctrl.signal, near: near?.(), session }));
        active = -1;
        render(results.length
          ? results.map((r, i) => `<button type="button" class="sugg ${r.code ? 'airport' : ''}" role="option" data-i="${i}">${r.code ? `<b class="sugg-code">${esc(r.code)}</b>` : icon('pin', 18)}<span><strong>${esc(r.title)}</strong><small>${esc(r.subtitle)}</small></span></button>`).join('') +
            `<div class="sugg-attr">${attribution(results)}</div>`
          : '<div class="sugg-info">Aucun résultat. Essayez une adresse plus précise, ou ajoutez le lieu depuis la carte.</div>');
      } catch (e) {
        if (e.name !== 'AbortError') render(`<div class="sugg-info">${navigator.onLine ? 'Recherche momentanément indisponible, réessayez.' : 'Hors-ligne : la recherche d’adresse nécessite Internet.'}</div>`);
      }
    }, delay ?? (search ? 120 : 500));
  });
  box.addEventListener('mousedown', (e) => e.preventDefault());
  box.addEventListener('click', (e) => { const b = e.target.closest('.sugg'); if (b) choose(results[+b.dataset.i]); });
  input.addEventListener('keydown', (e) => {
    const items = box.querySelectorAll('.sugg');
    if (box.hidden || !items.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items.forEach((it, i) => it.classList.toggle('active', i === active));
      items[active].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(results[Math.max(0, active)]);
    } else if (e.key === 'Escape') { e.stopPropagation(); render(''); }
  });
  input.addEventListener('blur', () => setTimeout(() => render(''), 150));
}
