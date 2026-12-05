// Sélecteur de langue au lancement + 10 langues les plus parlées.
// La langue est stockée dans localStorage (voyage.lang). L'interface de l'app
// reste en français : seul ce sélecteur (et le libellé dans les Paramètres) est bilingue.
// t() est un placeholder pour une vraie traduction plus tard.

const LANG_KEY = 'voyage.lang';
const RTL = new Set(['ar', 'ur']);

export const LANGUAGES = [
  { code: 'en', name: 'English', native: 'English' },
  { code: 'zh', name: 'Mandarin', native: '中文' },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी' },
  { code: 'es', name: 'Spanish', native: 'Español' },
  { code: 'ar', name: 'Arabic', native: 'العربية' },
  { code: 'fr', name: 'French', native: 'Français' },
  { code: 'bn', name: 'Bengali', native: 'বাংলা' },
  { code: 'pt', name: 'Portuguese', native: 'Português' },
  { code: 'id', name: 'Indonesian', native: 'Bahasa Indonesia' },
  { code: 'ur', name: 'Urdu', native: 'اردو' },
];

export function hasStoredLang() {
  try {
    const stored = localStorage.getItem(LANG_KEY);
    return !!(stored && LANGUAGES.some((l) => l.code === stored));
  } catch { return false; }
}

export function getLang() {
  try {
    const stored = localStorage.getItem(LANG_KEY);
    if (stored && LANGUAGES.some((l) => l.code === stored)) return stored;
  } catch { /* */ }
  const nav = (typeof navigator !== 'undefined' ? (navigator.language || 'fr') : 'fr').slice(0, 2).toLowerCase();
  return LANGUAGES.some((l) => l.code === nav) ? nav : 'fr';
}

export function languageLabel(code = getLang()) {
  return LANGUAGES.find((l) => l.code === code)?.native || code;
}

export function applyLang(code) {
  if (typeof document === 'undefined') return;
  const lang = LANGUAGES.some((l) => l.code === code) ? code : getLang();
  document.documentElement.lang = lang;
  document.documentElement.dir = RTL.has(lang) ? 'rtl' : 'ltr';
}

export function setLang(code) {
  if (!LANGUAGES.some((l) => l.code === code)) return;
  localStorage.setItem(LANG_KEY, code);
  applyLang(code);
}

/** Au démarrage : applique la langue déjà choisie, sans en inventer une. */
export function initLang() {
  if (hasStoredLang()) applyLang(getLang());
}

/**
 * Affiche le sélecteur plein écran au premier lancement (aucune langue stockée).
 * { force: true } : l'ouvre même si une langue est déjà choisie (Paramètres).
 */
export function showLanguageSelector(onChosen, opts = {}) {
  const force = !!(opts && opts.force);
  if (!force && hasStoredLang()) {
    applyLang(getLang());
    onChosen?.(getLang());
    return;
  }

  const current = hasStoredLang() ? getLang() : '';
  const wrap = document.createElement('div');
  wrap.className = 'ob ob-lang';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-label', 'Choose your language');
  wrap.innerHTML = `
    <div class="ob-welcome-in">
      <div class="ob-hero">
        <h1>Choose your language</h1>
        <p class="ob-sub">Choisissez votre langue</p>
      </div>
      <div class="lang-grid">
        ${LANGUAGES.map((l) => `
          <button type="button" class="lang-btn ${l.code === current ? 'on' : ''}" data-lang="${l.code}" ${l.code === current ? 'aria-current="true"' : ''}>
            <strong>${l.native}</strong>
            <small>${l.name}</small>
          </button>`).join('')}
      </div>
    </div>`;

  document.body.appendChild(wrap);
  document.body.classList.add('ob-open');
  requestAnimationFrame(() => wrap.classList.add('open'));

  wrap.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-lang]');
    if (!btn) return;
    const code = btn.dataset.lang;
    setLang(code);
    wrap.classList.remove('open');
    document.body.classList.remove('ob-open');
    setTimeout(() => wrap.remove(), 250);
    onChosen?.(code);
  });
}

/** Placeholder de traduction (l'app n'est pas encore traduite). */
export function t(key) {
  return key;
}
