<p align="center">
  <img src="https://github.com/user-attachments/assets/b1c38cab-9afc-4bd9-ab0e-147261016622" alt="SaveSlot — History grows outward. Changes stay auditable. Two timelines. Anchored to evidence. Every fact traced. Back to the source." width="100%">
</p>

# SaveSlot

**English** · [简体中文](docs/readme/README.zh-CN.md) · [日本語](docs/readme/README.ja.md) · [한국어](docs/readme/README.ko.md) · [Español](docs/readme/README.es.md) · [Deutsch](docs/readme/README.de.md) · [Français](docs/readme/README.fr.md)

[![ci](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml/badge.svg)](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
[![node](https://img.shields.io/node/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![SaveSlot hosted MCP connector on Glama](https://glama.ai/mcp/connectors/ai.saveslot/saveslot/badges/score.svg)](https://glama.ai/mcp/connectors/ai.saveslot/saveslot)
[![SaveSlot MCP server on Glama](https://glama.ai/mcp/servers/FluxVita/saveslot/badges/score.svg)](https://glama.ai/mcp/servers/FluxVita/saveslot)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-fluxvita-saveslot-3bbd89fd/badge.svg)](https://www.tensorblock.co/mcp/servers/github-fluxvita-saveslot-3bbd89fd)

<p>
  <a href="https://app.saveslot.ai"><img src="https://img.shields.io/badge/SaveSlot_Cloud-Try_Hosted-111111?style=for-the-badge" alt="Try SaveSlot Cloud"></a>
  <a href="https://cursor.com/en/install-mcp?name=saveslot&config=eyJ1cmwiOiJodHRwczovL2FwaS5zYXZlc2xvdC5haS9tY3AifQ=="><img src="https://cursor.com/deeplink/mcp-install-dark.svg" alt="Add saveslot MCP server to Cursor" height="28"></a>
  <a href="https://insiders.vscode.dev/redirect/mcp/install?name=saveslot&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fapi.saveslot.ai%2Fmcp%22%7D"><img src="https://img.shields.io/badge/VS_Code-Install_MCP-0098FF?style=for-the-badge&logo=visualstudiocode&logoColor=white" alt="Install saveslot MCP server in VS Code"></a>
</p>

**The open-source database your AI agents share — with Git-like history and undo**

Use ChatGPT, Claude, and your favorite AI tools to manage customers, track orders, log expenses, and more. Just by chatting.

![One agent flags a duplicate order already in SaveSlot before writing; another agent queries that order and computes remaining stock across tables](docs/assets/readme-dual-agent-demo.png)

*Left: when asked to record Mia Wang's order again, Agent A checks `shop_order_book.orders`, flags the existing row, and asks before writing a duplicate. Right: Agent B (Codex) queries the same SaveSlot database for Mia Wang's order and computes remaining stock (`30 − 3 = 27 bags`).*

## Why SaveSlot

- **Exact SQL, not fuzzy guesses.** Agents interpret what you say into structured writes; SaveSlot validates, stores, and queries them deterministically with SQL—calling no model on its core path.
- **Shared across every agent.** One local-first database (embedded PGlite locally, PostgreSQL in server mode) shared by Claude Code, Codex, Cursor, Claude Desktop, VS Code, and your scripts.
- **Full history, evidence, and explicit conflicts.** All state is derived from one append-only log. Every value keeps its timeline and source quote; conflicting updates pause for confirmation instead of silently replacing prior values, and privacy deletions support preview, grace period, and hard purge.

![3 Agents. 1 Shared Fact. — SaveSlot records accepted writes in an append-only log with source evidence, pauses conflicting updates at a pending conflict gate, and serves audited current tables](https://github.com/user-attachments/assets/6e02323b-d365-4e43-8bc0-29537e1dd0fe)

*SaveSlot records every accepted write in an append-only log with its raw evidence, pauses conflicting updates at a pending conflict gate for review, and reflects only confirmed state in current tables.*

### Bitemporal history

![Normal DB vs. Bitemporal — SaveSlot appends backdated corrections as a new layer while retaining prior history, so querying an earlier date returns both the corrected value and what was known at the time](https://github.com/user-attachments/assets/2bf9364e-c547-4dba-9683-8e57ff6f19f4)

*A backdated correction appends a new layer rather than replacing earlier state: querying Apr 3 returns both the corrected truth (`$500`) and what the system knew on Apr 3 (`$350`).*

## Get started

### Option 1 · Local-first CLI (embedded PGlite)

> **Requirements:** macOS or Linux (glibc; musl/Alpine not supported yet) with Node `>=24.22.1 <25` or `>=26.12.1`. For server mode, other hosts, headless scripts, or installing from source, see [`docs/guide/11-deployment.md`](docs/guide/11-deployment.md) and [`docs/spec/06-cli.md`](docs/spec/06-cli.md) §3 (which also covers `EACCES` from `npm install -g` on Linux).

```sh
npm install -g @fluxvita/saveslot
saveslot setup      # pick the running template; connects local agents such as Claude Code and Codex
```

Then tell your agent:

> I ran 5 km this morning in 28 minutes, felt easy.

If your agent asks whether it may use SaveSlot's tools, allow it. The run is now stored as a structured row with your exact words as evidence—ask any other connected agent about it, or run `saveslot record read health.runs`. To see the words a row came from, run `saveslot history show health.runs <row ID> --sources`.

### Option 2 · SaveSlot Cloud (hosted server mode)

Sign in at [app.saveslot.ai](https://app.saveslot.ai) and connect your agent to the remote MCP endpoint via OAuth:

```text
https://api.saveslot.ai/mcp
```

With the CLI installed, run `saveslot setup --profile cloud` (for Claude Code and Codex) or `saveslot connect <host> --profile cloud` (for Cursor, Claude Desktop, and VS Code). For hosts that connect only to a hosted deployment (such as ChatGPT or Claude on the web), see [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/).

### Choose your deployment

| | SaveSlot Cloud | Local mode | Self-hosted server |
|---|---|---|---|
| **Storage** | Hosted PostgreSQL | Embedded PGlite on this machine (Unix socket) | Your own server + PostgreSQL |
| **How agents connect** | Remote MCP (OAuth) & HTTP | Local MCP (`saveslot mcp` over stdio) & local HTTP | Remote MCP (OAuth or token) & HTTP over HTTPS |
| **Docs** | [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/) | [`docs/guide/11-deployment.md`](docs/guide/11-deployment.md) | [`docs/guide/13-self-hosting.md`](docs/guide/13-self-hosting.md) |

## Ready-to-use official Agent Skills

SaveSlot ships open-source [Agent Skills](packages/skills/README.md) (`@fluxvita/saveslot-skills`) with ready-made schemas and workflows:

[![Official Agent Skills on saveslot.ai — Bills & Subscriptions, Health Log, Shop Order Book, Creator Hub, Project Keeper, and Founder Relationship CRM](https://github.com/user-attachments/assets/688ac939-a069-41dd-bf2c-4088a57c304a)](https://saveslot.ai/skills/)

| Area | Official Skills |
|---|---|
| **Personal & household** | `bills-subscriptions` · `job-search` · `school-family` · `fitness-log` · `baby-care` |
| **Solo business & creators** | `shop-orders` · `handmade-shop` · `resale-profit` · `solo-business-crm` · `creator-partnerships` · `content-studio` |
| **Work & research** | `project-keeper` · `founder-relationship-crm` · `hiring-tracker` · `competitor-tracker` · `industry-tracker` · `research-hub` |

Explore scenarios at [saveslot.ai](https://saveslot.ai) or read [`packages/skills/README.md`](packages/skills/README.md).

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-architecture-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-architecture-light.svg">
  <img alt="saveslot architecture overview: AI agents, connectors, and CLI connect to the deterministic saveslot kernel (write gatekeeper, append-only log, restricted SQL and derived engine), backed by PGlite or PostgreSQL, live Artifacts, and portable log export" src="docs/assets/readme-architecture-light.svg" width="100%">
</picture>

- **One append-only log as the source of truth.** Every write records its source quote, business timeline, and actor; tables, history, and derived summaries are deterministically built from that log.
- **Safe multi-agent concurrency by default.** Non-overlapping changes merge automatically; conflicting or high-impact writes pause in a persistent queue with explicit confirmation gates instead of silently replacing prior facts.
- **Deterministic SQL, zero model calls in the kernel.** A whitelist SQL compiler checks types and physical units, refreshes derived tables in the same transaction, evolves schemas with versioned tables, and powers live read-only views (Artifacts).
- **Verifiable privacy erasure, same engine local or hosted.** Immutable event headers preserve the audit chain while sensitive content blocks can be physically erased and replayed out—running embedded on PGlite locally or on PostgreSQL in server mode.

For layers, kernel invariants (K1–K14), and storage layout, see [`docs/spec/02-architecture.md`](docs/spec/02-architecture.md).

## How it fits with RAG and `MEMORY.md`

SaveSlot complements vector memory and flat markdown notes rather than replacing them: use RAG for fuzzy recall, and use SaveSlot for structured facts that need exact math, cross-agent sharing, and auditability.

| | Best at | Exact counts & SQL | Shared across agents | History & source evidence |
|---|---|---|---|---|
| Vector memory / RAG | Fuzzy semantic recall | No | Varies | Usually not |
| `MEMORY.md` / flat files | Lightweight preferences & notes | No | Manual | No |
| Conventional database | App-owned current state | Yes | App-specific | Not built in |
| **SaveSlot** | **Structured facts & timelines** | **Yes** | **Yes (MCP + HTTP)** | **Every write** |

## Supported hosts

| Host | How it is added |
|---|---|
| Claude Code | `saveslot setup` adds it |
| Codex | `saveslot setup` adds it |
| Cursor | `saveslot connect cursor` prints the configuration to paste |
| Claude Desktop | `saveslot connect claude-desktop` prints the configuration to paste |
| VS Code (GitHub Copilot Chat, Agent mode) | `saveslot connect vscode` prints the command to run (`code --add-mcp …`) |

For ChatGPT, Claude on the web, and other hosts that connect only to a hosted deployment, see [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/).

Locally, agents connect via `saveslot mcp` (stdio). In server mode, hosts connect over remote MCP (OAuth, or a token from `saveslot connect http` for Cursor; see [`06-cli.md`](docs/spec/06-cli.md) §3.2). Scripts and connectors use HTTP; people use the `saveslot` CLI.

## Status

SaveSlot is pre-1.0, so interfaces may change between minor versions. It runs in local mode and in hosted/self-hosted server mode. See the [latest release](https://github.com/fluxvita/saveslot/releases/latest) for the current version and what it includes.

## Documentation

Both English (`docs/`) and Chinese (`docs/zh-CN/`) editions are maintained in lockstep ([`docs/README.md`](docs/README.md)). Where the guide and specification differ, the specification holds.

- **New to SaveSlot:** [`docs/guide/`](docs/guide/README.md) — problem, walkthrough, concepts, and architecture.
- **Connecting an agent or app:** [Integration guide](docs/integration/README.md).
- **Exact rules & contracts:** [`docs/spec/`](docs/spec/README.md).
- **Runnable examples:** [`examples/`](examples/) — local MCP workflows for invoice reconciliation and two-phase external actions.

## Getting help and contributing

- **Questions:** [Discussions](https://github.com/fluxvita/saveslot/discussions) · **Bugs & tasks:** [Issues](https://github.com/fluxvita/saveslot/issues) (see [`SUPPORT.md`](.github/SUPPORT.md))
- **Security:** report privately per [`SECURITY.md`](.github/SECURITY.md)
- **Contributing:** [`CONTRIBUTING.md`](CONTRIBUTING.md) · **Governance:** [`GOVERNANCE.md`](docs/project/GOVERNANCE.md) · **Conduct:** [`CODE_OF_CONDUCT.md`](.github/CODE_OF_CONDUCT.md)

## Development

Start with the [development guide](docs/development.md) to set up, run checks, and test locally. Codebase layout is covered in [guide chapter 12](docs/guide/12-contributing.md) and [`02-architecture.md`](docs/spec/02-architecture.md). For agents: follow [`AGENTS.md`](AGENTS.md).

## License

[Apache-2.0](LICENSE) for both code and documentation. Name and logo use is covered by [`TRADEMARKS.md`](docs/project/TRADEMARKS.md).
