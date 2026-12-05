# Mise à jour — 26/11/2026 — consigne « mets à jour l'appli »

Bordereau pour grokbot. Le code est dans le dossier de travail local. Il n’est ni commité ni poussé. Un `git pull` de `origin/main` ne contient pas ce changement.

## Pour l’utilisateur

L’écran de connexion Android s’ouvre (mode comptes, bouton Google). Le bouton échouait après le choix du compte : l’activité de l’appli ne relaie pas la deuxième autorisation Google. Le bouton s’arrête maintenant au jeton d’identité, celui que le serveur vérifie.

La connexion Google refuse encore un APK de débogage tant que l’empreinte SHA-1 de la clé qui l’a signé n’est pas ajoutée au client OAuth Android (`app.voyage.planner`) dans Google Cloud. Chaque poste de développement a sa propre clé de débogage : récupérer l’empreinte localement avec `keytool` (voir NATIVE-APP.md), sans la documenter dans le dépôt.

`AGENTS.md` décrit comment construire l’APK quand l’utilisateur dit « mets à jour l'appli ». Pas de commit, pas de push, pas de déploiement.

## Fichiers

Modifiés : `AGENTS.md`, `src/accounts.js`, `tests/accounts.test.mjs`, `tests/security.test.mjs`, `tests/localnotif.test.mjs`, `NATIVE-APP.md`.

Nouveau : ce bordereau.

Aucune dépendance nouvelle. Aucune variable d’environnement du serveur. `JAVA_HOME` et `ANDROID_HOME` sont déjà des variables de l’utilisateur Windows, hors dépôt.

## Mise en ligne

Suivre `docs/BRANCHES-ET-DEPLOIEMENT.md` seulement si ce fichier doit partir avec un autre lot. Ce changement n’a pas à être déployé seul : il ne concerne pas le VPS. Ne pas construire l’APK pour cette mise à jour de consigne.

## Ajout — l’appli ne demande plus la connexion

L’APK debug construit plus tôt dans la journée venait de `npm run build`, pas de `npm run build:native`. Sans `VITE_API_BASE`, l’appli Android ne connaît pas le serveur : au lancement elle n’affiche pas l’écran de connexion et ouvre les données locales.

`AGENTS.md` : l’étape 5 de « mets à jour l'appli » est maintenant `npm run build:native`. Le code de l’écran de connexion n’a pas changé. `.env.native` n’a pas été modifié.

`tests/security.test.mjs` : la lecture de `safeNext` dans `login.html` accepte aussi les fins de ligne Windows, sinon `npm test` s’arrête sur ce PC avant la fin de la suite.

`tests/localnotif.test.mjs` : le bundle temporaire va dans le dossier temporaire du système, pas dans `/tmp` (ce chemin n’existe pas sous Windows).

À vérifier : installer le nouvel APK, le lancer sans session déjà enregistrée, et voir l’écran de connexion. Une session déjà gardée sur le téléphone ouvre encore l’appli directement. Se déconnecter dans Profil pour revoir l’écran.

## Tests déjà lancés

`npm run test:accounts` : 30 tests, dont le garde-fou Android sur le jeton Google. `npm test` passe sécurité, notifications, IA, calendrier, paramètres et idées, puis s’arrête dans `tests/share.test.mjs` : le fichier de partage est en mode `0666` sous Windows, le test attend `0600`. Ce contrôle n’a pas été modifié.

## APK

Reconstruit avec `npm run build:native`, puis `npx cap sync android`, puis `.\gradlew.bat assembleDebug`.

`android\app\build\outputs\apk\debug\app-debug.apk` — 8 746 835 octets, 26/11/2026 18:34. Il contient l’adresse du serveur et le correctif Google. À installer à la place de l’APK précédent. La connexion Google reste refusée par Google tant que l’empreinte SHA-1 de ce PC n’est pas dans le client OAuth Android.
