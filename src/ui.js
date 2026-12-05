// Petits composants d'interface : échappement, toast, bottom sheet, confirmation
import { icon } from './icons.js';
import { haptic } from './native.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : u ? 'https://' + u : '');
export const isDesktop = () => matchMedia('(min-width: 760px)').matches;
export const vibrate = (ms = 10) => haptic(ms); // Haptics natif dans l'app, navigator.vibrate sur le web

export function toast(msg, { action, duration = 3200, type = '' } = {}) {
  const t = document.getElementById('toast');
  t.className = type;
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(action.label)}</button>` : ''}`;
  if (action) t.querySelector('button').onclick = () => { t.classList.remove('show'); action.fn(); };
  requestAnimationFrame(() => t.classList.add('show'));
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), action ? 5500 : duration);
}

let openCount = 0;
export function openSheet(title, bodyHtml, { onClose, wide = false } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-backdrop';
  wrap.innerHTML = `<div class="sheet ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="sheet-handle"></div>
    <div class="sheet-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="Fermer">${icon('x')}</button></div>
    <div class="sheet-body">${bodyHtml}</div></div>`;
  document.body.appendChild(wrap);
  openCount++;
  document.body.classList.add('sheet-open');
  requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('open')));
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    wrap.classList.remove('open');
    document.removeEventListener('keydown', onKey);
    if (--openCount === 0) document.body.classList.remove('sheet-open');
    setTimeout(() => wrap.remove(), 260);
    onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape' && wrap === document.querySelector('.sheet-backdrop:last-of-type')) close(); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('mousedown', (e) => { wrap._down = e.target; });
  wrap.addEventListener('click', (e) => {
    if ((e.target === wrap && wrap._down === wrap) || e.target.closest('[data-close]')) close();
  });
  // glisser vers le bas pour fermer (mobile)
  const sheet = wrap.querySelector('.sheet');
  const handle = wrap.querySelector('.sheet-handle');
  let y0 = null;
  const start = (e) => { if (sheet.scrollTop <= 0) y0 = e.touches[0].clientY; };
  handle.addEventListener('touchstart', start, { passive: true });
  wrap.querySelector('.sheet-head').addEventListener('touchstart', start, { passive: true });
  sheet.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    const dy = Math.max(0, e.touches[0].clientY - y0);
    sheet.style.transform = `translateY(${dy}px)`;
    sheet.style.transition = 'none';
  }, { passive: true });
  sheet.addEventListener('touchend', (e) => {
    if (y0 == null) return;
    const dy = e.changedTouches[0].clientY - y0;
    sheet.style.transition = ''; sheet.style.transform = '';
    y0 = null;
    if (dy > 110) close();
  });
  return { el: wrap, close };
}

export function confirmDialog({ title, text, ok = 'Confirmer', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const { el, close } = openSheet(title, `
      <p class="confirm-text">${esc(text)}</p>
      <div class="form-actions">
        <button class="btn ghost" data-close>Annuler</button>
        <button class="btn ${danger ? 'danger' : ''}" data-ok>${esc(ok)}</button>
      </div>`, { onClose: () => resolve(result) });
    el.querySelector('[data-ok]').onclick = () => { result = true; close(); };
  });
}
