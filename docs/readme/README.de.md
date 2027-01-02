<p align="center">
  <img src="https://github.com/user-attachments/assets/b1c38cab-9afc-4bd9-ab0e-147261016622" alt="SaveSlot — Historie wächst nach außen, Änderungen bleiben prüfbar. Zwei Zeitachsen, verankert an Belegen. Jeder Fakt bis zur Quelle nachvollziehbar." width="100%">
</p>

# SaveSlot

[English](../../README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · **Deutsch** · [Français](README.fr.md)

[![ci](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml/badge.svg)](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](../../LICENSE)
[![node](https://img.shields.io/node/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![SaveSlot hosted MCP connector on Glama](https://glama.ai/mcp/connectors/ai.saveslot/saveslot/badges/score.svg)](https://glama.ai/mcp/connectors/ai.saveslot/saveslot)
[![SaveSlot MCP server on Glama](https://glama.ai/mcp/servers/FluxVita/saveslot/badges/score.svg)](https://glama.ai/mcp/servers/FluxVita/saveslot)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-fluxvita-saveslot-3bbd89fd/badge.svg)](https://www.tensorblock.co/mcp/servers/github-fluxvita-saveslot-3bbd89fd)

<p>
  <a href="https://app.saveslot.ai"><img src="https://img.shields.io/badge/SaveSlot_Cloud-Try_Hosted-111111?style=for-the-badge" alt="SaveSlot Cloud testen"></a>
  <a href="https://cursor.com/en/install-mcp?name=saveslot&config=eyJ1cmwiOiJodHRwczovL2FwaS5zYXZlc2xvdC5haS9tY3AifQ=="><img src="https://cursor.com/deeplink/mcp-install-dark.svg" alt="saveslot MCP-Server zu Cursor hinzufügen" height="28"></a>
  <a href="https://insiders.vscode.dev/redirect/mcp/install?name=saveslot&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fapi.saveslot.ai%2Fmcp%22%7D"><img src="https://img.shields.io/badge/VS_Code-Install_MCP-0098FF?style=for-the-badge&logo=visualstudiocode&logoColor=white" alt="saveslot MCP-Server in VS Code installieren"></a>
</p>

**Die Open-Source-Datenbank, die deine KI-Agenten teilen — mit Git-ähnlicher Historie und Rückgängig-Funktion**

Nutze ChatGPT, Claude und deine bevorzugten KI-Tools, um Kunden zu verwalten, Bestellungen zu verfolgen, Ausgaben zu erfassen und mehr. Einfach im Chat.

![Ein Agent erkennt eine bereits in SaveSlot gespeicherte doppelte Bestellung; ein zweiter Agent verknüpft dieselbe Bestellung mit der Bestandstabelle und berechnet den Restbestand](../assets/readme-dual-agent-demo.png)

*Links: Bei der erneuten Eingabe von Mia Wangs Bestellung prüft Agent A `shop_order_book.orders`, erkennt den vorhandenen Eintrag und fragt vor einem Duplikat nach. Rechts: Agent B (Codex) liest dieselbe saveslot-Datenbank und verknüpft die Bestellung mit dem Bestand, um den Restbestand (`30 − 3 = 27` Beutel) zu berechnen.*

## Warum SaveSlot

- **Exaktes SQL statt vager Schätzungen.** Agenten übersetzen deine Aussagen in strukturierte Schreibvorgänge; SaveSlot validiert, speichert und fragt deterministisch per SQL ab — ohne Modellaufruf im Kernpfad.
- **Von jedem Agenten geteilt.** Eine Local-first-Datenbank (lokal eingebettetes PGlite, im Servermodus PostgreSQL), geteilt von Claude Code, Codex, Cursor, Claude Desktop, VS Code und deinen Skripten.
- **Vollständige Historie, Belege und explizite Konflikte.** Der gesamte Zustand entsteht aus einem einzigen Append-only-Log. Jeder Wert behält Zeitachse und Originalzitat; widersprüchliche Änderungen pausieren zur Bestätigung statt vorherige Werte still zu ersetzen, und Datenschutz-Löschungen unterstützen Vorschau, Schonfrist und physische Bereinigung.

![3 Agents. 1 Shared Fact. — SaveSlot zeichnet bestätigte Schreibvorgänge mit Originalbeleg im Append-only-Log auf, pausiert widersprüchliche Änderungen an einer Konfliktprüfung und stellt geprüfte aktuelle Tabellen bereit](https://github.com/user-attachments/assets/6e02323b-d365-4e43-8bc0-29537e1dd0fe)

*SaveSlot speichert jeden akzeptierten Schreibvorgang samt Originalbeleg in einem Append-only-Log, pausiert widersprüchliche Aktualisierungen zur Bestätigung und zeigt in aktuellen Tabellen nur geprüften Stand.*

### Bitemporale Historie

![Normal DB vs. Bitemporal — SaveSlot fügt rückwirkende Korrekturen als neue Schicht hinzu und bewahrt frühere Stände, sodass Abfragen auf ein früheres Datum sowohl den korrigierten Wert als auch den damaligen Wissensstand liefern](https://github.com/user-attachments/assets/2bf9364e-c547-4dba-9683-8e57ff6f19f4)

*Eine rückwirkende Korrektur fügt eine neue Schicht hinzu, statt den früheren Stand zu ersetzen: Eine Abfrage für den 3. April liefert sowohl die korrigierte Wahrheit (`$500`) als auch den damaligen Wissensstand (`$350`).*

## Schnellstart

### Option 1 · Local-first CLI (eingebettetes PGlite)

> **Voraussetzungen:** macOS oder Linux (glibc; musl/Alpine noch nicht unterstützt) mit Node `>=24.22.1 <25` oder `>=26.12.1`. Für Servermodus, weitere Hosts, Headless-Skripte oder Installation aus dem Quellcode siehe [`docs/guide/11-deployment.md`](../guide/11-deployment.md) und [`docs/spec/06-cli.md`](../spec/06-cli.md) §3 (einschließlich `EACCES` bei `npm install -g` unter Linux).

```sh
npm install -g @fluxvita/saveslot
saveslot setup      # wählt die Vorlage running; verbindet lokale Agenten wie Claude Code und Codex
```

Sage deinem Agenten anschließend:

> Ich bin heute Morgen 5 km in 28 Minuten gelaufen, hat sich locker angefühlt.

Wenn dein Agent fragt, ob er saveslot-Tools nutzen darf, erlaube es. Der Lauf wird als strukturierte Zeile mit deinem genauen Wortlaut als Beleg gespeichert — frage jeden anderen verbundenen Agenten danach oder führe `saveslot record read health.runs` aus. Die Worte, aus denen eine Zeile entstand, zeigt `saveslot history show health.runs <Zeilen-ID> --sources`.

### Option 2 · SaveSlot Cloud (gehosteter Servermodus)

Melde dich unter [app.saveslot.ai](https://app.saveslot.ai) an und verbinde deinen Agenten per OAuth mit dem Remote-MCP-Endpunkt:

```text
https://api.saveslot.ai/mcp
```

Mit installierter CLI führst du `saveslot setup --profile cloud` (Claude Code und Codex) oder `saveslot connect <host> --profile cloud` (Cursor, Claude Desktop und VS Code) aus. Für Hosts, die nur mit einer gehosteten Instanz verbunden werden (wie ChatGPT oder Claude im Web), siehe [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/).

### Betriebsmodell wählen

| | SaveSlot Cloud | Lokaler Modus | Selbst gehosteter Server |
|---|---|---|---|
| **Speicher** | Gehostetes PostgreSQL | Eingebettetes PGlite auf diesem Rechner (Unix-Socket) | Dein eigener Server + PostgreSQL |
| **Agent-Anbindung** | Remote MCP (OAuth) & HTTP | Lokales MCP (`saveslot mcp` über stdio) & lokales HTTP | Remote MCP (OAuth oder Token) & HTTP über HTTPS |
| **Dokumentation** | [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/) | [`docs/guide/11-deployment.md`](../guide/11-deployment.md) | [`docs/guide/13-self-hosting.md`](../guide/13-self-hosting.md) |

## Einsatzbereite offizielle Agent Skills

SaveSlot liefert Open-Source-[Agent Skills](../../packages/skills/README.md) (`@fluxvita/saveslot-skills`) mit fertigen Schemata und Abläufen:

[![Vorschau offizieller Agent Skills auf saveslot.ai — Bills & Subscriptions, Health Log, Shop Order Book, Creator Hub, Project Keeper und Founder Relationship CRM](https://github.com/user-attachments/assets/688ac939-a069-41dd-bf2c-4088a57c304a)](https://saveslot.ai/skills/)

| Bereich | Offizielle Skills |
|---|---|
| **Privat & Haushalt** | `bills-subscriptions` · `job-search` · `school-family` · `fitness-log` · `baby-care` |
| **Solo-Business & Creator** | `shop-orders` · `handmade-shop` · `resale-profit` · `solo-business-crm` · `creator-partnerships` · `content-studio` |
| **Arbeit & Research** | `project-keeper` · `founder-relationship-crm` · `hiring-tracker` · `competitor-tracker` · `industry-tracker` · `research-hub` |

Szenarien findest du unter [saveslot.ai](https://saveslot.ai) oder in [`packages/skills/README.md`](../../packages/skills/README.md).

## Funktionsweise

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme-architecture-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="../assets/readme-architecture-light.svg">
  <img alt="saveslot architecture overview: AI agents, connectors, and CLI connect to the deterministic saveslot kernel (write gatekeeper, append-only log, restricted SQL and derived engine), backed by PGlite or PostgreSQL, live Artifacts, and portable log export" src="../assets/readme-architecture-light.svg" width="100%">
</picture>

- **Ein Append-only-Log als einzige Wahrheitsquelle.** Jeder Schreibvorgang speichert Originalbeleg, fachliche Zeitachse und Akteur; Tabellen, Historie und abgeleitete Auswertungen werden deterministisch aus diesem Log aufgebaut.
- **Sichere Multi-Agent-Parallelität ab Werk.** Überschneidungsfreie Änderungen werden automatisch zusammengeführt; widersprüchliche oder folgenreiche Schreibvorgänge pausieren in einer dauerhaften Warteschlange mit expliziten Bestätigungsschranken statt frühere Fakten still zu überschreiben.
- **Deterministisches SQL, null Modellaufrufe im Kernel.** Ein Whitelist-SQL-Compiler prüft Typen und physikalische Einheiten, aktualisiert abgeleitete Tabellen in derselben Transaktion, entwickelt Schemata mit versionierten Tabellen weiter und speist stets aktuelle Nur-Lese-Ansichten (Artifacts).
- **Nachweisbare Datenschutz-Löschung, dieselbe Engine lokal oder gehostet.** Unveränderliche Event-Header erhalten die Prüfkette, während sensible Inhaltsblöcke physisch gelöscht und per Replay entfernt werden können — lokal mit eingebettetem PGlite oder im Servermodus auf PostgreSQL.

Schichtenmodell, Kernel-Invarianten (K1–K14) und Speicheraufbau findest du in [`docs/spec/02-architecture.md`](../spec/02-architecture.md).

## Zusammenspiel mit RAG und `MEMORY.md`

SaveSlot ergänzt Vektorspeicher und einfache Markdown-Notizen statt sie zu ersetzen: Nutze RAG für unscharfen semantischen Abruf und SaveSlot für strukturierte Fakten, die exakte Berechnungen, gemeinsame Nutzung über Agenten hinweg und Prüfbarkeit erfordern.

| | Stärke | Exakte Zählungen & SQL | Agent-übergreifend | Historie & Originalbeleg |
|---|---|---|---|---|
| Vektorspeicher / RAG | Unscharfe semantische Suche | Nein | Variiert | Meist nicht |
| `MEMORY.md` / flache Dateien | Leichte Präferenzen & Notizen | Nein | Manuell | Nein |
| Klassische Datenbank | App-eigener Ist-Zustand | Ja | App-spezifisch | Nicht integriert |
| **SaveSlot** | **Strukturierte Fakten & Zeitachsen** | **Ja** | **Ja (MCP + HTTP)** | **Jeder Schreibvorgang** |

## Unterstützte Hosts

| Host | Wie er hinzugefügt wird |
|---|---|
| Claude Code | `saveslot setup` fügt ihn hinzu |
| Codex | `saveslot setup` fügt ihn hinzu |
| Cursor | `saveslot connect cursor` gibt die Konfiguration zum Einfügen aus |
| Claude Desktop | `saveslot connect claude-desktop` gibt die Konfiguration zum Einfügen aus |
| VS Code (GitHub Copilot Chat, Agent mode) | `saveslot connect vscode` gibt den auszuführenden Befehl aus (`code --add-mcp …`) |

Für ChatGPT, Claude im Web und andere Hosts, die sich nur mit einer gehosteten Instanz verbinden, siehe [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/).

Lokal verbinden sich Agenten über `saveslot mcp` (stdio). Im Servermodus verbinden sich Hosts über Remote MCP (OAuth, oder ein Token von `saveslot connect http` für Cursor; siehe [`06-cli.md`](../spec/06-cli.md) §3.2). Skripte und Konnektoren nutzen HTTP; Menschen nutzen die `saveslot`-CLI.

## Status

SaveSlot ist vor Version 1.0; Schnittstellen können sich zwischen Minor-Versionen ändern. Es läuft im lokalen Modus sowie im gehosteten oder selbst gehosteten Servermodus. Die aktuelle Version und ihren Umfang findest du im [neuesten Release](https://github.com/fluxvita/saveslot/releases/latest).

## Dokumentation

Englische (`docs/`) und chinesische (`docs/zh-CN/`) Ausgaben werden synchron gepflegt ([`docs/README.md`](../README.md)). Weichen Leitfaden und Spezifikation voneinander ab, gilt die Spezifikation.

- **Neu bei SaveSlot:** [`docs/guide/`](../guide/README.md) — Problemstellung, Walkthrough, Konzepte und Architektur.
- **Agent oder App anbinden:** [Integrationsleitfaden](../integration/README.md).
- **Exakte Regeln & Verträge:** [`docs/spec/`](../spec/README.md).
- **Ausführbare Beispiele:** [`examples/`](../../examples/) — lokale MCP-Workflows für Rechnungsabgleich und zweiphasige externe Aktionen.

## Hilfe und Mitwirken

- **Fragen:** [Discussions](https://github.com/fluxvita/saveslot/discussions) · **Fehler & Aufgaben:** [Issues](https://github.com/fluxvita/saveslot/issues) (siehe [`SUPPORT.md`](../../.github/SUPPORT.md))
- **Sicherheit:** vertraulich melden gemäß [`SECURITY.md`](../../.github/SECURITY.md)
- **Mitwirken:** [`CONTRIBUTING.md`](../../CONTRIBUTING.md) · **Governance:** [`GOVERNANCE.md`](../project/GOVERNANCE.md) · **Verhaltenskodex:** [`CODE_OF_CONDUCT.md`](../../.github/CODE_OF_CONDUCT.md)

## Entwicklung

Beginne mit dem [Entwicklungsleitfaden](../development.md) für Einrichtung, Prüfungen und lokale Tests. Die Codebasis-Struktur beschreiben [Kapitel 12 des Leitfadens](../guide/12-contributing.md) und [`02-architecture.md`](../spec/02-architecture.md). Für Agenten: [`AGENTS.md`](../../AGENTS.md) befolgen.

## Lizenz

[Apache-2.0](../../LICENSE) für Code und Dokumentation. Hinweise zu Name und Logo stehen in [`TRADEMARKS.md`](../project/TRADEMARKS.md).
