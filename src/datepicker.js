// Sélecteurs de dates de l'app : jamais le sélecteur natif (Android/iOS), toujours le calendrier maison.
// Un champ date = <input type="hidden"> (la valeur ISO, lue par les formulaires comme avant)
// + un bouton qui affiche la date en français et ouvre le calendrier dans une feuille.
import { openSheet, esc } from './ui.js';
import { icon } from './icons.js';
import { rangeCalendar, rangeSummary, fmtDateField, fmtDateSpoken, calendarWindow, localToday } from './calendar.js';

const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Résumé affiché en haut de la feuille. */
export function pickerSummary({ single, start, end, nights = false }) {
  if (single) return start ? cap(fmtDateSpoken(start)) : 'Choisissez une date';
  return rangeSummary(start, end, { nights });
}

/**
 * Ouvre le calendrier.
 * mode 'single' : un appui choisit la date et ferme ; 'range' : départ puis retour, puis « Valider ».
 * min : jours antérieurs désactivés ('' = aucun). mark : période du voyage, signalée discrètement.
 */
export function openDatePicker({ title, mode = 'single', start = '', end = '', min = '', maxDays = 366, allowSame = true, nights = false, mark = null, clearable = true, endDefault = (s) => s, onPick }) {
  const single = mode === 'single';
  const markOk = mark?.start ? { start: mark.start, end: mark.end || mark.start } : null;
  const win = calendarWindow([start, end, markOk?.start, markOk?.end, localToday()], { min });
  const { el, close } = openSheet(title, `
    <div class="ob-range ok rc-sheet-sum" aria-live="polite">${icon('calendar', 16)}<span class="dp-sum"></span>${markOk ? '<small class="dp-legend"><i></i>Voyage</small>' : ''}</div>
    <div class="dp-cal"></div>
    <div class="form-actions rc-actions">
      ${clearable ? '<button type="button" class="btn ghost" data-clear>Effacer</button>' : '<button type="button" class="btn ghost" data-close>Annuler</button>'}
      <button type="button" class="btn" data-ok>Valider</button>
    </div>`);
  el.classList.add('dp-sheet');
  const sum = el.querySelector('.dp-sum');
  const ok = el.querySelector('[data-ok]');
  let done = false;
  const finish = (a, b) => { if (done) return; done = true; onPick(a, b); close(); };
  const upd = (a, b) => { sum.textContent = pickerSummary({ single, start: a, end: b, nights }); ok.disabled = !a; };
  const cal = rangeCalendar(el.querySelector('.dp-cal'), {
    start, end, min, from: win.from, months: win.months, maxDays, single, allowSame, mark: markOk,
    onChange: (a, b) => { upd(a, b); if (single && a) setTimeout(() => finish(a, ''), 160); },
  });
  upd(start, single ? '' : end);
  requestAnimationFrame(() => cal.reveal(start || markOk?.start || localToday()));
  ok.onclick = () => {
    const v = cal.value;
    if (!v.start) return;
    finish(v.start, single ? '' : (v.end || endDefault(v.start)));
  };
  el.querySelector('[data-clear]')?.addEventListener('click', () => finish('', ''));
  return { el, close, cal };
}

/** HTML d'un champ date (remplace <input type="date">). */
export function dateFieldHtml(name, value, { placeholder = 'Choisir une date' } = {}) {
  return `<input type="hidden" name="${esc(name)}" value="${esc(value || '')}"><button type="button" class="date-field" data-date-for="${esc(name)}" data-placeholder="${esc(placeholder)}" aria-haspopup="dialog">${icon('calendar', 17)}<span class="df-txt"></span></button>`;
}

/**
 * Relie un champ date à son calendrier. `open()` renvoie les options d'openDatePicker au moment de l'appui
 * (sans onPick : la valeur choisie est écrite dans les champs, puis un événement « change » est émis).
 * `label()` : nom du champ pour les lecteurs d'écran.
 */
export function bindDateField(form, name, { label = () => 'Date', open }) {
  const input = form.elements[name];
  const btn = form.querySelector(`[data-date-for="${name}"]`);
  const txt = btn.querySelector('.df-txt');
  const paint = () => {
    const v = nativeValue.get.call(input);
    txt.textContent = fmtDateField(v) || btn.dataset.placeholder;
    btn.classList.toggle('empty', !v);
    btn.setAttribute('aria-label', `${label()} : ${v ? fmtDateSpoken(v) : 'aucune date'}. Ouvrir le calendrier`);
  };
  // toute écriture de .value (pastilles « Jour 1 », dates calculées…) met l'affichage à jour
  Object.defineProperty(input, 'value', { configurable: true, get() { return nativeValue.get.call(this); }, set(v) { nativeValue.set.call(this, v); paint(); } });
  input.addEventListener('change', paint);
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    const o = open();
    const range = o.mode === 'range' && o.pair;
    openDatePicker({
      ...(range ? { start: form.elements[o.pair[0]].value, end: form.elements[o.pair[1]].value } : { start: input.value }),
      ...o,
      onPick: (a, b) => {
        if (range) {
          const [sName, eName] = o.pair;
          form.elements[sName].value = a; form.elements[eName].value = b;
          form.elements[sName].dispatchEvent(new Event('change', { bubbles: true }));
          form.elements[eName].dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          input.value = a;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
      },
    });
  });
  paint();
  return { paint };
}
