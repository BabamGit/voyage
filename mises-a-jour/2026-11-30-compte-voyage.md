# Mise à jour — 30/11/2026 — compte Voyage (adresse et mot de passe)

Bordereau pour grokbot. Le code est dans le dossier de travail local. Il n’est ni commité ni poussé. Un `git pull` de `origin/main` ne contient pas ce changement.

## Pour l’utilisateur

À côté de Google, un compte Voyage (adresse e-mail et mot de passe) est possible **seulement si les e-mails partent vraiment** (`MAIL_TRANSPORT=resend` ou `webhook`). Avec `log` (le défaut, et la valeur actuelle de l’exemple), l’écran ne montre que Google : pas d’inscription, pas de connexion par mot de passe, pas de mot de passe oublié. Ces adresses répondent 403, pour ne pas écrire de codes dans la console.

Quand le formulaire est affiché :

- Se connecter avec l’adresse et le mot de passe
- Créer un compte (nom, adresse, mot de passe d’au moins 8 caractères). **Aucune session n’est ouverte.** Le compte reste en attente jusqu’au code reçu par e-mail. Le code saisi ouvre alors la session, et l’adresse est confirmée.
- Mot de passe oublié (code à 6 chiffres)

L’inscription répond toujours la même chose, avec le même délai, que l’adresse existe ou non. Elle ne dit plus « un compte existe déjà ». Si l’adresse est déjà un compte, seule la boîte mail reçoit un message sans code, qui invite à se connecter.

Le mot de passe oublié répond toujours 200, même si l’envoi échoue. L’échec est écrit seulement dans les journaux du serveur.

Le code à 6 chiffres est seulement dans le texte de l’e-mail.

Google reste disponible. L’ancien mot de passe unique partagé ne revient pas : en mode comptes, `POST /api/auth/login` répond toujours 410.

Tant que le code d’inscription n’est pas saisi, une connexion Google avec la même adresse crée le compte Google, et le mot de passe en attente ne s’y accroche pas. Une fois le code saisi, Google avec cette adresse rejoint le compte. « Mot de passe oublié » confirme aussi l’adresse.

Dans Profil, un compte Google peut ajouter un mot de passe. Changer le mot de passe déconnecte les autres appareils.

La politique de confidentialité dit qu’on stocke une empreinte du mot de passe, qu’on envoie des e-mails de confirmation et de réinitialisation, et cite Resend (ou le relais Brevo / Mailjet). Les textes restent des modèles : les crochets `[DATE]`, `[NOM / RAISON SOCIALE]`, etc. ne sont pas remplis.

## Fichiers

Modifiés : `server/accounts/auth.js`, `server/accounts/store.js`, `server/accounts/mailer.js`, `server/accounts/routes.js`, `server/index.js`, `src/accounts.js`, `src/accounts.css`, `shared/legal.js`, `tests/accounts.test.mjs`, `tests/legal.test.mjs`, `docs/AUTH-SETUP.md`, `.env.example`.

Nouveau : `server/accounts/password.js`, ce bordereau.

Aucune dépendance nouvelle.

## Variables d’environnement

Aucune variable obligatoire nouvelle.

Le compte Voyage s’affiche quand `AUTH_MODE=accounts` et que `MAIL_TRANSPORT` est `resend` ou `webhook`. `PASSWORD_LOGIN=off` le retire même dans ce cas. Avec `log`, il est masqué.

Les codes utilisent les variables `MAIL_*` déjà documentées. Rien à ajouter dans `voyage.env` pour masquer le formulaire : `MAIL_TRANSPORT=log` suffit, et c’est déjà le défaut.

## Tests

`npm test` : OK (code de sortie 0).

Écran cliqué dans Edge (serveur de test local, pas le port 8787) :

- `MAIL_TRANSPORT=log` : pas de formulaire d’inscription, de connexion par mot de passe, ni de mot de passe oublié. L’emplacement Google est présent.
- Envoi branché : deux mots de passe différents refusés ; après inscription, l’étape du code s’affiche et aucune session n’est ouverte ; le code saisi ouvre la session avec l’adresse confirmée. Le code n’est pas dans l’objet de l’e-mail.

À vérifier sur l’app, une fois le serveur mis à jour (l’écran est dans l’appli : un APK déjà installé ne l’affiche qu’après une reconstruction) :

1. Avec `MAIL_TRANSPORT=log` : écran Google seulement.
2. Avec `resend` ou `webhook` : créer un compte, rester sur le code, ne pas arriver sur l’accueil avant de le saisir, puis s’y connecter.
3. Rejouer l’inscription avec une adresse déjà prise : même écran, sans « un compte existe déjà ».
4. Profil → Conditions et confidentialité : empreinte du mot de passe, e-mails de confirmation et de réinitialisation, Resend.
