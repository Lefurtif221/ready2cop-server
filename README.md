# Ready2Cop Server

Backend API pour la plateforme Ready2Cop (v1 sécurisée, en préparation de la v2).

## Démarrage local

```bash
npm install
cp .env.example .env   # puis renseigner les valeurs
node index.js          # http://localhost:3001
npm run dev            # identique
```

## Variables d'environnement obligatoires

| Variable | Rôle |
|---|---|
| `DATABASE_URL` | Chaîne de connexion PostgreSQL Neon |
| `JWT_SECRET` | Secret de signature des jetons — **32 caractères minimum**, aléatoire |
| `ADMIN_USERNAME` | Identifiant du compte administrateur |
| `ADMIN_PASSWORD` | Mot de passe admin — **12 caractères minimum**. Sert à créer le compte et à le faire tourner au démarrage |

Variables optionnelles :

| Variable | Rôle |
|---|---|
| `CORS_ORIGINS` | Origines navigateur autorisées, séparées par des virgules (ex. `https://ready2cop.sn`). Obligatoire en production. |
| `CLOUDINARY_CLOUD_NAME` / `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET` | Upload d'images signé. Sans ces valeurs, l'API utilise le stockage local `uploads/`. |
| `PORT` | Port d'écoute (3001 par défaut) |
| `JWT_EXPIRES_IN` | Durée de vie du jeton (12 h par défaut) |

> Le serveur **refuse de démarrer** si `DATABASE_URL`, `JWT_SECRET` ou une valeur de secret trop faible est détectée.

## Sécurité appliquée

- Helmet (en-têtes de sécurité), CORS en liste blanche, `x-powered-by` désactivé.
- Limitation de débit : 400 requêtes / 15 min, 10 connexions / 15 min, 20 commandes / h.
- Validation Zod de toutes les entrées (auth, produits, commandes).
- Prix, nom et total des commandes **recalculés depuis la base** ; le total du navigateur est ignoré.
- Upload images : JPEG/PNG/WebP uniquement, 5 Mo max, vérification des octets d'en-tête.
- Upload Cloudinary signé par l'API (`POST /api/uploads/sign`) ; plus de preset non signé dans le code.
- Routes d'administration protégées par JWT + contrôle de rôle.
- Aucun détail technique renvoyé au client en cas d'erreur.

## Endpoints

| Méthode | Route | Accès |
|---|---|---|
| POST | `/api/auth/login` | Public (limité) |
| GET | `/api/auth/me` | Auth |
| GET | `/api/products` | Public |
| GET | `/api/products/:id` | Public |
| POST/PUT/DELETE | `/api/products` | Admin |
| POST | `/api/orders` | Public (limité) |
| GET/PUT/DELETE | `/api/orders` | Admin |
| GET | `/api/orders/stats/overview` | Admin |
| POST | `/api/uploads/sign` | Admin |
| GET | `/api/health` | Public |

## Déploiement Render

1. Créer un Web Service, connecter le dépôt.
2. Build : `npm install` — Start : `node index.js`.
3. Renseigner les variables ci-dessus, dont `CORS_ORIGINS` avec le domaine exact du frontend et `ADMIN_PASSWORD`.
4. Supprimer dans la console Cloudinary l'ancien preset non signé `ready2cops`.

## Reste à faire (v2)

La refonte complète est décrite dans `../Cahier des charges Ready2Cop v2.0 - Refonte de la plateforme.docx`
et suivie dans `../RENOVATION_V2.md`.
