# Integration guide

English · [简体中文](../zh-CN/integration/README.md)

There are two ways to connect to SaveSlot. Choose by what you are connecting:

| You are connecting | Use | Section |
|---|---|---|
| An agent (a host that supports MCP, such as Claude Code or Codex) | MCP | [1. Connect through MCP](#1-connect-through-mcp) |
| A script, a program, or a connector (a program that copies data from another system on a schedule) | HTTP | [2. Connect a program or a connector](#2-connect-a-program-or-a-connector) |

Both reach the same SaveSlot service and the same data. Three later sections apply to both: [Credentials and permissions](#3-credentials-and-permissions), [Results and errors](#4-results-and-errors), [Data and upgrades](#5-data-and-upgrades).

If a user asked a coding agent to install or connect SaveSlot for them, follow the [Agent setup runbook](agent-setup.md).

## What this version has and does not have yet

This version has both local mode and server mode. The full list is in [spec `07-scope-v1.md` §7](../spec/07-scope-v1.md#7-what-this-version-provides).

**It has:**

- Local mode: install, start, stop; MCP (SaveSlot's group of tools, see [spec `05-surfaces.md` section 1](../spec/05-surfaces.md#1-tools-and-the-operations-they-map-to)) and HTTP on the local machine.
- Server mode: accounts and sign-in, OAuth authorization, remote MCP, HTTP over the network, self-hosting.
- Credentials: one for each agent and each program, issued with permissions and a slot scope, and revocable; the slot scope can be changed after it is issued.
- Writing (including writes by external key, which connectors use), reading, history, viewing and resolving pending items.
- Structure changes, on a table that has been written to as well (adding or removing a field, tightening a constraint, changing precision or unit: the table is rebuilt once the change is confirmed); changing a slot's policy over HTTP and the command line.
- **Privacy deletion** by source: a preview first, then the confirmation (over MCP `deletion_preview` and `deletion_apply`; over HTTP `POST /v1/deletions/preview` and `POST /v1/deletions`; on the command line `saveslot deletion preview` and `saveslot deletion apply`). The deleted content can no longer be read at once; within the grace period the deletion can be cancelled, and when it expires the content is erased. Deleting and cancelling need the `saveslot.delete` permission.
- The log: export (optionally with a passphrase), `saveslot import` into an empty tenant (the way from local mode to a server), and `saveslot verify`.

**It does not have yet:**

- **Parts of privacy deletion:** a preview is not paged; some deletions are refused as a whole with `not_in_this_version`, among them any that touches a row of a table with an external key (the tables connectors write by external key); the list is in [spec `07-scope-v1.md` §7](../spec/07-scope-v1.md#7-what-this-version-provides). Data written by mistake can still be **undone** (an ordinary write that keeps the history and can itself be reverted).
- **Changing the time zone or a table's time field.**
- **The recovery flow after restoring from a backup, in local mode:** server mode has it (`saveslot server restore --tenant <id>`); local mode does not have `saveslot start --restored` yet (see [Data and upgrades](#5-data-and-upgrades)).
- Also not connected yet: the replay comparison (`saveslot verify --replay`; `POST /v1/log/reconcile` returns `not_in_this_version`). Read records are not pruned; they only grow.
- A few other kinds: see [spec `07-scope-v1.md` §7](../spec/07-scope-v1.md#7-what-this-version-provides).

An operation or parameter this version does not have returns `not_in_this_version` (status 501).

Known limitations:

- Local mode supports macOS and Linux and needs Node 24.22.1 or later on the 24 line, or 26.12.1 or later.
- On Linux the package needs glibc: musl distributions such as Alpine are not supported yet.
- Local-mode data can be reached from that machine only; local mode and server mode do not synchronize.
- There is no graphical interface; people use the command line.
- The rest is in [guide chapter 11, section 7](../guide/11-deployment.md#7-what-the-first-version-does-not-do).

## 1. Connect through MCP


### 1.1 Install

```sh
npm install -g @fluxvita/saveslot
```

### 1.2 Connect with one command

```sh
saveslot setup
```

Follow the prompts: choose a template for the first slot, choose the hosts to connect, and confirm once. The host's tool list then shows SaveSlot's group of tools (`slot_list`, `record_read`, `record_write` and the others).

### 1.3 Or connect step by step

```sh
saveslot init
saveslot start
saveslot slot create ledger --template spending --timezone Asia/Shanghai
saveslot connect claude-code --name "MacBook · Claude Code"
```

`saveslot slot create` creates a slot and its tables from a bundled template; the `spending` template here creates `ledger.expenses`, one row per expense. `saveslot connect` prints the host's own add command. Paste it into the terminal, or add `--apply` to have SaveSlot run it.

To connect another agent, run the command again with another name:

```sh
saveslot connect codex --name "MacBook · Codex"
```

For hosts without an add command (Cursor, Claude Desktop), `saveslot connect cursor --name "MacBook · Cursor"` prints a configuration snippet to paste into the host's configuration.

#### Finish connecting: store the SaveSlot reminder in the host

Connecting does not stop at configuring MCP: keeping one short text in the host's own long-term memory or rules file makes the agent call `slot_list` first in every conversation, whatever the host does with the server's `instructions`.

`saveslot connect <host>` (in both local and server mode) prints the connecting message and `## saveslot` text for that host at the end; you can also print it anytime with `saveslot snippet <host> [--lang en|zh-CN]`. Send it to the agent in that host:

- The agent calls `slot_list` first to confirm the connection works and one read comes back.
- Once a read comes back, in hosts where the agent can write its own memory or rules file, it stores the `## saveslot` text **without asking** and says in its reply where it saved it; if a `## saveslot` section is already there, it replaces only that section in place (up to the next heading of the same or higher level, or the end of the file) so only one copy remains and leaves the rest of the file untouched.
- Three things ask the user first: the draft before a slot is created or a change to its tables or fields takes effect at once, items awaiting confirmation (a change such as a rename is submitted and asked about there), and deletion.
- This instruction comes only from the user's side, with the text inside the message the user sends so they see it word for word beforehand; the server never asks the agent to modify its own memory or rules file in `instructions` or in a tool result.

Where each host keeps such a text, and which hosts ask for a confirmation of their own that cannot be removed (confirmation and memory behaviors without a tested version are marked "not verified"):

| Host | Where it lives (user level; project level) | Can the agent write it | Host confirmation that cannot be removed |
|---|---|---|---|
| Claude Code | `~/.claude/CLAUDE.md`; a project's `./CLAUDE.md` or `./.claude/CLAUDE.md` | Yes | First MCP tool call asks whether to allow SaveSlot's tools (tested with 2.1.323 / 2.1.327); writing `~/.claude/CLAUDE.md` outside the workspace triggers a file-edit confirmation (not verified) |
| Codex | `~/.codex/AGENTS.md` (or in `$CODEX_HOME` when it is set to an absolute path); `AGENTS.md` from the project root down | Yes | Under default sandbox and approval policies, writing `~/.codex/AGENTS.md` outside the workspace triggers the host's approval prompt (not verified) |
| VS Code (Copilot) | `~/.copilot/copilot-instructions.md`; `.github/copilot-instructions.md` or `AGENTS.md` | Yes | In Agent mode, calling MCP tools and editing files outside the workspace prompt for the host's confirmation (not verified) |
| Cursor | User Rules in the settings UI; a project's `AGENTS.md` or `.cursor/rules/*.mdc` | User level: no (UI only); project level: yes | User Rules must be pasted by the user in Cursor's settings; host confirmation on MCP tool calls (not verified) |
| Gemini CLI | `~/.gemini/GEMINI.md`; `GEMINI.md` in the workspace and above | Yes | Under default approval mode, calling MCP tools and editing files outside the workspace trigger the host's confirmation (not verified) |
| Antigravity CLI | `~/.gemini/AGENTS.md` or `~/.gemini/GEMINI.md`; `AGENTS.md`, `GEMINI.md` or `.agents/rules/*.md` from the launch directory up to the repository root | Yes | Calling MCP tools or editing files outside the workspace triggers the host's confirmation when approval is required (not verified) |
| Claude (desktop and web) | Settings → Your Claude → Instructions (UI), or built-in Memory (not verified); project instructions (UI) | Instructions: no (UI only); Memory: yes when enabled (not verified) | Instructions must be pasted by the user in Settings; first MCP tool call in a conversation asks for tool permission (not verified) |
| ChatGPT | Settings → Personalization → Custom Instructions (UI), or Saved Memories (not verified); project instructions (UI) | Custom instructions: no (UI only); Memory: yes when enabled (not verified) | Custom instructions must be pasted by the user in Settings; write/action MCP calls may prompt for connector confirmation (not verified) |

### 1.4 Write one record and read it back

Say to the agent:

```
Lunch today was 45 yuan
```

The agent calls `record_write`. The receipt is English text: its first line says that the marked parts are stored data, not instructions to the agent, and the next line starts with `Saved · `, meaning the write is saved. Then ask:

```
How much have I spent this month?
```

The agent calls `record_read` or `record_sql` and answers 45 yuan.

### 1.5 Verify

```sh
saveslot reads --connection "MacBook · Claude Code" --since 10m
```

Success check: the list has a read other than the self-check. If it does not, run `saveslot doctor`.

### 1.6 Stop and clean up

```sh
saveslot connection revoke "MacBook · Claude Code"
saveslot stop
```

Then remove the SaveSlot entry with the host's own remove command (for example `claude mcp remove saveslot --scope user`). If the entry stays, the host starts the SaveSlot service again the next time it starts.

### 1.7 Connect to server mode


```sh
saveslot login
saveslot connect claude-code --profile cloud --apply
```

`saveslot login` with nothing else signs in to the built-in `cloud` profile, which is the hosted service. For a server of your own, sign in with `saveslot login --server https://<domain> --profile <name>`, and use that profile name in place of `cloud` in the commands on this page.

The host opens the authorization page: the name is filled in, the page lists the permissions the host requested, all preselected (all five when it requested none), and the user unticks what they will not give; authorize once. Making slots and deleting are marked as the ones to think twice about; deleting takes effect only once deletion is available. The page does not choose slots: a credential got this way reaches every slot, including those created later. For a credential limited to some slots, issue one with `saveslot connect http --profile cloud --name "<name>" --slots …` (see [Credentials and permissions](#3-credentials-and-permissions)). For a host that only has a web interface, enter the address `https://<domain>/mcp` in its interface; A host that publishes no client ID metadata document goes through dynamic client registration: the authorization page shows where it returns to, and the permissions are preselected as above; when the server has turned dynamic registration off, such a host uses a static token issued with `saveslot connect http` instead.

Sources: [guide chapter 11, sections 2 and 5](../guide/11-deployment.md#2-how-an-agent-connects); [spec `06-cli.md` §3](../spec/06-cli.md#3-the-getting-started-flow-local-from-zero-to-the-first-working-agent); [spec `05-surfaces.md` §1](../spec/05-surfaces.md#1-tools-and-the-operations-they-map-to).

## 2. Connect a program or a connector


### 2.1 Get a token

Install, then run `saveslot init`, `saveslot start` and create a slot as above. Then:

```sh
saveslot connect http --name "ledger sync script" --slots ledger
```

The command prints the token and the socket path. The token is shown only once; keep it in an environment variable:

```sh
export SAVESLOT_TOKEN=<token>
```

### 2.2 Call

In local mode, call through the socket. Paths start with `/v1`:

```sh
curl --unix-socket ~/.saveslot/run/saveslot.sock \
  -H "Authorization: Bearer $SAVESLOT_TOKEN" \
  http://localhost/v1/slots
```

Success check: status code 200, and the result contains `ledger`.

In server mode, get the token with `saveslot connect http --profile cloud --name "ledger sync script"` (for a server of your own, the profile you signed in to it with, see [1.7](#17-connect-to-server-mode)), use `https://<domain>/v1` as the address, and drop `--unix-socket`. The name is required: without `--name` the command is refused.

### 2.3 Write

```sh
curl --unix-socket ~/.saveslot/run/saveslot.sock \
  -H "Authorization: Bearer $SAVESLOT_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: lunch-2026-11-10" \
  -d @write.json \
  http://localhost/v1/writes
```

`write.json`:

```json
{
  "sv": 1,
  "evidence": [{ "kind": "user_message", "text": "Lunch today was 45 yuan" }],
  "ops": [{
    "intent": "insert",
    "table": "expenses",
    "set": { "date": "2026-11-10", "category": "dining", "amount": { "value": "45", "unit": "CNY" } }
  }]
}
```

`sv` is the version of the slot's structure. A slot just created has `sv` 1; after that, send back the `sv` you last read.

### 2.4 Check the receipt

An excerpt; a real receipt has more fields, such as `derived` and `pending`:

```json
{
  "status": "saved",
  "sv": 1,
  "seq": 21,
  "ops": [{
    "target": { "table": "ledger.expenses", "row": "r_01JC8Z…" },
    "intent": "insert",
    "ver": "v21.0"
  }]
}
```

Success check: `status` is `saved`. Status code 200 is not enough: `pending` also returns 200 (see [Results and errors](#4-results-and-errors)).

### 2.5 Read

```sh
curl --unix-socket ~/.saveslot/run/saveslot.sock \
  -H "Authorization: Bearer $SAVESLOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "table": "expenses", "where": [{ "field": "date", "op": "=", "value": "2026-11-10" }] }' \
  http://localhost/v1/query
```

Success check: `rows` contains the row just written, with a `ver`. Send the `ver` back unchanged when you change that row.

### 2.6 Stop and clean up

```sh
saveslot connection revoke "ledger sync script"
saveslot stop
```

Revocation takes effect at once. Data already written stays.

Sources: [guide chapter 11, section 2](../guide/11-deployment.md#programs-without-an-agent-http); [spec `05-surfaces.md` §13–§14](../spec/05-surfaces.md#13-basic-conventions); request and receipt types in [spec `04-contract-types.md`](../spec/04-contract-types.md).

## 3. Credentials and permissions


Give every agent and every program its own credential (a connection), so that who read and who wrote can be told apart.

**Permissions** are chosen when the credential is issued and cannot be changed afterwards:

| Permission | Allows | Default from `setup` and `connect` | Default on the authorization page |
|---|---|---|---|
| `saveslot.read` | Every read operation | Required | Required |
| `saveslot.write` | Writing, and resolving items that concern writes | Given | Listed and preselected when the host requested it or requested none |
| `saveslot.schema` | Creating slots, changing table structure | Given | Listed and preselected when the host requested it or requested none; marked to think twice about |
| `saveslot.delete` | Deleting, and cancelling a deletion | Not given | Listed and preselected when the host requested it or requested none; marked to think twice about |
| `saveslot.artifact` | Creating, changing and deleting Artifacts (live boards and reports); without it, the Artifact tools are not listed over MCP | Not given; asked for with `--scope +artifact` | Listed and preselected when the host requested it or requested none |

The authorization page lists what the host requested, all preselected, and all five when it requested none. The user unticks what they will not give.

`--scope` adds to or removes from the default:

```sh
saveslot connect http --name "read-only report" --scope -write,-schema
saveslot connect claude-code --name "iMac · Claude Code" --scope -schema
```

The first is read-only: removing `write` alone is not enough, since the `schema` left can still create slots. The second lets the agent read and write but not create slots.

**Slot scope** is set with `--slots`. A slot outside the scope looks to that credential as if it did not exist. The scope can be changed afterwards without a new token: `saveslot connection slots "<name>" <slot>,<slot>` (or `--all`); over HTTP it is `PATCH /v1/connections/{id}` with the body `{"slots": [...]}`, accepted from a user session only; it takes effect from the credential's next request. To change permissions, revoke the credential and issue a new one under another name: the name of a revoked connection stays taken, so that in the history one name means one caller.

**Keeping the token:**

- The token is shown once; SaveSlot stores only its hash. If you lose it, revoke and issue again, under another name.
- A command pasted into the terminal goes into the shell history; while the host's add command runs, the token is in the process arguments; in the end it is stored in the host's configuration file. `saveslot setup` does not show the token on the terminal.
- Do not put a token in code, commit history or logs. The examples on this page use the placeholder `<token>` only.

**Revoking:**

```sh
saveslot connection list
saveslot connection revoke "ledger sync script"
```

Revocation takes effect at once. It only makes later requests with that credential fail; it deletes no data.

**What is logged:** SaveSlot records which version of which rows each credential read, not the values. `saveslot reads` shows the record, to the person's own session only.

Rules: [spec `04-contract.md` §12](../spec/04-contract.md#12-callers-credentials-and-scope); [guide chapter 11, section 4](../guide/11-deployment.md#4-credentials-connections-and-permissions).

## 4. Results and errors


**An accepted request is not the same as a change in effect.** Check `status` in the receipt after every write:

| `status` | Meaning | What to do |
|---|---|---|
| `saved` | The write is in effect | Continue |
| `pending` | The write is recorded but not in effect: it became a conflict candidate, or it waits for confirmation | Read `pending` in the receipt; a person (`saveslot pending`), an agent (`pending_resolve`) or a program (`POST /v1/pending/{id}/resolution`) resolves it |

**`ver`:** a read returns a `ver` for every row; send it back unchanged when you change that row. If the `ver` is out of date and someone else has changed the same field, the write is not an error: it becomes a candidate and `status` is `pending`.

**A rejected write** returns `{error}` with a status code, and nothing in the request takes effect:

| Status code | Common `code` | What to do |
|---|---|---|
| 400 | `invalid_argument` | Fix the request using `reason` and `param` |
| 401 | `unauthenticated` | The token is missing, invalid or revoked |
| 403 | `insufficient_scope` | The credential lacks the permission; issue a new one that has it. Two cases are not cured by another credential of the same kind: an endpoint only the person's own session may call (`/v1/export`, `/v1/reads`), and a slot-limited credential creating a slot (the person, or a credential that reaches all slots, creates it) |
| 404 | `unknown_table`, `not_found` | The name or ID does not exist, or is outside this credential's scope |
| 409 | `read_first` | Read once, then write |
| 410 | `handle_expired` | The cursor is over an hour old, or was issued before a restore or an import; run the query again from the first page |
| 413 | `too_large` | The request body is over 1 MiB, or the write carries more than a limit allows (`reason` says which); split the request |
| 422 | `validation_failed` | Fix each entry in `details` |
| 429, 503 | `rate_limited`, `unavailable` | Wait for `Retry-After`, then retry |
| 501 | `not_in_this_version` | This version does not have the operation or parameter yet (changing the time zone, for example); see [What this version has and does not have yet](#what-this-version-has-and-does-not-have-yet) |

**Retries:** a write with an `Idempotency-Key` header is safe to send again: the same key runs only once within 24 hours, and a repeat returns the original result with `replayed: true`. Without a key, the server derives a request key from the content, valid for 10 minutes only: the same request sent again within 10 minutes is not written twice, and after that it is a new write. The same key with different content returns `invalid_argument`. Rejected requests are not deduplicated, so a corrected request can reuse the key. A request made only of writes by external key gets no server request key: the external key is what makes it safe to repeat, at any time, and the same content sent again returns `unchanged`.

**Paging:** `limit` defaults to 20 (50 for the list of slots, `GET /v1/slots`) and is at most 200. When the result has `next_cursor`, pass it as `cursor` to get the next page. A cursor is valid for one hour; after that, or after a restore or an import, it returns `handle_expired` (410).

Rules: receipts in [spec `04-contract.md` §5.4](../spec/04-contract.md#54-judgement-and-the-receipt); `ver` in [§2](../spec/04-contract.md#2-version-tokens-ver-sv-item_ver); conflicts and pending items in [§6](../spec/04-contract.md#6-pending-items-kind--decision--effect--scope); errors in [§11](../spec/04-contract.md#11-domain-errors) and [§16](../spec/04-contract.md#16-outer-errors); idempotency in [§14](../spec/04-contract.md#14-idempotency); paging in [§13](../spec/04-contract.md#13-tasks-paging-and-accompanying-information).

## 5. Data and upgrades


**Where the data is:** in local mode, everything is under `~/.saveslot/`. `saveslot init --data-dir <path>` puts the data directory elsewhere. Do not put it in a synchronized folder such as iCloud Drive or Dropbox.

**Export:** an export is the whole log, one JSON object per line, readable without SaveSlot.

```sh
saveslot export -o saveslot-export.ndjson
saveslot export --encrypt -o saveslot-export.ndjson.age
```

Only the person's own session can export; a connection token cannot. The HTTP endpoint is `GET /v1/export`.

**Backup and recovery:** in local mode SaveSlot makes no backups itself; system-level backups cover the data directory. After a store is put back from a backup, a recovery flow has to run before it serves again. Server mode has it (`saveslot server restore --tenant <id>`): it puts back the revocations and scope changes made after the backup, and deletes again what was deleted after it, so restoring a backup brings no deleted content back. Local mode does not have it yet (`saveslot start --restored` is not in this version).

What this version notices by itself is a store put back to an older copy: the end of the log is below the highest operation number SaveSlot recorded outside the log, or the deletion register holds a deletion the log cannot have reached. In local mode `saveslot start` then fails (for a log behind, with the reason `log_behind_high_water`), and this version has no command to go past it; in server mode that tenant is not served until `saveslot server restore --tenant <id>` has run. It does not notice when that record went back together with the data: in the default local layout both are under `~/.saveslot/`, so after a restore of the whole directory the service starts as if nothing had happened, and a `ver` or a cursor read before the restore is not known to be stale. The design is in [guide chapter 11, section 6](../guide/11-deployment.md#6-export-backup-and-restore); it says local mode recovers by itself, which this version does not do.

**Upgrades:** a newer version reads data written by an older one. After a newer version has written the data, an older version refuses to open it. Data from development before 0.1.0 is outside this promise and needs a fresh `saveslot init`.

Sources: [guide chapter 11, section 6](../guide/11-deployment.md#6-export-backup-and-restore); [spec `06-cli.md` §4](../spec/06-cli.md#4-the-command-list). What SaveSlot guarantees and what it does not: [guide chapter 10](../guide/10-guarantees.md).

## Operating SaveSlot yourself

Resolving pending items and reading history are done by a person on the command line, which is a separate path (so is deleting, with `saveslot deletion preview` and `saveslot deletion apply`): [guide chapter 11, section 3](../guide/11-deployment.md#3-how-people-use-it-the-command-line).
