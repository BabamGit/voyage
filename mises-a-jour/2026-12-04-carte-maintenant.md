# Mise à jour — 04/12/2026 — carte Maintenant

Bordereau pour grokbot. Le code est sur la branche `feat/carte-maintenant`. Il n’est pas sur `origin/main`. Rien n’est déployé. L’APK n’a pas été reconstruit.

## Pour l’utilisateur

En haut des voyages en cours, une carte « Maintenant » montre ce qui est utile à cette heure. Elle est calculée seulement avec l’heure et les voyages déjà enregistrés. Pas de géolocalisation, pas de nouvelle permission.

- Vol : de 4 h avant le départ jusqu’au décollage. Aéroport, terminal, porte si on la connaît, heure, numéro de vol, et la carte d’embarquement si elle est déjà dans le voyage.
- Arrivée à l’hôtel : le jour du check-in, à partir de 3 h avant (ou dès l’atterrissage du vol du jour, si c’est plus tôt) jusqu’à 23 h. Nom, adresse, bouton Itinéraire (Google Maps, Apple Plans sur iPhone), heure, téléphone cliquable, nom et numéro de confirmation.
- Départ de l’hôtel : le jour du check-out, de 6 h jusqu’à l’heure limite. L’heure limite, puis la prochaine étape (vol ou hébergement) avec son heure.
- Activité à heure fixe : de 2 h avant jusqu’au début. Nom, heure, adresse, Itinéraire, billet s’il est là.
- Sinon : la prochaine étape, par exemple « Demain 9 h 40 · vol vers Lisbonne ». S’il n’y a aucun voyage proche, la carte n’apparaît pas.

S’il y a plusieurs possibilités, c’est la plus proche dans le temps qui s’affiche. Un champ vide n’est pas montré. Un code PIN ou un code d’accès n’est jamais affiché.

La carte se rafraîchit à l’ouverture, au retour de l’application au premier plan, et toutes les 5 minutes. Elle suit la langue déjà choisie dans l’application. Le reste de l’écran reste en français. Un appui ouvre l’étape du voyage.

## Fichiers

- `src/now-card.js` — calcul (nouveau)
- `src/main.js` — carte en haut de l’accueil, rafraîchissement
- `src/style.css` — carte, clair et sombre
- `tests/now-card.test.mjs` — règles, limites horaires, voyage sans hôtel, champs manquants, fuseau
- `package.json` — `test:now` ajouté à `npm test`

Aucune dépendance nouvelle. Aucune variable d’environnement nouvelle.

## Tests

`npm test` : OK (code de sortie 0), y compris les 12 tests de la carte.

`npm run build` : OK.

Vérifié dans Chrome, écran de téléphone 390×844, Vite sur `http://127.0.0.1:5199`, voyages fictifs (pas le serveur). Les cinq cas s’affichent en français, en mode clair, et le vol aussi en mode sombre. Un appui sur la carte ouvre l’étape. Itinéraire ouvre Google Maps. Le téléphone est un lien `tel:`. La carte d’embarquement et le billet ouvrent la visionneuse. Le code PIN présent dans des notes d’essai n’apparaît pas.

À vérifier sur l’app, avec un vrai voyage du jour :

1. Dans les 4 h avant un vol, la carte montre l’aéroport, le terminal, la porte et la carte d’embarquement.
2. Le jour de l’arrivée, l’hôtel, l’adresse, Itinéraire et le téléphone.
3. Le jour du départ, l’heure limite et la suite.
4. Une activité qui commence dans les 2 h.
5. Sinon, la prochaine étape, ou rien si le voyage est loin.
