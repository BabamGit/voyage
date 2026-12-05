// Couche « app native » (Capacitor). Sur le web (navigateur / PWA), ce module ne change RIEN :
// API_BASE est vide → les appels restent relatifs (./api/...) et l'authentification reste par cookie.
//
// Dans l'app native, la page est servie localement (capacitor://localhost sur iOS, https://localhost sur Android).
// Les appels /api partent donc vers un serveur absolu (VITE_API_BASE au build) avec un jeton
// « Authorization: Bearer » (les cookies tiers sont bloqués par WKWebView / ITP).
import { Capacitor } from '@capacitor/core';
import { showLegalReader } from './legal.js';
import { loginShellHtml } from './login-ui.js';
import { readTheme, isDarkTheme } from './theme.js';

export const isNative = Capacitor.isNativePlatform();
export const platform = Capacitor.getPlatform(); // 'web' | 'ios' | 'android'

const RAW_BASE = (import.meta.env.VITE_API_BASE || '').trim().replace(/\/+$/, '');
/** URL absolue du serveur ('' = même origine, comportement web actuel). */
export const API_BASE = RAW_BASE;
const TOKEN_KEY = 'voyage.token';
export const getToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } };
export const setToken = (t) => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* */ } };

/** Réécrit './api/x' ou '/api/x' vers API_BASE + '/api/x'. Laisse les autres URL intactes. */
export function apiUrl(u) {
  if (!API_BASE || typeof u !== 'string') return u;
  const m = u.match(/^\.?\/(api\/.*)$/);
  return m ? `${API_BASE}/${m[1]}` : u;
}
const isApi = (u) => !!API_BASE && typeof u === 'string' && u.startsWith(API_BASE + '/api/');

if (API_BASE) {
  // fetch : réécriture d'URL + jeton
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    let url = typeof input === 'string' ? input : input instanceof URL ? input.href : null;
    if (url === null) return nativeFetch(input, init); // objet Request : inchangé
    url = apiUrl(url);
    if (!isApi(url)) return nativeFetch(url, init);
    const headers = new Headers(init.headers || {});
    const tok = getToken();
    if (tok && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${tok}`);
    headers.set('X-Voyage-Client', isNative ? `native-${platform}` : 'web-remote');
    return nativeFetch(url, { ...init, headers, credentials: 'omit' }).then((r) => {
      if (r.status === 401 && !/\/api\/auth\//.test(url)) window.dispatchEvent(new CustomEvent('voyage:unauthorized'));
      return r;
    });
  };
  // EventSource (temps réel SSE) : pas d'en-têtes possibles → jeton en paramètre (accepté uniquement sur */events)
  if (window.EventSource) {
    const NativeES = window.EventSource;
    window.EventSource = class extends NativeES {
      constructor(u, opts) {
        let url = apiUrl(String(u));
        if (isApi(url) && getToken()) url += (url.includes('?') ? '&' : '?') + 'access_token=' + encodeURIComponent(getToken());
        super(url, opts);
      }
    };
  }
}

/* ------------------------------ Connexion native ------------------------------ */
/** Écran de connexion intégré (remplace la page serveur /login, inaccessible depuis l'app locale). */
export function showNativeLogin({ setupRequired = false } = {}) {
  return new Promise((resolve) => {
    const host = (() => { try { return new URL(API_BASE).host; } catch { return API_BASE; } })();
    const wrap = document.createElement('div');
    wrap.className = 'native-login';
    wrap.dataset.screen = setupRequired ? 'setup' : 'signin';
    wrap.innerHTML = loginShellHtml(`
        <div class="nl-head">
          <h2 class="nl-title">${setupRequired ? 'Serveur à configurer' : 'Bon retour'}</h2>
          <p class="nl-lead">${setupRequired
            ? 'Le serveur <b></b> n’a pas encore de mot de passe. Configurez-le d’abord depuis le serveur, puis réessayez.'
            : 'Connectez-vous au serveur <b></b> pour retrouver vos voyages.'}</p>
        </div>
        <form autocomplete="on">
          ${setupRequired
            ? '<button class="btn block" type="button" data-retry>Réessayer</button>'
            : `<div class="nl-err" role="alert"></div>
               <input type="password" name="password" autocomplete="current-password" placeholder="Mot de passe" required minlength="6" enterkeyhint="go">
               <button class="btn block" type="submit">Ouvrir Voyage</button>`}
        </form>
        <button class="btn ghost block al-offline" type="button" data-offline>Continuer hors-ligne</button>
        <p class="tiny muted legal-login"><a href="#/mentions" data-open-legal="">Conditions et confidentialité</a></p>`);
    wrap.querySelector('.nl-lead b').textContent = host;
    document.body.appendChild(wrap);
    const done = (v) => { wrap.remove(); resolve(v); };
    wrap.querySelector('[data-offline]').onclick = () => done(false);
    wrap.querySelector('[data-open-legal]')?.addEventListener('click', (e) => { e.preventDefault(); showLegalReader(wrap, ''); });
    wrap.querySelector('[data-retry]')?.addEventListener('click', () => location.reload());
    const form = wrap.querySelector('form');
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const btn = form.querySelector('[type=submit]'); btn.disabled = true;
      const err = form.querySelector('.nl-err'); err.textContent = '';
      try {
        const r = await fetch('./api/auth/login', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: form.password.value, remember: true, token: true, label: `App ${platform}` }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `Erreur ${r.status}`);
        if (!d.token) throw new Error('Le serveur ne délivre pas de jeton (NATIVE_APP=1 non activé ?)');
        setToken(d.token);
        done(true);
      } catch (e) {
        err.textContent = e.message === 'Failed to fetch' ? 'Serveur injoignable' : e.message;
        btn.disabled = false;
      }
    };
  });
}

/** Déconnexion : web → page /login du serveur ; natif → oubli du jeton + écran intégré. */
export function goLogin() {
  if (API_BASE) { setToken(''); location.reload(); return; }
  location.replace('./login');
}

/* ------------------------------ Fichiers / partage ------------------------------ */
const blobToBase64 = (blob) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1] || '');
  r.onerror = () => rej(r.error);
  r.readAsDataURL(blob);
});

/**
 * Enregistre/partage un fichier. Natif : écrit dans le cache puis ouvre la feuille de partage
 * (Enregistrer dans Fichiers, AirDrop, mail…). Web : téléchargement classique.
 */
export async function saveBlob(blob, name) {
  if (!isNative) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return;
  }
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
  const safe = String(name || 'fichier').replace(/[\\/:*?"<>|]+/g, '-').replace(/^\.+/, '') || 'fichier';
  // dossier temporaire dédié, vidé avant chaque partage et au démarrage : une carte d'embarquement partagée
  // ne reste pas indéfiniment dans le cache de l'app
  await purgeShareCache();
  const { uri } = await Filesystem.writeFile({ path: `${SHARE_DIR}/${safe}`, data: await blobToBase64(blob), directory: Directory.Cache, recursive: true });
  try { await Share.share({ title: safe, files: [uri] }); }
  catch (e) { if (!/cancel/i.test(e?.message || '')) throw e; }
}

const SHARE_DIR = 'voyage-share';
/** Supprime les copies temporaires partagées (cache) — et ancien emplacement à la racine du cache. */
export async function purgeShareCache() {
  if (!isNative) return;
  try {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    await Filesystem.rmdir({ path: SHARE_DIR, directory: Directory.Cache, recursive: true }).catch(() => {});
    // photos prises avec l'appareil photo (capture Android) : copies laissées par la WebView dans le stockage de l'app
    const pics = await Filesystem.readdir({ path: 'Pictures', directory: Directory.External }).catch(() => null);
    const old = Date.now() - 10 * 60e3;
    for (const f of pics?.files || []) {
      if (/^JPEG_.*\.jpg$/i.test(f.name) && (f.mtime || 0) < old) await Filesystem.deleteFile({ path: `Pictures/${f.name}`, directory: Directory.External }).catch(() => {});
    }
  } catch { /* */ }
}

/** Retour haptique activé ? (Paramètres ; activé par défaut). */
export const hapticsEnabled = () => { try { return localStorage.getItem('voyage.haptics') !== 'off'; } catch { return true; } };
export const setHapticsEnabled = (on) => { try { localStorage.setItem('voyage.haptics', on ? 'on' : 'off'); } catch { /* */ } };

/** Vibration courte : Haptics natif, sinon navigator.vibrate (rien si désactivé dans les Paramètres). */
export function haptic(ms = 10) {
  if (!hapticsEnabled()) return;
  if (isNative) {
    import('@capacitor/haptics').then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: ms >= 15 ? ImpactStyle.Medium : ImpactStyle.Light })).catch(() => {});
    return;
  }
  try { navigator.vibrate?.(ms); } catch { /* */ }
}

/* ------------------------- Liens de partage (/s/<code>) ------------------------- */
// Lien https://<domaine>/s/<code> ouvert depuis une autre appli (intent-filter Android) : file d'attente
// jusqu'à ce que l'interface soit prête (onShareLink), y compris au lancement à froid.
let shareCb = null; const shareQueue = [];
const pushShareUrl = (url) => { if (!/\/s\/[A-Za-z0-9-]{6,8}\/?$/.test(String(url || '').split(/[?#]/)[0])) return; if (shareCb) shareCb(url); else shareQueue.push(url); };
export function onShareLink(cb) { shareCb = cb; while (shareQueue.length) cb(shareQueue.shift()); }
// Mode comptes : lien de connexion (/connexion-email#…) ou d'invitation (/invitation#…) ouvert dans l'app
let authCb = null; const authQueue = [];
const pushAuthUrl = (url) => { if (!/\/(connexion-email|invitation)\/?#[A-Za-z0-9_-]{16,128}$/.test(String(url || ''))) return false; if (authCb) authCb(url); else authQueue.push(url); return true; };
export function onAuthLink(cb) { authCb = cb; while (authQueue.length) cb(authQueue.shift()); }
const pushLink = (url) => { if (!pushAuthUrl(url)) pushShareUrl(url); };

/* ------------------------------ Démarrage natif ------------------------------ */
export async function initNativeShell() {
  if (!isNative) return;
  document.documentElement.classList.add('is-native', `is-${platform}`);
  requestAnimationFrame(() => requestAnimationFrame(() => hideNativeSplash()));
  setTimeout(() => purgeShareCache(), 4000);
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    const dark = isDarkTheme(readTheme(), matchMedia('(prefers-color-scheme: dark)').matches);
    await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light });
    // plein écran : la barre d'état (heure, batterie) est masquée
    await StatusBar.hide().catch(() => {});
  } catch { /* */ }
  try {
    const { App } = await import('@capacitor/app');
    App.addListener('appUrlOpen', ({ url }) => pushLink(url));
    App.getLaunchUrl().then((r) => r?.url && pushLink(r.url)).catch(() => {});
    // bouton retour Android : ferme une feuille ouverte / revient en arrière / quitte
    App.addListener('backButton', ({ canGoBack }) => {
      // une feuille ou la visionneuse est ouverte : même effet que la touche Échap
      if (document.querySelector('.sheet-backdrop, .viewer, .ob')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return;
      }
      // page secondaire (voyage, paramètres…) : retour ; ouverte directement (lien profond) : accueil ; accueil : quitter
      if (location.hash && location.hash !== '#/' && location.hash !== '#') { if (canGoBack) history.back(); else location.hash = '#/'; } else App.exitApp();
    });
  } catch { /* */ }
}
/* Écran de chargement (index.html) : visible au moins 1,2 s, puis fondu */
export function hideBootLoader() {
  const el = document.getElementById('boot-loader');
  if (!el || el.classList.contains('hide')) return;
  const wait = Math.max(0, 1200 - (Date.now() - (window.__bootStart || 0)));
  setTimeout(() => { el.classList.add('hide'); setTimeout(() => el.remove(), 500); }, wait);
}
export async function hideSplash() {
  hideBootLoader();
  hideNativeSplash();
}
/* le splash natif cède la place à l'écran de chargement HTML dès qu'il est affiché */
async function hideNativeSplash() {
  if (!isNative) return;
  try { const { SplashScreen } = await import('@capacitor/splash-screen'); await SplashScreen.hide(); } catch { /* */ }
}
