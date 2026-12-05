// Premier lancement (« Créer un voyage », puis nous-mêmes ou l’agent) et questionnaire IA pas à pas.
// Une question par écran, barre de progression, retour, grosses réponses tactiles.
// Tout texte dynamique passe par esc() ; la clé d'IA reste sur le serveur (appel à ./api/ai/plan).
import { questionnaireDefaults, profileForAI } from './preferences.js';
import { icon } from './icons.js';
import { esc, toast, openSheet, vibrate } from './ui.js';
import { attachAutocomplete } from './autocomplete.js';
import { geocodePlace } from './geocode.js';
import { planToTrip, geocodeMissing, addDaysIso } from './aiconvert.js';
import { rangeCalendar, rangeSummary, startInMonth, monthsAhead } from './calendar.js';
import { routeStops, departureLeg } from './hotelroute.js';

export const MAX_TRIP_DAYS = 60; // même limite que le serveur (server/ai.js, MAX_DAYS)

export const ONBOARD_KEY = 'voyage.onboarded';
export const isOnboarded = () => { try { return localStorage.getItem(ONBOARD_KEY) === '1'; } catch { return true; } };
export const markOnboarded = () => { try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { /* */ } };

export { OFFLINE_MSG as AI_OFFLINE_MSG };
export const AI_DISABLED_MSG = 'La création par IA n’est pas encore activée sur ce serveur';
const OFFLINE_MSG = 'Vous êtes en mode hors-ligne : l’IA a besoin de votre serveur Voyage. Connectez-vous (ou vérifiez Internet), puis réessayez.';
const UNREACHABLE_MSG = 'Impossible de joindre le serveur Voyage. Vérifiez votre connexion Internet, puis réessayez.';

const todayIso = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const fmtDate = (s) => { try { return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' }).format(new Date(s + 'T12:00:00')); } catch { return s; } };
const spanDays = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5) + 1;
// départ indicatif (mode « nombre de jours ») : le samedi qui suit dans 4 semaines
function indicativeStart() {
  const d = new Date(todayIso() + 'T12:00:00'); d.setDate(d.getDate() + 28);
  while (d.getDay() !== 6) d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
}

/* ------------------------------ Créer un voyage ------------------------------ */
const createChoices = () => `
  <p class="hint">Vous le faites vous-même, ou par l’agent ?</p>
  <div class="ob-choices ob-compact">
    <button class="ob-choice" data-choice="manual">
      <span class="ob-choice-ico">${icon('route', 26)}</span>
      <span class="ob-choice-txt"><strong>Nous-mêmes</strong>
      <small>On ajoute les vols, les trains, les hôtels et les activités.</small></span>
      ${icon('chevron', 20, 'ob-chev')}
    </button>
    <button class="ob-choice ai" data-choice="ai">
      <span class="ob-choice-ico">${icon('sparkles', 26)}</span>
      <span class="ob-choice-txt"><strong>Par l’agent</strong>
      <small>Quelques questions, et l’agent prépare le programme jour par jour.</small></span>
      ${icon('chevron', 20, 'ob-chev')}
    </button>
  </div>`;

/** Écran plein de bienvenue (premier lancement). « Créer un voyage » ouvre ensuite le choix. */
export function showWelcome({ onCreate, onSkip, onJoin }) {
  const wrap = document.createElement('div');
  wrap.className = 'ob ob-welcome';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-label', 'Bienvenue');
  wrap.innerHTML = `
    <div class="ob-welcome-in">
      <div class="ob-hero">
        <img class="ob-logo" src="./icons/icon-192.png" width="64" height="64" alt="">
        <h1>Bienvenue dans Voyage</h1>
        <p>Créez un voyage, puis choisissez si vous le préparez vous-même ou si l’agent s’en charge.</p>
      </div>
      <button class="btn block" data-choice="create">${icon('plus', 18)} Créer un voyage</button>
      <button class="ob-join" data-choice="join">${icon('link', 18)} Rejoindre avec un code</button>
      <button class="ob-skip" data-choice="skip">Passer</button>
    </div>`;
  document.body.appendChild(wrap);
  document.body.classList.add('ob-open');
  requestAnimationFrame(() => wrap.classList.add('open'));
  const close = () => {
    document.removeEventListener('keydown', onKey);
    wrap.classList.remove('open');
    document.body.classList.remove('ob-open');
    setTimeout(() => wrap.remove(), 250);
  };
  const pick = (c) => {
    markOnboarded(); vibrate(10); close();
    if (c === 'create') onCreate?.(); else if (c === 'join') onJoin?.(); else onSkip?.();
  };
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.sheet-backdrop')) pick('skip'); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('click', (e) => { const b = e.target.closest('[data-choice]'); if (b) pick(b.dataset.choice); });
  return { close };
}

/** Après « Créer un voyage » : nous-mêmes, ou par l’agent. */
export function openNewTripChoice({ onManual, onAI }) {
  const { el, close } = openSheet('Créer un voyage', createChoices());
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-choice]');
    if (!b) return;
    close();
    setTimeout(() => (b.dataset.choice === 'ai' ? onAI() : onManual()), 200);
  });
}

/* ------------------------------ Questionnaire ------------------------------ */
const POPULAR = ['Lisbonne', 'Rome', 'Barcelone', 'Marrakech', 'Amsterdam', 'Tokyo', 'New York', 'Crète'];
const BUDGETS = [
  // [valeur envoyée au serveur, titre, à quoi s'attendre, icône] — les repères de prix restent dans la consigne de l'IA (server/ai.js)
  ['petit', 'Petit budget', 'Auberges ou hôtels simples, visites surtout gratuites.', 'wallet'],
  ['moyen', 'Budget moyen', 'Hôtels 3★ bien placés, quelques visites payantes.', 'wallet'],
  ['confort', 'Confort', 'Hôtels 4 à 5★, visites guidées et moins de compromis.', 'sparkles'],
];
const INTERESTS = [
  ['culture', '🏛️', 'Culture'], ['gastronomie', '🍽️', 'Gastronomie'], ['nature', '🌿', 'Nature'], ['plage', '🏖️', 'Plage'],
  ['vie-nocturne', '🌙', 'Vie nocturne'], ['shopping', '🛍️', 'Shopping'], ['detente', '🧘', 'Détente'], ['sport', '🚴', 'Sport'],
  ['histoire', '🏰', 'Histoire'], ['art', '🎨', 'Art'], ['famille', '👨‍👩‍👧', 'En famille'], ['aventure', '🧗', 'Aventure'],
];
const ACCOMMODATIONS = [
  ['hotel', 'Hôtel', 'Chambre d’hôtel classique, services inclus', 'bed'],
  ['airbnb', 'Airbnb / Location', 'Appartement ou maison entière', 'pin'],
  ['mix', 'Peu importe', 'Hôtel ou Airbnb selon le meilleur rapport', 'sparkles'],
];
const LOADING_LINES = [
  'Recherche des meilleurs quartiers…', 'Sélection des incontournables…', 'Repérage des lieux à voir…',
  'Organisation des journées…', 'Vérification des horaires…', 'Placement des lieux sur la carte…',
];

const choiceList = (list, current, name) => `<div class="ob-options">${list.map(([v, title, sub, ic]) => `
  <button type="button" class="ob-option ${current === v ? 'on' : ''}" data-${name}="${v}" aria-pressed="${current === v}">
    <span class="ob-opt-ico">${icon(ic, 22)}</span><span><strong>${esc(title)}</strong><small>${esc(sub)}</small></span>
    <span class="ob-radio">${current === v ? icon('check', 16) : ''}</span>
  </button>`).join('')}</div>`;
const stepper = (val, min, max, unit) => `
  <div class="ob-stepper">
    <button type="button" class="ob-step-btn" data-dec ${val <= min ? 'disabled' : ''} aria-label="Moins">−</button>
    <div class="ob-step-val"><strong>${val}</strong><small>${esc(unit)}</small></div>
    <button type="button" class="ob-step-btn" data-inc ${val >= max ? 'disabled' : ''} aria-label="Plus">+</button>
  </div>`;

/**
 * Questionnaire IA plein écran.
 * hooks.status() → { ok:true } | { ok:false, reason, message } (hors-ligne / pas connecté) ;
 * hooks.create(trip, plan) → crée le voyage dans l'app ; hooks.manual(prefill) → formulaire manuel.
 */
export function openAIPlanner(hooks) {
  const s = {
    step: 0, destination: '', destPlace: null, travelers: 2,
    dateMode: 'dates', start: addDaysIso(todayIso(), 30), end: addDaysIso(todayIso(), 34), days: 5,
    month: todayIso().slice(0, 7),
    budget: '', interests: [], accommodation: '', transport: 'auto', station: '', from: 'CDG', fromLabel: 'Paris-Charles de Gaulle (CDG)', wishes: '', notice: '',
  };
  // goûts tirés des notes des voyages passés : valeurs par défaut (modifiables) + envoyés à l'IA
  const prof = hooks.profile || null;
  const defs = questionnaireDefaults(prof);
  if (defs.interests.length) s.interests = defs.interests;
  if (defs.budget) s.budget = defs.budget;
  const STEPS = ['destination', 'travelers', 'dates', 'budget', 'interests', 'accommodation', 'details'];
  const wrap = document.createElement('div');
  wrap.className = 'ob ob-wizard';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-label', 'Organise-le pour moi');
  document.body.appendChild(wrap);
  document.body.classList.add('ob-open');
  requestAnimationFrame(() => wrap.classList.add('open'));
  let mode = 'steps'; // steps | loading | error
  let ctrl = null, lineTimer = null, slowTimer = null;

  const close = () => {
    ctrl?.abort(); clearInterval(lineTimer); clearTimeout(slowTimer);
    document.removeEventListener('keydown', onKey);
    wrap.classList.remove('open');
    document.body.classList.remove('ob-open');
    setTimeout(() => wrap.remove(), 250);
  };
  const back = () => {
    if (mode === 'loading' || mode === 'ready' || mode === 'launch') return;
    if (mode === 'error') { mode = 'steps'; return render(); }
    if (s.step === 0) return close();
    s.step--; render();
  };
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.sheet-backdrop')) back(); };
  document.addEventListener('keydown', onKey);

  const tripDays = () => { const r = range(); return r.start && r.end ? spanDays(r.start, r.end) : 0; };
  const monthRange = () => {
    const start = startInMonth(s.month, todayIso());
    return start ? { start, end: addDaysIso(start, s.days - 1) } : { start: '', end: '' };
  };
  const range = () => (s.dateMode === 'dates' ? { start: s.start, end: s.end }
    : s.dateMode === 'month' ? monthRange()
    : { start: indicativeStart(), end: addDaysIso(indicativeStart(), s.days - 1) });
  const valid = () => {
    const k = STEPS[s.step];
    if (k === 'destination') return s.destination.trim().length >= 2;
    if (k === 'dates') {
      if (s.dateMode === 'days' || s.dateMode === 'month') {
        const r = range();
        return s.days >= 1 && s.days <= MAX_TRIP_DAYS && !!r.start && r.start >= todayIso();
      }
      if (!s.start || !s.end || s.end < s.start || s.start < todayIso()) return false;
      return spanDays(s.start, s.end) <= MAX_TRIP_DAYS;
    }
    if (k === 'budget') return !!s.budget;
    if (k === 'accommodation') return !!s.accommodation;
    return true;
  };
  const monthPhrase = (ym) => {
    const hit = monthsAhead(todayIso()).find((m) => m.ym === ym);
    return hit ? `${hit.label} ${hit.year}` : 'ce mois';
  };
  const dateHint = () => {
    if (s.dateMode === 'days') { const r = range(); return `Dates indicatives : du ${fmtDate(r.start)} au ${fmtDate(r.end)} (modifiables ensuite).`; }
    if (s.dateMode === 'month') {
      const r = range();
      if (!r.start) return 'Choisissez un mois à venir.';
      const spill = r.end.slice(0, 7) !== s.month ? ' Le séjour continue le mois suivant.' : '';
      const endTxt = fmtDate(r.end);
      return `En ${monthPhrase(s.month)} : du ${fmtDate(r.start)} au ${endTxt}${endTxt.endsWith('.') ? '' : '.'}${spill} Dates indicatives, modifiables ensuite.`;
    }
    if (s.start && s.start < todayIso()) return 'La date de départ est déjà passée.';
    if (s.start && s.end && spanDays(s.start, s.end) > MAX_TRIP_DAYS) return `Maximum ${MAX_TRIP_DAYS} jours pour un programme créé par l’IA.`;
    return rangeSummary(s.start, s.end);
  };
  const daysBlock = (withHint = true) => `
        ${stepper(s.days, 1, MAX_TRIP_DAYS, s.days > 1 ? 'jours' : 'jour')}
        <div class="ob-chips center">${[3, 5, 7, 10, 14, 21, 30].map((n) => `<button type="button" class="ob-chip ${s.days === n ? 'on' : ''}" data-days="${n}">${n} jours</button>`).join('')}</div>
        ${withHint ? `<p class="ob-hint" id="obDateHint">${esc(dateHint())}</p>` : ''}`;
  const monthsBlock = () => {
    const groups = new Map();
    for (const m of monthsAhead(todayIso())) {
      if (!groups.has(m.year)) groups.set(m.year, []);
      groups.get(m.year).push(m);
    }
    return `<div class="ob-months">${[...groups].map(([year, list]) => `
        <p class="ob-label">${year}</p>
        <div class="ob-chips">${list.map((m) => `<button type="button" class="ob-chip ${s.month === m.ym ? 'on' : ''}" data-month="${m.ym}" aria-pressed="${s.month === m.ym}">${esc(m.label)}</button>`).join('')}</div>`).join('')}</div>`;
  };

  // « Aéroport de départ » devient « Gare de départ » quand on choisit le train
  const fromField = () => s.transport === 'train' ? `
      <label class="ob-label">Gare de départ</label>
      <label class="ob-field ac"><span class="input-icon">${icon('train', 20)}<input id="obStation" autocomplete="off" maxlength="100" placeholder="Gare (ex. Paris Gare de Lyon)" value="${esc(s.station)}"></span></label>` : `
      <label class="ob-label">Aéroport de départ</label>
      <label class="ob-field ac"><span class="input-icon">${icon('plane', 20)}<input id="obFrom" autocomplete="off" placeholder="Ville ou code (ex. CDG)" value="${esc(s.fromLabel)}"></span></label>`;

  const dateModes = () => `
    <div class="ob-seg" role="tablist">
      <button type="button" role="tab" class="${s.dateMode === 'dates' ? 'on' : ''}" data-dmode="dates" aria-selected="${s.dateMode === 'dates'}">${icon('calendar', 16)} Dates</button>
      <button type="button" role="tab" class="${s.dateMode === 'month' ? 'on' : ''}" data-dmode="month" aria-selected="${s.dateMode === 'month'}">${icon('calendar', 16)} Mois</button>
      <button type="button" role="tab" class="${s.dateMode === 'days' ? 'on' : ''}" data-dmode="days" aria-selected="${s.dateMode === 'days'}">${icon('clock', 16)} Durée</button>
    </div>`;

  function stepHtml() {
    const k = STEPS[s.step];
    if (k === 'destination') return `
      <h1>Où voulez-vous partir ?</h1><p class="ob-sub">Une ville, une région ou un pays.</p>
      <label class="ob-field ac"><span class="input-icon">${icon('search', 20)}<input id="obDest" autocomplete="off" maxlength="100" placeholder="Ex. Lisbonne, Crète, Japon…" value="${esc(s.destination)}" enterkeyhint="next"></span></label>
      <p class="ob-hint ${s.destPlace ? 'ok' : ''}" id="obDestHint">${s.destPlace ? `${icon('check', 14)} Destination localisée` : 'Choisissez une suggestion, ou tapez simplement un nom.'}</p>
      <div class="ob-chips">${POPULAR.map((p) => `<button type="button" class="ob-chip ${s.destination === p ? 'on' : ''}" data-pop="${esc(p)}">${esc(p)}</button>`).join('')}</div>`;
    if (k === 'travelers') return `
      <h1>Combien de voyageurs ?</h1><p class="ob-sub">Vous compris.</p>
      ${stepper(s.travelers, 1, 20, s.travelers > 1 ? 'personnes' : 'personne')}
      <div class="ob-chips center">${[[1, 'Solo'], [2, 'En couple'], [4, 'En famille'], [6, 'Entre amis']].map(([n, l]) => `<button type="button" class="ob-chip ${s.travelers === n ? 'on' : ''}" data-trav="${n}">${l}</button>`).join('')}</div>`;
    if (k === 'dates') return `
      <h1>Quand partez-vous ?</h1><p class="ob-sub">Des dates précises, un mois, ou seulement une durée.</p>
      ${s.dateMode === 'dates' ? `
        <p class="ob-range ${valid() ? 'ok' : ''}" id="obDateHint">${icon('calendar', 16)}<span>${esc(dateHint())}</span></p>
        <div id="obCal"></div>
        <p class="tiny muted ob-cal-foot">Jusqu’à ${MAX_TRIP_DAYS} jours.</p>`
      : s.dateMode === 'month' ? `${daysBlock(false)}${monthsBlock()}<p class="ob-hint" id="obDateHint">${esc(dateHint())}</p>` : daysBlock()}`;
    if (k === 'budget') return `<h1>Combien voulez-vous dépenser sur place ?</h1><p class="ob-sub">Cela guide le choix des hôtels et des visites (prix indicatifs).</p>${choiceList(BUDGETS, s.budget, 'budget')}`;
    if (k === 'interests') return `
      <h1>Qu’est-ce qui vous fait envie ?</h1><p class="ob-sub">Choisissez autant d’envies que vous voulez (facultatif).</p>
      <div class="ob-chips big">${INTERESTS.map(([v, e, l]) => `<button type="button" class="ob-chip ${s.interests.includes(v) ? 'on' : ''}" data-int="${v}" aria-pressed="${s.interests.includes(v)}"><span aria-hidden="true">${e}</span> ${l}</button>`).join('')}</div>`;
    if (k === 'accommodation') return `<h1>Hôtel ou Airbnb ?</h1><p class="ob-sub">Préférence pour l’hébergement.</p>${choiceList(ACCOMMODATIONS, s.accommodation, 'accommodation')}`;
    return `
      <h1>Dernières précisions</h1><p class="ob-sub">Facultatif : tout est déjà prêt.</p>
      <label class="ob-label">Comment y aller ?</label>
      <div class="ob-chips" id="obTransport">${[['auto', '✨', 'Au mieux'], ['train', '🚆', 'En train'], ['avion', '✈️', 'En avion']].map(([v, e, l]) => `<button type="button" class="ob-chip ${s.transport === v ? 'on' : ''}" data-tr="${v}" aria-pressed="${s.transport === v}"><span aria-hidden="true">${e}</span> ${l}</button>`).join('')}</div>
      <div id="obFromBox">${fromField()}</div>
      <label class="ob-label" for="obWishes">Décris-moi en une phrase ce que tu aimerais</label>
      <textarea id="obWishes" class="ob-text" maxlength="500" rows="4" placeholder="Ex. pas trop de marche, un quartier calme, voir un match…">${esc(s.wishes)}</textarea>`;
  }

  function render() {
    clearInterval(lineTimer);
    if (mode === 'loading') return renderLoading();
    const last = s.step === STEPS.length - 1;
    const pct = Math.round(((s.step + 1) / STEPS.length) * 100);
    wrap.innerHTML = `
      <header class="ob-top">
        <button class="icon-btn" data-back aria-label="${s.step ? 'Question précédente' : 'Fermer'}">${icon(s.step ? 'chevronLeft' : 'x')}</button>
        <div class="ob-progress" role="progressbar" aria-valuemin="1" aria-valuemax="${STEPS.length}" aria-valuenow="${s.step + 1}"><i style="width:${pct}%"></i></div>
        <span class="ob-count">${s.step + 1}/${STEPS.length}</span>
      </header>
      ${s.notice ? `<p class="ob-notice">${icon('offline', 16)}<span>${esc(s.notice)}</span></p>` : ''}
      ${STEPS[s.step] === 'dates' ? `<div class="ob-seg-pin">${dateModes()}</div>` : ''}
      <main class="ob-body" data-step="${STEPS[s.step]}">${stepHtml()}</main>
      <footer class="ob-foot">
        <button class="btn ob-next ${last ? 'ai' : ''}" data-next ${valid() ? '' : 'disabled'}>${last ? `${icon('sparkles', 18)} Créer mon voyage` : 'Suivant'}</button>
      </footer>`;
    bind();
  }
  const refreshNext = () => { const b = wrap.querySelector('[data-next]'); if (b) b.disabled = !valid(); };
  const next = () => {
    if (!valid()) return;
    vibrate(8);
    if (s.step < STEPS.length - 1) { s.step++; render(); wrap.querySelector('.ob-body')?.scrollTo(0, 0); }
    else generate();
  };

  function bind() {
    wrap.querySelector('[data-back]').onclick = back;
    wrap.querySelector('[data-next]').onclick = next;
    const body = wrap.querySelector('.ob-body');
    const k = STEPS[s.step];
    if (k === 'destination') {
      const input = body.querySelector('#obDest'), hint = body.querySelector('#obDestHint');
      attachAutocomplete(input, {
        search: async (q, o) => { const { searchDestinations } = await import('./geocode.js'); return searchDestinations(q, o); }, delay: 500,
        onPick: (r) => {
          s.destPlace = r ? { label: r.label, lat: r.lat, lon: r.lon, types: r.types || [], ...(r.wikipedia || r.wikidata ? { wiki: { wikipedia: r.wikipedia, wikidata: r.wikidata } } : {}) } : null;
          if (r) s.destination = r.title || r.label.split(',')[0];
          hint.innerHTML = s.destPlace ? `${icon('check', 14)} Destination localisée` : 'Choisissez une suggestion, ou tapez simplement un nom.';
          hint.classList.toggle('ok', !!s.destPlace);
          refreshNext();
        },
      });
      input.addEventListener('input', () => { s.destination = input.value; body.querySelectorAll('[data-pop]').forEach((c) => c.classList.toggle('on', c.dataset.pop === input.value)); refreshNext(); });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && body.querySelector('.suggestions')?.hidden !== false) { e.preventDefault(); next(); } });
      body.querySelectorAll('[data-pop]').forEach((c) => { c.onclick = () => { s.destination = c.dataset.pop; s.destPlace = null; vibrate(8); render(); }; });
      if (matchMedia('(min-width: 760px)').matches) setTimeout(() => input.focus(), 250);
    }
    const stepBtns = (get, set, min, max) => {
      body.querySelector('[data-dec]')?.addEventListener('click', () => { set(Math.max(min, get() - 1)); vibrate(6); render(); });
      body.querySelector('[data-inc]')?.addEventListener('click', () => { set(Math.min(max, get() + 1)); vibrate(6); render(); });
    };
    if (k === 'travelers') {
      stepBtns(() => s.travelers, (v) => { s.travelers = v; }, 1, 20);
      body.querySelectorAll('[data-trav]').forEach((c) => { c.onclick = () => { s.travelers = +c.dataset.trav; vibrate(8); render(); }; });
    }
    if (k === 'dates') {
      wrap.querySelectorAll('[data-dmode]').forEach((b) => { b.onclick = () => { s.dateMode = b.dataset.dmode; render(); }; });
      if (s.dateMode === 'days' || s.dateMode === 'month') {
        stepBtns(() => s.days, (v) => { s.days = v; }, 1, MAX_TRIP_DAYS);
        body.querySelectorAll('[data-days]').forEach((c) => { c.onclick = () => { s.days = +c.dataset.days; vibrate(8); render(); }; });
        body.querySelectorAll('[data-month]').forEach((c) => { c.onclick = () => {
          s.month = c.dataset.month;
          body.querySelectorAll('[data-month]').forEach((b) => { const on = b.dataset.month === s.month; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
          const hint = body.querySelector('#obDateHint');
          if (hint) hint.textContent = dateHint();
          vibrate(8);
          refreshNext();
        }; });
      } else {
        const hint = body.querySelector('#obDateHint');
        const cal = rangeCalendar(body.querySelector('#obCal'), {
          start: s.start, end: s.end, min: todayIso(), maxDays: MAX_TRIP_DAYS,
          onChange: (a, b) => {
            s.start = a; s.end = b; vibrate(6);
            hint.querySelector('span').textContent = dateHint();
            hint.classList.toggle('ok', valid());
            refreshNext();
          },
        });
        // ouvre le calendrier sur le mois du départ choisi
        if (s.start && s.start.slice(0, 7) !== todayIso().slice(0, 7)) requestAnimationFrame(() => cal.reveal());
      }
    }
    const pickOne = (attr, key) => body.querySelectorAll(`[data-${attr}]`).forEach((b) => { b.onclick = () => { s[key] = b.dataset[attr]; vibrate(8); render(); setTimeout(next, 220); }; });
    if (k === 'budget') pickOne('budget', 'budget');
    if (k === 'accommodation') pickOne('accommodation', 'accommodation');
    if (k === 'interests') {
      body.querySelectorAll('[data-int]').forEach((c) => {
        c.onclick = () => {
          const v = c.dataset.int;
          s.interests = s.interests.includes(v) ? s.interests.filter((x) => x !== v) : [...s.interests, v];
          c.classList.toggle('on', s.interests.includes(v)); c.setAttribute('aria-pressed', s.interests.includes(v)); vibrate(6);
        };
      });
    }
    if (k === 'details') {
      const bindFrom = () => {
      const station = body.querySelector('#obStation');
      if (station) {
        attachAutocomplete(station, { search: async (q, o) => { const { searchStations } = await import('./geocode.js'); return searchStations(q, o); }, onPick: (r) => { s.station = r?.label || station.value.trim(); } });
        station.addEventListener('input', () => { s.station = station.value.trim(); });
        return;
      }
      const from = body.querySelector('#obFrom');
      attachAutocomplete(from, {
        search: async (q) => { const { searchAirports } = await import('./airports.js'); return searchAirports(q); },
        onPick: (r) => { if (r?.code) { s.from = r.code; s.fromLabel = `${r.city || r.title} (${r.code})`; } },
      });
      from.addEventListener('blur', () => setTimeout(() => {
        const m = from.value.trim().match(/\b([A-Za-z]{3})\b\)?$/);
        if (!from.value.trim()) { s.from = 'CDG'; s.fromLabel = 'Paris-Charles de Gaulle (CDG)'; from.value = s.fromLabel; }
        else if (from.value !== s.fromLabel && m) { s.from = m[1].toUpperCase(); s.fromLabel = from.value.trim(); }
        else if (from.value !== s.fromLabel) from.value = s.fromLabel; // saisie non reconnue : on garde le dernier aéroport valide
      }, 200));
      };
      bindFrom();
      body.querySelectorAll('[data-tr]').forEach((c) => (c.onclick = () => {
        const was = s.transport === 'train';
        s.transport = c.dataset.tr;
        body.querySelectorAll('[data-tr]').forEach((x) => { x.classList.toggle('on', x === c); x.setAttribute('aria-pressed', String(x === c)); }); vibrate(6);
        if (was !== (s.transport === 'train')) { body.querySelector('#obFromBox').innerHTML = fromField(); bindFrom(); }
      }));
      const wishes = body.querySelector('#obWishes');
      wishes.oninput = () => { s.wishes = wishes.value; };
    }
  }

  function renderLoading(progress = '') {
    mode = 'loading';
    let i = 0;
    wrap.innerHTML = `
      <div class="ob-loading" aria-live="polite">
        <div class="ob-takeoff"><div class="runway"></div><div class="plane-fly">${icon('plane', 28)}</div></div>
        <h1>Votre voyage se prépare</h1>
        <p class="ob-sub">${esc(s.destination)} · ${s.travelers} voyageur${s.travelers > 1 ? 's' : ''}</p>
        <p class="ob-line" id="obLine">${esc(progress || LOADING_LINES[0])}</p>
        <div class="ob-bar"><i></i></div>
        ${tripDays() > 10 ? '<p class="tiny muted ob-long">Les longs voyages peuvent prendre jusqu’à 2 minutes : l’IA prépare le programme par étapes.</p>' : ''}
      </div>`;
    if (!progress) lineTimer = setInterval(() => { const l = wrap.querySelector('#obLine'); if (l) l.textContent = LOADING_LINES[++i % LOADING_LINES.length]; }, 2200);
  }
  const setLine = (t) => { clearInterval(lineTimer); const l = wrap.querySelector('#obLine'); if (l) l.textContent = t; };

  function renderError(message, { retry = true } = {}) {
    mode = 'error';
    clearInterval(lineTimer);
    wrap.innerHTML = `
      <header class="ob-top"><button class="icon-btn" data-back aria-label="Retour au questionnaire">${icon('chevronLeft')}</button><div></div><button class="icon-btn" data-x aria-label="Fermer">${icon('x')}</button></header>
      <div class="ob-error">
        <span class="ob-err-ico">${icon(retry ? 'offline' : 'lock', 34)}</span>
        <h1>Création impossible pour l’instant</h1>
        <p>${esc(message)}</p>
        <div class="ob-err-actions">
          ${retry ? `<button class="btn" data-retry>${icon('sparkles', 18)} Réessayer</button>` : ''}
          <button class="btn ghost" data-manual>${icon('edit', 18)} Créer le voyage moi-même</button>
        </div>
        <p class="tiny muted">Vos réponses sont conservées : la destination et les dates seront déjà remplies.</p>
      </div>`;
    wrap.querySelector('[data-back]').onclick = back;
    wrap.querySelector('[data-x]').onclick = close;
    wrap.querySelector('[data-retry]')?.addEventListener('click', generate);
    wrap.querySelector('[data-manual]').onclick = () => {
      const r = range();
      close();
      hooks.manual?.({ name: `Voyage à ${s.destination.trim()}`, destination: s.destPlace, start: r.start, end: r.end, travelers: s.travelers });
    };
  }

  // Fin du chargement : « Votre voyage est prêt » + bouton « Décoller » (ou train / route) sur la même page.
  // Au toucher : l'avion décolle, traverse les nuages, et l'écran se fond dans la carte où le vol démarre tout seul.
  function renderReady(created, { mock = false } = {}) {
    mode = 'ready';
    clearInterval(lineTimer);
    const dep = departureLeg(created);
    const stops = routeStops(created);
    const veh = dep?.mode === 'train' ? 'train' : dep ? 'plane' : 'car';
    const label = { plane: 'Décoller', train: 'Partir en train', car: 'Prendre la route' }[veh];
    const lp = wrap.querySelector('.ob-loading');
    if (!lp) return;
    lp.classList.add('ob-ready');
    lp.querySelector('.plane-fly').innerHTML = icon(veh, 28);
    const stage = lp.querySelector('.ob-takeoff');
    if (stage && !stage.querySelector('.ob-burst')) {
      const burst = document.createElement('div');
      burst.className = 'ob-burst';
      burst.setAttribute('aria-hidden', 'true');
      burst.innerHTML = Array.from({ length: 8 }, () => '<i></i>').join('');
      stage.appendChild(burst);
    }
    lp.querySelector('h1').textContent = 'Votre voyage est prêt';
    lp.querySelector('.ob-line').textContent = [dep ? `${dep.from.name} → ${dep.to.name}` : '', `${stops.length} étape${stops.length > 1 ? 's' : ''} : ${stops.map((x) => x.city).join(', ')}`].filter(Boolean).join(' · ');
    lp.querySelector('.ob-long')?.remove();
    const act = document.createElement('div');
    act.className = 'ob-launch-actions';
    act.innerHTML = `<button class="ob-go" data-go>${icon(veh, 22)} ${label}</button><button class="ob-skip" data-skip>Voir mon voyage sans le parcours</button>`;
    lp.appendChild(act);
    // nuages de la transition (cachés jusqu'au décollage)
    const sky = document.createElement('div');
    sky.className = 'ob-sky';
    sky.setAttribute('aria-hidden', 'true');
    const cloudCount = (() => {
      try { return matchMedia('(pointer: coarse)').matches || matchMedia('(max-width: 760px)').matches ? 4 : 9; }
      catch { return 9; }
    })();
    sky.innerHTML = Array.from({ length: cloudCount }, (_, i) => `<span class="ob-cloud c${i}"></span>`).join('');
    // will-change des nuages seulement pendant le décollage (pas de calques réservés à l'état prêt)
    const clouds = [...sky.querySelectorAll('.ob-cloud')];
    clouds.forEach((c) => { c.style.willChange = 'auto'; c.addEventListener('animationend', () => { if (c.isConnected) c.style.willChange = 'auto'; }, { once: true }); });
    wrap.appendChild(sky);
    const go = act.querySelector('[data-go]');
    requestAnimationFrame(() => go.focus({ preventScroll: true }));
    act.querySelector('[data-skip]').onclick = () => {
      close();
      toast(mock ? 'Voyage de démonstration créé (mode test)' : 'Voyage créé : vérifiez les horaires avant de réserver', { duration: 4500 });
    };
    go.onclick = () => {
      if (mode !== 'ready') return;
      mode = 'launch';
      vibrate(20);
      const quick = (() => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } })();
      clouds.forEach((c) => { c.style.willChange = ''; });
      wrap.classList.add('ob-launching', `ob-launch-${veh}`);
      // la carte s'ouvre SOUS la page (qui passe au-dessus le temps de la transition), l'avion part ensuite tout seul
      wrap.style.zIndex = '9700';
      // la carte démarre pendant que l'écran se dissout, pour enchaîner le décollage de cette page et celui de la carte
      setTimeout(() => hooks.journey(created, { style: s.budget || 'moyen', mock, startDelay: quick ? 200 : 800 }), quick ? 0 : 650);
      setTimeout(() => {
        wrap.classList.add('ob-dissolve');
        setTimeout(() => { document.removeEventListener('keydown', onKey); document.body.classList.remove('ob-open'); wrap.remove(); }, quick ? 50 : 700);
      }, quick ? 100 : 1500);
    };
  }

  let starting = false;
  async function generate() {
    // un double appui sur « Créer mon voyage » ne doit lancer qu'une seule génération
    if (starting || mode === 'loading') return;
    starting = true;
    let st;
    try { st = await hooks.status?.(); } finally { starting = false; }
    if (st && !st.ok) return renderError(st.message || OFFLINE_MSG, { retry: st.retry !== false });
    renderLoading();
    ctrl = new AbortController();
    // le serveur relance l'IA une 2e fois si la 1re tentative échoue (jusqu'à ~4 min) : on rassure après ~100 s
    clearTimeout(slowTimer);
    slowTimer = setTimeout(() => { if (mode === 'loading') setLine('Encore un instant…'); }, 100000);
    const r = range();
    const body = {
      destination: s.destination.trim(), travelers: s.travelers, start: r.start, end: r.end,
      from: s.from, fromLabel: s.fromLabel, budget: s.budget, interests: s.interests, accommodation: s.accommodation, transport: s.transport, ...(s.transport === 'train' && s.station.trim() ? { fromStation: s.station.trim() } : {}), wishes: s.wishes.trim(),
      ...(profileForAI(prof) ? { profile: profileForAI(prof) } : {}),
      ...(s.destPlace ? { destLat: s.destPlace.lat, destLon: s.destPlace.lon, destTypes: s.destPlace.types } : {}),
    };
    let res, data = null;
    try {
      // pas de délai côté client : seul « Fermer » (ctrl) interrompt l'attente
      res = await fetch('./api/ai/plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal, cache: 'no-store' });
      try { data = await res.json(); } catch { data = null; }
    } catch (e) {
      clearTimeout(slowTimer);
      if (e?.name === 'AbortError') return;
      return renderError(navigator.onLine === false ? OFFLINE_MSG : UNREACHABLE_MSG);
    }
    clearTimeout(slowTimer);
    if (!res.ok || !data?.plan) {
      if (data?.code === 'ai_trip_limit') return renderError(typeof data.error === 'string' ? data.error.slice(0, 240) : 'Limite de voyages générés par IA atteinte.', { retry: false });
      if (res.status === 503 || data?.code === 'ai_disabled' || res.status === 404 || !data) return renderError(AI_DISABLED_MSG, { retry: false });
      if (res.status === 401 || res.status === 403) return renderError(OFFLINE_MSG);
      return renderError(typeof data?.error === 'string' ? data.error.slice(0, 200) : 'Une erreur est survenue. Réessayez dans un instant.');
    }
    const aiTicket = typeof data.aiTicket === 'string' ? data.aiTicket : '';
    hooks.usage?.(data.usage);
    let kept = false;
    const release = () => {
      if (!aiTicket || kept) return;
      fetch('./api/ai/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aiTicket }), keepalive: true }).catch(() => {});
    };
    try {
      const plan = data.plan;
      // aéroports : base hors-ligne de l'app (code IATA → lieu avec coordonnées et fuseau)
      const codes = [...new Set((plan.flights || []).flatMap((f) => [f.from, f.to]))];
      const airports = {};
      if (codes.length) {
        const { searchAirports } = await import('./airports.js');
        for (const c of codes) { const [a] = await searchAirports(c, 1); if (a?.code === c) airports[c] = { label: a.label, lat: a.lat, lon: a.lon, code: a.code, ...(a.tz ? { tz: a.tz } : {}) }; }
      }
      const trip = planToTrip(plan, { airport: (c) => airports[c] || null, destination: data.mock ? null : s.destPlace });
      if (!trip.destination && s.destination) {
        try { const [d] = await geocodePlace(s.destination, { signal: ctrl.signal }); if (d) trip.destination = { label: d.label, lat: d.lat, lon: d.lon }; } catch { /* */ }
      }
      await geocodeMissing(trip, geocodePlace, { signal: ctrl.signal, max: 20, budgetMs: 35000, maxKm: plan.geoMaxKm, onProgress: (d, n) => n && setLine(`Placement des lieux sur la carte (${Math.min(d + 1, n)}/${n})…`) });
      if (ctrl.signal.aborted) { release(); return; }
      if (aiTicket) trip.aiTicket = aiTicket;
      const created = await hooks.create(trip, plan, { mock: !!data.mock });
      if (!created) { release(); close(); return; }
      kept = true;
      // parcours animé : le bouton « Décoller » apparaît sur la page de chargement elle-même
      if (hooks.journey && routeStops(created).length) return renderReady(created, { mock: !!data.mock });
      close();
      toast(data.mock ? 'Voyage de démonstration créé (mode test)' : 'Voyage créé : vérifiez les horaires avant de réserver', { duration: 4500 });
    } catch (e) {
      release();
      if (e?.name === 'AbortError') return;
      console.error(e);
      renderError('Le programme reçu n’a pas pu être ajouté. Réessayez.');
    }
  }

  render();
  // indique dès la première question si la génération ne sera pas possible (sans bloquer le questionnaire)
  Promise.resolve(hooks.status?.()).then((st) => {
    if (!st || st.ok || mode !== 'steps') return;
    const n = document.createElement('p');
    n.className = 'ob-notice';
    n.innerHTML = `${icon('offline', 16)}<span></span>`;
    n.querySelector('span').textContent = st.message || OFFLINE_MSG;
    wrap.querySelector('.ob-top')?.after(n);
    s.notice = st.message;
  }).catch(() => {});
  return { close };
}
