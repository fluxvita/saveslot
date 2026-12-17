# Setting up saveslot with a coding agent

English · [简体中文](../zh-CN/integration/agent-setup.md)

This runbook is for coding agents asked by a user to install or connect saveslot. It covers both **SaveSlot Cloud** (hosted server mode) and **Local mode** (embedded PGlite on the user's machine).

Specification: [`../spec/06-cli.md`](../spec/06-cli.md) §2 ("What it does not do"), §3 ("The getting-started flow"), §4 ("The command list"), and §8 ("Security"); deployment overview in [`../guide/11-deployment.md`](../guide/11-deployment.md).

## 1. Choose the mode first (ask once)

Before running any installation or connection command, ask whether the user wants **SaveSlot Cloud** or **Local mode**:

- **SaveSlot Cloud (`https://app.saveslot.ai`)**: hosted server mode backed by PostgreSQL; agents connect to the remote MCP endpoint `https://api.saveslot.ai/mcp` via OAuth.
- **Local mode (`@fluxvita/saveslot`)**: runs a local background service listening only on a Unix socket (`~/.saveslot/run/saveslot.sock`) with embedded PGlite. Requires **macOS or glibc Linux** (musl distributions such as Alpine and local Windows are not supported yet) and **Node `>=24.22.1 <25` or `>=26.12.1`**.

## 2. Cloud setup path

1. For CLI-based setup, have the user sign in from their terminal with `saveslot login --profile cloud` (pass `--device` when there is no interactive browser; signing in on the website does not issue a CLI session).
2. Connect the user's host to `https://api.saveslot.ai/mcp`:
   - **Claude Code / Codex (with CLI installed)**: have the user run `saveslot setup --profile cloud` in an interactive terminal (without a TTY it prints the plan and exits; [`../spec/06-cli.md`](../spec/06-cli.md) §3.3). It checks the cloud profile and attaches detected hosts via OAuth without printing static tokens ([`../spec/06-cli.md`](../spec/06-cli.md) §8.2).
   - **Claude Desktop**: in server mode, have the user enter `https://api.saveslot.ai/mcp` as a custom connector address in Claude Desktop's interface ([`../spec/06-cli.md`](../spec/06-cli.md) §3.2).
   - **Cursor / VS Code**: hand `saveslot connect cursor --profile cloud` or `saveslot connect vscode --profile cloud` to the user to run in their own terminal and apply the printed configuration or command themselves. Neither host supports `--apply` ([`../spec/06-cli.md`](../spec/06-cli.md) §3.2), and the agent must not run `connect` with the user session ([`../spec/06-cli.md`](../spec/06-cli.md) §8.3).
   - **Headless scripts / connectors (no OAuth)**: have the user run `saveslot connect http --profile cloud --name "<name>"` in their own terminal (narrowing `--slots` and `--scope` as needed) and set `SAVESLOT_TOKEN` in the script or connector environment, without the agent running `connect` or reading/repeating its token output ([`../spec/06-cli.md`](../spec/06-cli.md) §8.2, §8.3).
   - **Hosted-only web clients** (such as ChatGPT or Claude on the web): the user can run `saveslot connect generic --profile cloud` for the remote MCP address ([`../spec/06-cli.md`](../spec/06-cli.md) §3.2) or follow [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/).
3. Skip to [section 4](#4-verify-and-record-one-real-item).

## 3. Local setup path

1. **Check prerequisites**: verify OS (`uname -s`) and Node version (`node -v`). If the environment does not meet macOS / glibc Linux and Node `>=24.22.1 <25 || >=26.12.1`, stop and offer two choices: upgrade Node first, or switch to SaveSlot Cloud (`https://app.saveslot.ai`).
2. **Install the CLI package**:
   ```sh
   npm install -g @fluxvita/saveslot
   ```
   If Linux reports `EACCES`, guide the user to configure a user-level npm prefix (`npm config set prefix ~/.npm-global` and add `~/.npm-global/bin` to `PATH`; see [`../spec/06-cli.md`](../spec/06-cli.md) §3). Do not suggest `sudo npm install -g`.
3. **Run guided setup**:
   - **Hosts with an add command (`claude-code`, `codex`)**: in an interactive terminal, have the user run `saveslot setup` (initializes `~/.saveslot`, starts the local service, creates a starter slot, attaches detected hosts with one consent prompt without displaying tokens on the terminal, and installs the `saveslot` skill; [`../spec/06-cli.md`](../spec/06-cli.md) §3.3, §8.2).
   - **Hosts without automatic attachment (`cursor`, `claude-desktop`, `vscode`, `generic`) and shell/HTTP tokens**: issuing a connection is a user-session-only operation and local `connect` prints the token once ([`../spec/06-cli.md`](../spec/06-cli.md) §3.2, §8.2, §8.3). Hand `saveslot connect <host>` to the user to run in their own terminal and paste the printed configuration or command into the host themselves; do **not** run `saveslot connect` with the user session, and do **not** read or repeat its token-bearing output.
   - **Do not edit host MCP configuration files by hand** (`~/.claude.json`, `~/.codex/config.toml`, etc.): always go through `saveslot setup` or the user running `saveslot connect <host>` ([`../spec/06-cli.md`](../spec/06-cli.md) §2).

## 4. Verify and record one real item

1. Run `saveslot snippet <host>` (when using the CLI) and have the user send the connecting message in their host, or verify directly from the connected host by calling `slot_list`.
2. Optionally offer 2–3 starter scenarios from the official Agent Skills in [`../../packages/skills/README.md`](../../packages/skills/README.md) (for example `bills-subscriptions`, `project-keeper`, `shop-orders`, `job-search`, or `solo-business-crm`). If the user wants to install one into a supported CLI host, run `saveslot skill install <host> --skill <id>`.
3. With the user's confirmation, record one real entry through the agent and read it back via `record_read` / `record_sql` (or on the CLI with `saveslot record read <slot.table>`, see [`../spec/06-cli.md`](../spec/06-cli.md) §4) to confirm persistence.

## 5. Safety practices during setup

- **Do not issue connections with the user session or expose credentials**: hand `saveslot connect …` and other user-session-only commands ([`../spec/06-cli.md`](../spec/06-cli.md) §8.3) to the user to run in their own terminal; do not read or repeat `connect` output containing a one-time token, do not ask the user to paste `SAVESLOT_TOKEN`, `~/.saveslot/credentials/*`, or OAuth tokens into chat, and do not write secrets into tracked project files.
- **Do not remove or overwrite an existing `~/.saveslot` directory** without explicit user confirmation.
- If the local service fails to start or a host cannot connect, run `saveslot doctor` and `saveslot status` and report the exact output before taking further action.
