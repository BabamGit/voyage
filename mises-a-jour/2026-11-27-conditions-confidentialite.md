# Mise à jour — 27/11/2026 — conditions et confidentialité

Bordereau pour grokbot. Le code est dans le dossier de travail local. Il n’est ni commité ni poussé. Un `git pull` de `origin/main` ne contient pas ce changement.

## Pour l’utilisateur

Une page regroupe les conditions d’utilisation et la politique de confidentialité. Le texte affiché est provisoire : « sera ajouté ici ». Le texte définitif se met dans `shared/legal.js` (chaîne `text` de chaque section, une ligne vide = un nouveau paragraphe). `LEGAL_UPDATED` reste vide tant qu’il n’y a pas de date à afficher.

Dans l’appli : Profil → Conditions et confidentialité (`#/mentions`). Les deux textes sont aussi sur l’écran de connexion.

Adresses publiques, sans mot de passe, pour les stores et l’écran Google :

- `/mentions`
- `/mentions#conditions` (raccourci `/conditions`)
- `/mentions#confidentialite` (raccourci `/confidentialite`)

Le reste de l’appli reste fermé sans connexion.

## Fichiers

Nouveaux : `shared/legal.js`, `src/legal.js`, `tests/legal.test.mjs`, ce bordereau.

Modifiés : `src/main.js`, `src/style.css`, `src/accounts.js`, `src/native.js`, `server/index.js`, `server/auth.js`, `server/pages/login.html`, `public/sw.js`, `package.json`.

Aucune dépendance nouvelle. Aucune variable d’environnement nouvelle.

## Ajout — compte illimité

Les adresses listées dans la variable d’environnement `UNLIMITED_AI_EMAILS` (adresses vérifiées, séparées par des virgules ; Google, Apple ou lien e-mail) n’ont pas de plafond de voyages générés par IA. Les autres comptes restent à 10, ou à la valeur de `AI_TRIP_LIMIT`. Ces comptes ne sont pas non plus freinés par le rythme de génération ni par le plafond quotidien commun, et leurs générations ne consomment pas ce plafond. Une seule génération à la fois reste exigée.

Modifié : `server/index.js`, `tests/triplimit.test.mjs`.

## Tests

`npm run test:trips` : 6 tests OK, dont un compte d’exemple (`unlimited@example.com` via `UNLIMITED_AI_EMAILS`) sans plafond.

## Ajout — créer un voyage

« Créer un voyage » (accueil vide, bouton en bas, premier lancement) ouvre d’abord la question : le faire nous-mêmes, ou par l’agent. Le bouton séparé « Organise-le pour moi » n’est plus sur l’accueil. Rejoindre avec un code reste à part.

Fichiers : `src/main.js`, `src/onboarding.js`, `tests/settings.test.mjs`.

## Ajout — test de partage sous Windows

`tests/share.test.mjs` ne vérifie plus les droits `0600` quand `process.platform === 'win32'`. Windows ne les applique pas. Rien d’autre n’a changé dans ce test. `npm test` complet est passé ensuite. L’APK debug a été reconstruit localement. Pas de commit, pas de push, pas de déploiement.

`npm run test:legal` : 4 tests OK, dont la page publique `/mentions` sans connexion.

## Ajout — calendrier de l’agent

Sur l’étape des dates, Dates, Mois et Durée restent affichés au-dessus du calendrier, même quand on fait défiler les mois. La dernière question devient « Décris-moi en une phrase ce que tu aimerais ». Le champ envoyé reste `wishes`.

Fichiers : `src/onboarding.js`, `src/style.css`, `tests/settings.test.mjs`.

`npm test` complet est passé après ce changement. Pas de commit, pas de push, pas de déploiement.

## Ajout — programme de l’agent

L’agent ne propose plus de restaurant, de déjeuner ni de dîner dans les activités. Un marché ou une dégustation reste possible. Avant un vol qui part de l’endroit visité, intérieur ou international, la dernière activité se termine assez tôt pour le trajet jusqu’à l’aéroport (depuis cette activité, ou l’hôtel si elle n’a pas de lieu) plus 2 h sur place. Le vol aller du premier jour ne vide pas le jour d’arrivée.

Fichiers : `server/ai.js`, `src/onboarding.js`, `tests/ai.test.mjs`.

`npm test` complet est passé après ce changement. Pas de commit, pas de push, pas de déploiement.

## Ajout — location de voiture

L’agent propose une location quand le voyage en a besoin : roadtrip, région, souhait explicite, et aussi campagne, côte, île, plages ou parcs loin de la ville, ou plusieurs étapes sans train pratique. Un séjour dans une seule grande ville bien desservie reste sans voiture. « Sans voiture » n’en met pas.

La taille suit le nombre de voyageurs et le type de voyage. Deux personnes en ville : citadine. Un circuit ou un groupe plus nombreux : compacte, berline, SUV, familiale 7 places ou minibus 9 places. Au-delà de 9 personnes, un second véhicule. La prise est après l’arrivée, la restitution au moins 2 h avant le vol qui quitte l’endroit visité. Le prix est pour le véhicule, pas par personne.

Fichiers : `server/ai.js`, `src/aiconvert.js`, `tests/ai.test.mjs`.

`npm test` complet est passé après ce changement. Pas de commit, pas de push, pas de déploiement.

## Mise en ligne

Suivre `docs/BRANCHES-ET-DEPLOIEMENT.md`. Le code reste local tant qu’il n’est pas sur `origin/main`. Ne pas déployer tant que le texte définitif n’est pas dans `shared/legal.js`, sauf si la page provisoire suffit pour préparer les fiches des stores.
