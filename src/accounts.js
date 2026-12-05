// Comptes individuels (serveur en AUTH_MODE=accounts) : écran de connexion Google / Apple / e-mail / compte Voyage,
// liens de connexion et d'invitation, page Compte (export / suppression RGPD), membres d'un voyage.
// En mode mot de passe (statut sans « mode: 'accounts' »), rien de ce module n'est utilisé.
import { API_BASE, isNative, platform, setToken, saveBlob } from './native.js';
import { showLegalReader } from './legal.js';
import { openSheet, toast, esc } from './ui.js';
import { icon } from './icons.js';
import { loginShellHtml } from './login-ui.js';
import './accounts.css';

export const isAccountsMode = (st) => st?.mode === 'accounts';
const wantToken = () => !!API_BASE; // app native / build distant : jeton Bearer ; web même origine : cookie HttpOnly
const label = () => (isNative ? `App ${platform}` : `Navigateur ${(navigator.userAgent.match(/(Firefox|Edg|Chrome|Safari)\//) || [, 'web'])[1]}`);

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch(`./api/${path}`, { method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || (r.status === 0 ? 'Serveur injoignable' : `Erreur ${r.status}`)), { status: r.status, data: d });
  return d;
}
const netMsg = (e) => (e?.message === 'Failed to fetch' || e?.name === 'TypeError' ? 'Serveur injoignable' : e?.message || 'Erreur');

/** Enregistre le nom affiché du compte (participants, feuille Compte). */
export function updateAccountName(name) {
  return api('account', { method: 'PATCH', body: { name } });
}

/** Ouvre une session Voyage (cookie sur le web, jeton Bearer dans l'app). */
async function openSession(path, payload) {
  const d = await api(path, { method: 'POST', body: { ...payload, token: wantToken(), label: label() } });
  if (wantToken()) {
    if (!d.token) throw new Error('Le serveur ne délivre pas de jeton (NATIVE_APP=1 non activé ?)');
    setToken(d.token);
  }
  return d;
}
/** Fin de connexion commune : le serveur vérifie le jeton d'identité et ouvre une session Voyage. */
async function finish(provider, payload) {
  return openSession(`auth/${provider}`, payload);
}
const nonce = () => api('auth/nonce', { method: 'POST' }).then((d) => d.nonce);

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src; s.async = true; s.onload = () => resolve(); s.onerror = () => reject(new Error('Chargement impossible (hors-ligne ?)'));
    document.head.appendChild(s);
  });
}

/* ------------------------------ Google ------------------------------ */
let socialInit = null;
async function social(providers) {
  const { SocialLogin } = await import('@capgo/capacitor-social-login');
  socialInit ||= SocialLogin.initialize({
    // Android : MainActivity est une BridgeActivity simple. Sans ce drapeau, le plugin obtient le
    // jeton d’identité puis échoue en demandant une activité qui relaie onActivityResult.
    // Le serveur n’a besoin que du jeton d’identité, pas du jeton d’accès Google.
    ...(providers.google?.enabled ? { google: { webClientId: providers.google.webClientId || undefined, iOSClientId: providers.google.iosClientId || undefined, iOSServerClientId: providers.google.webClientId || undefined, mode: 'online', skipAuthOnlyAuthorizationAfterSignIn: true } } : {}),
    // iOS : clientId sert seulement au plugin à savoir quel fournisseur initialiser ; redirectUrl vide = pas de redirection
    ...(providers.apple?.enabled && platform === 'ios' ? { apple: { clientId: providers.apple.serviceId || 'app.voyage.planner', redirectUrl: '' } } : {}),
  });
  await socialInit;
  return SocialLogin;
}
async function googleNative(providers) {
  const SocialLogin = await social(providers);
  const n = await nonce();
  // pas de « scopes » sur Android : e-mail et profil sont inclus par défaut (voir README du plugin)
  const res = await SocialLogin.login({ provider: 'google', options: { nonce: n } });
  const idToken = res?.result?.idToken;
  if (!idToken) throw new Error('Google n’a pas renvoyé de jeton d’identité');
  return finish('google', { idToken, nonce: n });
}
/** Web : bouton officiel Google Identity Services (le jeton arrive dans le rappel). */
async function googleWebButton(container, providers, onDone, onError) {
  await loadScript('https://accounts.google.com/gsi/client');
  const n = await nonce();
  window.google.accounts.id.initialize({
    client_id: providers.google.webClientId, nonce: n, auto_select: false, cancel_on_tap_outside: true, use_fedcm_for_button: true,
    callback: async ({ credential }) => {
      try { onDone(await finish('google', { idToken: credential, nonce: n })); } catch (e) { onError(e); }
    },
  });
  window.google.accounts.id.renderButton(container, { theme: 'outline', size: 'large', text: 'continue_with', shape: 'pill', locale: 'fr', width: Math.max(200, Math.min(400, container.clientWidth || 340)) });
}

/* ------------------------------ Apple ------------------------------ */
async function appleSignIn(providers) {
  const n = await nonce();
  if (isNative) {
    const SocialLogin = await social(providers);
    const res = await SocialLogin.login({ provider: 'apple', options: { scopes: ['email', 'name'], nonce: n } });
    const r = res?.result || {};
    if (!r.idToken) throw new Error('Apple n’a pas renvoyé de jeton d’identité');
    return finish('apple', { idToken: r.idToken, nonce: n, authorizationCode: r.authorizationCode || r.accessToken?.token || undefined, givenName: r.profile?.givenName || undefined, familyName: r.profile?.familyName || undefined });
  }
  await loadScript('https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/fr_FR/appleid.auth.js');
  window.AppleID.auth.init({ clientId: providers.apple.serviceId, scope: 'name email', redirectURI: providers.apple.redirectUri || location.origin + '/', state: n.slice(0, 16), nonce: n, usePopup: true });
  const r = await window.AppleID.auth.signIn();
  return finish('apple', { idToken: r.authorization?.id_token, nonce: n, authorizationCode: r.authorization?.code, givenName: r.user?.name?.firstName, familyName: r.user?.name?.lastName });
}

const showApple = (p) => p.apple?.enabled && (platform === 'ios' || (!isNative && !!p.apple.serviceId));
const showGoogle = (p) => p.google?.enabled && (platform === 'ios' ? !!p.google.iosClientId : !!p.google.webClientId);

/** Oublie le compte Google mémorisé sur l'appareil, pour que la connexion suivante ouvre le choix tout de suite. */
export async function forgetGoogleSession(providers = {}) {
  try { window.google?.accounts?.id?.disableAutoSelect?.(); } catch { /* */ }
  if (!isNative || !showGoogle(providers)) return;
  try {
    const SocialLogin = await social(providers);
    await SocialLogin.logout({ provider: 'google' });
  } catch { /* aucune session Google à oublier */ }
}

/* ------------------------------ Écran de connexion ------------------------------ */
const LOGIN_COPY = {
  welcome: ['Bienvenue', 'Connectez-vous pour retrouver vos voyages sur tous vos appareils.'],
  signin: ['Bon retour', 'Connectez-vous pour retrouver vos voyages sur tous vos appareils.'],
  signup: ['Créer un compte', 'Vos voyages et vos rappels, sur tous vos appareils.'],
  confirm: ['Confirmez votre e-mail', ''],
  forgot: ['Mot de passe oublié', ''],
  reset: ['Nouveau mot de passe', ''],
  email: ['Recevoir un lien', 'Pas de mot de passe : un lien de connexion vous est envoyé par e-mail.'],
  code: ['Saisissez le code', ''],
};
/** Écran de connexion (web et app). Résout true une fois connecté, false pour « Continuer hors-ligne ». */
export function showAccountLogin(status = {}) {
  const providers = status.providers || {};
  const passwordOn = !!providers.password?.enabled;
  const emailOn = !!providers.email?.enabled;
  const socialOn = showGoogle(providers) || showApple(providers);
  return new Promise((resolve) => {
    const host = (() => { try { return API_BASE ? new URL(API_BASE).host : location.host; } catch { return ''; } })();
    const wrap = document.createElement('div');
    wrap.className = 'native-login account-login';
    const firstStep = passwordOn ? 'signin' : emailOn ? 'email' : 'welcome';
    wrap.dataset.screen = firstStep;
    wrap.innerHTML = loginShellHtml(`
        <div class="nl-head"><h2 class="nl-title" data-title></h2><p class="nl-lead" data-lead></p></div>
        <div class="nl-err" role="alert"></div>
        <div class="al-providers">
          ${showGoogle(providers) ? (isNative ? `<button class="btn block al-google" type="button" data-google>${googleLogo} Continuer avec Google</button>` : '<div class="al-gis" data-gis></div>') : ''}
          ${showApple(providers) ? `<button class="btn block al-apple" type="button" data-apple>${appleLogo} Continuer avec Apple</button>` : ''}
        </div>
        ${(passwordOn || emailOn) && socialOn ? '<div class="al-or"><span>ou</span></div>' : ''}
        ${passwordOn ? `
        <form class="al-pass" data-step="signin" autocomplete="on">
          <input type="email" name="email" autocomplete="username" inputmode="email" placeholder="Adresse e-mail" required maxlength="254" enterkeyhint="next">
          <input type="password" name="password" autocomplete="current-password" placeholder="Mot de passe" required minlength="8" maxlength="200" enterkeyhint="go">
          <button class="btn block" type="submit">Se connecter</button>
          <div class="al-links">
            <button type="button" data-goto="signup">Créer un compte</button>
            <button type="button" data-goto="forgot">Mot de passe oublié</button>
          </div>
          ${emailOn ? '<button class="btn ghost block" type="button" data-goto="email">Recevoir un lien à la place</button>' : ''}
        </form>
        <form class="al-pass" data-step="signup" hidden autocomplete="on">
          <input type="text" name="name" autocomplete="name" placeholder="Votre nom" maxlength="120" enterkeyhint="next">
          <input type="email" name="email" autocomplete="email" inputmode="email" placeholder="Adresse e-mail" required maxlength="254" enterkeyhint="next">
          <input type="password" name="password" autocomplete="new-password" placeholder="Mot de passe (8 caractères min.)" required minlength="8" maxlength="200" enterkeyhint="next">
          <input type="password" name="confirm" autocomplete="new-password" placeholder="Confirmez le mot de passe" required minlength="8" maxlength="200" enterkeyhint="go">
          <button class="btn block" type="submit">Créer mon compte</button>
          <button class="btn ghost block" type="button" data-goto="signin">J’ai déjà un compte</button>
        </form>
        <form class="al-pass" data-step="confirm" hidden autocomplete="off">
          <p class="nl-sub">Code envoyé à <b data-to></b>. Saisissez-le pour ouvrir votre compte. Tant que ce code n’est pas saisi, le compte reste en attente.</p>
          <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="123456" required enterkeyhint="go">
          <button class="btn block" type="submit">Confirmer et se connecter</button>
          <button class="btn ghost block" type="button" data-goto="signup">Renvoyer le code</button>
        </form>
        <form class="al-pass" data-step="forgot" hidden autocomplete="on">
          <p class="nl-sub">Indiquez votre adresse. Si un compte existe, un code vous est envoyé.</p>
          <input type="email" name="email" autocomplete="email" inputmode="email" placeholder="Adresse e-mail" required maxlength="254" enterkeyhint="send">
          <button class="btn block" type="submit">Recevoir un code</button>
          <button class="btn ghost block" type="button" data-goto="signin">Retour</button>
        </form>
        <form class="al-pass" data-step="reset" hidden autocomplete="off">
          <p class="nl-sub">Code envoyé à <b data-to></b>. Choisissez un nouveau mot de passe.</p>
          <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="123456" required enterkeyhint="next">
          <input type="password" name="password" autocomplete="new-password" placeholder="Nouveau mot de passe" required minlength="8" maxlength="200" enterkeyhint="next">
          <input type="password" name="confirm" autocomplete="new-password" placeholder="Confirmez le mot de passe" required minlength="8" maxlength="200" enterkeyhint="go">
          <button class="btn block" type="submit">Enregistrer et se connecter</button>
          <button class="btn ghost block" type="button" data-goto="forgot">Renvoyer un code</button>
        </form>` : ''}
        ${emailOn ? `
        <form class="al-email" data-step="email" ${passwordOn ? 'hidden' : ''} autocomplete="on">
          <input type="email" name="email" autocomplete="email" inputmode="email" placeholder="Votre adresse e-mail" required maxlength="254" enterkeyhint="send">
          <button class="btn block ghost" type="submit">${icon('link', 18)} Recevoir un lien de connexion</button>
          ${passwordOn ? '<button class="btn ghost block" type="button" data-goto="signin">Connexion par mot de passe</button>' : ''}
        </form>
        <form class="al-code" data-step="code" hidden autocomplete="off">
          <p class="nl-sub">E-mail envoyé à <b data-to></b>. Ouvrez le lien sur cet appareil, ou saisissez le code à 6 chiffres :</p>
          <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="123456" required enterkeyhint="go">
          <button class="btn block" type="submit">Valider le code</button>
          <button class="btn ghost block" type="button" data-back>Changer d’adresse</button>
        </form>` : ''}
        <button class="btn ghost block" type="button" data-offline>Continuer hors-ligne</button>
        <p class="tiny muted">En continuant, vous acceptez que Voyage conserve votre adresse e-mail et vos voyages pour les synchroniser. Vous pouvez exporter ou supprimer vos données à tout moment (Paramètres › Compte).</p>
        <p class="tiny muted legal-login"><a href="#/mentions/conditions" data-open-legal="conditions">Conditions d’utilisation</a> · <a href="#/mentions/confidentialite" data-open-legal="confidentialite">Politique de confidentialité</a></p>
        ${host ? '<p class="tiny muted nl-host">Serveur : <b></b></p>' : ''}`);
    if (host) wrap.querySelector('.nl-host b').textContent = host;
    // Titre et phrase d'accroche selon l'étape (l'écran est le même, seule la feuille blanche change)
    const setStep = (name) => {
      const [title, lead] = LOGIN_COPY[name] || LOGIN_COPY.welcome;
      wrap.dataset.screen = name;
      wrap.querySelector('[data-title]').textContent = title;
      wrap.querySelector('[data-lead]').textContent = lead;
    };
    setStep(firstStep);
    document.body.appendChild(wrap);
    const errEl = wrap.querySelector('.nl-err');
    const showErr = (e) => { errEl.textContent = e ? netMsg(e) : ''; };
    const done = (v) => { wrap.remove(); resolve(v); };
    const busy = async (btn, fn) => {
      showErr(null); if (btn) btn.disabled = true;
      try { await fn(); done(true); }
      catch (e) { if (!/cancel|annul|closed|popup_closed_by_user|user_cancelled|12501/i.test(String(e?.message || e?.error || e))) showErr(e); }
      finally { if (btn) btn.disabled = false; }
    };
    wrap.querySelector('[data-offline]').onclick = () => done(false);
    wrap.querySelectorAll('[data-open-legal]').forEach((a) => {
      a.addEventListener('click', (e) => { e.preventDefault(); showLegalReader(wrap, a.dataset.openLegal || ''); });
    });
    wrap.querySelector('[data-google]')?.addEventListener('click', (e) => busy(e.currentTarget, () => googleNative(providers)));
    wrap.querySelector('[data-apple]')?.addEventListener('click', (e) => busy(e.currentTarget, () => appleSignIn(providers)));
    const gis = wrap.querySelector('[data-gis]');
    if (gis) googleWebButton(gis, providers, () => done(true), showErr).catch(showErr);

    const fEmail = wrap.querySelector('.al-email'), fCode = wrap.querySelector('.al-code');
    let email = '';
    if (fEmail) {
      fEmail.onsubmit = async (ev) => {
        ev.preventDefault();
        const btn = fEmail.querySelector('[type=submit]'); btn.disabled = true; showErr(null);
        try {
          email = fEmail.email.value.trim();
          await api('auth/email/start', { method: 'POST', body: { email } });
          fCode.querySelector('[data-to]').textContent = email;
          fEmail.hidden = true; fCode.hidden = false; setStep('code'); fCode.code.focus();
        } catch (e) { showErr(e); }
        finally { btn.disabled = false; }
      };
      fCode.onsubmit = (ev) => { ev.preventDefault(); busy(fCode.querySelector('[type=submit]'), () => finish('email/code', { email, code: fCode.code.value.trim() })); };
      fCode.querySelector('[data-back]').onclick = () => { fCode.hidden = true; fEmail.hidden = false; setStep('email'); };
    }

    const showStep = (name) => {
      wrap.querySelectorAll('form[data-step]').forEach((f) => { f.hidden = f.dataset.step !== name; });
      setStep(name);
      showErr(null);
    };
    wrap.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => showStep(b.dataset.goto)));
    const samePassword = (form) => {
      if (form.password.value === form.confirm.value) return true;
      showErr(new Error('Les deux mots de passe ne correspondent pas'));
      return false;
    };
    const fSign = wrap.querySelector('[data-step="signin"]');
    const fSignUp = wrap.querySelector('[data-step="signup"]');
    const fConfirm = wrap.querySelector('[data-step="confirm"]');
    const fForgot = wrap.querySelector('[data-step="forgot"]');
    const fReset = wrap.querySelector('[data-step="reset"]');
    let resetEmail = '';
    let signupEmail = '';
    if (fSign) {
      fSign.onsubmit = (ev) => {
        ev.preventDefault();
        busy(fSign.querySelector('[type=submit]'), () => openSession('auth/signin', { email: fSign.email.value.trim(), password: fSign.password.value }));
      };
    }
    if (fSignUp) {
      fSignUp.onsubmit = async (ev) => {
        ev.preventDefault();
        if (!samePassword(fSignUp)) return;
        const btn = fSignUp.querySelector('[type=submit]');
        btn.disabled = true; showErr(null);
        try {
          signupEmail = fSignUp.email.value.trim();
          await api('auth/signup', { method: 'POST', body: { name: fSignUp.name.value.trim(), email: signupEmail, password: fSignUp.password.value } });
          fConfirm.querySelector('[data-to]').textContent = signupEmail;
          showStep('confirm');
          fConfirm.code.focus();
        } catch (e) { showErr(e); }
        finally { btn.disabled = false; }
      };
    }
    if (fConfirm) {
      fConfirm.onsubmit = (ev) => {
        ev.preventDefault();
        busy(fConfirm.querySelector('[type=submit]'), () => openSession('auth/signup/confirm', {
          email: signupEmail, code: fConfirm.code.value.trim(),
        }));
      };
    }
    if (fForgot) {
      fForgot.onsubmit = async (ev) => {
        ev.preventDefault();
        const btn = fForgot.querySelector('[type=submit]'); btn.disabled = true; showErr(null);
        try {
          resetEmail = fForgot.email.value.trim();
          await api('auth/password/forgot', { method: 'POST', body: { email: resetEmail } });
          fReset.querySelector('[data-to]').textContent = resetEmail;
          showStep('reset');
        } catch (e) { showErr(e); }
        finally { btn.disabled = false; }
      };
    }
    if (fReset) {
      fReset.onsubmit = (ev) => {
        ev.preventDefault();
        if (!samePassword(fReset)) return;
        busy(fReset.querySelector('[type=submit]'), () => openSession('auth/password/reset', {
          email: resetEmail, code: fReset.code.value.trim(), password: fReset.password.value,
        }));
      };
    }
  });
}

/* ------------------------------ Liens reçus (e-mail, invitation) ------------------------------ */
const INVITE_KEY = 'voyage.pendingInvite';
const linkToken = (u) => { try { const x = new URL(u, location.href); return { path: x.pathname.replace(/\/+$/, ''), token: x.hash.slice(1) }; } catch { return { path: '', token: '' }; } };

/**
 * À appeler au démarrage (et pour un lien profond reçu par l'app) : /connexion-email#<jeton> → connexion ;
 * /invitation#<jeton> → mémorisé jusqu'à la connexion. Retourne 'login' si une session vient d'être ouverte.
 */
export async function handleAuthLink(url = location.href) {
  const { path, token } = linkToken(url);
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) return null;
  const isPage = url === location.href;
  const clean = () => { if (isPage) history.replaceState(null, '', new URL('./', location.href).pathname); };
  if (path.endsWith('/invitation')) {
    try { sessionStorage.setItem(INVITE_KEY, token); localStorage.setItem(INVITE_KEY, token); } catch { /* */ }
    clean();
    return 'invite';
  }
  if (path.endsWith('/connexion-email')) {
    clean();
    try { await finish('email/verify', { link: token }); toast('Connexion réussie'); return 'login'; }
    catch (e) { toast(e.status === 401 ? 'Lien de connexion expiré ou déjà utilisé : demandez-en un nouveau' : netMsg(e), { type: 'error', duration: 6000 }); return null; }
  }
  return null;
}

/** Invitation en attente (après connexion) → { tripId, role } ou null. */
export async function acceptPendingInvite() {
  let token = '';
  try { token = sessionStorage.getItem(INVITE_KEY) || localStorage.getItem(INVITE_KEY) || ''; } catch { /* */ }
  if (!token) return null;
  try {
    const d = await api('invites/accept', { method: 'POST', body: { token } });
    try { sessionStorage.removeItem(INVITE_KEY); localStorage.removeItem(INVITE_KEY); } catch { /* */ }
    toast(d.already ? 'Vous participez déjà à ce voyage' : `Invitation acceptée (${roleLabel(d.role).toLowerCase()})`);
    return d;
  } catch (e) {
    if (e.status === 401) return null; // on réessaiera après connexion
    try { sessionStorage.removeItem(INVITE_KEY); localStorage.removeItem(INVITE_KEY); } catch { /* */ }
    toast(e.message, { type: 'error', duration: 6000 });
    return null;
  }
}

/** Changement d'utilisateur sur l'appareil : true si les données locales du compte précédent doivent être effacées. */
export function switchedUser(user) {
  if (!user?.id) return false;
  let prev = null;
  try { prev = localStorage.getItem('voyage.uid'); localStorage.setItem('voyage.uid', user.id); } catch { /* */ }
  return !!prev && prev !== user.id;
}

/* ------------------------------ Page Compte ------------------------------ */
const PROVIDER = { google: 'Google', apple: 'Apple', email: 'Lien e-mail', password: 'Mot de passe' };
export const roleLabel = (r) => ({ owner: 'Propriétaire', editor: 'Peut modifier', viewer: 'Lecture seule' }[r] || r);

/** Bloc « Mon compte » inséré dans la feuille Compte du Profil. */
export function accountSectionHtml(st, settings) {
  const u = st.user || {};
  const ids = (settings.identities || []).map((i) => `<span class="chip">${esc(PROVIDER[i.provider] || i.provider)}</span>`).join(' ');
  const hasPassword = !!u.hasPassword || (settings.identities || []).some((i) => i.provider === 'password');
  return `
    <h3 class="ns-h">Mon compte</h3>
    <p><strong>${esc(u.name || u.email || 'Compte Voyage')}</strong>${u.name && u.email ? `<br><span class="muted tiny">${esc(u.email)}</span>` : ''}</p>
    ${ids ? `<p class="tiny muted" data-login-via>Connexion : ${ids}</p>` : ''}
    ${u.email && !u.emailVerified ? `<p class="tiny" data-verify-note>Votre adresse n’est pas encore confirmée. Un compte Google avec la même adresse reste séparé tant que ce n’est pas fait.</p>
      <button class="btn ghost block" type="button" id="accVerify">Confirmer mon adresse</button>` : ''}
    ${u.email ? `<button class="btn ghost block" type="button" id="accPassword">${hasPassword ? 'Changer le mot de passe' : 'Ajouter un mot de passe'}</button>` : ''}
    <h3 class="ns-h">Mes données</h3>
    <button class="btn ghost block" id="accExport">${icon('download', 18)} Exporter mes données (JSON)</button>
    <button class="btn ghost block danger" id="accDelete">${icon('trash', 18)} Supprimer mon compte</button>`;
}

export function wireAccountSection(el, st, { onDeleted }) {
  el.querySelector('#accVerify')?.addEventListener('click', () => {
    const { el: dlg, close } = openSheet('Confirmer l’adresse', `
      <p>Un code à 6 chiffres est envoyé à <strong>${esc(st.user?.email || '')}</strong>. Une adresse confirmée peut être reliée à Google.</p>
      <button class="btn block" type="button" id="accSendCode">Envoyer le code</button>
      <form id="accCodeForm" hidden>
        <input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="123456" required>
        <button class="btn block" type="submit">Confirmer</button>
      </form>
      <p class="share-err" id="accErr" hidden></p>`);
    const form = dlg.querySelector('#accCodeForm');
    const errEl = dlg.querySelector('#accErr');
    const show = (e) => { errEl.textContent = e ? netMsg(e) : ''; errEl.hidden = !e; };
    dlg.querySelector('#accSendCode').onclick = async (ev) => {
      ev.currentTarget.disabled = true; show(null);
      try {
        await api('auth/password/confirm/start', { method: 'POST', body: {} });
        form.hidden = false; form.code.focus();
        toast('Code envoyé');
      } catch (e) { show(e); ev.currentTarget.disabled = false; }
    };
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const btn = form.querySelector('[type=submit]'); btn.disabled = true; show(null);
      try {
        const d = await api('auth/password/confirm', { method: 'POST', body: { code: form.code.value.trim() } });
        if (d.user) st.user = d.user;
        close();
        el.querySelector('#accVerify')?.remove();
        el.querySelector('[data-verify-note]')?.remove();
        toast('Adresse confirmée');
      } catch (e) { show(e); btn.disabled = false; }
    };
  });
  el.querySelector('#accPassword')?.addEventListener('click', (e) => {
    const has = e.currentTarget.textContent.trim() === 'Changer le mot de passe';
    const { el: dlg, close } = openSheet(has ? 'Changer le mot de passe' : 'Ajouter un mot de passe', `
      <div class="form">
        ${has ? '<input type="password" id="accCur" autocomplete="current-password" placeholder="Mot de passe actuel" minlength="8" maxlength="200">' : ''}
        <input type="password" id="accNew" autocomplete="new-password" placeholder="Nouveau mot de passe (8 caractères min.)" minlength="8" maxlength="200">
        <input type="password" id="accNew2" autocomplete="new-password" placeholder="Confirmez le mot de passe" minlength="8" maxlength="200">
      </div>
      <p class="share-err" id="accErr" hidden></p>
      <div class="form-actions">
        <button class="btn ghost" data-close>Annuler</button>
        <button class="btn" id="accSavePw">Enregistrer</button>
      </div>`);
    const errEl = dlg.querySelector('#accErr');
    dlg.querySelector('#accSavePw').onclick = async (ev) => {
      const password = dlg.querySelector('#accNew').value;
      const confirm = dlg.querySelector('#accNew2').value;
      if (password !== confirm) { errEl.textContent = 'Les deux mots de passe ne correspondent pas'; errEl.hidden = false; return; }
      const body = { password };
      if (has) body.current = dlg.querySelector('#accCur').value;
      ev.currentTarget.disabled = true; errEl.hidden = true;
      try {
        const d = await api('account/password', { method: 'POST', body });
        if (d.user) st.user = d.user;
        const btn = el.querySelector('#accPassword');
        if (btn) btn.textContent = 'Changer le mot de passe';
        close();
        toast(has ? 'Mot de passe modifié' : 'Mot de passe ajouté');
      } catch (e) { errEl.textContent = netMsg(e); errEl.hidden = false; ev.currentTarget.disabled = false; }
    };
  });
  el.querySelector('#accExport')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true;
    try {
      const r = await fetch('./api/account/export', { cache: 'no-store' });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Erreur ${r.status}`);
      await saveBlob(await r.blob(), `voyage-mes-donnees-${new Date().toISOString().slice(0, 10)}.json`);
      toast('Export prêt');
    } catch (err) { toast(netMsg(err), { type: 'error' }); }
    finally { btn.disabled = false; }
  });
  el.querySelector('#accDelete')?.addEventListener('click', () => {
    const expected = st.user?.email || 'SUPPRIMER';
    const { el: dlg, close } = openSheet('Supprimer mon compte', `
      <p>Votre compte, vos connexions et vos sessions seront supprimés définitivement.</p>
      <ul class="tiny">
        <li>Les voyages dont vous êtes le seul membre sont <strong>supprimés</strong> (avec leurs documents).</li>
        <li>Les voyages partagés sont <strong>transmis</strong> à un autre participant.</li>
      </ul>
      <p class="tiny muted">Pensez à exporter vos données avant. Pour confirmer, saisissez <strong>${esc(expected)}</strong> :</p>
      <input class="share-input" id="accConfirm" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${esc(expected)}">
      <p class="share-err" id="accErr" role="alert" hidden></p>
      <div class="form-actions">
        <button class="btn ghost" data-close>Annuler</button>
        <button class="btn danger" id="accDo">${icon('trash', 18)} Supprimer définitivement</button>
      </div>`);
    dlg.querySelector('#accDo').onclick = async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      try {
        await api('account', { method: 'DELETE', body: { confirm: dlg.querySelector('#accConfirm').value } });
        close();
        setToken('');
        try { localStorage.removeItem('voyage.uid'); } catch { /* */ }
        toast('Compte supprimé');
        await onDeleted?.();
      } catch (err) {
        const p = dlg.querySelector('#accErr'); p.textContent = netMsg(err); p.hidden = false; btn.disabled = false;
      }
    };
  });
}

/* ------------------------------ Membres d'un voyage ------------------------------ */
async function shareInvite(url, tripName) {
  const text = `Rejoins mon voyage « ${tripName} » dans Voyage`;
  try {
    if (isNative) { const { Share } = await import('@capacitor/share'); await Share.share({ title: 'Invitation Voyage', text, url }); return; }
    if (navigator.share) { await navigator.share({ title: 'Invitation Voyage', text, url }); return; }
  } catch (e) { if (/cancel|abort/i.test(e?.message || e?.name || '')) return; }
  try { await navigator.clipboard.writeText(url); toast('Lien copié'); } catch { prompt('Lien d’invitation', url); }
}

export async function openMembersSheet(trip, { onLeft } = {}) {
  const { el, close } = openSheet('Participants', '<div id="mbBody"><span class="spinner"></span></div>');
  const body = el.querySelector('#mbBody');
  const render = async () => {
    let d;
    try { d = await api(`trips/${encodeURIComponent(trip.id)}/members`); }
    catch (e) { body.innerHTML = `<p class="share-err">${esc(e.status === 404 ? 'Ce voyage n’est pas encore synchronisé sur votre compte.' : netMsg(e))}</p>`; return; }
    const owner = d.role === 'owner';
    body.innerHTML = `
      <ul class="mb-list">${d.members.map((m) => `
        <li class="ns-row"><div><strong>${esc(m.name || m.email || 'Participant')}${m.me ? ' (vous)' : ''}</strong><small>${esc(m.email && m.name ? m.email + ' · ' : '')}${esc(roleLabel(m.role))}</small></div>
          ${owner && !m.me ? `<span><select data-role="${esc(m.userId)}" aria-label="Rôle">
              ${['editor', 'viewer', 'owner'].map((r) => `<option value="${r}" ${r === m.role ? 'selected' : ''}>${esc(roleLabel(r))}</option>`).join('')}</select>
            <button class="icon-btn small" data-remove="${esc(m.userId)}" aria-label="Retirer">${icon('x', 16)}</button></span>` : ''}
        </li>`).join('')}</ul>
      ${owner ? `
        <h3 class="ns-h">Inviter quelqu’un</h3>
        <p class="tiny muted">Le lien est personnel (une seule utilisation, 7 jours) et demande de se connecter à Voyage.</p>
        <div class="form-actions">
          <button class="btn" data-invite="editor">${icon('link', 18)} Lien « peut modifier »</button>
          <button class="btn ghost" data-invite="viewer">${icon('link', 18)} Lien « lecture seule »</button>
        </div>
        ${d.invites.length ? `<p class="tiny muted">${d.invites.length} invitation(s) en attente.</p>` : ''}`
        : `<div class="form-actions"><button class="btn ghost danger" data-leave>Quitter ce voyage</button></div>`}`;
    body.querySelectorAll('[data-invite]').forEach((b) => (b.onclick = async () => {
      b.disabled = true;
      try { const inv = await api(`trips/${encodeURIComponent(trip.id)}/invites`, { method: 'POST', body: { role: b.dataset.invite } }); await shareInvite(inv.url, trip.name); render(); }
      catch (e) { toast(netMsg(e), { type: 'error' }); b.disabled = false; }
    }));
    body.querySelectorAll('[data-role]').forEach((s) => (s.onchange = async () => {
      try { await api(`trips/${encodeURIComponent(trip.id)}/members/${encodeURIComponent(s.dataset.role)}`, { method: 'PATCH', body: { role: s.value } }); toast('Rôle modifié'); render(); }
      catch (e) { toast(netMsg(e), { type: 'error' }); render(); }
    }));
    body.querySelectorAll('[data-remove]').forEach((b) => (b.onclick = async () => {
      try { await api(`trips/${encodeURIComponent(trip.id)}/members/${encodeURIComponent(b.dataset.remove)}`, { method: 'DELETE' }); render(); }
      catch (e) { toast(netMsg(e), { type: 'error' }); }
    }));
    body.querySelector('[data-leave]')?.addEventListener('click', async () => {
      const me = d.members.find((m) => m.me);
      try { await api(`trips/${encodeURIComponent(trip.id)}/members/${encodeURIComponent(me.userId)}`, { method: 'DELETE' }); close(); toast('Vous avez quitté le voyage'); onLeft?.(trip.id); }
      catch (e) { toast(netMsg(e), { type: 'error' }); }
    });
  };
  render();
}

const googleLogo = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
const appleLogo = '<svg width="16" height="18" viewBox="0 0 814 1000" aria-hidden="true"><path fill="currentColor" d="M788 341c-6 4-108 62-108 190 0 149 131 202 135 203-1 3-21 72-69 142-43 62-88 124-156 124s-86-40-164-40c-77 0-104 41-167 41s-106-57-156-127C45 791 0 666 0 548 0 358 124 257 246 257c65 0 119 43 160 43 39 0 100-45 174-45 28 0 129 3 196 86zM554 159c31-37 53-88 53-139 0-7-1-14-2-20-50 2-110 34-146 76-28 32-55 83-55 135 0 8 1 16 2 18 3 1 9 2 14 2 45 0 101-30 134-72z"/></svg>';
