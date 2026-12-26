<p align="center">
  <img src="https://github.com/user-attachments/assets/b1c38cab-9afc-4bd9-ab0e-147261016622" alt="SaveSlot — L'historique s'étend vers l'extérieur et les changements restent auditables. Deux lignes de temps ancrées sur la preuve. Chaque fait tracé jusqu'à sa source." width="100%">
</p>

# SaveSlot

[English](../../README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Deutsch](README.de.md) · **Français**

[![ci](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml/badge.svg)](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](../../LICENSE)
[![node](https://img.shields.io/node/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![SaveSlot hosted MCP connector on Glama](https://glama.ai/mcp/connectors/ai.saveslot/saveslot/badges/score.svg)](https://glama.ai/mcp/connectors/ai.saveslot/saveslot)
[![SaveSlot MCP server on Glama](https://glama.ai/mcp/servers/FluxVita/saveslot/badges/score.svg)](https://glama.ai/mcp/servers/FluxVita/saveslot)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-fluxvita-saveslot-3bbd89fd/badge.svg)](https://www.tensorblock.co/mcp/servers/github-fluxvita-saveslot-3bbd89fd)

<p>
  <a href="https://app.saveslot.ai"><img src="https://img.shields.io/badge/SaveSlot_Cloud-Try_Hosted-111111?style=for-the-badge" alt="Essayer SaveSlot Cloud"></a>
  <a href="https://cursor.com/en/install-mcp?name=saveslot&config=eyJ1cmwiOiJodHRwczovL2FwaS5zYXZlc2xvdC5haS9tY3AifQ=="><img src="https://cursor.com/deeplink/mcp-install-dark.svg" alt="Ajouter le serveur MCP saveslot à Cursor" height="28"></a>
  <a href="https://insiders.vscode.dev/redirect/mcp/install?name=saveslot&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fapi.saveslot.ai%2Fmcp%22%7D"><img src="https://img.shields.io/badge/VS_Code-Install_MCP-0098FF?style=for-the-badge&logo=visualstudiocode&logoColor=white" alt="Installer le serveur MCP saveslot dans VS Code"></a>
</p>

**La base de données open source partagée par vos agents IA — avec historique et annulation à la Git**

Utilisez ChatGPT, Claude et vos outils IA préférés pour gérer des clients, suivre des commandes, noter des dépenses et plus encore. Simplement en discutant.

![Un agent détecte une commande en double déjà enregistrée dans SaveSlot ; un second agent interroge la même commande entre plusieurs tables et calcule le stock restant](../assets/readme-dual-agent-demo.png)

*À gauche : sollicité pour enregistrer à nouveau la commande de Mia Wang, l'Agent A vérifie `shop_order_book.orders`, signale la ligne existante et demande confirmation avant d'écrire un doublon. À droite : l'Agent B (Codex) lit la même base SaveSlot et croise la commande avec le stock pour calculer le reste (`30 − 3 = 27` sachets).*

## Pourquoi SaveSlot

- **Du SQL exact, pas des suppositions floues.** Les agents traduisent vos propos en écritures structurées ; SaveSlot valide, stocke et interroge de manière déterministe en SQL, sans appeler de modèle sur le chemin critique.
- **Partagé entre tous vos agents.** Une base local-first (PGlite embarqué en local, PostgreSQL en mode serveur) partagée entre Claude Code, Codex, Cursor, Claude Desktop, VS Code et vos scripts.
- **Historique complet, preuves et conflits explicites.** Tout l'état découle d'un unique journal append-only. Chaque valeur conserve sa chronologie et sa citation d'origine ; les mises à jour conflictuelles attendent une confirmation au lieu de remplacer silencieusement les valeurs précédentes, et la suppression de confidentialité prend en charge l'aperçu, le délai de grâce et la purge physique.

![3 Agents. 1 Shared Fact. — SaveSlot enregistre les écritures acceptées dans un journal append-only avec preuve d'origine, met les mises à jour conflictuelles en attente de validation et expose des tables courantes auditées](https://github.com/user-attachments/assets/6e02323b-d365-4e43-8bc0-29537e1dd0fe)

*SaveSlot enregistre chaque écriture acceptée dans un journal append-only avec sa preuve d'origine, suspend les mises à jour conflictuelles sur un sas de confirmation et ne reflète que l'état audité dans les tables courantes.*

### Historique bitemporel

![Normal DB vs. Bitemporal — SaveSlot ajoute les corrections rétroactives comme une nouvelle couche tout en conservant l'historique antérieur, afin qu'une requête à une date passée renvoie à la fois la valeur corrigée et ce qui était connu à ce moment-là](https://github.com/user-attachments/assets/2bf9364e-c547-4dba-9683-8e57ff6f19f4)

*Une correction rétroactive ajoute une nouvelle couche au lieu de remplacer l'état antérieur : interroger le 3 avril renvoie à la fois la vérité corrigée (`$500`) et ce que le système savait le 3 avril (`$350`).*

## Démarrage rapide

### Option 1 · CLI local-first (PGlite embarqué)

> **Prérequis :** macOS ou Linux (glibc ; musl/Alpine n'est pas encore pris en charge) avec Node `>=24.22.1 <25` ou `>=26.12.1`. Pour le mode serveur, d'autres hôtes, les scripts sans terminal ou l'installation depuis les sources, voir [`docs/guide/11-deployment.md`](../guide/11-deployment.md) et [`docs/spec/06-cli.md`](../spec/06-cli.md) §3 (qui couvre aussi `EACCES` lors de `npm install -g` sous Linux).

```sh
npm install -g @fluxvita/saveslot
saveslot setup      # choisit le modèle running ; connecte les agents locaux tels que Claude Code et Codex
```

Dites ensuite à votre agent :

> J'ai couru 5 km ce matin en 28 minutes, très tranquille.

Si votre agent demande l'autorisation d'utiliser les outils SaveSlot, acceptez. La course est enregistrée sous forme de ligne structurée avec vos mots exacts comme preuve — demandez-la à tout autre agent connecté, ou exécutez `saveslot record read health.runs`. Pour voir les mots dont une ligne est issue, exécutez `saveslot history show health.runs <ID de ligne> --sources`.

### Option 2 · SaveSlot Cloud (mode serveur hébergé)

Connectez-vous sur [app.saveslot.ai](https://app.saveslot.ai) puis reliez votre agent au point d'accès MCP distant via OAuth :

```text
https://api.saveslot.ai/mcp
```

Avec la CLI installée, lancez `saveslot setup --profile cloud` (Claude Code et Codex) ou `saveslot connect <host> --profile cloud` (Cursor, Claude Desktop et VS Code). Pour les hôtes qui se connectent uniquement à un déploiement hébergé (comme ChatGPT ou Claude sur le web), consultez [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/).

### Choisir votre déploiement

| | SaveSlot Cloud | Mode local | Serveur auto-hébergé |
|---|---|---|---|
| **Stockage** | PostgreSQL hébergé | PGlite embarqué sur cette machine (socket Unix) | Votre propre serveur + PostgreSQL |
| **Connexion des agents** | MCP distant (OAuth) et HTTP | MCP local (`saveslot mcp` via stdio) et HTTP local | MCP distant (OAuth ou jeton) et HTTP via HTTPS |
| **Documentation** | [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/) | [`docs/guide/11-deployment.md`](../guide/11-deployment.md) | [`docs/guide/13-self-hosting.md`](../guide/13-self-hosting.md) |

## Agent Skills officiels prêts à l'emploi

SaveSlot embarque des [Agent Skills](../../packages/skills/README.md) open source (`@fluxvita/saveslot-skills`) avec des schémas et workflows prêts à l'emploi :

[![Aperçu des Agent Skills officiels sur saveslot.ai — Bills & Subscriptions, Health Log, Shop Order Book, Creator Hub, Project Keeper et Founder Relationship CRM](https://github.com/user-attachments/assets/688ac939-a069-41dd-bf2c-4088a57c304a)](https://saveslot.ai/skills/)

| Domaine | Skills officiels |
|---|---|
| **Personnel & famille** | `bills-subscriptions` · `job-search` · `school-family` · `fitness-log` · `baby-care` |
| **Indépendants & créateurs** | `shop-orders` · `handmade-shop` · `resale-profit` · `solo-business-crm` · `creator-partnerships` · `content-studio` |
| **Travail & recherche** | `project-keeper` · `founder-relationship-crm` · `hiring-tracker` · `competitor-tracker` · `industry-tracker` · `research-hub` |

Découvrez les scénarios sur [saveslot.ai](https://saveslot.ai) ou lisez [`packages/skills/README.md`](../../packages/skills/README.md).

## Fonctionnement

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme-architecture-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="../assets/readme-architecture-light.svg">
  <img alt="saveslot architecture overview: AI agents, connectors, and CLI connect to the deterministic saveslot kernel (write gatekeeper, append-only log, restricted SQL and derived engine), backed by PGlite or PostgreSQL, live Artifacts, and portable log export" src="../assets/readme-architecture-light.svg" width="100%">
</picture>

- **Un seul journal en ajout seul comme source de vérité.** Chaque écriture conserve sa citation source, sa chronologie métier et son auteur ; tables, historique et synthèses dérivées sont reconstruits de manière déterministe depuis ce journal.
- **Concurrence multi-agents sûre par défaut.** Les modifications disjointes fusionnent automatiquement ; les écritures conflictuelles ou à fort impact s'arrêtent dans une file persistante avec garde-fous de confirmation plutôt que d'écraser silencieusement des faits existants.
- **SQL déterministe, aucun appel de modèle dans le noyau.** Un compilateur SQL par liste blanche vérifie types et unités physiques, met à jour les tables dérivées dans la même transaction, fait évoluer les schémas par tables versionnées et alimente des vues en lecture seule toujours à jour (Artifacts).
- **Effacement de confidentialité vérifiable, même moteur en local ou hébergé.** Des en-têtes immuables préservent la chaîne d'audit tandis que les blocs sensibles peuvent être purgés physiquement puis rejoués — en local avec PGlite embarqué ou en mode serveur sur PostgreSQL.

Pour les couches complètes, les invariants du noyau (K1–K14) et l'organisation du stockage, consultez [`docs/spec/02-architecture.md`](../spec/02-architecture.md).

## Articulation avec RAG et `MEMORY.md`

SaveSlot complète la mémoire vectorielle et les notes markdown sans les remplacer : utilisez le RAG pour le rappel flou et SaveSlot pour les faits structurés qui demandent des calculs exacts, un partage multi-agents et de l'auditabilité.

| | Point fort | Comptages exacts & SQL | Partagé entre agents | Historique & preuve source |
|---|---|---|---|---|
| Mémoire vectorielle / RAG | Rappel sémantique flou | Non | Variable | Généralement non |
| `MEMORY.md` / fichiers plats | Préférences et notes légères | Non | Manuel | Non |
| Base de données classique | État courant d'une app | Oui | Propre à une app | Non intégré |
| **SaveSlot** | **Faits structurés & chronologies** | **Oui** | **Oui (MCP + HTTP)** | **Chaque écriture** |

## Hôtes pris en charge

| Hôte | Comment l'ajouter |
|---|---|
| Claude Code | `saveslot setup` l'ajoute |
| Codex | `saveslot setup` l'ajoute |
| Cursor | `saveslot connect cursor` affiche la configuration à coller |
| Claude Desktop | `saveslot connect claude-desktop` affiche la configuration à coller |
| VS Code (GitHub Copilot Chat, Agent mode) | `saveslot connect vscode` affiche la commande à lancer (`code --add-mcp …`) |

Pour ChatGPT, Claude sur le web et les autres hôtes qui se connectent uniquement à un déploiement hébergé, consultez [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/).

En local, les agents se connectent via `saveslot mcp` (stdio). En mode serveur, ils se connectent via MCP distant (OAuth, ou un jeton de `saveslot connect http` pour Cursor ; voir [`06-cli.md`](../spec/06-cli.md) §3.2). Les scripts et connecteurs utilisent HTTP ; les humains utilisent la CLI `saveslot`.

## Statut

SaveSlot est en pré-1.0, les interfaces peuvent donc évoluer entre versions mineures. Il fonctionne en mode local ainsi qu'en mode serveur hébergé ou auto-hébergé. Voir la [dernière version](https://github.com/fluxvita/saveslot/releases/latest) pour la version actuelle et son contenu.

## Documentation

Les éditions anglaise (`docs/`) et chinoise (`docs/zh-CN/`) sont maintenues en parallèle ([`docs/README.md`](../README.md)). En cas d'écart, la spécification fait foi.

- **Découvrir SaveSlot :** [`docs/guide/`](../guide/README.md) — problème, parcours complet, concepts et architecture.
- **Connecter un agent ou une application :** [Guide d'intégration](../integration/README.md).
- **Règles et contrats exacts :** [`docs/spec/`](../spec/README.md).
- **Exemples exécutables :** [`examples/`](../../examples/) — workflows MCP locaux pour le rapprochement de factures et les actions externes en deux phases.

## Aide et contributions

- **Questions :** [Discussions](https://github.com/fluxvita/saveslot/discussions) · **Bugs & tâches :** [Issues](https://github.com/fluxvita/saveslot/issues) (voir [`SUPPORT.md`](../../.github/SUPPORT.md))
- **Sécurité :** signalement confidentiel selon [`SECURITY.md`](../../.github/SECURITY.md)
- **Contribuer :** [`CONTRIBUTING.md`](../../CONTRIBUTING.md) · **Gouvernance :** [`GOVERNANCE.md`](../project/GOVERNANCE.md) · **Code de conduite :** [`CODE_OF_CONDUCT.md`](../../.github/CODE_OF_CONDUCT.md)

## Développement

Commencez par le [guide de développement](../development.md) pour installer l'environnement, lancer les vérifications et tester en local. L'organisation du code est présentée dans le [chapitre 12 du guide](../guide/12-contributing.md) et dans [`02-architecture.md`](../spec/02-architecture.md). Pour les agents : suivez [`AGENTS.md`](../../AGENTS.md).

## Licence

[Apache-2.0](../../LICENSE) pour le code et la documentation. L'usage du nom et du logo est régi par [`TRADEMARKS.md`](../project/TRADEMARKS.md).
