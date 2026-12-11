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

**The open-source database all your AI agents share**

Your agents turn emails, documents, conversations and business data into structured records they can query with SQL and change like code in Git, with version history and rollback.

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

Ask three agents about the same thing and you get three answers: each keeps its own copy, some of it out of date, none of it saying where it came from. Give them one shared database and new problems appear: one agent overwrites what another has just written, a correction erases what the value used to be, and nothing tells you which agent wrote a value, or why.

Databases and spreadsheets are built for people and for applications. saveslot is built for a different job: agents that make mistakes, keeping one person's records over years, several of them at once. That job needs four things a database does not do on its own.

1. **Every value leads back to its evidence.** A write keeps where it came from (which conversation, which file, which outside system) together with the original text. "Why is this value what it is?" always has an answer, so a mistake an agent made can be checked and corrected. A database keeps the result, not the reason.
2. **Two timelines: when something happened, and when saveslot learned it.** You changed jobs in March and told your agent in May. saveslot answers both "where did I work in March?" and "in April, where did saveslot think I worked?". An ordinary update overwrites the old value; Git keeps only when a change was committed. Keeping both timelines (the bitemporal model) is rare even among databases.
3. **Many agents share one copy without overwriting each other.** A change to an existing record says which version of it the agent read. If someone else changed it in between, the change is not applied over theirs: it becomes a conflict, and you decide. A write with a large effect, such as one that erases earlier changes over a stretch of time, waits for your confirmation. In most databases and shared spreadsheets the last writer wins.
4. **History is never rewritten, yet what you delete is really gone** (0.4.0). You delete by source: preview what it affects, confirm, and keep a grace period in which you can take it back. Then it is removed, including what is left behind in the database's files, and deleted again if a backup is restored. What you did not delete keeps its full history. Deleting something for good from Git's history is hard, and a database's delete often leaves copies in its files and backups.

Underneath:

- **Agents interpret, saveslot executes.** The model decides what you meant; saveslot validates, stores and queries deterministically with SQL, calling no model on its core path, so the same writes always give the same result.
- **Stored text is marked untrusted when read out**, so instructions hidden in your data are less likely to steer the agent that reads them.
- **Your data, not an app's.** One local-first database (embedded PGlite locally, PostgreSQL in server mode) shared by Claude Code, Codex, Cursor, Claude Desktop, VS Code and your scripts, which you can export and import whole.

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

## How it fits with RAG, `MEMORY.md` and a database

saveslot complements vector memory and flat markdown notes rather than replacing them: use RAG for fuzzy recall, and use saveslot for structured facts that need exact math, cross-agent sharing, and auditability.

| | Best at | Exact counts & SQL | Evidence for each value | When it happened and when it was learned | Several agents writing |
|---|---|---|---|---|---|
| Vector memory / RAG | Fuzzy semantic recall | No | Sometimes the source chunk | No | Varies |
| `MEMORY.md` / flat files | Lightweight preferences & notes | No | No | No | Manual merging |
| Conventional database | App-owned current state | Yes | Not built in | Rarely both | Last writer wins unless the app checks versions |
| Spreadsheet-style database | Shared tables people edit | Partly | No | Edit history only | Last edit wins |
| **saveslot** | **Structured facts & timelines** | **Yes** | **Every write, with the original text** | **Both, for any past moment** | **Version-checked; conflicts go to you** |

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

- **Questions:** [Discussions](https://github.com/fluxvita/saveslot/discussions) · **Bugs & tasks:** [Issues](https://github.com/fluxvita/saveslot/issues) (see [`SUPPORT.md`](SUPPORT.md))
- **Security:** report privately per [`SECURITY.md`](SECURITY.md)
- **Contributing:** [`CONTRIBUTING.md`](CONTRIBUTING.md) · **Governance:** [`GOVERNANCE.md`](GOVERNANCE.md) · **Conduct:** [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

## Development

Start with the [development guide](docs/development.md) to set up, run checks, and test locally. Codebase layout is covered in [guide chapter 12](docs/guide/12-contributing.md) and [`02-architecture.md`](docs/spec/02-architecture.md). For agents: follow [`AGENTS.md`](AGENTS.md).

## License

[Apache-2.0](LICENSE) for both code and documentation. Name and logo use is covered by [`TRADEMARKS.md`](TRADEMARKS.md).
