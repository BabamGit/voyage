# Mise à jour — 02/12/2026 — animation après la génération

Bordereau pour grokbot. Le code est dans le dossier de travail local. Il n’est ni commité ni poussé. Un `git pull` de `origin/main` ne contient pas ce changement.

## Pour l’utilisateur

Quand l’agent a fini le programme, l’écran « Votre voyage est prêt » se pose : la barre se remplit, l’avion (ou le train, ou la voiture) revient sur la piste avec une petite gerbe, puis le bouton Décoller.

Le décollage enchaîne sur la carte. L’avion part de l’aéroport, suit un arc, grossit en croisière et s’incline dans les virages. Le trajet déjà fait s’allume, la suite reste en pointillés. On voit le pays entier, puis la carte se rapproche à l’atterrissage. Le trait s’amincit à ce moment-là pour ne pas couvrir la ville. Les étapes apparaissent, et la voiture suit la route en regardant devant elle.

« Voir mon voyage sans le parcours » ne change pas. Avec « réduire les animations », le parcours reste court et sans mouvement de caméra.

Sur un téléphone (écran étroit, doigt, économie de données ou peu de cœurs), le même parcours est allégé. L’avion reste plus petit pour ne pas couvrir la carte. Le cadrage laisse de la place sous la pastille du haut. Le trait n’a plus de lueur, la voiture déplace la carte moins souvent, et les photos d’hôtel demandées à Google sont plus petites. Au décollage de l’écran « prêt », il y a quatre nuages au lieu de neuf, et le flou de la pastille, de l’avion et de la dissolution est retiré. Sur un grand écran, la lueur et le suivi fluide restent.

## Fichiers

- `src/journey.js` — rythme, caméra, inclinaison, pointillés, épingles
- `src/journey-motion.js` — calcul du rythme et de la caméra (nouveau)
- `src/route-style.js` — trait du parcours mis à jour en place
- `src/onboarding.js` — révélation « prêt » et enchaînement avec la carte
- `src/style.css` — révélation, décollage, épingles
- `tests/hotelroute.test.mjs`

Aucune dépendance nouvelle. Aucune variable d’environnement nouvelle.

## Tests

`npm test` : OK (code de sortie 0), après l’allègement téléphone.

Vérifié dans Edge (téléphone 390×844, Vite sur localhost:5174, voyage Paris–Nice fictif, pas le serveur) : la carte porte la classe du mode allégé. Au décollage la France est lisible, l’avion s’incline (~127°) et reste petit (échelle ~1,11, sans lueur). À l’approche le trait est fin, Nice et l’étape 1 restent visibles, la pastille ne recouvre pas le trajet. Ensuite la côte est cadrée et la voiture part. Le flou de la pastille est absent. Les nuages en trop sont masqués par la feuille de style. L’écran « Votre voyage est prêt » n’a pas été cliqué de bout en bout (il faut une vraie génération).

À vérifier sur l’app (un APK déjà installé ne change qu’après une reconstruction) :

1. Lancer une génération. À la fin, l’écran « prêt » se pose, puis Décoller enchaîne sur la carte.
2. L’avion traverse le trajet en arc, la carte reste lisible, puis se rapproche à l’arrivée.
3. La voiture va vers l’étape. Choisir un hôtel ou passer fonctionne comme avant.
4. « Voir mon voyage sans le parcours » ouvre le voyage directement.
