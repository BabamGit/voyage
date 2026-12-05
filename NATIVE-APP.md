# Voyage — application native (App Store / Play Store)

Ce dépôt contient l’application web et son habillage mobile **Capacitor 8**.
Le code web est réutilisé tel quel : la même interface tourne dans l'app iPhone/Android.

## 1. Ce qui a été fait

| Élément | Détail |
|---|---|
| Capacitor | `@capacitor/core`, `cli`, `android`, `ios` (8.6). Projets générés : `android/` et `ios/` (iOS en Swift Package Manager, pas de CocoaPods). |
| Identifiant | `app.voyage.planner` (**provisoire** : à choisir définitivement avant la 1re publication, il ne pourra plus changer). Nom affiché : « Voyage ». |
| Adresse du serveur | Nouveau module `src/native.js`. Variable de build `VITE_API_BASE` (copier `.env.native.example` vers `.env.native`, non versionné). Vide = comportement web actuel (appels relatifs `./api`). Renseignée = tous les appels `/api` et le temps réel (SSE) partent vers ce serveur. |
| Connexion dans l'app | La page `/login` du serveur n'est pas accessible depuis l'app : un écran de connexion intégré s'affiche. Le serveur renvoie un **jeton** (= la session, 90 jours, révocable par « Déconnecter tous les appareils »), envoyé en `Authorization: Bearer`. Bouton « Continuer hors-ligne » si le serveur est injoignable. |
| Serveur | Variable `NATIVE_APP=1` (désactivée par défaut → rien ne change) : CORS pour `capacitor://localhost` (iOS), `https://localhost` / `http://localhost` (Android) + `CORS_ORIGINS` (liste séparée par des virgules) ; jeton Bearer accepté ; `?access_token=` accepté **uniquement** sur les flux `/events` (EventSource ne peut pas envoyer d'en-tête). Pas de cookies cross-origin (pas de `SameSite=None`), donc pas de risque CSRF supplémentaire. |
| Fonctions natives | Barre d'état, écran de démarrage, bouton retour Android (ferme la feuille ouverte, sinon revient à la page précédente ou à l'accueil), **partage natif** des fichiers (export .voyage/.json, calendrier .ics, cartes d'embarquement → Fichiers, AirDrop, mail…), **retour haptique** (Haptics ; désactivable dans **Paramètres**, préférence `voyage.haptics`, aussi respectée par `navigator.vibrate` sur le web). Service worker et Web Push désactivés dans l'app (inutiles / non supportés dans la WebView). |
| **Rappels en notifications locales** | Nouveau module `src/localnotif.js` (@capacitor/local-notifications). Les rappels existants (X min/h avant un vol, récap de la veille à 19 h) sont **programmés dans le système du téléphone** : ils arrivent app fermée, en mode avion, sans serveur, et survivent à un redémarrage. Détails section 1 bis. |
| Icônes / splash | `scripts/gen_native_assets.py` (même dessin que les icônes PWA, en 1024 px) → `assets/` → `npm run assets` (@capacitor/assets) : 74 fichiers Android, 7 iOS, mode sombre inclus. |
| Builds | APK debug : `npm run android:debug`. `codemagic.yaml` : iOS → TestFlight, Android → Play (test interne), et un APK debug sans compte. |
| Signature Android | `android/app/build.gradle` lit le keystore fourni par Codemagic (`CM_KEYSTORE_*`) ; `versionCode` = `BUILD_NUMBER`. |

Plugin installé mais **pas encore exploité à fond** : `@capacitor/filesystem` (utilisé pour le partage ; à étendre au stockage hors-ligne).

## 1 bis. Notifications locales (rappels de vol)

- **Même logique que le web** : `upcomingReminders()` de `src/reminders.js` (réglage par vol avec la cloche, rappel par défaut des nouveaux vols, récap de la veille). Dans l'app, ces rappels sont confiés au système au lieu du service worker / Web Push.
- **Toucher la notification** → ouvre la carte d'embarquement du vol (ou l'élément), exactement comme la notification web push. Marche aussi au démarrage à froid (Capacitor garde l'événement jusqu'à l'écoute).
- **Reprogrammation automatique** à chaque changement : édition d'un vol, réglage d'un rappel, mise à jour en temps réel venue d'un autre appareil, suppression d'un vol ou d'un voyage, retour dans l'app. Les notifications devenues fausses sont annulées (identifiant dérivé du contenu : nouvelle heure = nouvelle notification, l'ancienne est supprimée).
- **Pas de doublon** : un rappel programmé dont l'heure est passée est considéré comme affiché ; un rappel « en retard » (ex. 3 h avant, posé 1 h avant le vol) s'affiche immédiatement une seule fois.
- **Limite iOS** : 64 notifications en attente par app → on programme les 60 plus proches (les suivantes au fil des resynchronisations).
- **Autorisation** : jamais au lancement. Demandée quand l'utilisateur choisit un rappel (cloche d'un vol, rappel à l'enregistrement d'un vol) ou touche « Activer » dans *Notifications*. Android 13+ : permission `POST_NOTIFICATIONS` ; iOS : alertes, sons, badges.
- **Android 12+, heure exacte** : la permission `SCHEDULE_EXACT_ALARM` est déclarée, mais refusée par défaut sur Android 14+. Sans elle, Android peut retarder un rappel de quelques minutes (le plugin repasse en alarme inexacte). Le panneau *Notifications* affiche alors « Heure exacte non autorisée » avec un bouton **Autoriser** qui ouvre le réglage « Alarmes et rappels ». On n'utilise pas `USE_EXACT_ALARM` (réservé par Google Play aux applis réveil/agenda).
- **Canal Android** « Rappels de vol » (importance haute, vibration) et petite icône blanche `ic_stat_voyage` (générée par `scripts/gen_native_assets.py`).
- **Réglages** : dans l'app, le panneau indique « Activées, même application fermée — programmés sur ce téléphone, même hors-ligne et sans serveur » ; l'option *Modifications des voyages* (alertes envoyées par le serveur en Web Push) est masquée tant que le push natif n'existe pas.
- **Web inchangé** : sur navigateur/PWA, tout passe toujours par le service worker et Web Push.
- **Tests** : `npm run test:notif` (9 tests de la planification) ; `tests/native-notif.e2e.mjs` (Chrome headless avec faux pont Capacitor Android : autorisation, programmation, heure exacte, édition, toucher, suppression).
- **Limites connues** : sur Android, « Forcer l'arrêt » de l'app efface ses alarmes jusqu'à sa réouverture ; certains fabricants (Xiaomi, Huawei…) peuvent retarder les rappels si l'optimisation de batterie est active. Les vols sans fuseau horaire connu sont programmés à l'heure locale du téléphone au moment de la synchronisation (resynchronisé à chaque retour dans l'app). Pas encore testé sur un vrai téléphone.

## 1 ter. Premier lancement et « Organise-le pour moi » (IA)

- **Premier lancement** (aucun voyage et `voyage.onboarded` absent du stockage local) : écran plein avec deux grandes cartes, **« Je construis mon voyage »** (le formulaire habituel : on ajoute soi-même chaque étape) et **« Organise-le pour moi »** (IA), plus un lien « Passer ». Un utilisateur qui a déjà des voyages ne le voit jamais.
- **Ensuite** : le bouton « Nouveau voyage » propose les deux mêmes choix, et l'accueil vide a un bouton « Organise-le pour moi ».
- **Questionnaire pas à pas** (une question par écran, barre de progression, retour, bouton « Suivant ») : destination → nombre de personnes → dates précises *ou* nombre de jours (dates indicatives, modifiables ; **60 jours max**) → budget (« Combien voulez-vous dépenser sur place ? » : petit / moyen / confort, chacun avec ce qu'il faut attendre ; la consigne du modèle ajoute un ordre de grandeur de l'hébergement par personne et par nuit) → envies (choix multiples) → hébergement → aéroport de départ (CDG par défaut) et souhaits libres (facultatifs) → « Créer mon voyage ».
- **Calendrier de dates** (façon Google Flights) : mois en liste verticale, semaine du lundi au dimanche, jours passés grisés ; on touche le départ puis le retour (cercles pleins, bande continue entre les deux) ; résumé « 19 nov. → 27 nov. · 9 jours » ; au-delà de 60 jours après le départ, les jours sont désactivés ; toucher avant le départ le remplace. Clair et sombre. Code : `src/calendar.js`.
- **Idées d'activités** (parcours « Je construis mon voyage ») : dans un voyage vide, la mise en avant « Ajouter un hôtel » est remplacée par une liste « Idées d'activités à {destination} ». Le bloc est **toujours** dans le Programme (sous les journées, version compacte de 3 idées, repliable, aussi quand un jour est sélectionné) et en bas de l'onglet **Activités**, désormais toujours visible. Destination des idées : ville choisie dans le bloc > destination du voyage > ville du premier lieu localisé > nom du voyage. Rien trouvé (ex. voyage « test ») : « Aucune idée trouvée pour « test » » + champ Ville (la ville choisie est gardée pour ce voyage et devient sa destination s'il n'en a pas). États chargement / hors-ligne / erreur avec « Réessayer ». Source : fiches « À voir / À faire » de **Wikivoyage** (français, sinon anglais), article de la destination + articles proches ; gratuit, sans clé, sans IA, cache 7 jours (`src/suggestions.js`). Un appui ouvre le formulaire **Activité** prérempli (nom, lieu localisé, description, horaires, prix, lien) ; les idées déjà ajoutées disparaissent. L'ajout d'hôtel reste disponible (bouton « Hôtel », bouton +).
- **Paramètres** (`#/parametres`, roue dentée en haut de l'accueil, à la place de l'ancien bouton thème) : thème Automatique / Clair / Sombre (`voyage.theme`), retour haptique (`voyage.haptics`, activé par défaut), accès aux notifications et au compte (déconnexion, retiré du bas de l'accueil). **Import de voyage supprimé** (bouton de l'accueil et code de restauration) ; l'export par voyage reste.
- **Partager un voyage** (menu ⋯ du voyage → « Partager ») : choix « Inclure les prix » / « Inclure les notes », puis « Créer le code » → feuille avec le **code** en grand (ex. `K7P-4QX`, toucher pour copier), le **lien** `https://<serveur>/s/K7P4QX` et « Partager… » (feuille de partage Android/iOS via `@capacitor/share`, `navigator.share` sur le web, sinon copie). C'est une **copie en lecture seule** valable 30 jours : la personne qui la reçoit l'ajoute à ses voyages et la modifie librement ; les modifications suivantes ne sont pas synchronisées. **Jamais partagés** : documents joints et cartes d'embarquement, numéros de confirmation (`bookedRef`) et état « Réservé », identifiants internes, rappels/notifications. Prix et notes : inclus par défaut, désactivables.
- **Rejoindre avec un code** : sur l'accueil (lien sous les voyages, ou dans l'état vide), dans « Nouveau voyage » (+) et sur l'écran de bienvenue. Saisie tolérante (minuscules, sans tiret, ou lien collé) → aperçu (nom, dates, destination, nombre d'éléments par type) → « Ajouter à mes voyages ». Le lien `/s/<code>` ouvert dans un navigateur affiche une page d'aperçu publique (rendue par le serveur, sans script, `noindex`) avec « Ajouter à mes voyages » (→ `/?partage=<code>`, connexion puis même aperçu dans l'appli web). Appli native sans serveur joignable : « Le partage sera disponible quand l'appli sera en ligne ».
- **Serveur** (`server/share.js`) : `POST /api/share` (session obligatoire, JSON ≤ 512 Ko, instantané stocké ≤ 400 Ko, 20 partages/h par session + 30/h par IP, 2 000 partages actifs max) nettoie le voyage côté serveur (`cleanTrip` + retrait des champs privés) et l'écrit dans `data/shares/<CODE>.json` (écriture atomique sans écrasement, fichier 0600, purge horaire des partages expirés). `GET /api/share/<code>` et `/s/<code>` sont publics (le code fait office de clé de lecture) : 6 caractères parmi 31 sans ambiguïté (pas de 0/O/1/I/L, ≈ 887 millions de codes), tirage sans biais, 40 lectures/h par IP, 10 codes inconnus/h par IP et 400/h au total (anti-énumération). `SHARE_PUBLIC=0` impose en plus une session pour lire un partage. Les anciens liens `/t/<id>` restent supprimés. Tests : `npm run test:share` (14 tests).
- **Lien profond Android** : `intent-filter` `https://<domaine>/s/…` avec `android:autoVerify="false"` (Android propose « Ouvrir avec Voyage »). Le domaine vient de `VOYAGE_SHARE_HOST`, sinon de `VITE_API_BASE` dans `.env.native` via `manifestPlaceholders.shareHost` (`android/app/build.gradle`). **Il faudra le domaine public** : le mettre dans `.env.native`, et pour des App Links vérifiés (ouverture directe sans choix) passer `autoVerify` à `true` et publier `/.well-known/assetlinks.json` (empreinte SHA-256 du certificat de signature) sur ce domaine. iOS : Universal Links (Associated Domains + `apple-app-site-association`) à faire avec le compte Apple.
- **Badges** (`#/badges`, icône médaille en haut de l'accueil et Paramètres → Badges) : 15 badges calculés localement à partir des voyages (`src/badges.js`, sans serveur) — voyages terminés, pays (dernier segment du lieu), continents (d'après les coordonnées), kilomètres (vols et trajets, distance à vol d'oiseau), vols, long-courrier (> 5 000 km), ferry, road trip (location de voiture), nuits d'hébergement, voyage le plus long, activités ; organisation : voyages préparés, étapes dans un voyage, étapes réservées. Paliers bronze / argent / or, progression « 3/5 pays » pour les badges verrouillés. Seuls les voyages et éléments **passés** comptent pour les badges de voyage. Toast « Nouveau badge » à l'accueil (vibration selon le réglage haptique), badges vus dans `voyage.badgesSeen`. Tests : `npm run test:badges`.
- **Toutes les dates de l'app utilisent ce calendrier** (jamais le sélecteur natif Android/iOS) : `src/datepicker.js`. Chaque champ date est un bouton qui affiche la date en français (« jeu. 19 nov. 2026 ») et ouvre le calendrier dans une feuille (bouton retour Android = fermer le calendrier seulement). Mode **période** pour les paires (début/fin du voyage, arrivée/départ d'un hébergement en nuits, prise/restitution d'une voiture de location), mode **date unique** pour le reste (vol, activité, ferry, transfert : un appui choisit et ferme). Pour les éléments d'un voyage, le calendrier s'ouvre sur la période du voyage, signalée par un petit trait ; les dates hors voyage et passées restent permises comme avant. Jours passés désactivés seulement pour un nouveau voyage. Bouton « Effacer » (dates facultatives). Les heures restent des champs heure classiques.
- **Activités par jour** (plus de question « rythme » ; **repas non comptés**) : 1 à 2 selon le temps disponible et les trajets — 0 à 1 les jours de grand trajet, le jour d'arrivée et le jour du départ, 2 les jours pleins sur place. Demandé au modèle dans la consigne **et imposé côté serveur** : 2 activités au plus par jour, 1 au plus le premier et le dernier jour du voyage (les activités en trop sont retirées ; les repas, catégorie `repas`, sont limités à 3 par jour). Un ancien champ `pace` envoyé par une vieille version de l'appli est accepté et ignoré. Parmi ces 1 à 2 activités, le serveur garde d'abord les incontournables (`must_see`, demandés au modèle), puis celles qui correspondent aux envies du questionnaire, puis l'ordre proposé.
- **Voyages longs (jusqu'à 60 jours)** : au-delà de 10 jours, le programme est généré **par parties de 10 jours max** (ex. 60 j = 6 parties), 3 appels en parallèle au plus ; chaque lot reçoit ce qui a déjà été prévu (hébergements, activités) pour éviter les répétitions. Vol aller dans la première partie, retour dans la dernière ; hébergements fusionnés (même nom + dates qui se suivent, 20 max). Une partie qui échoue est relancée une fois, sinon toute la génération échoue proprement (les autres appels sont annulés). Délai global proportionnel au nombre de lots (120 s par appel, 2 tentatives par lot). Une génération longue compte pour **une seule** génération dans les limites. L'écran d'attente prévient : « jusqu'à 2 minutes ». Jusqu'à 10 jours : un seul appel.
- **Nouvelle tentative automatique** (y compris pour un voyage d'une seule partie) : si l'appel au modèle dépasse 120 s ou échoue de façon passagère (429, 5xx, erreur réseau, réponse illisible ou vide), le serveur relance une 2e fois ; délai global de 4 min pour une partie unique. Pas de relance sur une autre erreur 4xx (requête refusée, clé invalide). Le journal ne note que la nature de l'erreur, jamais la clé. Côté appli, la requête n'a pas de délai (seul « Fermer » l'interrompt) et l'écran d'attente affiche « Encore un instant… » après environ 100 s. Le proxy doit laisser au moins 4 min à `/api/ai/plan`.
- **Résultat** : un vrai voyage, au même format qu'un voyage fait à la main (vols aller/retour, hébergement, activités datées et placées sur la carte, prix marqués « estimés »). Les lieux sans coordonnées fiables sont géocodés (OpenStreetMap, 1 requête/s, 20 lieux et 35 s max) ; sinon ils restent « à préciser ».
- **Hors-ligne / pas connecté / IA désactivée** : message clair en français, et bouton « Créer le voyage moi-même » qui ouvre le formulaire déjà rempli (destination, dates). Dans l'APK actuel (serveur pas encore à jour), c'est ce qui s'affiche : le questionnaire marche, la génération affiche le message.
- **Serveur** : `GET /api/ai/status` et `POST /api/ai/plan` (`server/ai.js`), connexion obligatoire, corps limité à 8 Ko, demande validée (1 à 20 voyageurs, 60 jours max, pas de dates passées). Limites : 6 générations d'affilée par session puis 1 toutes les 10 min, limite par IP, une génération à la fois par session, plafond quotidien global. Réponse du modèle forcée en JSON par schéma strict, puis **nettoyée côté serveur** (balises et caractères de contrôle retirés, textes tronqués, nombres et dates bornés, coordonnées incohérentes écartées) ; le front échappe en plus tout ce qu'il affiche. Les erreurs du fournisseur ne sont jamais renvoyées telles quelles (message générique, détails dans le journal du serveur, sans la clé).
- **La clé d'API reste sur le serveur** : jamais dans le build du front (vérifié par un test).
- **Tests** : `npm run test:ai` (44 tests : validation dont 60 jours acceptés / 61 refusés, nettoyage, 1 à 2 activités par jour imposées, découpage en parties avec réponses simulées du fournisseur, relance et échec d'une partie, délai global, maquette 60 jours, calendrier, conversion, parcours serveur complet en `AI_MOCK=1`, absence de clé → 503). Inclus dans `npm test`, avec `npm run test:cal` (6 tests du calendrier, dont l'absence de tout `<input type="date">` dans le code) `npm run test:settings` (3 tests : préférence haptique, import supprimé) et `npm run test:ideas` (8 tests : analyse Wikivoyage, nettoyage, classement, préremplissage, repli en anglais).

### Variables d'environnement IA (serveur)

| Variable | Valeur | Rôle |
|---|---|---|
| `AI_PROVIDER` | `openai` (défaut), `xai`, `anthropic` ou `gemini` | Fournisseur d'IA. Sans `gemini`, rien ne change. |
| `AI_API_KEY` | clé secrète du fournisseur | **Sans elle, l'IA est désactivée** (message « La création par IA n'est pas encore activée sur ce serveur »). Pour Gemini : en-tête `x-goog-api-key`, jamais dans l'URL. |
| `AI_MODEL` | facultatif | Modèle. Défauts économiques (nov. 2026) : `gpt-6-luna` (OpenAI), `grok-4.3` (xAI), `claude-haiku-5-5` (Anthropic), `gemini-3.8-flash` (Gemini ; `gemini-3.5-flash-lite` reste disponible via `AI_MODEL`). `gpt-4o-mini` marche encore mais OpenAI l'arrête le 14/01/2027. |
| `GEMINI_BACKEND` | `vertex` (défaut) ou `studio` | Uniquement si `AI_PROVIDER=gemini`. Vertex AI (crédit Google Cloud, pas d'entraînement sur tes données) ou AI Studio (données inventées seulement). |
| `GEMINI_PROJECT` | facultatif, ex. `voyage-ai-tests` | Projet Google Cloud standard. Sans lui : mode express (point d'accès mondial, le crédit de 300 € ne s'applique pas). |
| `GEMINI_LOCATION` | facultatif, défaut `eu` si projet | Multi-région UE (`eu`, recommandé), `global`, `us`, ou une région (`europe-west9`…). Voir la section ci-dessous. |
| `AI_DAILY_LIMIT` | facultatif, défaut `100` | Nombre maximal de générations par jour sur tout le serveur (maîtrise du coût). |
| `AI_BASE_URL` | facultatif, `https://…` | Autre point d'accès compatible (proxy, Azure…). Rarement utile. |
| `AI_MOCK` | `1` | Mode démo/test : programme réaliste (Lisbonne, de 1 à 60 jours, 1 à 2 activités par jour), sans clé ni appel externe. **Ne pas activer en production.** |

Exemple (service systemd ou fichier d'environnement, jamais dans Git) :
```
AI_PROVIDER=openai
AI_API_KEY=sk-...
```
Coût indicatif : quelques centimes au plus par voyage généré avec les modèles par défaut. Pas encore testé avec une vraie clé (choix de Babam : rien de branché pour l'instant). Le mode `AI_MOCK=1` et les tests couvrent tout le reste.

### Tester avec Gemini (crédit Google Cloud)

Pour essayer Gemini avec les 300 € de l'essai gratuit Google Cloud, sans toucher au fournisseur par défaut (OpenAI) tant que tu n'as pas réglé `AI_PROVIDER=gemini` :

1. Crée un **projet Google Cloud à part** (pas celui de la connexion Google).
2. Active la **facturation** (le crédit de 300 € s'applique à un projet standard, pas au [mode express](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/start/express-mode/overview), qui a son propre essai 90 jours).
3. Active l'API **Vertex AI**.
4. Crée une **clé API restreinte** à Vertex AI (idéalement liée à un compte de service « Utilisateur Vertex AI ») ; elle reste **côté serveur**.
5. Pose une **alerte de budget** (Facturation → Budgets et alertes).

Variables typiques : `AI_PROVIDER=gemini`, `AI_API_KEY=…`, `GEMINI_BACKEND=vertex`, `GEMINI_PROJECT=…`, `GEMINI_LOCATION=eu`. Le modèle par défaut est `gemini-3.8-flash` (Flash actuel, multi-région `eu` documentée). La multi-région `eu` est le choix PayGo documenté pour ce modèle en Europe ; `europe-west9` (Paris) n'y est pas listé et peut échouer. En mode express (sans `GEMINI_PROJECT`), le point d'accès est mondial : on ne peut pas imposer une région dans l'URL.

Le guide pas à pas, les limites et les mises en garde (AI Studio, données réelles) sont dans [docs/GEMINI-SETUP.md](docs/GEMINI-SETUP.md).

**Proxy** : une génération de 60 jours avec un vrai modèle peut durer environ 2 à 3 minutes (2 lots d'appels). Si un proxy inverse (Caddy, Tailscale serve, nginx…) est devant le serveur, son délai de réponse doit être assez long (≥ 4 min sur `/api/ai/plan`).

### APK actuel (1.1.1, versionCode 3)
L’URL du serveur est fixée au build par `VITE_API_BASE`. Copier `.env.native.example` vers `.env.native`
(fichier non versionné) et y mettre l’URL publique de votre serveur (https, sans `/` final) ; le serveur doit tourner avec `NATIVE_APP=1`.
APK de test typiquement signé avec la clé de débogage Android (`~/.android/debug.keystore`).
La connexion Google exige un client OAuth Android
(`app.voyage.planner` + l’empreinte SHA-1 de la clé qui a signé l’APK installé) dans Google Cloud ; pour le Play Store, il faudra celui de la clé de
signature Play. Ne pas committer d’empreinte de clé de débogage.

## 2. Construire

```bash
npm install
npm run build:native          # build web avec VITE_API_BASE de .env.native
npx cap sync                  # copie dist/ dans android/ et ios/
cd android && ./gradlew assembleDebug   # APK : android/app/build/outputs/apk/debug/app-debug.apk
# version : versionName dans android/app/build.gradle, versionCode = BUILD_NUMBER (sinon la valeur par défaut)
```
- Prérequis Android en local : JDK 21 et SDK Android (platform 36, build-tools 36) ; `android/local.properties` → `sdk.dir=…`.
- Autre serveur : `VITE_API_BASE=https://mon-domaine npm run build:native` (la variable d'environnement prime sur `.env.native`).
- Le build web normal (`npm run build`) est inchangé et n'embarque aucune URL.
- Icônes : `python3 scripts/gen_native_assets.py && npm run assets`.
- iOS : pas de Mac → Codemagic (workflow `ios-release`), voir `codemagic.yaml`.

Côté serveur (au moment du déploiement, pas fait) : ajouter `NATIVE_APP=1` dans l'environnement du service, et plus tard `AI_API_KEY` (+ `AI_PROVIDER`) pour activer l'IA (section 1 ter).

## 3. Étapes restantes, dans l'ordre

1. **Choisir le nom et l'identifiant définitifs** (`app.voyage.planner` ou autre, ex. `fr.<toi>.voyage`) : à changer dans `capacitor.config.json`, `android/app/build.gradle`, le projet Xcode et `codemagic.yaml`.
2. **Serveur public en HTTPS** (indispensable : les testeurs Apple/Google n'ont pas Tailscale).
   - Acheter un nom de domaine (~10 €/an), le pointer vers le VPS, HTTPS via Caddy ou Nginx + Let's Encrypt (ou un tunnel Cloudflare).
   - Déployer ce code serveur avec `NATIVE_APP=1`, `TRUST_PROXY=loopback` derrière Caddy/Nginx/Tailscale serve sur la même machine (`1` = proxy local ou réseau privé d'hébergeur). Sans ce réglage derrière un proxy, tous les clients partagent la même IP pour l'anti-force brute.
   - Configuration initiale (premier mot de passe) : uniquement en connexion directe sur la machine (`http://localhost:8787/setup`) ou via `APP_PASSWORD` ; jamais à travers le proxy.
   - À faire avec précaution sur le VPS (le bot de trading y tourne) : service séparé, pas de redémarrage global.
   - Mettre l'URL dans `.env.native` / variable Codemagic `VITE_API_BASE`.
   - Clé Google Maps : si elle est restreinte par « référent HTTP », ajouter les origines de l'app (ou utiliser des clés Android/iOS dédiées).
   - Jeton public Mapbox (`MAPBOX_ACCESS_TOKEN`, préfixe `pk.` uniquement) : servi après connexion via `/api/config/maps`. Restreindre le jeton par URL (domaine public, plus `https://localhost` pour Android et `capacitor://localhost` pour iOS).
   - Style de carte (identique pour tout le monde) : `DEFAULT_MAPBOX_PRESET = voyage` (Standard personnalisé, jour / crépuscule) et `DEFAULT_ROUTE_STYLE = halo`. Le halo s’applique aux routes voiture / à pied (et aux transferts). Les vols sont un arc fin en pointillés ronds, sans lueur ; les trains et ferries un trait fin en tirets, sans lueur. Pas de sélecteur dans les réglages. Le `localStorage` est ignoré. En développement uniquement (`npm run dev`), `?mapbox=` et `?routeStyle=` permettent d’essayer une variante ; ces paramètres n’ont aucun effet en production.
3. **Comptes** : programme Apple Developer (99 €/an, validation 1 à 2 jours), Google Play Console (25 $ une fois ; les comptes personnels récents doivent faire un **test fermé de 14 jours avec 12 testeurs** avant la production), Codemagic (offre gratuite : 500 min/mois sur machines macOS M2).
4. **Codemagic** : relier le dépôt Git (il faut pousser `voyage-native` sur GitHub/GitLab), créer la clé API App Store Connect (rôle *App Manager*), créer l'app dans App Store Connect, générer le keystore Android d'upload (à **sauvegarder** : le perdre empêche les mises à jour… sauf avec Play App Signing, recommandé), remplir les groupes de variables décrits en tête de `codemagic.yaml`.
5. **Fonctions natives pour la règle Apple 4.2** (« pas un simple site emballé ») :
   - Déjà là : notifications locales de rappel de vol, partage natif, haptique, fonctionnement hors-ligne complet (voyages et documents en local), écran de connexion natif.
   - ✅ Fait : **rappels de vol en notifications locales**, même app fermée et hors-ligne (section 1 bis).
   - À tester sur un vrai Android (APK debug) : rappel à l'heure, toucher → carte d'embarquement, après redémarrage du téléphone.
   - Ensuite : notifications push (FCM pour Android + APNs pour iOS, via `@capacitor/push-notifications`) — nécessite un projet Firebase (gratuit) et une clé APNs (compte Apple), et une adaptation de `server/push.js` (actuellement Web Push/VAPID).
   - Optionnel : enregistrement des cartes d'embarquement dans les Fichiers (`@capacitor/filesystem`), widget, raccourcis.
6. **Fiche store** : nom, sous-titre, description (FR, puis EN), mots-clés, captures (iPhone 6,9" et 6,5", iPad si supporté, téléphone Android), icône 1024 px (déjà dans `assets/icon-only.png`), catégorie « Voyages », classification d'âge.
7. **Politique de confidentialité** (URL publique obligatoire) + questionnaires « App Privacy » (Apple) et « Sécurité des données » (Google) : données stockées sur ton serveur, pas de pub ni de pistage ; tiers appelés : OpenStreetMap/Nominatim, OSRM, Wikipédia/Wikidata, Google Maps, Mapbox, et le fournisseur d'IA choisi (réponses du questionnaire envoyées par le serveur, sans données personnelles) si l'IA est activée.
8. **Suppression de compte** : Apple l'exige pour les apps avec création de compte. Aujourd'hui il n'y a qu'un mot de passe par installation (pas d'inscription) : à expliquer dans les notes de revue, ou à prévoir si on ajoute des comptes utilisateurs.
9. **Notes pour la revue Apple/Google** : fournir un mot de passe de démonstration (serveur de démo avec un voyage exemple), expliquer le fonctionnement hors-ligne et les fonctions natives.
10. TestFlight / test interne Play → corrections → soumission.

## 4. Fichiers modifiés par rapport à `voyage`
- Nouveaux : `src/native.js`, `src/localnotif.js`, `src/onboarding.js` (accueil + questionnaire IA), `src/aiconvert.js` (programme IA → voyage), `server/ai.js` (IA côté serveur), `tests/`, icônes `android/app/src/main/res/drawable-*/ic_stat_voyage.png`, `capacitor.config.json`, `.env.native.example`, `codemagic.yaml`, `scripts/gen_native_assets.py`, `assets/`, `android/`, `ios/`, ce fichier.
- Modifiés : `server/auth.js` (jeton Bearer si `NATIVE_APP`), `server/index.js` (CORS si `NATIVE_APP`), `src/main.js` (écran de connexion natif, pas de SW en natif, déconnexion, export), `src/backup.js`, `src/viewer.js` (enregistrement/partage via `saveBlob`), `src/reminders.js` (partage .ics + autorisation/affichage natifs), `src/push.js` (Web Push désactivé dans l'app), `src/ui.js` (vibration → Haptics), `src/style.css` (écran de connexion), `package.json` (scripts `build:native`, `cap:sync`, `android:debug`, `assets`).

## 5. Sécurité (audit du 16/11/2026, branche `security/audit-fixes`)

- **Tests** : `npm test` (sécurité serveur + notifications locales). `tests/security.test.mjs` démarre des serveurs temporaires et vérifie : contournement `__proto__`, jeton Bearer / `?access_token=` (SSE seulement), CORS, `X-Forwarded-For` / proxy de confiance, configuration initiale, `?next=`, migration de `auth.json`, URL serveur du build natif.
- **Jetons** : 256 bits aléatoires, stockés côté serveur en SHA-256 (une copie de `auth.json` ne permet pas de se connecter), 90 jours, révoqués par « Se déconnecter » / « Déconnecter tous les appareils ». Sur le téléphone, le jeton est dans le `localStorage` de la WebView (privé à l'app, exclu des sauvegardes Android) ; à terme : Keychain iOS / Keystore Android via un plugin de stockage sécurisé.
- **URL serveur** : figée au build (`VITE_API_BASE`, https obligatoire, vérifiée par `vite.config.js`) ; aucun réglage modifiable dans l'app.
- **Android** : `allowBackup=false` + `data_extraction_rules.xml` (ni sauvegarde cloud ni transfert d'appareil), FileProvider limité aux dossiers de l'app, pas de trafic en clair (https seulement, `allowMixedContent=false`).
- **Sur l'appareil** : copies partagées des cartes d'embarquement dans `cache/voyage-share`, vidé à chaque partage et au démarrage ; rappels locaux en visibilité « privée » sur l'écran verrouillé, annulés à la déconnexion avec effacement.
- **Hors périmètre** : comptes individuels / droits par voyage (aujourd'hui un mot de passe commun donne accès à tous les voyages).
