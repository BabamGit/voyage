# Mise à jour — 23/11/2026 — limite des voyages IA, archives, mois au questionnaire IA

Bordereau pour grokbot. Le code est dans le dossier de travail local, sur la branche `main`, au même commit que GitHub (`2854f72`). Il n’est ni commité ni poussé. Un `git pull` de `origin/main` ne contient pas ces changements : il faut prendre les fichiers modifiés de cette copie.

## Pour l’utilisateur

- Seuls les voyages générés par IA sont limités : 10 par compte. Un voyage créé à la main, une copie reçue ou une invitation ne compte pas. Supprimer un voyage généré par IA libère une place. `AI_TRIP_LIMIT=0` retire le plafond. La variable est facultative : sans elle, le plafond reste 10.
- Un voyage terminé peut être archivé (menu ⋯ → Archiver, ou le bouton sur sa carte). Il quitte l’accueil et les rappels, reste ouvrable dans « Voyages archivés », et peut être désarchivé. Rien n’est supprimé. Sur un voyage partagé, l’archivage est le même pour tout le monde. Une personne en lecture seule ne peut pas archiver.
- Un voyage archivé généré par IA occupe toujours une place dans la limite. Seule la suppression la libère.
- Dans « Organise-le pour moi », l’étape des dates propose aussi **Mois** : on choisit le mois et la durée. Le programme part le samedi de ce mois (ou le premier jour encore possible). Ces dates sont indicatives et restent modifiables. Le serveur reçoit toujours un début et une fin.
- Un menu sur le côté (bouton en haut à gauche) ouvre **Voyages en cours**, **Voyages archivés** et **Profil**. Les archives ont leur propre écran (`#/archives`). Le profil est l’écran des réglages (`#/profil`, l’adresse `#/parametres` reste valable).
- Le profil a un champ **Nom d’utilisateur** (120 caractères). En mode mot de passe, le nom reste sur l’appareil. En mode comptes, il est aussi enregistré sur le compte et s’affiche chez les participants.

## Fichiers

Modifiés : `README.md`, `package.json`, `server/index.js`, `server/accounts/routes.js`, `server/accounts/store.js`, `shared/ops.js`, `src/accounts.js`, `src/calendar.js`, `src/flightTracking.js`, `src/icons.js`, `src/main.js`, `src/onboarding.js`, `src/reminders.js`, `src/style.css`, `src/sync.js`, `tests/accounts.test.mjs`, `tests/ai.test.mjs`, `tests/datepicker.test.mjs`, `tests/flightstatus.test.mjs`, `tests/preferences.test.mjs`, `tests/settings.test.mjs`.

Nouveau : `tests/triplimit.test.mjs`.

`package.json` ajoute `npm run test:trips` dans la suite `npm test`. Aucune dépendance nouvelle.

## Mise en ligne

Suivre `docs/BRANCHES-ET-DEPLOIEMENT.md`.

1. Intégrer ce lot dans `main` sans force-push. `main` local et `origin/main` sont encore sur `2854f72` ; ces fichiers ne sont que des modifications non commitées.
2. Lancer `npm test`, puis `npm run build`. `npm ci` est inutile : les dépendances n’ont pas changé.
3. Sauvegarder le VPS, puis envoyer `dist/`, `server/` et `shared/`. Le `server/index.js` du dépôt devient `server/app.js` sur le VPS. Garder le lanceur `server/index.js` du VPS.
4. Ne pas modifier `voyage.env` ni les données (`DATA_DIR`). `AI_TRIP_LIMIT` peut être ajoutée plus tard ; sans elle, la limite est 10.
5. Ne pas construire l’APK.

## Tests déjà lancés

`npm run test:trips`, `npm run test:ai`, `npm run test:notes`, `npm run test:flights`, `npm run test:cal`, `npm run test:settings` et `npm run test:accounts` ont réussi. La suite complète `npm test` n’a pas été relancée. L’interface n’a pas été parcourue dans un navigateur.

## Ajout du 26/11/2026

- Le voyage d’exemple (boutons « Voir un exemple » / « Ajouter le voyage d’exemple ») est retiré de l’accueil, à la demande de l’utilisateur. `src/demo.js` reste dans le dépôt : le test `tests/native-notif.e2e.mjs` l’utilise.
- Texte du mode Mois du questionnaire IA : plus de double point après un mois abrégé (« 10 févr. »).
