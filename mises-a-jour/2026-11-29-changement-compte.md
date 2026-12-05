# Mise à jour — 29/11/2026 — changement de compte Google

Bordereau pour grokbot. Le code est dans le dossier de travail local. Il n’est ni commité ni poussé. Un `git pull` de `origin/main` ne contient pas ce changement.

## Pour l’utilisateur

Après une déconnexion, choisir un autre compte Google n’affiche plus un long « Chargement… » le temps de retélécharger chaque voyage l’un après l’autre. L’accueil apparaît dès que la liste est connue (nom, dates, nombre d’étapes). Le détail de chaque voyage arrive ensuite, en parallèle.

La déconnexion oublie aussi le compte Google mémorisé sur l’appareil, pour que le choix du compte suivant s’ouvre tout de suite.

Les cartes déjà téléchargées pour le hors-ligne ne sont plus effacées à la déconnexion : ce vidage bloquait. Les voyages en cache sur l’appareil le sont toujours si la case est cochée.

## Fichiers

Modifiés : `src/main.js`, `src/accounts.js`, `src/sync.js`, `server/index.js`, `public/sw.js`, `tests/accounts.test.mjs`, `package.json`.

Nouveau : `tests/syncpull.test.mjs`, ce bordereau.

Aucune dépendance nouvelle. Aucune variable d’environnement nouvelle.

## Tests

`npm test` : OK (dont comptes, synchro parallèle, limite IA, partage).

À vérifier sur l’app : Profil → Se déconnecter → autre compte Google. L’accueil doit revenir sans rester longtemps sur « Chargement… ». Ouvrir un voyage juste après doit afficher son contenu.
