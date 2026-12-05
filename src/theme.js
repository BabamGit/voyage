// Thème de l'application : clair par défaut. « Automatique » (suit le téléphone) et « Sombre » restent
// des choix explicites de l'utilisateur (Profil › Paramètres › Apparence), mémorisés dans voyage.theme.
export const THEMES = ['auto', 'light', 'dark'];
export const DEFAULT_THEME = 'light';
export const THEME_KEY = 'voyage.theme';

/** Préférence mémorisée si elle est valide ; sinon clair (nouvelle installation, aucune préférence). */
export function readTheme(storage) {
  try {
    const v = (storage || globalThis.localStorage).getItem(THEME_KEY);
    return THEMES.includes(v) ? v : DEFAULT_THEME;
  } catch { return DEFAULT_THEME; }
}

/** Le thème sombre est-il actif ? `prefersDark` : réglage du téléphone, utile seulement pour « auto ». */
export const isDarkTheme = (theme, prefersDark) => theme === 'dark' || (theme === 'auto' && !!prefersDark);
