# Branches et déploiement

Organisation décidée par Babam le 23/11/2026.

## `main` : l'appli complète, branche déployée
- `main` contient **toute** l'appli : serveur, IA, import de réservation, budget, comptes… **et** les animations
  (avion de chargement, « Décoller », nuages, parcours animé sur la carte, choix de l'hôtel).
- **Le site en production se déploie depuis `main`**, et seulement depuis `main`.
- On ne pousse jamais en force sur `main`.

## `parcours-anime` : le graphique seulement
- Branche de travail pour le **visuel uniquement** : animations, CSS, images, transitions.
- Elle part toujours de `main` (même base) ; elle ne contient en plus que des commits graphiques pas encore dans `main`.
- Fichiers concernés en général :
  - chargement, « Décoller », nuages : `src/onboarding.js`, `src/style.css` ;
  - parcours animé sur la carte : `src/journey.js` ;
  - choix de l'hôtel : `src/hotelroute.js`, `src/style.css`.
- Rien de non graphique ici (IA, serveur, import, données…) : ce travail va sur une branche dédiée fusionnée dans `main`.

## Faire entrer des changements graphiques dans `main`
1. Travailler et pousser sur `parcours-anime` (depuis Grok ou ailleurs).
2. Ouvrir une **pull request `parcours-anime` → `main`** sur GitHub, vérifier, fusionner.
3. Remettre `parcours-anime` à jour depuis `main` avant de continuer :
   `git checkout parcours-anime && git pull && git merge origin/main && git push` (fusion simple, pas de force).
4. Déployer `main` sur le VPS (sur demande explicite seulement).

## Autres travaux (non graphiques)
Branche dédiée depuis `main` (ex. `feat/…`, `fix/…`, `import-reservation`), tests verts (`npm test`),
puis pull request ou fusion dans `main`.

## Déploiement (VPS)
- Toujours depuis un `main` à jour et propre : `npm ci` (si dépendances changées), `npm test`, `npm run build`.
- Sauvegarde complète du VPS avant chaque mise en ligne, puis envoi de `dist/`, `server/`, `shared/`
  (`server/index.js` du dépôt devient `server/app.js` ; le lanceur `server/index.js` du VPS est conservé).
- `voyage.env` reste en `chmod 600`, propriétaire `voyage`. Aucune clé dans le dépôt ni dans les journaux.
- L'APK Android se construit séparément, sur demande.

Sauvegarde de l'ancien historique de `parcours-anime` avant la réorganisation :
branche et étiquette `backup/parcours-anime-20261123` (commit `394ae0c`).
