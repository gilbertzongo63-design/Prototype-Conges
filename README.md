# Congés+ — Prototype fonctionnel

Application de gestion des congés et absences (RH), correspondant au MVP défini dans le cahier des charges.

## Ce que couvre ce prototype

- **Espace salarié** : demande de congé, calcul automatique des jours décomptés (week-ends *et jours fériés* exclus), solde en temps réel, historique, suivi de l'acquisition mensuelle.
- **Validations (manager)** : file d'attente des demandes de l'équipe, calendrier des absences.
- **Tableau de bord RH** : indicateurs (absentéisme, jours posés), vue par service, export CSV pour la paie.
- **Paramétrage** : types d'absence (règles de décompte, plafonds), jours fériés, moteur d'acquisition, utilisateurs et rattachements hiérarchiques.
- **Inscription & authentification** : création de compte avec choix du service et du rôle, mot de passe haché (scrypt).

## Stack technique

- **Backend** : Node.js + Express
- **Base de données** : PostgreSQL 16+ (pool `pg`)
- **Frontend** : HTML/CSS/JS "vanilla" (pas de framework, pas d'étape de build)

## Prérequis

- [Node.js](https://nodejs.org/) version 18 ou plus récente
- Un serveur PostgreSQL en cours d'exécution en local (par défaut `localhost:5432`)

## Configuration de la base

La connexion se fait via des variables d'environnement (valeurs par défaut) :

| Variable | Valeur par défaut |
|---|---|
| `PGHOST` | `localhost` |
| `PGPORT` | `5432` |
| `PGUSER` | `postgres` |
| `PGPASSWORD` | `ecoRecycle2026` |
| `PGDATABASE` | `prototype_conges` |

Créez la base si elle n'existe pas :

```bash
psql -h localhost -U postgres -c "CREATE DATABASE prototype_conges;"
```

## Installation

```bash
cd prototype-conges
npm install
npm start
```

L'application est ensuite accessible sur **http://localhost:3000**.

Au premier lancement, le schéma est créé automatiquement et une base de démonstration est insérée (utilisateurs, types d'absence, jours fériés français 2026–2028, demandes pré-remplies).

## Se connecter

L'authentification est maintenant par **email + mot de passe**. Les comptes de démonstration partagent le mot de passe `demo1234` (visible sur l'écran de connexion, qui permet de remplir un profil d'un clic) :

| Utilisateur | Rôle | Service |
|---|---|---|
| Léa Fournier | RH / Admin | RH |
| S. Bakri | Manager | Commercial |
| J. Dupuis | Manager | Production |
| Camille R., Diane T., Youssef N., Lina M. | Salarié | Commercial |
| Marc L., Sofia K. | Salarié | Production |

La page de connexion propose aussi un onglet **« Créer un compte »** : nom, email, service (liste déroulante), rôle au choix et mot de passe. Le compte est créé, connecté et acquiert ses congés automatiquement à partir du mois suivant.

Essai type : connectez-vous en **Camille R.**, créez une demande, puis déconnectez-vous et reconnectez-vous en **S. Bakri** pour la valider.

## Limites de ce prototype (à traiter pour une mise en production réelle)

- **Session en mémoire** : `express-session` utilise le store par défaut (mémoire du process) — perdu à chaque redémarrage. Passer à un store persistant (connect-pg-simple, Redis) pour la production.
- **Secret de session** : un secret par défaut est fourni ; le surcharger avec `SESSION_SECRET` en production.
- **Jours fériés** : les fériés français 2026–2028 sont pré-remplis et modifiables dans Paramétrage ; aucune notion d'entreprise/lieu/zone n'existe.
- **Acquisition** : le moteur crédite les mois entiers écoulés (pas de prorata du mois de début) ; une seule règle (CP) par défaut.
- **Pas de tests automatisés.**
- **Rôles** : le choix du rôle à l'inscription reste un raccourci de prototype — en production, l'octroi du rôle RH doit être contrôlé.

## Réinitialiser les données de démonstration

```bash
psql -h localhost -U postgres -d prototype_conges -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
npm start
```

Le schéma et les données de démonstration seront recréés au prochain démarrage.

## Structure du projet

```
prototype-conges/
├── server.js          # Serveur Express + toutes les routes API
├── db.js              # Pool PostgreSQL, schéma, hachage, jours fériés, moteur d'acquisition, données de démo
├── helpers.js         # Calcul des jours décomptés (week-ends + fériés), calendrier
├── package.json
└── public/
    ├── login.html     # Connexion / inscription (onglets animés)
    ├── app.html       # Coquille de l'application
    ├── app.js         # Logique cliente (appels API, rendu, animations)
    └── styles.css     # Design + animations (confettis, compteurs, bandeaux-temps)
```
