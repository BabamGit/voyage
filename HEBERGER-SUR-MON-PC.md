# Héberger Voyage sur mon PC (Windows)

Vous pouvez faire tourner Voyage **sur votre ordinateur**, sans Internet public, et l’ouvrir sur votre téléphone **tant que les deux sont sur le même Wi-Fi**. Idéal pour tester avant de mettre le site en ligne.

## 1. Installer Node.js (une seule fois)

1. Allez sur **https://nodejs.org/**
2. Téléchargez la version **LTS** (22.x, bouton vert « Recommended »).
3. Lancez l’installateur :
   - laissez les options par défaut ;
   - **cochez « Add to PATH »** si proposé.
4. Fermez toutes les fenêtres d’invite de commandes ouvertes.

**En ligne de commande (PowerShell)** — plus rapide si `winget` est disponible :

```powershell
winget install OpenJS.NodeJS.LTS
```

Puis **fermez et rouvrez** PowerShell. Vérifiez :

```powershell
node -v
```

Vous devez voir quelque chose comme `v22.x.x`.

## 2. Lancer Voyage

1. Décompressez le fichier **`voyage-pc.zip`** où vous voulez  
   (ex. `Documents\Voyage`).
2. Double-cliquez sur **`Lancer Voyage.bat`**.

   Alternative PowerShell :

   ```powershell
   cd Documents\Voyage
   powershell -ExecutionPolicy Bypass -File .\Lancer-Voyage.ps1
   ```

3. Une fenêtre noire s’ouvre : c’est normal, **ne la fermez pas** tant que vous utilisez Voyage.
4. Votre navigateur s’ouvre sur `http://localhost:8787`.

### Pare-feu Windows

Au premier lancement, Windows peut afficher :

> Autoriser Node.js.js à communiquer sur ces réseaux ?

Cochez **Réseaux privés** (votre Wi-Fi à la maison / au travail), validez.  
Sans cela, le téléphone ne pourra pas joindre le PC.


## Mot de passe (protection locale)

Au **premier lancement**, le navigateur du **PC** ouvre une page pour choisir un mot de passe admin.  
Cette étape n’est possible **que depuis l’ordinateur** (`localhost`) — pas depuis le téléphone sur le Wi-Fi.

- Mot de passe stocké (hash scrypt) dans `data\auth.json`
- Sessions : cookie sécurisé, jusqu’à 90 jours (« Se souvenir de cet appareil »)
- Sur le téléphone : après le certificat (`/connexion`), ouvrez l’app et **connectez-vous**
- Option dans Sécurité (icône cadenas) : *Les liens de partage demandent le mot de passe* (activé par défaut)

### Mot de passe oublié

1. Arrêtez Voyage (fermez la fenêtre noire).
2. Double-cliquez **`Reinitialiser mot de passe.bat`** (ou supprimez manuellement `data\auth.json`).
3. Relancez **`Lancer Voyage.bat`** et choisissez un nouveau mot de passe **sur le PC**.

Les voyages dans `data\trips\` et les fichiers ne sont **pas** effacés.

## 3. Ouvrir sur le téléphone (même Wi-Fi)

1. Sur le **PC**, dans la fenêtre noire, notez l’adresse **HTTPS** du type  
   `https://192.168.x.x:8443`  
   (et le QR code affiché).
2. Sur le téléphone, ouvrez cette adresse **ou** scannez le QR.
3. **Première fois uniquement** : le téléphone dira que le certificat n’est pas de confiance.  
   Suivez la page **`/connexion`** (lien aussi depuis le menu de Voyage) pour installer le certificat « Voyage Local CA » :

### Android (Chrome)
1. Sur le téléphone, ouvrez `http://IP-DU-PC:8787/connexion` (HTTP suffit pour cette page).
2. Touchez **Télécharger le certificat**.
3. Paramètres → Sécurité → Chiffrement et identifiants → **Installer un certificat** → **Certificat CA**.
4. Ouvrez ensuite l’adresse **https://…:8443**.

*(Les menus varient un peu selon la marque.)*

### iPhone (Safari)
1. Ouvrez `http://IP-DU-PC:8787/connexion` dans Safari.
2. Touchez **Télécharger le certificat** → **Autoriser**.
3. Réglages → Général → **VPN et gestion de l’appareil** → certificat Voyage → **Installer**.
4. Réglages → Général → À propos → **Réglages des certificats** → activez **Voyage Local CA**.
5. Revenez à Safari et ouvrez **https://…:8443**.

Une fois le certificat installé, ouvrez l’adresse HTTPS et **connectez-vous** avec le mot de passe. Le téléphone a alors droit aux **notifications**, au **mode hors-ligne (PWA)** et à l’installation sur l’écran d’accueil.

## 4. Sans certificat (HTTP seul)

`http://192.168.x.x:8787` fonctionne pour consulter et éditer, mais sur le téléphone :

| Fonction | HTTP LAN | HTTPS (certificat) |
| --- | --- | --- |
| Voir / modifier le voyage | oui | oui |
| Cartes d’embarquement, photos | oui | oui |
| Stockage hors-ligne (IndexedDB) | oui | oui |
| Service worker / PWA | non | oui |
| Notifications push | non | oui |
| Caméra (`capture`) | oui* | oui |

\*Selon le navigateur.

## 5. Où sont mes données ?

Dans le dossier **`data\`** à côté de `Lancer Voyage.bat` :

- `data\trips\` — voyages partagés  
- `data\files\` — documents / cartes d’embarquement  
- `data\certs\` — certificat HTTPS local  
- `data\push.json`, `vapid.json` — rappels
- `data\auth.json` — mot de passe (hash) et sessions

**Sauvegardez ce dossier** si vous changez d’ordinateur.  
Ne le publiez pas (le lien de partage = la clé).

## 6. Arrêter Voyage

Fermez la fenêtre noire, ou appuyez sur `Ctrl+C` dedans.

## 7. Dépannage

| Problème | Solution |
| --- | --- |
| `node` introuvable | Réinstallez Node LTS, **redémarrez** le PC, revérifiez `node -v`. |
| Le téléphone ne charge pas | Même Wi-Fi ? Pare-feu : réseaux **privés** ? Essayez l’IP affichée dans la fenêtre. |
| « Certificat non valide » | Installez le CA via `/connexion` (étapes §3). |
| Port déjà utilisé | Fermez l’autre Voyage, ou changez le port : `set PORT=8790` avant de lancer. |
| Données perdues sur le serveur | Sur le téléphone, Voyage propose de **restaurer** depuis la copie locale. |
| Mot de passe oublié | `Reinitialiser mot de passe.bat` ou supprimer `data\auth.json`, puis setup sur le PC. |
| `chcp` / `where` introuvable | Relancez avec le `.bat` à jour (chemins System32). |

## macOS / Linux

- Mac : double-clic sur **`Lancer Voyage.command`** (clic droit → Ouvrir la 1ʳᵉ fois).  
- Linux : `./lancer-voyage.sh`  
Même principe (Node 22 LTS, dossier `data/`, ports 8787 / 8443).
