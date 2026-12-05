# Mise à jour — 04/12/2026 — carte Maintenant fusionnée avec la refonte

Fusion de la carte « Maintenant » de Grok Build (`now-card.js`, règles horaires) avec l’accueil de la refonte mobile. Branche `feat/refonte-mobile`. Rien n’est déployé, l’APK n’est pas reconstruit.

## Ce qui change pour l’utilisateur
- Une seule carte « Maintenant » en tête de l’accueil, dans le design de la refonte (dégradé pêche, mode nuit violet). L’ancienne carte « Prochain vol » en double est supprimée.
- Les règles viennent de `now-card.js` : vol (4 h avant, avec tracé, terminal, porte, carte d’embarquement ou « Ajouter la carte »), arrivée à l’hôtel, départ de l’hôtel, activité, sinon la prochaine étape.
- Une activité reste affichée pendant qu’elle se déroule (durée connue, sinon 1 h).
- Un hôtel sans heure d’arrivée donne une carte le jour J (15 h supposées, aucune heure affichée).
- Repli : s’il n’y a rien d’horaire, « En cours · Jour n sur N » ou « Prochain départ » (home-now.js) ; sinon aucune carte.
- La carte se rafraîchit toutes les 5 minutes et au retour au premier plan, sur place : l’écran n’est pas refait, le défilement est gardé et l’animation d’entrée n’est pas rejouée.
- Plus de petit titre en `var(--primary)` sur fond pastel : les textes de la carte utilisent l’encre de la carte (contraste AA).

## Correctifs de confidentialité
- Plus aucun digicode ou code porte dans les lignes ni dans le lien Itinéraire (le filtre ignorait les listes).
- « pin 4521 » en minuscules et « Code: 1234 » (champ nom du client, ou texte) ne sont plus affichés. Pas de faux positif sur « Gîte des Pins » ou « rue du Pin 75012 ».

## Fichiers
`src/now-card.js`, `src/main.js` (carte, emplacement `#nowSlot`, rafraîchissement), `src/mobile.css`, `src/style.css` (ancien style retiré), `tests/now-card.test.mjs` (17 tests), `package.json` (`test:now`).
