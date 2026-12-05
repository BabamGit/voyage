// Envoi des e-mails de connexion. Transport choisi par MAIL_TRANSPORT :
//   log    (défaut) : le lien et le code sont écrits dans la console du serveur (développement uniquement) ;
//   resend : API HTTP Resend (RESEND_API_KEY, MAIL_FROM) — pas de dépendance, simple fetch ;
//   webhook: POST JSON { to, subject, text, html } vers MAIL_WEBHOOK_URL (Brevo/Mailjet/SMTP relais maison…).
// On peut aussi injecter un objet { send(msg) } (tests, autre fournisseur).
export function createMailer({ transport = process.env.MAIL_TRANSPORT || 'log', from = process.env.MAIL_FROM || 'Voyage <no-reply@example.com>',
  resendKey = process.env.RESEND_API_KEY, webhookUrl = process.env.MAIL_WEBHOOK_URL, webhookSecret = process.env.MAIL_WEBHOOK_SECRET,
  fetchImpl = globalThis.fetch, log = console.log } = {}) {
  if (transport === 'resend') {
    if (!resendKey) throw new Error('MAIL_TRANSPORT=resend : RESEND_API_KEY manquant');
    return {
      transport,
      async send({ to, subject, text, html }) {
        const r = await fetchImpl('https://api.resend.com/emails', {
          method: 'POST', headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from, to: [to], subject, text, html }), signal: AbortSignal.timeout(15000),
        });
        if (!r.ok) throw new Error(`Resend HTTP ${r.status}`);
      },
    };
  }
  if (transport === 'webhook') {
    if (!webhookUrl) throw new Error('MAIL_TRANSPORT=webhook : MAIL_WEBHOOK_URL manquant');
    return {
      transport,
      async send(msg) {
        const r = await fetchImpl(webhookUrl, {
          method: 'POST', headers: { 'Content-Type': 'application/json', ...(webhookSecret ? { Authorization: `Bearer ${webhookSecret}` } : {}) },
          body: JSON.stringify({ from, ...msg }), signal: AbortSignal.timeout(15000),
        });
        if (!r.ok) throw new Error(`Webhook e-mail HTTP ${r.status}`);
      },
    };
  }
  return {
    transport: 'log',
    async send({ to, subject, text }) {
      log(`\n[mail:dev] À : ${to}\n[mail:dev] Objet : ${subject}\n${text.split('\n').map((l) => '[mail:dev] ' + l).join('\n')}\n`);
    },
  };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function loginEmail({ link, code, minutes }) {
  const subject = 'Votre connexion à Voyage';
  const text = [
    'Bonjour,',
    '',
    `Pour vous connecter à Voyage, ouvrez ce lien (valable ${minutes} minutes, une seule fois) :`,
    link,
    '',
    `Ou saisissez ce code dans l'application : ${code}`,
    '',
    "Si vous n'avez rien demandé, ignorez simplement cet e-mail.",
  ].join('\n');
  const html = `<p>Bonjour,</p><p>Pour vous connecter à Voyage, ouvrez ce lien (valable ${minutes} minutes, une seule fois) :</p>
<p><a href="${esc(link)}">Se connecter à Voyage</a></p>
<p>Ou saisissez ce code dans l'application : <strong style="font-size:20px;letter-spacing:.15em">${esc(code)}</strong></p>
<p style="color:#666">Si vous n'avez rien demandé, ignorez simplement cet e-mail.</p>`;
  return { subject, text, html };
}

export function resetEmail({ code, minutes }) {
  const subject = 'Nouveau mot de passe Voyage';
  const text = [
    'Bonjour,',
    '',
    `Pour choisir un nouveau mot de passe Voyage, saisissez ce code (valable ${minutes} minutes, une seule fois) : ${code}`,
    '',
    "Si vous n'avez rien demandé, ignorez cet e-mail. Votre mot de passe actuel reste inchangé.",
  ].join('\n');
  const html = `<p>Bonjour,</p><p>Pour choisir un nouveau mot de passe Voyage, saisissez ce code (valable ${minutes} minutes, une seule fois) :</p>
<p><strong style="font-size:20px;letter-spacing:.15em">${esc(code)}</strong></p>
<p style="color:#666">Si vous n'avez rien demandé, ignorez cet e-mail. Votre mot de passe actuel reste inchangé.</p>`;
  return { subject, text, html };
}

/** Avis à la personne qui a déjà un compte. Aucun code : la réponse HTTP reste la même que pour une adresse inconnue. */
export function alreadyRegisteredEmail() {
  const subject = 'Votre compte Voyage';
  const text = [
    'Bonjour,',
    '',
    'Un compte existe déjà pour cette adresse. Connectez-vous, ou choisissez un nouveau mot de passe si vous l’avez oublié.',
    '',
    "Si vous n'avez rien demandé, ignorez cet e-mail.",
  ].join('\n');
  const html = `<p>Bonjour,</p>
<p>Un compte existe déjà pour cette adresse. Connectez-vous, ou choisissez un nouveau mot de passe si vous l’avez oublié.</p>
<p style="color:#666">Si vous n'avez rien demandé, ignorez cet e-mail.</p>`;
  return { subject, text, html };
}

export function verifyAddressEmail({ code, minutes }) {
  const subject = 'Confirmez votre adresse Voyage';
  const text = [
    'Bonjour,',
    '',
    `Pour confirmer votre adresse Voyage, saisissez ce code (valable ${minutes} minutes, une seule fois) : ${code}`,
    '',
    'Une adresse confirmée peut être reliée à une connexion Google utilisant la même adresse.',
    '',
    "Si vous n'avez rien demandé, ignorez cet e-mail.",
  ].join('\n');
  const html = `<p>Bonjour,</p><p>Pour confirmer votre adresse Voyage, saisissez ce code (valable ${minutes} minutes, une seule fois) :</p>
<p><strong style="font-size:20px;letter-spacing:.15em">${esc(code)}</strong></p>
<p>Une adresse confirmée peut être reliée à une connexion Google utilisant la même adresse.</p>
<p style="color:#666">Si vous n'avez rien demandé, ignorez cet e-mail.</p>`;
  return { subject, text, html };
}
