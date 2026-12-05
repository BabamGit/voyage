// Calendrier de période (style Google Flights / Kayak) : liste verticale de mois, lundi en premier,
// jours passés grisés, départ puis retour en cercles pleins, bande continue entre les deux,
// durée maximale imposée (jours au-delà de départ + maxDays − 1 désactivés tant que le retour n'est pas choisi).
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const WEEK = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
export const addDaysIso = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const spanDays = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5) + 1;
export const localToday = () => { const d = new Date(); return isoOf(d.getFullYear(), d.getMonth(), d.getDate()); };
const SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
export const fmtShort = (s) => { const [, m, d] = s.split('-').map(Number); return `${d} ${SHORT[m - 1]}`; };
const WD_SHORT = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const WD_LONG = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const isIso = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T12:00:00Z'));
const wd = (s) => new Date(s + 'T12:00:00Z').getUTCDay();
/** « jeu. 19 nov. 2026 » (champ de formulaire) ; '' si la date est vide ou invalide. */
export const fmtDateField = (s) => (isIso(s) ? `${WD_SHORT[wd(s)]} ${fmtShort(s)} ${s.slice(0, 4)}` : '');
/** « jeudi 19 novembre 2026 » (lecteurs d'écran). */
export const fmtDateSpoken = (s) => { if (!isIso(s)) return ''; const [y, m, d] = s.split('-').map(Number); return `${WD_LONG[wd(s)]} ${d === 1 ? '1er' : d} ${MONTHS[m - 1]} ${y}`; };
const monthIndex = (s) => { const [y, m] = s.split('-').map(Number); return y * 12 + m - 1; };
const YM = /^\d{4}-\d{2}$/;

/** Dernier jour du mois « AAAA-MM », ou '' si le mois est invalide. */
export function lastDayOfMonth(ym) {
  if (!YM.test(ym)) return '';
  const [y, m] = ym.split('-').map(Number);
  if (m < 1 || m > 12) return '';
  return `${ym}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
}

/**
 * Départ indicatif dans un mois : le samedi encore dans le mois, à partir d'aujourd'hui
 * (ou du 1er si le mois est futur). S'il n'y a plus de samedi, le premier jour encore possible.
 * '' si le mois est déjà terminé.
 */
export function startInMonth(ym, today) {
  if (!YM.test(ym) || !isIso(today)) return '';
  const last = lastDayOfMonth(ym);
  let d = `${ym}-01` > today ? `${ym}-01` : today;
  if (d > last) return '';
  let sat = d;
  while (new Date(sat + 'T12:00:00Z').getUTCDay() !== 6) {
    const next = addDaysIso(sat, 1);
    if (next > last) return d;
    sat = next;
  }
  return sat;
}

/** Mois à venir dont le départ indicatif est au plus à `maxAhead` jours. */
export function monthsAhead(today, { maxAhead = 800 } = {}) {
  if (!isIso(today)) return [];
  const [y, m] = today.split('-').map(Number);
  const out = [];
  for (let i = 0; i < 36; i++) {
    const idx = m - 1 + i;
    const yy = y + Math.floor(idx / 12);
    const mon = idx % 12;
    const ym = `${yy}-${pad(mon + 1)}`;
    const start = startInMonth(ym, today);
    if (!start) continue;
    const ahead = Math.round((Date.parse(start + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 864e5);
    if (ahead > maxAhead) break;
    out.push({ ym, year: yy, label: MONTHS[mon], start });
  }
  return out;
}

/**
 * Mois affichés (fonction pure) : du plus tôt au plus tard des dates utiles (valeur, période du voyage,
 * aujourd'hui, borne min), avec au moins `minMonths` mois et au plus `maxMonths`.
 */
export function calendarWindow(dates, { min = '', minMonths = 13, maxMonths = 60 } = {}) {
  const list = dates.filter(isIso);
  if (isIso(min)) list.push(min);
  if (!list.length) list.push(localToday());
  const lo = list.reduce((a, b) => (b < a ? b : a));
  const hi = list.reduce((a, b) => (b > a ? b : a));
  let from = isIso(min) && min > lo ? min : lo;
  const span = monthIndex(hi) - monthIndex(from) + 3;
  return { from: from.slice(0, 7) + '-01', months: Math.min(maxMonths, Math.max(minMonths, span)) };
}

/** Résumé : « 19 nov. → 27 nov. · 9 jours » (ou « · 8 nuits » pour un hébergement). */
export function rangeSummary(start, end, { nights = false } = {}) {
  if (!start) return nights ? 'Choisissez la date d’arrivée' : 'Choisissez la date de départ';
  if (!end) return `${fmtShort(start)} → ${nights ? 'choisissez la date de départ' : 'choisissez la date de retour'}`;
  const n = spanDays(start, end) - (nights ? 1 : 0);
  return `${fmtShort(start)} → ${fmtShort(end)} · ${n} ${nights ? 'nuit' : 'jour'}${n > 1 ? 's' : ''}`;
}

/**
 * Sélection (fonction pure, testable) : 1er appui = départ ; 2e = retour (le même jour = voyage d'un jour) ;
 * un appui avant le départ (ou après une période complète) recommence au départ.
 */
export function pickDate({ start, end }, d, { min = localToday(), maxDays = 60, single = false, allowSame = true } = {}) {
  if (min && d < min) return { start, end };
  if (single) return { start: d, end: '' };
  if (!start || end || d < start) return { start: d, end: '' };
  if (d === start && !allowSame) return { start, end };
  if (spanDays(start, d) > maxDays) return { start, end };
  return { start, end: d };
}

export function rangeCalendar(container, { start = '', end = '', min = localToday(), from = '', maxDays = 60, months = 13, single = false, allowSame = true, mark = null, onChange } = {}) {
  let sel = { start, end: single ? '' : end };
  const [y0, m0] = (from || min || localToday()).split('-').map(Number);
  let html = `<div class="rc-week" aria-hidden="true">${WEEK.map((w) => `<span>${w}</span>`).join('')}</div>`;
  for (let k = 0; k < months; k++) {
    const y = y0 + Math.floor((m0 - 1 + k) / 12), m = (m0 - 1 + k) % 12;
    const first = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7; // lundi = 0
    const count = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    let cells = '';
    for (let d = 1; d <= count; d++) {
      const col = (first + d - 1) % 7;
      const edge = `${col === 0 || d === 1 ? ' rs' : ''}${col === 6 || d === count ? ' re' : ''}`;
      const iso = isoOf(y, m, d);
      const inMark = mark?.start && iso >= mark.start && iso <= (mark.end || mark.start);
      cells += `<button type="button" class="rc-d${edge}${inMark ? ' trip' : ''}" data-d="${iso}" aria-label="${fmtDateSpoken(iso)}${inMark ? ' (pendant le voyage)' : ''}"${d === 1 ? ` style="grid-column-start:${first + 1}"` : ''}><span class="n">${d}</span></button>`;
    }
    html += `<section class="rc-month" data-month="${y}-${pad(m + 1)}"><h3>${MONTHS[m]} ${y}</h3><div class="rc-grid">${cells}</div></section>`;
  }
  container.classList.add('rc');
  container.classList.toggle('rc-single', single);
  container.innerHTML = html;
  const buttons = [...container.querySelectorAll('.rc-d')];
  const today = localToday();

  function paint() {
    const { start: s, end: e } = sel;
    const limit = !single && s && !e ? addDaysIso(s, maxDays - 1) : null;
    for (const b of buttons) {
      const d = b.dataset.d;
      const past = !!min && d < min, off = !!limit && d > limit;
      b.disabled = past || off;
      b.classList.toggle('past', past);
      b.classList.toggle('off', off);
      b.classList.toggle('noend', !single && !allowSame && !!s && !e && d === s);
      b.classList.toggle('today', d === today);
      b.classList.toggle('s', !!s && d === s);
      b.classList.toggle('e', !!e && d === e && e !== s);
      b.classList.toggle('in', !!s && !!e && d > s && d < e);
      b.classList.toggle('span', !!s && !!e && e !== s);
      b.setAttribute('aria-pressed', String(d === s || d === e));
    }
  }
  container.addEventListener('click', (ev) => {
    const b = ev.target.closest('.rc-d');
    if (!b || b.disabled) return;
    sel = pickDate(sel, b.dataset.d, { min, maxDays, single, allowSame });
    paint();
    onChange?.(sel.start, sel.end);
  });
  paint();
  return {
    get value() { return { ...sel }; },
    set(s, e) { sel = { start: s, end: e }; paint(); },
    /** fait défiler jusqu'au mois du départ (dans le conteneur qui défile). */
    reveal(target) {
      const m = (target || sel.start || min || localToday()).slice(0, 7);
      const sec = container.querySelector(`[data-month="${m}"]`);
      if (!sec || sec === container.querySelector('.rc-month')) return; // 1er mois : déjà visible, on garde le titre
      let sc = container.parentElement;
      while (sc && sc !== document.body && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
      if (!sc || sc === document.body) { sec.scrollIntoView({ block: 'start' }); return; }
      const week = container.querySelector('.rc-week');
      const covered = (parseFloat(getComputedStyle(week).top) || 0) + week.offsetHeight + 10; // en-têtes collants (+ marge)
      sc.scrollTop += sec.getBoundingClientRect().top - sc.getBoundingClientRect().top - covered;
    },
  };
}
