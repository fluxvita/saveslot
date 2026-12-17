<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-banner-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-banner-light.png">
  <img alt="SaveSlot" src="docs/assets/readme-banner-light.png">
</picture>

# saveslot

English · [简体中文](README.zh-CN.md)

[![ci](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml/badge.svg)](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
[![node](https://img.shields.io/node/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![saveslot MCP server on Glama](https://glama.ai/mcp/servers/FluxVita/saveslot/badges/score.svg)](https://glama.ai/mcp/servers/FluxVita/saveslot)

**The open-source database your AI agents share — with Git-like history and undo**

Use ChatGPT, Claude, and your favorite AI tools to manage customers, track orders, log expenses, and more. Just by chatting.

![One agent flags a duplicate order already in saveslot before writing; another agent queries that order and computes remaining stock across tables](docs/assets/readme-dual-agent-demo.png)

*Left: when asked to record Mia Wang's order again, Agent A checks `shop_order_book.orders`, flags the existing row, and asks before writing a duplicate. Right: Agent B (Codex) queries the same saveslot database for Mia Wang's order and computes remaining stock (`30 − 3 = 27 bags`).*

## Get started

```sh
npm install -g @fluxvita/saveslot
saveslot setup      # pick the running template; connects local agents such as Claude Code and Codex
```

Then tell your agent:

> I ran 5 km this morning in 28 minutes, felt easy.

If your agent asks whether it may use saveslot's tools, allow it. The run is now stored as a structured row with your exact words as evidence—ask any other connected agent about it, or run `saveslot query health.runs`.

> **Requirements:** macOS or Linux (glibc; musl/Alpine not supported yet) with Node `>=24.22.1 <25` or `>=26.12.1`. For server mode, other hosts, headless scripts, or installing from source, see [`docs/guide/11-deployment.md`](docs/guide/11-deployment.md) and [`docs/spec/06-cli.md`](docs/spec/06-cli.md) §3 (which also covers `EACCES` from `npm install -g` on Linux).

## Why saveslot

- **Exact SQL, not fuzzy guesses.** Agents interpret what you say into structured writes; saveslot validates, stores, and queries them deterministically with SQL—calling no model on its core path.
- **Shared across every agent.** One local-first database (embedded PGlite locally, PostgreSQL in server mode) shared by Claude Code, Codex, Cursor, Claude Desktop, VS Code, and your scripts.
- **Full history, evidence, and explicit conflicts.** All state is derived from one append-only log. Every value keeps its timeline and source quote; conflicting updates are surfaced instead of silently clobbered.

```mermaid
flowchart LR
  A1["Claude Code"] -- MCP --> S
  A2["Codex"] -- MCP --> S
  A3["Scripts, connectors"] -- HTTP --> S
  P["You"] -- CLI --> S
  subgraph S["saveslot"]
    direction TB
    L["Append-only log:<br/>every write with its evidence"] --> T["Current state:<br/>tables, history, conflicts"]
  end
  L -- "export" --> E["Your data, as the log"]
```

## How it fits with RAG and `MEMORY.md`

saveslot complements vector memory and flat markdown notes rather than replacing them: use RAG for fuzzy recall, and use saveslot for structured facts that need exact math, cross-agent sharing, and auditability.

| | Best at | Exact counts & SQL | Shared across agents | History & source evidence |
|---|---|---|---|---|
| Vector memory / RAG | Fuzzy semantic recall | No | Varies | Usually not |
| `MEMORY.md` / flat files | Lightweight preferences & notes | No | Manual | No |
| Conventional database | App-owned current state | Yes | App-specific | Not built in |
| **saveslot** | **Structured facts & timelines** | **Yes** | **Yes (MCP + HTTP)** | **Every write** |

## Supported hosts

| Host | How it is added |
|---|---|
| Claude Code | `saveslot setup` adds it |
| Codex | `saveslot setup` adds it |
| Cursor | `saveslot connect cursor` prints the configuration to paste |
| Claude Desktop | `saveslot connect claude-desktop` prints the configuration to paste |
| VS Code (GitHub Copilot Chat, Agent mode) | `saveslot connect vscode` prints the command to run (`code --add-mcp …`) |

Locally, agents connect via `saveslot mcp` (stdio). In server mode, hosts connect over remote MCP (OAuth, or a token from `saveslot connect http` for Cursor; see [`06-cli.md`](docs/spec/06-cli.md) §3.2). Scripts and connectors use HTTP; people use the `saveslot` CLI.

## Status

saveslot is pre-1.0, so interfaces may change between minor versions. It runs in local mode and in hosted/self-hosted server mode. See the [latest release](https://github.com/fluxvita/saveslot/releases/latest) for the current version and what it includes.

## Documentation

Both English (`docs/`) and Chinese (`docs/zh-CN/`) editions are maintained in lockstep ([`docs/README.md`](docs/README.md)). Where the guide and specification differ, the specification holds.

- **New to saveslot:** [`docs/guide/`](docs/guide/README.md) — problem, walkthrough, concepts, and architecture.
- **Connecting an agent or app:** [Integration guide](docs/integration/README.md).
- **Exact rules & contracts:** [`docs/spec/`](docs/spec/README.md).

## Getting help and contributing

- **Questions:** [Discussions](https://github.com/fluxvita/saveslot/discussions) · **Bugs & tasks:** [Issues](https://github.com/fluxvita/saveslot/issues) (see [`SUPPORT.md`](.github/SUPPORT.md))
- **Security:** report privately per [`SECURITY.md`](.github/SECURITY.md)
- **Contributing:** [`CONTRIBUTING.md`](CONTRIBUTING.md) · **Governance:** [`GOVERNANCE.md`](docs/project/GOVERNANCE.md) · **Conduct:** [`CODE_OF_CONDUCT.md`](.github/CODE_OF_CONDUCT.md)

## Development

Start with the [development guide](docs/development.md) to set up, run checks, and test locally. Codebase layout is covered in [guide chapter 12](docs/guide/12-contributing.md) and [`02-architecture.md`](docs/spec/02-architecture.md). For agents: follow [`AGENTS.md`](AGENTS.md).

## License

[Apache-2.0](LICENSE) for both code and documentation. Name and logo use is covered by [`TRADEMARKS.md`](docs/project/TRADEMARKS.md).
