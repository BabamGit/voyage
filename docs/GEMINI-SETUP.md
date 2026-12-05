# Tester avec Gemini (crédit Google Cloud)

Ce guide sert à essayer Gemini pour « Organise-le pour moi », en utilisant le crédit d'essai gratuit Google Cloud (300 €, 90 jours), avant de choisir le modèle définitif.

Le fournisseur par défaut reste OpenAI : tant que tu n'actives pas `AI_PROVIDER=gemini` et une clé côté **serveur**, rien ne change. La clé ne va jamais dans l'app mobile.

## Vertex AI, pas AI Studio (données réelles)

Pour les tests puis pour de vrais voyages, utilise **Vertex AI** (le défaut, `GEMINI_BACKEND=vertex`) :

- la facturation passe par le projet Google Cloud, donc le crédit d'essai s'applique ;
- Google n'entraîne pas ses modèles sur tes données client ;
- tu peux choisir une région européenne (voir plus bas).

`GEMINI_BACKEND=studio` (API [Google AI Studio](https://ai.google.dev/api), `generativelanguage.googleapis.com`) est facultatif, pratique pour un essai rapide, mais **n'utilise pas le crédit Google Cloud**. L'offre gratuite d'AI Studio peut autoriser Google à se servir des prompts pour améliorer ses produits : réserve-la à des données inventées, jamais à de vrais voyages d'utilisateurs.

## Le crédit de 300 € n'est pas le mode express

Deux chemins distincts existent (documentation officielle : [Vertex AI / Agent Platform in express mode](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/start/express-mode/overview)) :

| | Projet Google Cloud standard (recommandé) | Mode express |
|---|---|---|
| Crédit de 300 € (programme gratuit Google Cloud) | Oui, une fois la facturation activée sur le projet | Non : le mode express est **séparé** du programme gratuit, avec son propre essai 90 jours (quotas, sans carte) |
| Point d'accès | Projet + région, ex. multi-région `eu` | Mondial uniquement : `https://aiplatform.googleapis.com/…` (pas de région dans l'URL) |
| Authentification | Clé API (de préférence liée à un compte de service « Vertex AI User ») dans l'en-tête `x-goog-api-key` | Clé API du mode express, même en-tête |

Pour utiliser tes 300 €, reste sur un **projet standard** avec facturation, pas sur le mode express.

## Étapes (projet séparé, environ 15 minutes)

1. **Crée un projet Google Cloud à part**, uniquement pour l'IA (pas celui de la connexion Google de l'app). Console : [Nouveau projet](https://console.cloud.google.com/projectcreate). Ex. `voyage-ai-tests`.
2. **Active la facturation** sur ce projet. Si ton essai gratuit est en cours, le crédit de 300 € s'y applique automatiquement.
3. **Active l'API Vertex AI** (`aiplatform.googleapis.com`) : [Activer l'API](https://console.cloud.google.com/apis/library/aiplatform.googleapis.com).
4. **Crée une clé API restreinte** : [Identifiants](https://console.cloud.google.com/apis/credentials) → Créer des identifiants → Clé API. Restreins-la à l'API Vertex AI. Sur un projet standard, Vertex attend souvent une *clé d'autorisation* liée à un [compte de service](https://docs.cloud.google.com/docs/authentication/api-keys) qui a le rôle **Utilisateur Vertex AI** (`roles/aiplatform.user`). Une politique d'organisation peut bloquer cette liaison : dans ce cas, la requête renvoie 401/403.
5. **Pose une alerte de budget** : Facturation → Budgets et alertes, par ex. 10 €, 50 € et 90 % du crédit, avec notification par e-mail. Une boucle de tests ne doit pas vider le crédit d'un coup.
6. **Ajoute les variables côté serveur** (fichier d'environnement ou service systemd, **jamais dans Git ni dans l'app**) :

```
AI_PROVIDER=gemini
AI_API_KEY=ta-clé
AI_MODEL=gemini-3.8-flash
GEMINI_BACKEND=vertex
GEMINI_PROJECT=voyage-ai-tests
GEMINI_LOCATION=eu
```

Puis redémarre le service. `GET /api/ai/status` doit indiquer que l'IA est activée. Sans `AI_PROVIDER=gemini`, le serveur continue d'utiliser OpenAI (ou reste inactif sans clé).

## Modèle et région

- Modèle par défaut : `gemini-3.8-flash` (meilleure qualité que Flash-Lite, sortie structurée et raisonnement « medium » pris en charge). Tu peux en tester un autre avec `AI_MODEL` (ex. `gemini-3.5-flash-lite` si tu veux le modèle le plus économique). Fiche officielle : [Gemini 3.8 Flash](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/3-8-flash).
- **Région européenne** : avec un projet standard, le défaut est `GEMINI_LOCATION=eu` (multi-région Union européenne, point d'accès `https://aiplatform.eu.rep.googleapis.com/…`). C'est un emplacement PayGo documenté pour ce modèle, avec traitement ML dans l'UE ([emplacements](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/learn/locations) et fiche 3.8 Flash).
- `europe-west9` (Paris) peut être indiqué (`GEMINI_LOCATION=europe-west9`), mais ce n'est pas l'emplacement PayGo standard listé : l'appel peut échouer. Préfère `eu`.
- En **mode express** (pas de `GEMINI_PROJECT`), la région n'est pas choisissable dans l'URL : le point d'accès est mondial. La localisation choisie à l'inscription peut s'appliquer en interne, mais tu ne peux pas forcer Paris ni `eu`.
- Le mode express ne liste pas forcément les tout derniers modèles. S'il refuse `gemini-3.8-flash`, teste un modèle listé dans ce mode, ou reste sur un projet standard.

## Ce que fait le code

Le serveur appelle `generateContent` avec l'en-tête `x-goog-api-key` (la clé n'apparaît pas dans l'URL, donc pas dans les journaux d'URL). La sortie est exigée en JSON via `responseMimeType` + `responseJsonSchema` (schéma JSON standard, y compris `additionalProperties` et les types `number | null` de notre programme). Le délai est le même que pour les autres fournisseurs ; pour Gemini, `maxOutputTokens` est porté à 24576 et le raisonnement est fixé à `thinkingLevel: MEDIUM` (valeur par défaut de 3.8 Flash ; `MINIMAL` n'est pas accepté). Le nettoyage de la réponse ne change pas.

Pour revenir au modèle définitif plus tard, il suffit de changer `AI_PROVIDER` / `AI_MODEL` : le reste de l'app ne change pas.
