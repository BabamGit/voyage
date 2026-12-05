# Comptes utilisateurs : configuration Google, Apple et e-mail

Ce guide explique comment activer les **comptes individuels** de Voyage (« Se connecter avec Google », « Se connecter avec Apple » et connexion par e-mail) à la place du mot de passe unique partagé.

> Rien ne change tant que `AUTH_MODE` n'est pas réglé sur `accounts` : le mode mot de passe actuel reste le comportement par défaut.
> Aucune clé ni aucun secret ne doit être committé : tout passe par des variables d'environnement (voir `.env.example`).
> Pour l'instant, **Google est actif** (`AUTH_PROVIDERS=google`, la valeur par défaut). Le **compte Voyage** (adresse et mot de passe) s'affiche seulement si les e-mails partent vraiment (`MAIL_TRANSPORT=resend` ou `webhook`). Avec `log` (le défaut), l'écran ne montre que Google. `PASSWORD_LOGIN=off` retire le compte Voyage même quand l'envoi est branché. Le code Apple et le lien e-mail restent en place et s'activent en les ajoutant à `AUTH_PROVIDERS`.

## Sommaire

1. [Mise en route rapide : Google uniquement](#1-mise-en-route-rapide--google-uniquement)
2. [Vue d'ensemble](#2-vue-densemble)
3. [Google Cloud : écran de consentement](#3-google-cloud--écran-de-consentement-oauth)
4. [Google Cloud : identifiants OAuth (web, Android, iOS)](#4-google-cloud--identifiants-oauth)
5. [Apple : Sign in with Apple](#5-apple--sign-in-with-apple)
6. [E-mail : lien et code de connexion](#6-e-mail--lien-et-code-de-connexion)
6 bis. [Compte Voyage : adresse et mot de passe](#6-bis-compte-voyage--adresse-et-mot-de-passe)
7. [Variables d'environnement](#7-variables-denvironnement)
8. [Bascule : migration des voyages existants](#8-bascule--migration-des-voyages-existants)
9. [Vérifications et dépannage](#9-vérifications-et-dépannage)

---

## 1. Mise en route rapide : Google uniquement

C'est la configuration recommandée pour le moment. Il n'est pas nécessaire de créer un compte Apple Developer ni de brancher un service d'e-mail.

1. Créer le projet et les identifiants OAuth Google (sections 3 et 4 ci-dessous) : au minimum l'identifiant **web** (`GOOGLE_CLIENT_ID_WEB`), plus Android et/ou iOS selon les plateformes visées.
2. Copier `.env.example` et renseigner :

   ```bash
   AUTH_MODE=accounts
   AUTH_PROVIDERS=google
   PUBLIC_URL=https://voyage.example.com
   NATIVE_APP=1
   GOOGLE_CLIENT_ID_WEB=xxxx.apps.googleusercontent.com
   GOOGLE_CLIENT_ID_ANDROID=xxxx.apps.googleusercontent.com   # si appli Android
   GOOGLE_CLIENT_ID_IOS=xxxx.apps.googleusercontent.com       # si appli iOS
   ```

3. Redémarrer le serveur. `GET /api/auth/status` (ou `GET /api/auth/providers`) doit indiquer `providers.google.enabled: true`, et `providers.apple.enabled` / `providers.email.enabled` à `false`. Tant que `MAIL_TRANSPORT` vaut `log`, `providers.password.enabled` est `false` et l'écran ne montre que Google. Avec `resend` ou `webhook`, `providers.password.enabled` passe à `true` et le formulaire « Se connecter » / « Créer un compte » apparaît.
4. Si Google est activé mais qu'aucun `GOOGLE_CLIENT_ID_*` n'est défini, le serveur écrit une **erreur claire** au démarrage et la connexion Google ne fonctionnera pas.

**Limites de ce mode**

- Sans envoi d'e-mail (`MAIL_TRANSPORT=log`), il n'y a pas de compte Voyage : l'écran ne propose que Google. `PASSWORD_LOGIN=off` retire le formulaire même quand l'envoi est branché.
- Le lien magique par e-mail reste désactivé tant que `email` n'est pas ajouté à `AUTH_PROVIDERS`. Le mot de passe oublié utilise le même envoi (`MAIL_*`) que la confirmation de compte.
- **Apple refuse sur l'App Store** les applis qui proposent Google sans aussi proposer « Se connecter avec Apple » (règle 4.8). Le mode Google uniquement convient donc à Android, au web et aux tests sur iPhone. **Avant une publication sur l'App Store**, ajouter Apple : `AUTH_PROVIDERS=google,apple` et suivre la section 5.
- Pour réactiver aussi la connexion par e-mail : `AUTH_PROVIDERS=google,apple,email` (et configurer l'envoi, section 6).

---

## 2. Vue d'ensemble

| Élément | Où | Rôle |
|---|---|---|
| `data/accounts.db` | serveur (SQLite) | comptes, identités Google/Apple/e-mail, sessions, membres des voyages, invitations |
| `data/trips/*.json` | serveur | les voyages, inchangés |
| `/api/auth/google`, `/api/auth/apple` | serveur | vérifient la signature du jeton d'identité (certificats Google, JWKS Apple), l'audience (`aud`), l'émetteur (`iss`), l'expiration et le nonce |
| `/api/auth/email/*` | serveur | lien magique + code à 6 chiffres, usage unique, 15 minutes |
| `@capgo/capacitor-social-login` | app iOS / Android | boutons natifs Google et Apple |
| Google Identity Services, Sign in with Apple JS | web | boutons sur la version navigateur |

**Liaison de comptes** : si Google, Apple ou le lien e-mail attestent la **même adresse vérifiée**, c'est le même compte. Une adresse non vérifiée ne relie jamais deux comptes.

**Droits par voyage** : propriétaire, peut modifier, lecture seule. Un utilisateur ne voit que les voyages dont il est membre ; on rejoint un voyage par un lien d'invitation (usage unique, 7 jours, connexion obligatoire).

**RGPD** : Paramètres › Compte › « Exporter mes données » (JSON) et « Supprimer mon compte ».

---

## 3. Google Cloud : écran de consentement OAuth

1. Ouvrir <https://console.cloud.google.com/> et créer un projet, par exemple **Voyage**.
2. Menu **API et services › Écran de consentement OAuth** (ou **Google Auth Platform › Branding**).
3. **Type d'utilisateur : Externe**, puis renseigner :
   - Nom de l'application : `Voyage`
   - E-mail d'assistance : votre adresse
   - Logo (facultatif, mais il impose une validation par Google)
   - **Domaines autorisés** : le domaine public de Voyage (ex. `voyage.example.com`)
   - Liens vers la **page d'accueil**, la **politique de confidentialité** et les **conditions d'utilisation** (obligatoires pour publier)
4. **Champs d'application (scopes)** : uniquement `openid`, `email` et `profile`. Ce sont des scopes « non sensibles » : pas d'audit de sécurité Google.
5. Tant que l'application est **en test**, seuls les **utilisateurs test** ajoutés (100 max.) peuvent se connecter. Pour ouvrir à tous : **Publier l'application** (validation rapide avec ces scopes).

---

## 4. Google Cloud : identifiants OAuth

Menu **API et services › Identifiants › Créer des identifiants › ID client OAuth**. Il faut **trois** identifiants dans le **même projet**.

### 4.1 Client « Application Web » → `GOOGLE_CLIENT_ID_WEB`

- Type : **Application Web**, nom : `Voyage Web`
- **Origines JavaScript autorisées** :
  - `https://voyage.example.com` (votre domaine public)
  - `http://localhost:8787` et `http://localhost` (tests en local)
- URI de redirection : aucune (le bouton Google fonctionne en popup).

Cet identifiant sert aussi à **Android** : sur Android, le jeton Google a pour audience l'identifiant **web**. Il est donc obligatoire même sans version web.

### 4.2 Client « Android » → `GOOGLE_CLIENT_ID_ANDROID`

- Type : **Android**, nom du package : `app.voyage.planner`
- **Empreinte SHA-1 du certificat de signature**. Il en faut une par clé de signature : créez un client Android par empreinte (même package).

| Clé | Comment obtenir la SHA-1 |
|---|---|
| **Debug** (chaque PC de développement) | `keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android` (Windows : `%USERPROFILE%\.android\debug.keystore`) |
| **Upload / release** (keystore « voyage_upload » de Codemagic) | `keytool -list -v -keystore voyage-upload.jks -alias <alias>` |
| **Google Play App Signing** (indispensable pour l'app installée depuis le Play Store) | Play Console › votre app › **Test et publication › Intégrité de l'application › Signature d'application** : copier la « Empreinte du certificat SHA-1 » de la **clé de signature d'application** |

Alternative : `cd android && ./gradlew signingReport` affiche les SHA-1 des configurations de signature connues de Gradle.

> Erreur `[28444] Developer console is not set up correctly` sur Android = SHA-1 ou package manquant/erroné, ou identifiant web absent.

### 4.3 Client « iOS » → `GOOGLE_CLIENT_ID_IOS`

- Type : **iOS**, ID du bundle : `app.voyage.planner`, ID de l'équipe Apple (Team ID) si demandé.
- Google affiche un **« Schéma d'URL iOS »** (`com.googleusercontent.apps.XXXX-yyyy`). Ajoutez-le dans `ios/App/App/Info.plist`, dans le `<dict>` principal :

```xml
<key>CFBundleURLTypes</key>
<array>
  <dict>
    <key>CFBundleURLSchemes</key>
    <array>
      <string>com.googleusercontent.apps.XXXX-yyyy</string>
    </array>
  </dict>
</array>
```

`SceneDelegate.swift` transmet déjà les ouvertures d'URL à Capacitor (`SceneDelegateProxy`) : rien d'autre à faire côté Swift.

---

## 5. Apple : Sign in with Apple

Obligatoire sur l'App Store dès qu'une connexion Google est proposée (règle 4.8). Nécessite un compte **Apple Developer** payant (99 €/an).

### 5.1 Pour l'app iOS

1. <https://developer.apple.com/account> › **Certificates, Identifiers & Profiles › Identifiers**.
2. Ouvrir (ou créer) l'**App ID** `app.voyage.planner` › cocher **Sign in with Apple** › Save.
3. Régénérer le profil de provisionnement (Codemagic le refait automatiquement avec la clé API App Store Connect).
4. Ajouter la capacité dans le projet iOS : Xcode › cible **App** › **Signing & Capabilities › + Capability › Sign in with Apple**. Cela crée `App.entitlements` avec :

```xml
<key>com.apple.developer.applesignin</key>
<array><string>Default</string></array>
```

(Sans Mac : créer ce fichier `ios/App/App/App.entitlements` et le référencer dans la configuration de build `CODE_SIGN_ENTITLEMENTS = App/App.entitlements`.)

Côté serveur, l'audience des jetons de l'app iOS est le bundle : `APPLE_BUNDLE_ID=app.voyage.planner` (valeur par défaut).

### 5.2 Pour la version web (facultatif)

1. **Identifiers › + › Services IDs** : identifiant `app.voyage.planner.web`, description `Voyage Web` → `APPLE_SERVICE_ID`.
2. Cocher **Sign in with Apple › Configure** :
   - Primary App ID : `app.voyage.planner`
   - **Domains** : `voyage.example.com`
   - **Return URLs** : `https://voyage.example.com/` → `APPLE_REDIRECT_URI` (la connexion se fait en popup, mais Apple exige une URL déclarée)
3. Sur Android, le bouton Apple n'est pas affiché (Apple n'y propose pas de connexion native).

### 5.3 Clé privée (révocation à la suppression d'un compte)

Apple impose de **révoquer** les jetons quand un utilisateur supprime son compte (règle 5.1.1(v)).

1. **Keys › +** : nom `Voyage Sign in with Apple`, cocher **Sign in with Apple › Configure** (Primary App ID `app.voyage.planner`) › Register.
2. Télécharger **une seule fois** le fichier `AuthKey_XXXXXXXXXX.p8` et noter le **Key ID** → `APPLE_KEY_ID`.
3. **Team ID** (en haut à droite du portail, 10 caractères) → `APPLE_TEAM_ID`.
4. Copier le `.p8` sur le serveur **hors du dépôt** (ex. `/etc/voyage/AuthKey_XXXXXXXXXX.p8`, droits `600`, propriétaire `voyage`) → `APPLE_PRIVATE_KEY_FILE`.

Sans cette clé, la connexion Apple fonctionne quand même ; seule la révocation automatique est désactivée.

> Par défaut, Apple n'est **pas** dans `AUTH_PROVIDERS` : le bouton est masqué et les routes `/api/auth/apple` répondent 403. Quand la configuration est prête, ajoutez `apple` à `AUTH_PROVIDERS`. `APPLE_SIGNIN=off` reste un interrupteur de secours pour le masquer même s'il est listé.
>
> **Rappel App Store (règle 4.8)** : si l'appli propose Google, Apple exige aussi « Se connecter avec Apple » avant toute publication sur l'App Store.

---

## 6. E-mail : lien et code de connexion

L'utilisateur saisit son adresse, reçoit un e-mail avec un **lien** (ouvre Voyage et connecte) et un **code à 6 chiffres** (à taper dans l'app). Usage unique, valable 15 minutes, 5 essais par code, limites de débit par IP et par adresse.

- **Développement** : `MAIL_TRANSPORT=log` (défaut) écrit le lien et le code dans la console du serveur.
- **Production** : créer un compte chez un service d'envoi transactionnel hébergé dans l'UE ou conforme RGPD, puis :
  - **Resend** : `MAIL_TRANSPORT=resend`, `RESEND_API_KEY`, `MAIL_FROM="Voyage <connexion@voyage.example.com>"` (domaine vérifié avec SPF/DKIM) ;
  - **autre fournisseur** (Brevo, Mailjet, relais SMTP…) : `MAIL_TRANSPORT=webhook` et `MAIL_WEBHOOK_URL` (+ `MAIL_WEBHOOK_SECRET`), qui reçoit `{ from, to, subject, text, html }` en JSON.
- `PUBLIC_URL` **doit** être l'adresse publique exacte : les liens ne sont jamais construits à partir de l'en-tête `Host` (sinon un attaquant pourrait faire envoyer un lien piégé).
- Liens dans l'app Android : les adresses `https://<domaine>/connexion-email` et `/invitation` sont déclarées dans le manifeste (`VOYAGE_SHARE_HOST`). Pour qu'elles s'ouvrent **directement** dans l'app sans choix, publier `/.well-known/assetlinks.json` (App Links) ; sur iOS, `apple-app-site-association` (Universal Links). Sinon le code à 6 chiffres suffit.

---

## 6 bis. Compte Voyage : adresse et mot de passe

Actif dès que `AUTH_MODE=accounts` **et** que `MAIL_TRANSPORT` est `resend` ou `webhook`, **sans** l'ajouter à `AUTH_PROVIDERS`. `PASSWORD_LOGIN=off` le coupe. Avec `MAIL_TRANSPORT=log`, l'inscription, la connexion par mot de passe et le mot de passe oublié répondent 403 et l'écran ne montre que Google : les codes ne sont pas écrits dans la console.

L'écran de connexion propose, sous Google :

- **Se connecter** avec l'adresse et le mot de passe ;
- **Créer un compte** (nom, adresse, mot de passe d'au moins 8 caractères) ;
- **Mot de passe oublié** : un code à 6 chiffres, valable 15 minutes.

Le mot de passe est stocké sous forme d'empreinte scrypt. L'ancien mot de passe **partagé** (`POST /api/auth/login`) répond toujours 410 en mode comptes.

**Même adresse que Google.** L'inscription n'ouvre pas de session et ne crée pas le compte : il reste en attente jusqu'au code reçu par e-mail. Tant que ce code n'est pas saisi, une connexion Google avec la même adresse crée le compte Google, et le code ne peut plus y accrocher le mot de passe. Une fois le code saisi, l'adresse est confirmée et Google avec la même adresse rejoint ce compte. Le code de mot de passe oublié confirme aussi l'adresse.

Quelqu'un qui crée un compte avec l'adresse d'une autre personne **ne récupère pas** ses voyages Google. Si l'adresse est déjà un compte, l'inscription répond la même chose que pour une adresse inconnue (même délai). Seule la boîte mail reçoit un message, sans code, qui invite à se connecter ou à demander un nouveau mot de passe.

Dans Profil, un compte Google peut **ajouter un mot de passe**. Changer le mot de passe déconnecte les autres appareils.

Le code de confirmation et le mot de passe oublié partent par `MAIL_TRANSPORT=resend` ou `webhook` (section 6). Ces deux valeurs sont aussi ce qui affiche le formulaire.

---

## 7. Variables d'environnement

Copier `.env.example` et remplir (jamais dans Git) :

| Variable | Obligatoire | Exemple / valeur |
|---|---|---|
| `AUTH_MODE` | oui | `accounts` (`password` = mode actuel) |
| `AUTH_PROVIDERS` | non | `google` (défaut). Liste : `google`, `apple`, `email` |
| `PUBLIC_URL` | oui | `https://voyage.example.com` |
| `NATIVE_APP` | pour l'app | `1` |
| `GOOGLE_CLIENT_ID_WEB` | pour Google | `xxxx.apps.googleusercontent.com` |
| `GOOGLE_CLIENT_ID_ANDROID` | pour Google Android | `xxxx.apps.googleusercontent.com` |
| `GOOGLE_CLIENT_ID_IOS` | pour Google iOS | `xxxx.apps.googleusercontent.com` |
| `APPLE_BUNDLE_ID` | non | `app.voyage.planner` (défaut) |
| `APPLE_SERVICE_ID` | pour Apple web | `app.voyage.planner.web` |
| `APPLE_REDIRECT_URI` | pour Apple web | `https://voyage.example.com/` |
| `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY_FILE` | révocation Apple | voir 5.3 |
| `APPLE_SIGNIN` | non | `off` pour masquer Apple même s'il est dans `AUTH_PROVIDERS` |
| `EMAIL_LOGIN` | non | `off` pour désactiver l'e-mail même s'il est dans `AUTH_PROVIDERS` |
| `PASSWORD_LOGIN` | non | vide = compte Voyage actif si `MAIL_TRANSPORT` n'est pas `log`. `off` pour le masquer |
| `MAIL_TRANSPORT`, `MAIL_FROM`, `RESEND_API_KEY` / `MAIL_WEBHOOK_URL` | pour l'e-mail en production | voir 6 |

Les identifiants Google sont publics (ils apparaissent dans l'app), mais restent propres à votre projet : on les met quand même en variables, pas dans le code.

Le serveur a maintenant des dépendances npm à l'exécution (`better-sqlite3`, `google-auth-library`, `jose`) : `npm ci --omit=dev` sur le serveur (le `Dockerfile` le fait). `better-sqlite3` est fourni précompilé (Linux, macOS, Windows ; Node ≥ 22).

---

## 8. Bascule : migration des voyages existants

1. **Sauvegarder** le dossier `data/`.
2. Attribuer les voyages existants à leur propriétaire (n'écrit que `data/accounts.db`, ne touche pas aux voyages, relançable sans risque) :

   ```bash
   node scripts/migrate-accounts.mjs --owner votre.adresse@gmail.com --data-dir ./data --dry-run   # simulation
   node scripts/migrate-accounts.mjs --owner votre.adresse@gmail.com --data-dir ./data
   ```

3. Redémarrer le serveur avec `AUTH_MODE=accounts` (et les variables ci-dessus).
4. Se connecter avec Google, Apple ou l'e-mail **de la même adresse** : le compte migré est relié automatiquement et retrouve tous les voyages.
5. Inviter les autres participants depuis chaque voyage : menu **⋯ › Participants › Lien « peut modifier »**.
6. Retour arrière possible à tout moment : `AUTH_MODE=password` (les comptes restent dans `accounts.db`, inutilisés).

---

## 9. Vérifications et dépannage

- `GET /api/health` renvoie `"authMode":"accounts"`.
- `GET /api/auth/status` et `GET /api/auth/providers` (publics) listent les fournisseurs actifs (`providers.google.enabled`, `providers.apple.enabled`, `providers.email.enabled`, `providers.password.enabled`). Par défaut, Google est à `true`. Le compte Voyage est à `true` seulement si `MAIL_TRANSPORT` est `resend` ou `webhook`.
- Au démarrage, le serveur signale une erreur si Google est activé sans identifiant client, et un avertissement si Google est activé sans Apple (règle App Store 4.8).
- Tests automatiques : `npm run test:accounts` (jetons Google/Apple simulés, isolation entre utilisateurs, invitations, lien magique, migration, RGPD).
- « Jeton Google destiné à une autre application » : l'identifiant utilisé par l'app n'est pas dans `GOOGLE_CLIENT_ID_*`.
- « Nonce expiré » (Apple) : plus de 10 minutes entre l'ouverture du bouton et la validation, ou serveur redémarré entre-temps ; réessayer.
- Bouton Google absent sur le web : origine non déclarée dans le client web (4.1) ou bloqueur de pub.
