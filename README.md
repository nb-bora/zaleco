# ZALEKO

Plateforme collaborative — version 0.1 (messagerie d'organisation).
Interface (Vue 3 + Vuetify) et API Node (Nitro, dossier `server/`) dans **un seul projet Nuxt**, donc **un seul déploiement Vercel**.

## Ce que fait la v0.1

| Fonction | État |
|---|---|
| Comptes (inscription, connexion, déconnexion), mots de passe scrypt | ✅ testé |
| Appareils connectés : liste et révocation immédiate | ✅ testé |
| Organisations, membres (ajout d'un compte existant, rôles) | ✅ testé |
| Discussions privées et de groupe, non-lus, historique paginé | ✅ testé |
| Envoi idempotent (`clientMsgId`) et ordre garanti (`seq` contigus) | ✅ testé (40 envois concurrents) |
| Isolation par organisation : RLS PostgreSQL forcée | ✅ testé (HTTP + base) |
| Thèmes clair / sombre, mobile et bureau | ✅ vérifié par captures |
| Chiffrement de bout en bout | ⚠️ **partiel** — discussions directes (texte) créées entre deux personnes équipées ; groupes, pièces jointes et anciennes conversations restent lisibles par le serveur, et l'interface l'indique par conversation |
| Réunions vidéo (LiveKit) : planification, invitations par e-mail avec fichier agenda (.ics), RSVP, rappel 15 min avant | ✅ testé (API, 30 tests) + parcours navigateur réel |
| Enregistrement des réunions (organisateur, indicateur REC pour tous, lecture/téléchargement) | ⚠️ **partiel** — montage dans le navigateur de l'organisateur (perdu s'il se déconnecte ; plafond 1 Go ; WebM sans index de position) |
| Salles de groupe (assignation auto/manuelle ou libre choix, minuteur, diffusion, retour automatique) | ✅ testé (API + deux navigateurs réels) |
| Temps réel (WebSocket), notifications, application mobile | ❌ pas encore |

Le « temps réel » est un **sondage toutes les 2,5 s** par curseur (`after=<seq>`) : les fonctions Vercel ne gardent pas de WebSocket ouvert.

## Démarrage local

Prérequis : Node ≥ 20, Docker.

```sh
docker run -d --name zaleko-dev-pg -e POSTGRES_PASSWORD=zaleko-dev-admin -e POSTGRES_DB=zaleko -p 55433:5432 postgres:17
cp .env.example .env          # puis remplacer les CHANGER_MOI
npm install
npm run db:migrate            # schéma + rôle applicatif zaleko_app + audit RLS
npm run dev                   # http://localhost:3000
```

## Tests

Les tests visent un serveur réellement démarré et la vraie base :

```sh
npm run build
PORT=3210 node --env-file=.env .output/server/index.mjs     # dans un autre terminal
BASE_URL=http://localhost:3210 npm test
npm run typecheck
```

## Déploiement Vercel (non encore effectué)

1. Base PostgreSQL hébergée, par exemple **Neon** (offre gratuite — limites et conditions à vérifier au moment de l'inscription).
2. Depuis votre machine, avec l'URL **propriétaire** de Neon :
   `NUXT_DATABASE_ADMIN_URL=... ZALEKO_APP_ROLE_PASSWORD=... npm run db:migrate`
   (crée le rôle `zaleko_app` ; la création de rôle par SQL sur Neon est à confirmer.)
3. Importer le dépôt dans Vercel (préréglage Nuxt détecté automatiquement), puis définir :
   - `NUXT_DATABASE_URL` = URL **pooled** de Neon avec l'utilisateur `zaleko_app` (jamais l'URL propriétaire) ;
   - `NUXT_PUBLIC_ORIGIN` = `https://votre-domaine` (protection CSRF).
4. Points d'attention :
   - l'offre Hobby de Vercel est réservée à un usage **non commercial** (à vérifier dans leurs conditions) ;
   - chaque requête modifiante exige l'en-tête `Origin` de la même origine ;
   - la migration ne s'exécute jamais pendant le build Vercel.

## Structure

```
app/                 interface (pages, layouts, composants, thème Vuetify)
  plugins/vuetify.ts thèmes zalekoLight / zalekoDark
  assets/styles/     styles globaux + réglages SASS Vuetify
server/
  api/               routes REST (auth, orgs, conversations, messages)
  middleware/csrf.ts contrôle d'origine
  utils/             db (withOrg = transaction + contexte RLS), auth, sécurité
  db/migrations/     SQL versionné
scripts/migrate.mjs  migrations + rôle applicatif + audit du schéma
tests/               tests d'intégration (node:test)
```

## Règles de sécurité appliquées (issues du prototype RLS)

- Le contexte d'organisation est posé par `set_config('app.org_id', …, true)` **dans une transaction** (aucune fuite entre requêtes, même derrière PgBouncer).
- L'organisation vient toujours d'une appartenance vérifiée côté serveur, jamais directement du client.
- RLS **activée et forcée** ; le rôle applicatif n'est ni propriétaire, ni superutilisateur, ni `BYPASSRLS` ; clés étrangères composites incluant `org_id`.
- `npm run db:migrate` échoue si une table d'organisation n'a pas de RLS forcée, si une vue n'est pas `security_invoker` ou si une fonction est `SECURITY DEFINER`.
