# 🧭 Voyage — planificateur de voyage collaboratif

Application web **mobile-first**, installable sur téléphone (PWA), pour préparer un voyage à plusieurs :

- **Voyages** : nom, destination (photo de couverture automatique), dates, compte à rebours.
- **Archives** : menu ⋯ d’un voyage → Archiver (aussi sur la carte d’un voyage terminé). Il quitte l’accueil et les rappels, sans être supprimé. On le retrouve dans « Voyages archivés », et on peut le désarchiver. Sur un voyage partagé, l’archivage est le même pour tout le monde.
- **Hôtels et activités** : recherche d’adresse avec suggestions, photo du lieu (Wikipédia), dates / heure, prix, lien, notes.
- **Programme jour par jour** en timeline, **glisser-déposer** des activités (y compris d’un jour à l’autre ou vers « À planifier »), annulation après suppression.
- **Carte vivante** (fond Mapbox « Voyage », routes en halo, vols en arc pointillé et trains en tirets sans lueur ; repli OpenStreetMap si le jeton est absent, hors-ligne ou sans WebGL) : marqueurs hôtels / activités numérotées, popups avec photo, **itinéraires routiers réels** (voiture, à pied, vélo) avec **durée et distance** entre chaque étape, filtre par jour, recadrage automatique.
- **Ajout depuis la carte** : appui long (ou clic droit), ou bouton 📍 puis toucher la carte.
- **Itinéraire Google Maps** sur chaque lieu (ouvre l’app Google Maps sur mobile, départ = position actuelle).
- **Partage + édition à plusieurs en temps réel** : un lien `…/t/<identifiant>` permet à toute personne qui l’a de voir **et modifier** le voyage ; les changements apparaissent en direct chez tout le monde.
- **Vols** : numéro de vol, aéroports de départ / d’arrivée (recherche par code IATA, ville ou nom, base hors-ligne de 4 000 aéroports),
  heures locales de décollage / d’atterrissage avec **fuseaux horaires des aéroports** (durée de vol exacte, +1 / +2 automatiques),
  carte façon carte d’embarquement, **routes orthodromiques** (grand cercle) sur la carte, coût des vols dans le budget (Transport).
- **Cartes d’embarquement et documents** (PDF, capture d’écran, photo) attachés à un vol ou une activité, **disponibles hors-ligne**,
  ouverts en plein écran en un geste avec le **mode scan** (fond blanc, écran maintenu allumé) pour passer le QR code à l’embarquement.
- **Notifications** (Web Push, même application fermée, avec le serveur) : rappel avant un vol (30 min à 24 h) qui ouvre directement
  la carte d’embarquement, **récap la veille** du départ (vols, hôtel, activités, carte prête ou non), **alertes de modification**
  sur les voyages partagés (horaire de vol changé, ajouts, suppressions), réglages par appareil et guide d’installation iPhone.
  Export vers le **calendrier** du téléphone (.ics avec alarme) en complément.
- **Budget** : total, hébergement / activités / transport, coût par nuit et par jour.
- **Paramètres** (roue dentée de l'accueil) : thème clair / sombre / automatique, retour haptique activable, notifications, compte. Fonctionne hors-ligne (les modifications sont synchronisées au retour du réseau).
- Export d'un voyage (JSON / sauvegarde .voyage). L'import a été retiré.

En local, l’appli fonctionne sans clé : Leaflet + OpenStreetMap, géocodage Nominatim, itinéraires OSRM
(serveur de démonstration pour la voiture, serveurs FOSSGIS pour la marche et le vélo), photos Wikipédia / Wikimedia Commons.
Pour le fond de carte « Voyage » en déploiement, définir `MAPBOX_ACCESS_TOKEN` (jeton public `pk.` uniquement, jamais un `sk.`, jamais dans le build : le serveur le sert après connexion via `/api/config/maps`). Laisser vide pour rester sur OpenStreetMap. Restreindre le jeton par URL (domaine public, plus `https://localhost` pour Android et `capacitor://localhost` pour iOS). Une clé Google Maps optionnelle (`GOOGLE_MAPS_API_KEY`) reste utilisée pour les lieux et certains itinéraires, côté serveur.

---

## Sur votre PC (Windows, sans mettre en ligne)

Paquet prêt à l’emploi : **`voyage-pc.zip`** — double-clic sur `Lancer Voyage.bat`, Node.js LTS 22, données dans `data\`, HTTPS + QR pour le téléphone.
Guide pas à pas : [`HEBERGER-SUR-MON-PC.md`](./HEBERGER-SUR-MON-PC.md).

Accès protégé par **mot de passe** local (setup sur le PC, sessions 90 jours). Réinitialisation : `Reinitialiser mot de passe.bat` ou suppression de `data/auth.json`.

## Lancer en local

Prérequis : **Node.js 22** recommandé (20 minimum pour construire le site ; le serveur seul fonctionne dès Node 18).

```bash
npm install
npm run build      # construit le site dans dist/
npm start          # serveur complet (site + partage) → http://localhost:8787
```

Développement avec rechargement à chaud (deux terminaux) :

```bash
npm run server     # API de partage sur :8787
npm run dev        # interface sur http://localhost:5173 (relaie /api vers :8787)
```

Variables d’environnement du serveur :

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `PORT` | `8787` | port HTTP |
| `DATA_DIR` | `./data` | dossier où sont stockés les voyages partagés (un fichier JSON par voyage) |
| `TRUST_PROXY` | *(vide)* | `1` derrière un proxy local ou d'hébergeur sur réseau privé (Render, Railway, Fly…), `loopback` derrière un proxy sur la même machine (Caddy, Nginx, Tailscale serve), ou liste d'IP : `X-Forwarded-For` n'est lu que depuis ces proxys, de droite à gauche (limitation de débit / anti-force brute par IP) |
| `FILE_GC_GRACE_MS` | `600000` (10 min) | délai avant suppression d’un document envoyé mais jamais rattaché à un élément |
| `VAPID_SUBJECT` | `mailto:voyage@example.com` | contact transmis aux services de push (mettez votre e-mail ou l’URL du site) |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | *(générées)* | clés Web Push (base64url) ; par défaut créées au premier démarrage dans `DATA_DIR/vapid.json` |
| `PUSH` | *(actif)* | `off` pour désactiver le push (les rappels restent locaux + calendrier) |
| `PUSH_BATCH_MS` | `45000` | regroupement des alertes de modification d’un voyage partagé |
| `AI_TRIP_LIMIT` | `10` | voyages générés par IA maximum par compte. `0` pour ne pas limiter. Un voyage créé à la main ou une copie reçue ne compte pas. Supprimer un voyage généré par IA libère une place |
| `UNLIMITED_AI_EMAILS` | *(vide)* | adresses e-mail vérifiées, séparées par des virgules, dispensées du plafond de voyages IA et des freins de génération. Laisser vide si aucun compte n’est illimité |
| `MAPBOX_ACCESS_TOKEN` | *(vide)* | jeton public Mapbox (`pk.` uniquement) pour le fond de carte Voyage. Servi au navigateur après connexion via `/api/config/maps`. Laisser vide pour le repli OpenStreetMap. Restreindre le jeton par URL (domaine public, `https://localhost`, `capacitor://localhost`). Jamais de jeton secret (`sk.`), jamais dans le build ou l’APK |
| `GOOGLE_MAPS_API_KEY` | *(vide)* | clé Google Maps optionnelle (lieux, photos, certains itinéraires), lue seulement côté serveur |


---

## Branches
- **`main`** : l’appli complète (animations comprises) ; c’est la branche mise en ligne.
- **`parcours-anime`** : travail graphique uniquement (animations, CSS), fusionné dans `main` par pull request.

Détails : [docs/BRANCHES-ET-DEPLOIEMENT.md](docs/BRANCHES-ET-DEPLOIEMENT.md).

## Mettre en ligne (avec partage)

Le partage a besoin du **serveur Node** (`server/index.js`, aucune dépendance) et d’un **disque persistant**
pour le dossier `DATA_DIR` (voyages partagés, documents joints, clés et rappels Web Push).
Sans disque persistant, tout cela est **perdu** à chaque redémarrage. Comptez quelques Mo par voyage avec cartes d’embarquement
(0,5 Go suffit largement pour un usage entre amis).
Un `Dockerfile` est fourni (le conteneur stocke les données dans `/data`).

| Hébergeur | Disque persistant ? | Coût indicatif | Remarques |
| --- | --- | --- | --- |
| **Railway** ⭐ | Oui (« Volume », 0,5 Go inclus même en gratuit) | gratuit pour essayer, puis offre Hobby ≈ 5 $/mois | le plus simple : détecte le Dockerfile tout seul |
| **Fly.io** | Oui (`[[mounts]]`, ≈ 0,15 $/Go/mois) | quelques $/mois, carte bancaire requise | `fly.toml` fourni |
| **Render** | Seulement en offre **payante** (≈ 7 $/mois + 0,25 $/Go) | l’offre gratuite **perd les données** (veille/redémarrage) | `render.yaml` fourni (offre Starter + disque) |

### Railway (recommandé)
1. Créez un compte sur <https://railway.com> (e-mail ou Google).
2. *New Project* → *Deploy from GitHub repo* **ou**, sans GitHub, avec l’outil en ligne de commande :
   `npm i -g @railway/cli && railway login && railway init && railway up` (depuis ce dossier).
3. Dans le service : *Settings → Volumes → Add volume*, point de montage **`/data`**.
4. *Settings → Networking → Generate domain* : votre app est en ligne en HTTPS (ex. `https://voyage-xxxx.up.railway.app`).

### Fly.io
```bash
fly launch --copy-config --no-deploy   # choisissez un nom d’app
fly volumes create voyage_data --size 1 --region cdg
fly deploy
```

### Render (offre payante)
*New → Blueprint* avec `render.yaml`, ou *New → Web Service* (runtime Docker) + *Disks* : point de montage `/data`.

### Serveur personnel / VPS
```bash
docker build -t voyage .
docker run -d -p 80:8080 -v voyage-data:/data --restart unless-stopped voyage
```
Placez un proxy HTTPS devant (Caddy, Traefik…) : HTTPS est nécessaire pour installer la PWA.

## Mettre en ligne sans serveur (sans partage)
Le dossier `dist/` est un site 100 % statique : GitHub Pages (workflow retiré le 23/11/2026, Pages non activé),
Netlify (`netlify.toml` fourni, ou glisser-déposer `dist/` sur <https://app.netlify.com/drop>), Cloudflare Pages…
Tout fonctionne sauf le partage (le bouton l’explique ; l’export JSON reste possible) et les rappels push application fermée
(les rappels locaux, les cartes d’embarquement hors-ligne et l’export calendrier fonctionnent).

---

## Installer sur téléphone
Ouvrez le site → Android / Chrome : menu ⋮ → « Installer l’application » ; iPhone / Safari : Partager → « Sur l’écran d’accueil ».

## Vols, cartes d’embarquement et rappels
- **Ajouter un vol** : bouton *Ajouter* → *Vol*. Tapez « CDG », « Lisbonne » ou « Orly » : les aéroports viennent d’une base locale
  (`src/data/airports.json`, ~4 000 aéroports avec vols réguliers, données [OurAirports](https://ourairports.com/data/), domaine public),
  chargée à la demande (≈ 155 Ko compressés) et donc utilisable hors-ligne. Pour la régénérer : `python3 scripts/build-airports.py`.
  Si un aéroport manque, la recherche bascule sur Nominatim.
  Régénération : voir l’en-tête du script (OurAirports + fuseaux mwgg/Airports).
- **Heures et fuseaux** : saisissez les heures **locales** de chaque aéroport, comme sur le billet. Chaque aéroport de la base porte
  son fuseau horaire (IANA, données [mwgg/Airports](https://github.com/mwgg/Airports), licence MIT) : l’instant de départ est exact
  quel que soit le fuseau du téléphone, la durée du vol s’affiche (Paris 10:30 → New York 12:55 = 8 h 25) et l’arrivée J+1 / J+2
  est déduite (y compris 10:00 Paris → 20:00 Sydney, grâce à la distance). L’export calendrier utilise alors l’heure UTC exacte.
  Un aéroport saisi hors base (Nominatim) reste à l’heure de l’appareil.
- **Carte** : chaque vol est tracé selon le grand cercle (Paris → New York passe par le nord, Tokyo → Honolulu traverse
  l’antiméridien), avec un avion orienté dans le sens du vol ; un aller-retour dessine deux arcs distincts.
- **Carte d’embarquement** : sur la carte du vol, *Carte d’embarquement · Ajouter* (PDF, capture d’écran, photo), ou dans le formulaire
  (*Prendre une photo* / *Choisir un fichier*, plusieurs documents, type : carte d’embarquement, billet, réservation, autre).
  Formats acceptés : PDF, JPEG, PNG, WebP, HEIC ; 10 Mo maximum par fichier.
- **Hors-ligne** : chaque document est conservé sur l’appareil (IndexedDB). Sur un voyage partagé, il est aussi envoyé au serveur
  (`DATA_DIR/files/<voyage>/`, 200 Mo et 300 fichiers maximum par voyage) et **téléchargé automatiquement** par les autres participants
  dès qu’ils ouvrent le voyage : une fois l’app ouverte avec du réseau, la carte s’affiche ensuite en mode avion.
  Ajouté hors-ligne, un document part tout seul au retour du réseau. Les fichiers retirés sont supprimés du serveur.
  Le lecteur PDF intégré (pdf.js) est mis en cache en arrière-plan après le premier lancement.
- **À l’embarquement** : touchez *Carte d’embarquement* (sur la carte du vol, dans la bannière « Prochain vol » de l’accueil ou depuis la
  notification) : plein écran, **mode scan** (fond blanc, contraste renforcé, écran maintenu allumé), double-tap pour zoomer,
  balayage entre documents. Menu ⋯ : ouvrir dans le lecteur du téléphone, enregistrer sur l’appareil, supprimer.
- **Rappels** (cloche sur la carte du vol, ou réglage dans le formulaire ; 3 h avant par défaut pour un nouveau vol) :
  la notification indique le vol, les aéroports, l’heure, et ouvre directement la carte d’embarquement.
  - Avec le serveur et un navigateur compatible (Chrome / Edge / Firefox sur Android et ordinateur, **iPhone avec l’app installée
    sur l’écran d’accueil, iOS 16.4+**), le rappel est envoyé par **Web Push** : il arrive **même application fermée**, à condition
    d’avoir du réseau à ce moment-là. Le serveur ne garde que le texte de la notification et l’heure d’envoi (`DATA_DIR/push.json`) ;
    le message est chiffré de bout en bout jusqu’au téléphone.
  - Sans serveur (hébergement statique) ou si le push est indisponible, le rappel s’affiche quand l’app est ouverte ou en arrière-plan.
  - Dans tous les cas, *Ajouter au calendrier* (feuille Rappel, ou menu ⋯ du voyage pour tous les vols) crée un fichier `.ics`
    avec alarme : l’alerte la plus fiable, gérée par le téléphone lui-même.
  - Les rappels sont propres à chaque appareil (chacun choisit les siens sur un voyage partagé).
- **Réglages des notifications** (cloche sur l’accueil, ou menu ⋯ d’un voyage → *Notifications*) : état (activées, même app fermée ou non,
  bloquées…), rappel par défaut pour les nouveaux vols, **récap la veille** (à 19 h, la veille du départ et de chaque autre jour avec
  un vol), **alertes de modification** des voyages partagés, liste des prochaines notifications (annulables), notification de test.
  Sur iPhone non installé, un guide en 3 étapes explique l’ajout à l’écran d’accueil (seul moyen d’avoir des notifications sur iOS).
- **Alertes de modification** : quand un autre participant décale un vol, ajoute, supprime ou déplace quelque chose, ou ajoute une
  carte d’embarquement, les autres appareils reçoivent une notification groupée (les changements rapprochés sont regroupés
  pendant 45 s ; un horaire de vol modifié est signalé en priorité). On ne reçoit jamais ses propres modifications.
  - Les clés Web Push sont créées au premier démarrage dans `DATA_DIR/vapid.json` : gardez-les sur le disque persistant
    (si elles changent, chaque appareil se réabonne tout seul à sa prochaine ouverture).

## Comment marche la collaboration
- Chaque voyage partagé reçoit un identifiant aléatoire de 24 caractères (144 bits) : impossible à deviner. Le lien **est** la clé : quiconque l’a peut modifier.
- Les modifications sont envoyées sous forme d’opérations fines (ajouter / modifier / supprimer un élément, renommer…) et appliquées
  sur la dernière version du serveur : deux personnes qui ajoutent des choses en même temps ne perdent rien ;
  si deux personnes modifient **le même** élément, la dernière modification l’emporte.
- Mises à jour en direct par Server-Sent Events, avec repli automatique (interrogation toutes les 15 s).
- Hors-ligne, les modifications sont gardées sur l’appareil puis envoyées au retour du réseau.
- **Supprimer pour tout le monde** (menu ⋯ d’un voyage partagé) efface le voyage et ses documents du serveur ; les autres appareils
  le retirent aussi à leur prochaine connexion. Comme le lien est la clé, toute personne qui l’a peut le faire.
- Garde-fous serveur : requêtes limitées à 512 Ko, 500 éléments par voyage, 200 opérations par envoi, validation stricte des champs,
  photos limitées aux domaines Wikimedia, limitation de débit par IP ; documents vérifiés par leur contenu (pas seulement l’extension),
  servis avec `Content-Security-Policy: sandbox` et `nosniff` ; push envoyé uniquement aux services des navigateurs (Google, Mozilla,
  Apple, Microsoft), jamais vers une adresse arbitraire.

## Structure
```
index.html                 page unique
src/main.js                interface : accueil, voyage, programme, carte, formulaires, partage, budget
src/plan.js                logique des jours / itinéraires / formats FR
src/routing.js             itinéraires OSRM (cache, 1 req/s, repli en ligne droite) + lien Google Maps
src/sync.js                synchronisation temps réel (file d’opérations, SSE, reprise hors-ligne)
src/geocode.js             recherche et adresse inverse Nominatim (anti-rebond, 1 req/s, cache)
src/photos.js              photos Wikipédia / Wikidata (best effort)
src/files.js               documents joints : stockage local (IndexedDB), envoi / téléchargement, file d’attente hors-ligne
src/viewer.js, pdfview.js  visionneuse plein écran (mode scan, zoom, balayage) ; rendu PDF avec pdf.js (chargé à la demande)
src/reminders.js, push.js  rappels (notifications, export .ics) ; abonnement Web Push
src/airports.js            recherche d’aéroports (base src/data/airports.json, générée par scripts/build-airports.py)
src/device.js              identifiant aléatoire de l’appareil (push, alertes)
src/autocomplete.js, ui.js, icons.js, store.js, demo.js, style.css
shared/ops.js              validation + application des opérations (commun client / serveur)
server/index.js            serveur Node sans dépendance : API, SSE, documents, fichiers statiques, stockage JSON atomique
server/push.js             Web Push sans dépendance (chiffrement RFC 8291, VAPID RFC 8292, envoi planifié, alertes groupées)
server/changes.js          résumé lisible des modifications d’un voyage partagé
public/                    manifest, service worker (cache hors-ligne, notifications, push), icônes
scripts/                   copie des polices pdf.js (avant build), génération de la base d’aéroports
Dockerfile, fly.toml, render.yaml, netlify.toml
```

## Limites connues
- Pas de comptes utilisateurs : le lien de partage donne tous les droits (pas de lecture seule, pas d’historique).
- Services gratuits communautaires (Nominatim, OSRM, FOSSGIS, Wikimedia) : limités en débit, sans garantie.
  Pour un usage public important, prévoir des services dédiés.
- Le serveur stocke les voyages dans des fichiers JSON (adapté à des centaines de voyages ; une seule instance).
- Les photos dépendent de Wikipédia : beaucoup d’hôtels n’en ont pas (la fiche s’affiche alors simplement sans photo).
- Rappels : sans réseau au moment prévu, le push arrive dès le retour du réseau tant que le vol n’est pas parti ;
  l’export calendrier reste la sécurité. Sur iPhone, notifications et push exigent l’app installée sur l’écran d’accueil.
- Le récap de la veille est envoyé à 19 h à l’heure **du téléphone** au moment de la programmation ; les activités et hôtels n’ont pas
  de fuseau (heure de l’appareil). Les vols saisis avant cette version reçoivent leur fuseau à la prochaine modification.
- Documents : pas de chiffrement côté serveur (protégés par le lien secret, comme le voyage). L’export JSON n’inclut pas les documents.
- Le stockage du navigateur peut être vidé par le système en cas de manque de place (rare pour une app installée).
