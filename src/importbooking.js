// « Importer une réservation » : l'utilisateur colle l'e-mail de confirmation (ou choisit un PDF / une capture),
// le serveur en extrait les réservations (/api/import-booking), puis un écran de vérification modifiable
// permet de les ajouter au voyage (hôtel sur ses nuits, vol / train le jour du départ).
import { icon } from './icons.js';
import { esc, openSheet, toast } from './ui.js';
import { BOOKING_TYPE_LABELS, bookingWarnings, bookingDays } from './bookingconvert.js';
import { dateFieldHtml, bindDateField } from './datepicker.js';

export const IMPORT_MAX_FILE = 6 * 1024 * 1024;
const ACCEPT = 'application/pdf,image/png,image/jpeg,image/webp,image/heic,image/heif';
const TYPES = Object.keys(BOOKING_TYPE_LABELS);
const addDay = (d) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
const fmtDay = (d) => (d ? new Date(d + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' }) : '');

/** Fichier → { name, type, data (base64) } ; grosses images réduites (2000 px, JPEG) pour l'envoi. */
export async function readImportFile(file) {
  let blob = file, type = (file.type || '').toLowerCase();
  if (!type && /\.pdf$/i.test(file.name || '')) type = 'application/pdf';
  if (!ACCEPT.split(',').includes(type)) throw new Error('Format non pris en charge : PDF, PNG, JPEG, WebP ou HEIC uniquement.');
  if (/^image\/(png|jpeg|webp)$/.test(type) && file.size > 1.5 * 1024 * 1024 && typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const out = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
      if (out && out.size < file.size) { blob = out; type = 'image/jpeg'; }
    } catch { /* image gardée telle quelle */ }
  }
  if (blob.size > IMPORT_MAX_FILE) throw new Error('Fichier trop volumineux (6 Mo au maximum).');
  const data = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).replace(/^data:[^,]*,/, ''));
    fr.onerror = () => reject(new Error('Lecture du fichier impossible.'));
    fr.readAsDataURL(blob);
  });
  return { name: (file.name || 'document').slice(0, 80), type, data, size: blob.size };
}

const fieldsFor = (b) => {
  const t = b.type;
  const L = {
    'hôtel': ['Arrivée', 'Départ'], vol: ['Départ', 'Arrivée'], train: ['Départ', 'Arrivée'], location: ['Prise du véhicule', 'Restitution'],
  }[t] || ['Date', 'Fin'];
  const transport = t === 'vol' || t === 'train' || t === 'location';
  const [sd, st] = [b.start.slice(0, 10), b.start.slice(11, 16)], [ed, et] = [b.end.slice(0, 10), b.end.slice(11, 16)];
  const fromL = t === 'vol' ? 'Aéroport de départ' : t === 'train' ? 'Gare de départ' : 'Lieu de prise';
  const toL = t === 'vol' ? 'Aéroport d’arrivée' : t === 'train' ? 'Gare d’arrivée' : 'Lieu de restitution';
  return `
    <label><span>Type</span><select name="type">${TYPES.map((k) => `<option value="${k}"${k === t ? ' selected' : ''}>${esc(BOOKING_TYPE_LABELS[k])}</option>`).join('')}</select></label>
    <label><span>${t === 'hôtel' ? 'Nom de l’hébergement' : t === 'vol' ? 'Intitulé' : 'Nom'}</span><input name="title" maxlength="120" value="${esc(b.title)}"></label>
    ${t === 'vol' || t === 'train' ? `<label><span>N° de ${t === 'vol' ? 'vol' : 'train'} <small>(facultatif)</small></span><input name="number" maxlength="16" autocapitalize="characters" value="${esc(b.number)}"></label>` : ''}
    ${transport ? `
    <div class="row"><label><span>${fromL}</span><input name="from" maxlength="120" value="${esc(b.from)}"></label>${t === 'vol' ? `<label class="ib-code"><span>Code</span><input name="from_code" maxlength="3" autocapitalize="characters" value="${esc(b.from_code)}"></label>` : ''}</div>
    <div class="row"><label><span>${toL}</span><input name="to" maxlength="120" value="${esc(b.to)}"></label>${t === 'vol' ? `<label class="ib-code"><span>Code</span><input name="to_code" maxlength="3" autocapitalize="characters" value="${esc(b.to_code)}"></label>` : ''}</div>`
    : `<label><span>Adresse</span><input name="address" maxlength="200" value="${esc(b.address)}"></label>`}
    <div class="row timed"><label><span>${L[0]}</span>${dateFieldHtml('startDate', sd)}</label><label><span>Heure <small>(facultatif)</small></span><input type="time" name="startTime" value="${esc(st)}"></label></div>
    <div class="row timed"><label><span>${L[1]}${t === 'hôtel' ? '' : ' <small>(facultatif)</small>'}</span>${dateFieldHtml('endDate', ed)}</label><label><span>Heure <small>(facultatif)</small></span><input type="time" name="endTime" value="${esc(et)}"></label></div>
    <div class="row"><label><span>N° de confirmation</span><input name="confirmation" maxlength="40" value="${esc(b.confirmation)}"></label><label><span>Réservé via</span><input name="provider" maxlength="80" value="${esc(b.provider)}"></label></div>
    <div class="row"><label><span>Prix total</span><input name="price" inputmode="decimal" value="${b.price == null ? '' : esc(b.price.toFixed(2).replace('.', ','))}"></label><label class="ib-code"><span>Devise</span><input name="currency" maxlength="3" autocapitalize="characters" placeholder="EUR" value="${esc(b.currency)}"></label></div>
    <label><span>Notes</span><textarea name="notes" rows="2" maxlength="400">${esc(b.notes)}</textarea></label>`;
};

function summary(b) {
  const days = bookingDays(b);
  if (!days.length) return '';
  if (b.type === 'hôtel') {
    const n = days.length;
    return `${n} nuit${n > 1 ? 's' : ''} · du ${fmtDay(days[0])} au ${fmtDay(b.end.slice(0, 10) > days[0] ? b.end.slice(0, 10) : days[n - 1])}`;
  }
  return `Le ${fmtDay(days[0])}${b.start.slice(11, 16) ? ` à ${b.start.slice(11, 16).replace(':', ' h ')}` : ''}`;
}

/**
 * opts.trip : voyage courant ; opts.onAdd(bookings) → Promise<nombre ajouté> ; opts.onManual() : formulaire classique ;
 * opts.shared : { text, html, file } reçu par « Partager » (analyse lancée tout de suite).
 */
export function openImportBooking({ trip, onAdd, onManual, shared = null }) {
  let html = shared?.html || '';
  let file = shared?.file || null;
  let bookings = [];
  let ctrl = null;
  const { el, close } = openSheet('Importer une réservation', '<div class="ib" id="ib"></div>', { onClose: () => ctrl?.abort() });
  const root = el.querySelector('#ib');

  const renderInput = (err = '') => {
    root.innerHTML = `
      <form class="form ib-input" novalidate>
        <p class="ib-intro">${icon('mail', 20)}<span>Collez l’e-mail de confirmation (hôtel, vol, train, location…) ou choisissez son PDF ou une capture d’écran.</span></p>
        <label><span>Texte de l’e-mail</span><textarea name="text" rows="9" maxlength="60000" placeholder="Collez ici le texte de l’e-mail de confirmation…">${esc(shared?.text || '')}</textarea></label>
        <div class="ib-file">
          <input type="file" name="file" accept="${ACCEPT}" hidden>
          <button type="button" class="btn ghost small" data-pick>${icon('paperclip', 17)} ${file ? 'Changer de fichier' : 'Choisir un PDF ou une image'}</button>
          ${file ? `<span class="ib-chip">${icon(file.type === 'application/pdf' ? 'file' : 'image', 16)} <span>${esc(file.name)}</span><button type="button" class="icon-btn small" data-unfile aria-label="Retirer le fichier">${icon('x', 16)}</button></span>` : ''}
        </div>
        <p class="tiny muted">Sur Android, vous pouvez aussi utiliser « Partager » → Voyage depuis votre messagerie. Le message est seulement lu pour en extraire la réservation ; il n’est pas conservé.</p>
        <p class="error" id="ibErr"${err ? '' : ' hidden'}>${esc(err)}</p>
        <div class="form-actions"><button class="btn" type="submit" data-go>${icon('sparkles', 18)} Analyser</button></div>
      </form>`;
    const f = root.querySelector('form');
    f.text.addEventListener('paste', (e) => {
      const h = e.clipboardData?.getData('text/html') || '';
      if (h && h.length <= 600000) html = h;
    });
    f.text.addEventListener('input', () => { if (!f.text.value.trim()) html = ''; });
    root.querySelector('[data-pick]').onclick = () => f.file.click();
    root.querySelector('[data-unfile]')?.addEventListener('click', () => { file = null; shared = { ...(shared || {}), text: f.text.value }; renderInput(); });
    f.file.onchange = async () => {
      const picked = f.file.files?.[0];
      if (!picked) return;
      shared = { ...(shared || {}), text: f.text.value };
      try { file = await readImportFile(picked); renderInput(); } catch (e) { renderInput(e.message); }
    };
    f.onsubmit = (e) => { e.preventDefault(); analyze(f.text.value.trim()); };
  };

  const analyze = async (text) => {
    if (!text && !file && !html) return renderInput('Collez le texte de l’e-mail, ou choisissez un PDF ou une capture d’écran.');
    const go = root.querySelector('[data-go]');
    if (go) { go.disabled = true; go.innerHTML = `<span class="spin"></span> Lecture en cours…`; }
    const slow = setTimeout(() => { if (go?.isConnected) go.innerHTML = '<span class="spin"></span> Encore un instant…'; }, 25000);
    ctrl = new AbortController();
    let res, data = null;
    try {
      res = await fetch('./api/import-booking', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal, cache: 'no-store',
        body: JSON.stringify({ text, ...(html ? { html } : {}), ...(file ? { file: { name: file.name, type: file.type, data: file.data } } : {}), trip: { start: trip.start || '', end: trip.end || '', destination: trip.destination?.label || '' } }),
      });
      data = await res.json().catch(() => null);
    } catch (e) {
      clearTimeout(slow);
      if (e?.name === 'AbortError') return;
      shared = { ...(shared || {}), text };
      return renderInput(navigator.onLine === false ? 'Hors-ligne : l’import a besoin d’une connexion.' : 'Serveur injoignable. Réessayez dans un instant.');
    }
    clearTimeout(slow);
    if (!root.isConnected) return;
    shared = { ...(shared || {}), text };
    if (!res.ok) {
      const msg = res.status === 503 ? 'L’import automatique n’est pas activé sur ce serveur. Vous pouvez ajouter la réservation à la main.'
        : res.status === 401 ? 'Session expirée : reconnectez-vous.' : (typeof data?.error === 'string' ? data.error.slice(0, 200) : 'La lecture a échoué. Réessayez dans un instant.');
      return renderInput(msg);
    }
    bookings = Array.isArray(data?.bookings) ? data.bookings : [];
    if (!bookings.length) return renderNothing();
    renderReview(data.source);
  };

  const renderNothing = () => {
    root.innerHTML = `
      <div class="ib-empty">
        <span class="ib-empty-ico">${icon('search', 30)}</span>
        <h3>Aucune réservation trouvée</h3>
        <p>Ce message ne semble pas contenir de confirmation de réservation lisible. Vérifiez que vous avez collé tout l’e-mail, ou essayez avec le PDF ou une capture d’écran.</p>
        <div class="form-actions"><button class="btn ghost" data-retry>${icon('chevronLeft', 18)} Réessayer</button><button class="btn" data-manual>${icon('edit', 18)} Ajouter à la main</button></div>
      </div>`;
    root.querySelector('[data-retry]').onclick = () => renderInput();
    root.querySelector('[data-manual]').onclick = () => { close(); onManual?.(); };
  };

  const readCard = (card, b) => {
    const v = (n) => card.querySelector(`[name="${n}"]`)?.value.trim() ?? null;
    const dt = (d, t) => (d ? (t ? `${d}T${t}` : d) : '');
    const price = v('price');
    const n = price === null || price === '' ? null : +price.replace(/\s/g, '').replace(',', '.');
    return {
      ...b, type: v('type') || b.type, title: v('title') ?? b.title, number: (v('number') ?? b.number).toUpperCase(),
      from: v('from') ?? b.from, from_code: (v('from_code') ?? b.from_code).toUpperCase(), to: v('to') ?? b.to, to_code: (v('to_code') ?? b.to_code).toUpperCase(),
      address: v('address') ?? b.address, start: dt(v('startDate'), v('startTime')), end: dt(v('endDate'), v('endTime')),
      confirmation: v('confirmation') ?? b.confirmation, provider: v('provider') ?? b.provider,
      price: Number.isFinite(n) && n >= 0 ? n : null, currency: (v('currency') ?? b.currency).toUpperCase(), notes: v('notes') ?? b.notes,
    };
  };

  const cardHtml = (b, i) => `
    <form class="ib-card form t-${esc(b.type)}" data-i="${i}" novalidate>
      <header><label class="ib-take"><input type="checkbox" data-take checked><span class="ib-badge">${icon({ vol: 'plane', 'hôtel': 'bed', train: 'train', location: 'car', 'activité': 'ticket' }[b.type] || 'note', 16)} ${esc(BOOKING_TYPE_LABELS[b.type] || 'Autre')}</span></label><span class="ib-when">${esc(summary(b))}</span></header>
      <div class="ib-fields">${fieldsFor(b)}</div>
      <p class="hint warn ib-warn">${esc(bookingWarnings(b, trip).join(' '))}</p>
    </form>`;
  // calendriers de l'app (pas de sélecteur natif) : hôtel = période arrivée → départ, sinon deux dates simples
  const mark = trip.start && trip.end ? { start: trip.start, end: trip.end } : undefined;
  const bindCard = (card) => {
    const hotel = card.classList.contains('t-hôtel');
    card.onsubmit = (e) => e.preventDefault();
    const range = () => ({ title: 'Dates de l’hébergement', mode: 'range', pair: ['startDate', 'endDate'], allowSame: false, nights: true, endDefault: (d) => addDay(d), ...(mark ? { mark } : {}) });
    bindDateField(card, 'startDate', { label: () => (hotel ? 'Arrivée' : 'Date'), open: () => (hotel ? range() : { title: 'Date', mode: 'single', ...(mark ? { mark } : {}) }) });
    bindDateField(card, 'endDate', { label: () => (hotel ? 'Départ' : 'Fin'), open: () => (hotel ? range() : { title: 'Date de fin', mode: 'single', ...(mark ? { mark } : {}) }) });
  };

  const renderReview = (source) => {
    const n = bookings.length;
    const src = source === 'jsonld' || source === 'microdata' ? 'Lu dans les informations de réservation de l’e-mail.'
      : source === 'mock' ? 'Mode démo : extraction simulée, vérifiez les informations.' : 'Lu par l’IA : vérifiez les informations avant d’ajouter.';
    root.innerHTML = `
      <div class="form ib-review">
        <p class="ib-found">${icon('check', 18)} <strong>${n} réservation${n > 1 ? 's' : ''} trouvée${n > 1 ? 's' : ''}</strong></p>
        <p class="tiny muted ib-src">${esc(src)}</p>
        <div class="ib-list">${bookings.map(cardHtml).join('')}</div>
        <p class="error" id="ibErr" hidden></p>
        <div class="form-actions"><button type="button" class="btn ghost" data-restart>Recommencer</button><button class="btn" type="button" data-add>${icon('plus', 18)} Ajouter au voyage</button></div>
      </div>`;
    const f = root.querySelector('.ib-review');
    f.querySelectorAll('.ib-card').forEach(bindCard);
    const refresh = (card) => {
      const i = +card.dataset.i;
      bookings[i] = readCard(card, bookings[i]);
      card.querySelector('.ib-when').textContent = summary(bookings[i]);
      card.querySelector('.ib-warn').textContent = bookingWarnings(bookings[i], trip).join(' ');
    };
    f.addEventListener('change', (e) => {
      const card = e.target.closest('.ib-card');
      if (!card) return;
      if (e.target.name === 'type') {
        const i = +card.dataset.i;
        bookings[i] = readCard(card, bookings[i]);
        const tmp = document.createElement('div');
        tmp.innerHTML = cardHtml(bookings[i], i);
        const fresh = tmp.firstElementChild;
        card.replaceWith(fresh);
        bindCard(fresh);
        return;
      }
      if (e.target.matches('[data-take]')) { card.classList.toggle('off', !e.target.checked); return; }
      refresh(card);
    });
    f.addEventListener('input', (e) => { if (e.target.matches('input[name$="Time"]')) refresh(e.target.closest('.ib-card')); });
    root.querySelector('[data-restart]').onclick = () => renderInput();
    f.querySelector('[data-add]').onclick = async () => {
      const err = root.querySelector('#ibErr');
      const chosen = [...f.querySelectorAll('.ib-card')].map((c) => ({ c, b: readCard(c, bookings[+c.dataset.i]) })).filter(({ c }) => c.querySelector('[data-take]').checked).map(({ b }) => b);
      if (!chosen.length) { err.textContent = 'Cochez au moins une réservation.'; err.hidden = false; return; }
      const noDate = chosen.find((b) => !b.start);
      if (noDate) { err.textContent = `Indiquez la date de « ${noDate.title || BOOKING_TYPE_LABELS[noDate.type]} ».`; err.hidden = false; return; }
      const add = f.querySelector('[data-add]');
      add.disabled = true; add.innerHTML = '<span class="spin"></span> Ajout…';
      try {
        const count = await onAdd(chosen);
        close();
        if (count) toast(count > 1 ? `${count} réservations ajoutées au voyage` : 'Réservation ajoutée au voyage');
      } catch (ex) {
        add.disabled = false; add.innerHTML = `${icon('plus', 18)} Ajouter au voyage`;
        err.textContent = ex?.message || 'Ajout impossible.'; err.hidden = false;
      }
    };
  };

  renderInput();
  if (shared && (shared.text || shared.file || shared.html)) analyze((shared.text || '').trim());
  return { close };
}
