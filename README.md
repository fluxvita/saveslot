<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-banner-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-banner-light.png">
  <img alt="SaveSlot — Structured Memory and Shared Postgres Database for AI Agents" src="docs/assets/readme-banner-light.png">
</picture>

# SaveSlot — Structured Memory & Shared Postgres Database for AI Agents (MCP)

English · [简体中文](README.zh-CN.md)

[![ci](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml/badge.svg)](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
[![node](https://img.shields.io/node/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![saveslot MCP server on Glama](https://glama.ai/mcp/servers/FluxVita/saveslot/badges/score.svg)](https://glama.ai/mcp/servers/FluxVita/saveslot)

**One local-first Postgres (PGlite) database for structured AI agent memory — shared across Claude, ChatGPT, Codex, Cursor, and any MCP client.**

Vector memory and `MEMORY.md` work for fuzzy notes, but break on exact math, state updates, and concurrent writes. SaveSlot gives your agents deterministic **SQL tables derived in the same transaction from an append-only evidence log**, with **explicit conflict blocking** and **per-slot permission isolation**.

![One agent flags a duplicate order already in saveslot before writing; another agent queries that order and computes remaining stock across tables](docs/assets/readme-dual-agent-demo.png)

*Left: when asked to record Mia Wang's order again, Agent A checks `shop_order_book.orders`, flags the existing row, and asks before writing a duplicate. Right: Agent B (Codex) queries the same SaveSlot database for Mia Wang's order and computes remaining stock (`30 − 3 = 27 bags`).*

## Why SaveSlot (vs. Vector Memory, `MEMORY.md`, and Raw Event Logs)

SaveSlot complements fuzzy RAG rather than replacing it: keep vector memory for unstructured semantic recall, and use SaveSlot for **structured facts, exact numbers, timelines, and live personal or business tables** shared across AI agents.

| Approach | Exact SQL & math | Clean updates (no stale rows) | Concurrent write conflict guard | Cross-agent shared & slot isolation | Original evidence & rollback |
|---|---|---|---|---|---|
| Vector memory / RAG | No | Fuzzy | No | Varies | Usually not |
| `MEMORY.md` / flat files | No | Manual | No | Manual | No |
| Pure append-only log + SQL | Yes | Stale rows linger | No (silent overwrite) | Manual | Append-only |
| **SaveSlot (PGlite / Postgres MCP)** | **Yes** | **Yes (same-tx derived tables)** | **Yes (explicit block & resolve)** | **Yes (MCP + HTTP, per-slot)** | **Every write** |

## Get started

```sh
npm install -g @fluxvita/saveslot
saveslot setup      # pick the running template; connects local agents such as Claude Code and Codex
```

Then tell your agent:

> I ran 5 km this morning in 28 minutes, felt easy.

If your agent asks whether it may use SaveSlot's tools, allow it. The run is now stored in your local PGlite database as a structured row with your exact words as evidence—ask any other connected agent about it, or run `saveslot query health.runs`.

> **Requirements:** macOS or Linux (glibc; musl/Alpine not supported yet) with Node `>=24.22.1 <25` or `>=26.12.1`. For self-hosted server mode (PostgreSQL), hosted cloud ([saveslot.ai](https://saveslot.ai)), other hosts, headless scripts, or installing from source, see [`docs/guide/11-deployment.md`](docs/guide/11-deployment.md) and [`docs/spec/06-cli.md`](docs/spec/06-cli.md) §3 (which also covers `EACCES` from `npm install -g` on Linux).

## Core design

- **Exact SQL, zero model calls on the core path.** Agents translate natural language into structured writes; SaveSlot validates, stores, and queries them deterministically with Postgres (embedded **PGlite** locally, **PostgreSQL** in server mode).
- **Same-transaction append-only log + derived SQL tables.** Every state table is derived from one append-only log. Every value keeps its timeline, source quote, and rollback path without leaving stale rows behind.
- **Explicit conflict guard.** Conflicting concurrent updates and duplicate writes are surfaced and blocked instead of silently clobbered.
- **Per-slot permission isolation.** Keep sensitive slots (such as bills, subscriptions, or personal finance) isolated from other agents and workflows—grant each host access only to the slots it needs.

```mermaid
flowchart LR
  A1["Claude Code / Desktop"] -- MCP --> S
  A2["ChatGPT / Codex / Cursor"] -- MCP --> S
  A3["Scripts, connectors"] -- HTTP --> S
  P["You"] -- CLI --> S
  subgraph S["SaveSlot (PGlite / PostgreSQL)"]
    direction TB
    L["Append-only log:<br/>every write with its evidence"] --> T["Derived SQL tables:<br/>exact queries, history, conflicts"]
  end
  L -- "export" --> E["Your data, as the log"]
```

## Supported hosts & ecosystem

Locally, agents connect via `saveslot mcp` (stdio). In server or cloud mode, hosts connect over remote MCP (OAuth, or a token from `saveslot connect http` for Cursor; see [`06-cli.md`](docs/spec/06-cli.md) §3.2). Scripts and connectors use HTTP; people use the `saveslot` CLI.

| Host / Client | How it is added | Plugin / Guide |
|---|---|---|
| **Claude Code** | `saveslot setup` adds it | [saveslot-claude-plugin](https://github.com/fluxvita/saveslot-claude-plugin) · [Setup](https://saveslot.ai/agent-plugins/claude-code/) |
| **Codex** | `saveslot setup` adds it | [Setup](https://saveslot.ai/agent-plugins/codex/) |
| **ChatGPT** | Remote MCP (server / cloud mode) | [Setup](https://saveslot.ai/agent-plugins/chatgpt/) |
| **Cursor** | `saveslot connect cursor` prints the configuration to paste | [Setup](https://saveslot.ai/agent-plugins/cursor/) |
| **Claude Desktop** | `saveslot connect claude-desktop` prints the configuration to paste | [Setup](https://saveslot.ai/agent-plugins/claude/) |
| **VS Code (GitHub Copilot Chat, Agent mode)** | `saveslot connect vscode` prints the command to run (`code --add-mcp …`) | [Setup](https://saveslot.ai/agent-plugins/github-copilot/) |
| **Grok / OpenClaw / Hermes** | MCP / host plugin | [Grok](https://github.com/fluxvita/saveslot-grok-plugin) · [OpenClaw](https://github.com/fluxvita/saveslot-openclaw-plugin) · [Hermes](https://github.com/fluxvita/saveslot-hermes-plugin) |
| **Custom apps & scripts** | HTTP API / TypeScript SDK | [saveslot-connector-sdks](https://github.com/fluxvita/saveslot-connector-sdks) · [All supported agents](https://saveslot.ai/agent-plugins/) |

## Status

Current version: **0.3** (local PGlite mode and hosted/self-hosted PostgreSQL server mode). SaveSlot is pre-1.0, so interfaces may change between minor versions. See [`docs/spec/07-scope-v1.md`](docs/spec/07-scope-v1.md) for current scope and limitations.

## Documentation

Both English (`docs/`) and Chinese (`docs/zh-CN/`) editions are maintained in lockstep ([`docs/README.md`](docs/README.md)). Where the guide and specification differ, the specification holds.

- **New to SaveSlot:** [`docs/guide/`](docs/guide/README.md) — problem, walkthrough, concepts, and architecture.
- **Connecting an agent or app:** [Integration guide](docs/integration/README.md) · [Ready-made Slot templates](https://saveslot.ai/templates/).
- **Exact rules & contracts:** [`docs/spec/`](docs/spec/README.md).

## Getting help and contributing

- **Questions:** [Discussions](https://github.com/fluxvita/saveslot/discussions) · **Bugs & tasks:** [Issues](https://github.com/fluxvita/saveslot/issues) (see [`SUPPORT.md`](SUPPORT.md))
- **Security:** report privately per [`SECURITY.md`](SECURITY.md)
- **Contributing:** [`CONTRIBUTING.md`](CONTRIBUTING.md) · **Governance:** [`GOVERNANCE.md`](GOVERNANCE.md) · **Conduct:** [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

## Development

Start with the [development guide](docs/development.md) to set up, run checks, and test locally. Codebase layout is covered in [guide chapter 12](docs/guide/12-contributing.md) and [`02-architecture.md`](docs/spec/02-architecture.md). For agents: follow [`AGENTS.md`](AGENTS.md).

## License

[Apache-2.0](LICENSE) for both code and documentation. Name and logo use is covered by [`TRADEMARKS.md`](TRADEMARKS.md).
