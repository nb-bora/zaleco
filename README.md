# ZALEKO

Plateforme collaborative d'organisation : **discussions**, **réunions vidéo** et **gestion des membres**, avec isolation stricte des données par organisation.

> **Version 0.1 — aperçu.** Ce document distingue ce qui est couvert par des tests de ce qui ne l'est pas : voir [Fonctionnalités](#fonctionnalités) et [Limites connues](#limites-connues).

L'interface (Vue 3 + Vuetify) et l'API (Node, via Nitro, dossier `server/`) vivent dans **un seul projet Nuxt**, déployé d'un seul bloc sur Vercel.

## Sommaire

- [Fonctionnalités](#fonctionnalités)
- [Architecture](#architecture)
- [Démarrage local](#démarrage-local)
- [Configuration](#configuration)
- [Commandes](#commandes)
- [Tests](#tests)
- [Déploiement et CI/CD](#déploiement-et-cicd)
- [Sécurité](#sécurité)
- [Structure du dépôt](#structure-du-dépôt)
- [Limites connues](#limites-connues)
- [Documentation complémentaire](#documentation-complémentaire)

## Fonctionnalités

Légende : ✅ couvert par des tests automatisés · ⚠️ partiel (limite indiquée) · ❌ pas encore.

### Comptes et organisations

| Fonction | État |
|---|---|
| Inscription, vérification d'e-mail, connexion, déconnexion, mots de passe hachés (scrypt) | ✅ |
| Connexion avec **code à usage unique envoyé par e-mail** (désactivable en secours) | ✅ |
| Réinitialisation du mot de passe, alertes de sécurité par e-mail | ✅ |
| Contrôle des mots de passe fuités (HIBP) et des adresses e-mail (domaines jetables, enregistrement MX) | ✅ |
| Appareils connectés : liste et révocation immédiate | ✅ |
| Organisations, rôles (propriétaire, administrateur, membre) | ✅ |
| **Invitations** par e-mail (lien à durée limitée, renvoi, annulation, acceptation ou refus) | ✅ |
| Avatars | Sans test automatisé |

### Discussions

| Fonction | État |
|---|---|
| Discussions privées et de groupe, non-lus, historique paginé | ✅ |
| Envoi idempotent (`clientMsgId`) et ordre garanti (`seq` contigus) | ✅ (40 envois concurrents) |
| Pièces jointes (10 Mo par fichier) et messages vocaux | ✅ — voir [limite Vercel](#limites-connues) |
| Chiffrement de bout en bout (Olm) | ⚠️ discussions **directes**, texte, entre deux personnes équipées. Groupes, pièces jointes et anciennes conversations restent lisibles par le serveur ; l'interface l'indique par conversation |

### Réunions

| Fonction | État |
|---|---|
| Réunions vidéo et audio (LiveKit), code lisible `abc-defg-hij` | ✅ |
| Planification, invitations par e-mail avec fichier agenda `.ics`, réponse (RSVP), rappel 15 min avant | ✅ |
| Salle d'attente, verrouillage, retrait de participants, co-organisateurs, réglages (partage d'écran, chat) | ✅ |
| Sondages et questions-réponses | ✅ |
| Salles de groupe (assignation automatique ou manuelle, minuteur, diffusion, retour automatique) | ✅ |
| Enregistrement (organisateur, indicateur REC pour tous, lecture et téléchargement) | ⚠️ montage dans le navigateur de l'organisateur : perdu s'il se déconnecte, plafond 1 Go, WebM sans index de position |
| Présence des participants | ✅ |

### Fichiers

| Fonction | État |
|---|---|
| Dossiers, envoi de fichiers et de dossiers (50 Mo par fichier, morceaux de 3 Mo, reprise après coupure), glisser-déposer | ✅ |
| Téléchargement en flux avec `Range`, aperçu (images, PDF, texte, audio, vidéo), 5 dernières versions conservées | ✅ |
| Partage avec une personne, un groupe ou toute l'organisation (consulter ou modifier), hérité par le contenu des dossiers | ✅ |
| Corbeille de 30 jours, quota par organisation et limite par personne | ✅ |
| Création et modification en ligne à plusieurs (texte, tableur, présentation), une version par séance, conversion des anciens formats (`.doc`, `.xls`, `.ppt`, OpenDocument…) | ✅ avec un serveur [ONLYOFFICE](deploy/onlyoffice/README.md), masqué sinon ; lecture seule sur téléphone |
| Lien des documents avec les discussions et les réunions | ❌ |

> Les fichiers ne sont **pas** chiffrés de bout en bout : le serveur peut les lire. Les administrateurs voient la place occupée par chacun, pas ses fichiers privés.

### Transverse

| Fonction | État |
|---|---|
| Isolation par organisation : RLS PostgreSQL forcée | ✅ (HTTP et base) |
| Thèmes clair et sombre, mobile et bureau | Vérifié par captures, sans test automatisé |
| Temps réel par WebSocket, notifications push, application mobile | ❌ |

> Le « temps réel » des discussions est un **sondage périodique** par curseur (`after=<seq>`) : les fonctions serverless de Vercel ne gardent pas de WebSocket ouvert.

## Architecture

```
                        ┌──────────────────────────── Vercel ───────────────────────────┐
  Navigateur  ────────► │  Nuxt (SPA)  +  API Nitro (fonctions serverless, dossier server/) │
      │                 └───────┬──────────────────────────┬──────────────────────────────┘
      │                         │ SQL (rôle zaleko_app, RLS)│ SMTP
      │                         ▼                          ▼
      │                  PostgreSQL (Neon)           Fournisseur e-mail
      │
      ├── WebRTC / WebSocket ──► LiveKit (hébergé hors Vercel : connexions permanentes)
      └── WebSocket ───────────► ONLYOFFICE (facultatif, hébergé hors Vercel), qui échange les documents avec l'API
```

- **SPA** (`ssr: false`) : l'application est authentifiée, le rendu se fait dans le navigateur.
- **API** : routes REST dans `server/api/`, chaque requête modifiante exige un en-tête `Origin` de même origine.
- **Base** : PostgreSQL, accédée par un rôle applicatif **non propriétaire** ; l'isolation entre organisations repose sur la RLS, pas sur la vigilance du code.
- **Appels** : LiveKit (SFU). Le serveur ne délivre que des jetons d'accès à courte durée, limités à une salle.

## Démarrage local

Prérequis : **Node ≥ 20** (le CI utilise Node 22) et **Docker**.

```sh
# 1. PostgreSQL
docker run -d --name zaleko-dev-pg -e POSTGRES_PASSWORD=zaleko-dev-admin -e POSTGRES_DB=zaleko -p 55433:5432 postgres:17

# 2. Mailpit : reçoit les e-mails de développement (interface sur http://localhost:8025)
docker run -d --name zaleko-mailpit -p 1025:1025 -p 8025:8025 axllent/mailpit

# 3. Configuration, dépendances, base
cp .env.example .env          # puis remplacer chaque CHANGER_MOI
npm install
npm run db:migrate            # schéma + rôle applicatif zaleko_app + audit RLS

# 4. Application
npm run dev                   # http://localhost:3000
```

**Appels (facultatif en local)** — un serveur LiveKit est nécessaire pour les réunions. La commande exacte, avec l'adresse IP de votre réseau local, est donnée dans [`.env.example`](.env.example) ; les ports utilisés sont `7890` (signalisation), `7891` (TCP) et `7892/udp`.

## Configuration

Toute la configuration passe par des variables d'environnement. Le fichier [`.env.example`](.env.example) est la référence (copiez-le en `.env`, **jamais commité**) ; en production, elles sont définies dans Vercel.

| Variable | Rôle | Obligatoire |
|---|---|---|
| `NUXT_DATABASE_URL` | Connexion de l'application (rôle `zaleko_app`). Neon : URL **pooled** | ✅ |
| `NUXT_DATABASE_ADMIN_URL` | Propriétaire du schéma, **uniquement** pour `db:migrate` (jamais sur Vercel) | migrations |
| `ZALEKO_APP_ROLE_PASSWORD` | Mot de passe du rôle `zaleko_app`, posé par `db:migrate` | migrations |
| `NUXT_PUBLIC_ORIGIN` | Origine autorisée pour les requêtes modifiantes (CSRF). Vide = hôte de la requête | production |
| `NUXT_PUBLIC_APP_URL` | Adresse publique, utilisée dans les liens des e-mails | ✅ |
| `NUXT_SMTP_URL` | Fournisseur SMTP (`smtps://user:pass@hôte:465`) | ✅ |
| `NUXT_SMTP_CAPTURE_URL` | Mailpit local pour les adresses de test. **Vide en production** | dev / tests |
| `NUXT_MAIL_FROM`, `NUXT_MAIL_REPLY_TO` | Expéditeur affiché, adresse de réponse | `FROM` |
| `NUXT_LIVEKIT_URL`, `NUXT_PUBLIC_LIVEKIT_URL` | Serveur LiveKit (`ws://` en local, `wss://` en production) | appels |
| `NUXT_LIVEKIT_API_KEY`, `NUXT_LIVEKIT_API_SECRET` | Clés LiveKit | appels |
| `NUXT_DRIVE_ORG_QUOTA_MB` | Espace « Fichiers » par organisation, en Mo (250 par défaut). À garder sous la limite de stockage de l'hébergeur PostgreSQL | — |
| `NUXT_PUBLIC_OFFICE_URL`, `NUXT_OFFICE_JWT_SECRET` | Serveur de documents ONLYOFFICE et secret partagé ([installation](deploy/onlyoffice/README.md)). Vides = modification en ligne masquée | — |
| `NUXT_OFFICE_CALLBACK_URL`, `NUXT_OFFICE_INTERNAL_URL` | Adresses entre serveurs, si elles diffèrent des adresses publiques | non |
| `NUXT_CRON_SECRET` ou `CRON_SECRET` | Secret du cron de rappels (Vercel envoie `CRON_SECRET` lui-même) | production |
| `NUXT_LOGIN_OTP` | `false` coupe le code de connexion par e-mail (secours uniquement) | non |
| `NUXT_INVITE_TTL_HOURS`, `NUXT_INVITE_DNS_CHECK`, `NUXT_BLOCKED_EMAIL_DOMAINS` | Invitations : validité, contrôle MX, domaines bloqués en plus | non |
| `NUXT_PWNED_CHECK`, `NUXT_REGISTER_PER_HOUR` | Contrôle HIBP, inscriptions par IP et par heure | non |

> **E-mail en production.** Gmail (SMTP) fonctionne mais plafonne à environ 500 messages par jour et finit facilement en courrier indésirable. Préférez un fournisseur lié à votre nom de domaine (SPF/DKIM) : Brevo, Resend, Amazon SES, Mailgun…

## Commandes

| Commande | Effet |
|---|---|
| `npm run dev` | Serveur de développement |
| `npm run build` | Build de production |
| `npm run preview` | Aperçu du build |
| `npm run db:migrate` | Applique les migrations, crée le rôle applicatif, audite le schéma |
| `npm test` | Lance les tests (voir ci-dessous) |
| `npm run typecheck` | Vérification de types (`vue-tsc`) — voir [Limites connues](#limites-connues) |

## Tests

Les tests d'intégration visent un **serveur réellement démarré**, la **vraie base** (avec le rôle applicatif soumis à la RLS) et **Mailpit** pour relire les e-mails. Ils ont besoin d'un accès réseau (contrôles DNS et HIBP actifs, c'est ce qui est vérifié).

```sh
npm run build
PORT=3210 node --env-file=.env .output/server/index.mjs     # dans un autre terminal
BASE_URL=http://localhost:3210 npm test
```

| Fichier | Couvre |
|---|---|
| `tests/api.test.mjs` | Comptes, sessions, organisations, invitations, discussions, pièces jointes, RLS |
| `tests/e2ee.test.mjs` | Chiffrement de bout en bout |
| `tests/email-check.test.mjs` | Validation des adresses e-mail |
| `tests/meetings*.test.mjs` | Planification, invitations, rappels, salles de groupe |
| `tests/drive*.test.mjs` | Fichiers : droits, partages, envoi par morceaux, versions, corbeille, quotas |
| `tests/office*.test.mjs` | Modification en ligne, avec un faux serveur ONLYOFFICE. `office.test.mjs` est ignoré sans `OFFICE_TEST_FAKE=1`, `NUXT_PUBLIC_OFFICE_URL` et `NUXT_OFFICE_JWT_SECRET` (mêmes valeurs pour le serveur et les tests) |
| `tests/call-admission.test.mjs`, `tests/call-interactive.test.mjs` | Salle d'attente, modération, sondages, questions-réponses, présence |

> ⚠️ **Utilisez une base dédiée aux tests.** Ils créent des comptes, des organisations et des réunions qu'ils ne nettoient pas toujours : sur votre base de développement, ils laissent des réunions « en cours » qui apparaissent dans l'interface.

## Déploiement et CI/CD

Le workflow [`.github/workflows/ci-cd.yml`](.github/workflows/ci-cd.yml) est la **seule voie vers la production** (le déploiement automatique de Vercel via Git est désactivé dans [`vercel.json`](vercel.json)).

| Événement | Ce qui se passe |
|---|---|
| Pull request, push sur `main` | Job `verify` : build, migrations sur une base PostgreSQL vierge (avec audit du schéma), démarrage du serveur, tests d'intégration avec Mailpit. Le typecheck est informatif. |
| Push sur `main`, après `verify` | Job `deploy` : migrations de la **base de production** → build Vercel → déploiement **sans domaine** → test de fumée → **promotion** en production → second test de fumée. Si une étape échoue, rien n'est publié. |

Le test de fumée ([`scripts/smoke.mjs`](scripts/smoke.mjs)) vérifie que l'interface est servie, que `/api/health` joint la base, que les routes protégées refusent l'accès anonyme et que les en-têtes de sécurité sont présents.

### Mise en place

1. **Base** : PostgreSQL hébergé, par exemple Neon (limites de l'offre gratuite à vérifier à l'inscription).
2. **Projet Vercel** : importer le dépôt, puis définir les variables d'exécution du tableau [Configuration](#configuration) (`NUXT_DATABASE_URL` en URL *pooled* avec `zaleko_app`, jamais l'URL propriétaire).
3. **Secrets GitHub** (*Settings → Secrets and variables → Actions*) :

   | Secret | Contenu |
   |---|---|
   | `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | Compte Vercel (`vercel link` crée `.vercel/project.json` avec les deux identifiants) |
   | `PROD_DATABASE_ADMIN_URL` | URL du propriétaire du schéma, **directe** (pas *pooled*), pour les migrations |
   | `PROD_APP_ROLE_PASSWORD` | Identique au mot de passe de `NUXT_DATABASE_URL` sur Vercel |
   | `VERCEL_AUTOMATION_BYPASS_SECRET` | Facultatif : si la protection des déploiements Vercel est active |

   Variable de dépôt facultative : `PRODUCTION_URL` (ex. `https://app.mondomaine.com`) pour le test de fumée sur le vrai domaine.
4. **LiveKit** : hébergez-le hors Vercel (LiveKit Cloud ou un serveur dédié) et renseignez les variables `LIVEKIT`.

### Points d'attention

- Les migrations sont **transactionnelles**, appliquées **avant** le déploiement : elles doivent rester compatibles avec la version encore en ligne (ajouter, ne pas supprimer dans la même livraison).
- La migration ne s'exécute **jamais** pendant le build Vercel.
- Pas de cron Vercel (le plan Hobby les limite à une exécution par jour) : les rappels de réunion, la libération des salles et le planning quotidien sont déclenchés **chaque minute** par un planificateur externe (par ex. cron-job.org) qui appelle `GET /api/cron/meeting-reminders?dailyAfterHour=5` avec l'en-tête `Authorization: Bearer <CRON_SECRET>`. Hors Vercel, un minuteur interne s'en charge.
- L'offre Hobby de Vercel est réservée à un usage non commercial (à vérifier dans leurs conditions).

## Sécurité

- Le contexte d'organisation est posé par `set_config('app.org_id', …, true)` **dans une transaction** : aucune fuite entre requêtes, même derrière PgBouncer.
- L'organisation vient toujours d'une appartenance **vérifiée côté serveur**, jamais directement du client.
- RLS **activée et forcée** ; le rôle applicatif n'est ni propriétaire, ni superutilisateur, ni `BYPASSRLS` ; clés étrangères composites incluant `org_id`.
- `npm run db:migrate` **échoue** si une table d'organisation n'a pas de RLS forcée, si une vue n'est pas `security_invoker` ou si une fonction est `SECURITY DEFINER`.
- Protection CSRF par contrôle d'origine ([`server/middleware/csrf.ts`](server/middleware/csrf.ts)) ; en-têtes de sécurité (CSP, HSTS, `X-Frame-Options`, etc.) définis dans `nuxt.config.ts`.
- Jetons de réunion à durée courte, limités à une salle, droits de publication fixés par la politique de l'organisateur.
- Modification en ligne : ONLYOFFICE ne reçoit que des adresses signées, propres à un document ; ses retours sont vérifiés deux fois (adresse et contenu) et ZALEKO ne télécharge que depuis le serveur configuré. Ce serveur fournit un script exécuté dans les pages de ZALEKO : il doit être administré par vous.
- Journal d'audit en ajout seul : le rôle applicatif ne peut ni modifier ni supprimer ses lignes.

## Structure du dépôt

```
app/                      interface (SPA)
  pages/                  connexion, discussions, réunions, appel, paramètres, invitation…
  layouts/                default, auth, call
  components/             dialogues, composants de discussion (chat/), d'appel (call/)
  composables/            session, API, discussions, appels (useCallRoom, useCallLive…), E2EE
  utils/                  chiffrement de bout en bout, salles de groupe
  plugins/vuetify.ts      thèmes zalekoLight / zalekoDark
server/
  api/                    routes REST : auth, orgs (discussions, appels, réunions…), invitations, e2ee, cron, health
  middleware/csrf.ts      contrôle d'origine
  plugins/reminders.ts    rappels de réunion hors Vercel
  utils/                  db (withOrg = transaction + contexte RLS), auth, appels, e-mails, invitations…
  db/migrations/          SQL versionné (001 → 013)
shared/utils/             code partagé client / serveur
scripts/
  migrate.mjs             migrations + rôle applicatif + audit du schéma
  smoke.mjs               test de fumée d'un déploiement
tests/                    tests d'intégration (node:test)
docs/                     documents d'analyse
.github/workflows/        CI/CD
vercel.json               cron et réglages Vercel
```

## Limites connues

- **Fichiers dans PostgreSQL.** Leur contenu occupe la même base que le reste de l'application : c'est gratuit mais limité par l'offre d'hébergement. Tous les accès aux octets passent par `server/utils/drive-storage.ts`, à réécrire pour utiliser un stockage objet.
- **Pièces jointes et Vercel.** Elles sont lues en entier par la fonction puis stockées dans PostgreSQL. Vercel limite la taille du corps d'une requête (environ 4,5 Mo, à confirmer dans leur documentation) : les fichiers plus gros que cette limite échoueront en production malgré le plafond de 10 Mo du code. Solution prévue : un stockage objet avec envoi direct depuis le navigateur.
- **Typecheck.** `npm run typecheck` échoue actuellement pour une raison d'outillage (le plugin Volar de `vue-router` ne se charge pas avec la version de `vue-tsc`), pas à cause du code. Il est informatif dans le CI.
- **Enregistrement** : voir le tableau des fonctionnalités.
- **Chiffrement de bout en bout** : limité aux discussions directes en texte.
- **Pas de WebSocket** : le sondage périodique impose un délai de l'ordre de la seconde pour les nouveaux messages.
- **CI** : le pipeline est récent ; ses premières exécutions servent à le stabiliser.

## Documentation complémentaire

- [`docs/comparaison-google-meet.md`](docs/comparaison-google-meet.md) — état des fonctions de réunion face à Google Meet.
- [`.env.example`](.env.example) — référence de la configuration.
