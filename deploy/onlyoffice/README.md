# Serveur de documents (ONLYOFFICE) pour ZALEKO

Ce serveur affiche et enregistre les documents Word, Excel et PowerPoint ouverts dans l'espace « Fichiers ». Il est **facultatif** : sans lui, ZALEKO fonctionne normalement et la modification en ligne reste masquée.

Il ne peut pas être hébergé sur Vercel : il garde des connexions ouvertes et a besoin d'un serveur permanent.

## Ce qu'il faut

- Un serveur Linux (x86-64 ou ARM 64 bits) avec Docker et Docker Compose, allumé en permanence. Prévoir **4 Go de mémoire** : au repos, avec un document ouvert, le service en occupe environ 1 Go (mesuré avec la version 10.0.0) ; l'usage à plusieurs dizaines de personnes n'a pas été mesuré.
- Environ 5 Go de disque pour l'image et les documents en cours.
- Un nom de domaine (ex. `documents.mondomaine.com`) dont l'enregistrement DNS pointe vers ce serveur.
- Les ports **80 et 443** ouverts, dans le pare-feu du serveur **et** dans celui de l'hébergeur.

## Installation

```sh
# Sur le serveur, dans une copie de ce dossier
cp .env.example .env
openssl rand -hex 32          # secret à coller dans JWT_SECRET
nano .env                     # domaine, adresse de ZALEKO, secret
docker compose up -d
```

Le premier démarrage prend quelques minutes (téléchargement d'environ 1 Go, puis préparation des polices). Contrôle :

```sh
curl https://documents.mondomaine.com/healthcheck      # doit répondre : true
```

Ensuite, dans les variables d'environnement de ZALEKO (Vercel → *Settings → Environment Variables*) :

| Variable | Valeur |
|---|---|
| `NUXT_PUBLIC_OFFICE_URL` | `https://documents.mondomaine.com` |
| `NUXT_OFFICE_JWT_SECRET` | le même secret que `JWT_SECRET` |
| `NUXT_PUBLIC_APP_URL` | l'adresse publique de ZALEKO (déjà définie) : ONLYOFFICE y renvoie les documents |

Redéployez ZALEKO : le menu « Nouveau » de la page Fichiers propose alors *Document texte*, *Classeur* et *Présentation*.

## À savoir

- **Confiance.** L'éditeur charge un script de ce serveur dans les pages de ZALEKO, et ce serveur lit le contenu des documents. N'utilisez qu'un serveur que vous administrez. Les documents ne sont pas chiffrés de bout en bout.
- **Secret.** Quiconque connaît `JWT_SECRET` peut lire et remplacer des documents. Pour le changer, attendez que personne ne modifie de document, puis remplacez-le des deux côtés.
- **Téléphones.** L'édition Community n'y permet que la lecture ; la modification depuis un téléphone demande une licence payante d'ONLYOFFICE. ZALEKO y ouvre donc les documents en lecture seule. Sur tablette, c'est l'éditeur complet qui s'ouvre (non essayé sur un appareil réel).
- **Licence.** L'édition Community est sous AGPL-3.0. Vérifiez les conditions et les limites d'utilisateurs simultanés de la version installée sur le site d'ONLYOFFICE.

## Entretien

**Mettre à jour** : quand personne ne modifie de document, sauvegardez, changez la version dans `docker-compose.yml`, puis `docker compose pull && docker compose up -d`. Essayez ensuite d'ouvrir, de modifier et de fermer un document.

**Sauvegarder** : les documents sont dans la base de ZALEKO, pas ici. Le volume `travail` ne compte que pour les documents ouverts ou en attente de renvoi.

**Un document n'a pas été enregistré ?** ONLYOFFICE garde les documents qu'il n'a pas réussi à renvoyer dans `App_Data/cache/files/forgotten` :

```sh
docker compose exec documents ls -R /var/lib/onlyoffice/documentserver/App_Data/cache/files/forgotten
docker compose logs --tail 100 documents
```

| Symptôme | Cause probable |
|---|---|
| « L'éditeur ne répond pas » | Service arrêté, DNS ou certificat : tester l'adresse `/healthcheck` |
| « Le jeton de sécurité du document n'est pas correctement formé » | Les deux secrets sont différents |
| « Échec du téléchargement » à l'ouverture | ONLYOFFICE n'atteint pas ZALEKO : vérifier `NUXT_PUBLIC_APP_URL` |
| L'éditeur reste vide, erreur `frame-ancestors` dans la console | `ZALEKO_ORIGIN` ne correspond pas à l'adresse de ZALEKO |

## Essai en local

Un mandataire HTTPS n'est pas nécessaire. ONLYOFFICE doit pouvoir joindre l'ordinateur, d'où `ALLOW_PRIVATE_IP_ADDRESS` (à **ne pas** activer en production) :

```sh
docker run -d --name zaleko-office -p 127.0.0.1:8991:80 \
  -e JWT_SECRET=secret-local-de-32-caracteres-min -e ALLOW_PRIVATE_IP_ADDRESS=true onlyoffice/documentserver:10.0.0
```

Puis dans le `.env` de ZALEKO :

```sh
NUXT_PUBLIC_OFFICE_URL=http://localhost:8991
NUXT_OFFICE_JWT_SECRET=secret-local-de-32-caracteres-min
NUXT_OFFICE_CALLBACK_URL=http://host.docker.internal:3000
```
