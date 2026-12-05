# Mise à jour — 30/11/2026 — menu, profil et paramètres

Bordereau pour grokbot. Le code est dans le dossier de travail local. Il n’est ni commité ni poussé. Un `git pull` de `origin/main` ne contient pas ce changement.

Le lot « compte Voyage » du même jour est déjà sur `origin/main`. Ce bordereau ne porte que le menu.

## Pour l’utilisateur

Le menu latéral (bouton menu) se termine par **Se déconnecter** quand une session est ouverte. La confirmation et l’option d’effacer le cache de cet appareil sont les mêmes qu’avant. Ce bouton n’est plus dans la feuille Compte.

**Déconnecter tous les appareils** reste dans Profil → Compte et appareils.

L’engrenage s’appelle **Paramètres**. Il ouvre la langue, le thème, le retour haptique, les notifications, le suivi des vols, et les conditions. Les badges n’y sont plus.

**Profil** (dans le menu) ouvre le nom, les goûts, les badges (la même grille que la page Badges), et le compte. Il n’affiche plus la langue, le thème, ni les autres réglages. L’icône médaille de l’accueil ouvre encore la page Badges.

Les conditions et la confidentialité sont sous Paramètres, plus sous Profil.

## Fichiers

Modifiés : `src/main.js`, `src/style.css`, `src/accounts.js` (commentaire seulement), `tests/settings.test.mjs`, `tests/legal.test.mjs`.

Aucune dépendance nouvelle. Aucune variable d’environnement nouvelle.

## Tests

`npm test` : OK (code de sortie 0). `npm run test:legal` relancé ensuite : OK.

Écran cliqué dans Edge (serveur factice local, pas le port 8787) : l’engrenage ouvre Paramètres (langue, thème, haptique, conditions) ; Profil ouvre le nom, les goûts, la grille des badges et le compte ; Paramètres n’a plus de badges ; la page Badges (icône médaille) montre la même grille ; « Se déconnecter » est dans le menu et ouvre la confirmation ; la feuille Compte n’a plus ce bouton et garde « Déconnecter tous les appareils ».

À vérifier sur l’app (l’écran est dans l’appli : un APK déjà installé ne change qu’après une reconstruction) :

1. Menu : « Se déconnecter » en bas, seulement si une session est ouverte. La feuille qui suit propose d’effacer le cache.
2. Profil → Compte et appareils : plus de bouton « Se déconnecter ». « Déconnecter tous les appareils » est encore là.
3. L’engrenage ouvre Paramètres (langue, thème, haptique), sans badges. Le menu Profil ouvre le nom, les goûts et la grille des badges. Les deux listes ne se répètent pas.
