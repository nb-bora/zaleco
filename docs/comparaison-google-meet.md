# ZALEKO face à Google Meet — état à jour

Légende : ✅ fait et vérifié · 🟡 fait avec une limite (précisée) · ❌ pas encore fait · 🔒 bloqué par une décision à prendre.

Vérifications : `tests/call-admission.test.mjs`, `tests/call-interactive.test.mjs`, `tests/meetings*.test.mjs` (68/68 sur build de production, base réelle), et un scénario à **deux navigateurs réels** dans une **salle LiveKit réelle** (`real-participants.mjs`, 13/13) : entrée, attente, admission, sondage, coupure de micro, retrait, ré-entrée refusée.

| Domaine | Fonction Google Meet | ZALEKO |
|---|---|---|
| Accès | Code ou lien de réunion | ✅ |
| | Réunion instantanée | ✅ |
| | Planification, invitation, RSVP, agenda (.ics), rappels | ✅ |
| | Salle d'attente, admission, refus, tout admettre | ✅ (vérifié à deux navigateurs) |
| | Verrouillage de la réunion | ✅ |
| | Accès pour invités sans compte | 🔒 demande une conception d'accès externe (lien à jeton, sécurité) |
| | Appel par téléphone | 🔒 demande un fournisseur SIP payant |
| Audio / vidéo | Aperçu micro et caméra, choix des appareils | ✅ |
| | Qualité réseau, reconnexion | ✅ |
| | Suppression de bruit | 🟡 celle du navigateur ; pas de filtre IA avancé |
| | Flou et arrière-plans virtuels | 🔒 modèle MediaPipe à embarquer (quelques Mo), à valider |
| | Sous-titres en direct | 🔒 la reconnaissance vocale de Chrome envoie l'audio à Google |
| | Picture-in-picture (mini-fenêtre) | 🟡 implémenté ; non vérifié dans le navigateur de test |
| Affichage | Grille, orateur actif, épinglage, partage d'écran | ✅ |
| Interaction | Chat de réunion, réactions, main levée | ✅ |
| | Sondages (choix unique, résultats en direct, clôture) | ✅ (vérifié à deux navigateurs) |
| | Questions-réponses (votes, réponse, masquage) | ✅ |
| | Tableau blanc | 🔒 choix de bibliothèque (Excalidraw, MIT, à valider) |
| Organisation | Salles de groupe | ✅ |
| | Enregistrement avec information des participants | ✅ |
| | Rapport de présence (CSV, durée par personne) | ✅ |
| | Transcription, notes et résumé automatiques | 🔒 service payant ou envoi vers Google |
| | Diffusion à grande échelle (streaming) | 🔒 infrastructure payante |
| Contrôle de l'hôte | Couper le micro d'une personne / de tous | ✅ (vérifié à deux navigateurs) |
| | Retirer une personne (bloque la ré-entrée) | ✅ (vérifié) |
| | Interdire le partage d'écran et le chat | 🟡 droits LiveKit vérifiés dans le jeton ; un partage déjà en cours n'est pas encore coupé |
| | Co-organisateurs | ✅ désignés par l'organisateur ; droits d'hôte, sans gestion des co-organisateurs par eux-mêmes |
| Sécurité | Chiffrement en transit | ✅ (WebRTC) |
| | Chiffrement de bout en bout des réunions | ❌ non revendiqué |
| | Journal d'audit des actions d'hôte | ✅ |

## Positionnement
Le cœur d'une réunion est à parité avec Meet : vidéo, partage, chat, sondages, questions, salles de groupe, enregistrement, présence, contrôle de l'hôte. Les écarts restants sont : **effets vidéo** (flou, arrière-plans), **sous-titres**, **tableau blanc**, **accès aux invités externes**, **téléphone**, **diffusion**. La plupart de ces écarts relèvent d'un choix de service (payant ou envoyant des données à un tiers), pas d'un problème technique.

## Points à valider avant de continuer
1. Sous-titres : accepter que Chrome envoie l'audio à Google, ou ne pas le faire ?
2. Flou : autoriser l'ajout d'un modèle d'environ quelques Mo dans le dépôt ?
3. Tableau blanc : Excalidraw (MIT) ?
4. Invités externes : quel mode d'accès (lien à jeton à usage limité, avec ou sans compte) ?
