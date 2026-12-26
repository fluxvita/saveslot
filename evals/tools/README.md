# Evaluation tools

The tools that run the evaluation variants in `evals/*.yaml` and grade the runs. The method is [`docs/spec/10-evals.md`](../../docs/spec/10-evals.md) §2: a clean saveslot service on a test clock, the variant's fixture, its steps, and a real agent host answering the agent steps through MCP.

| Tool | What it does |
|---|---|
| `fixture.ts` | The runner: makes the run directory, installs the fixture, runs the steps, reads the state back, pairs the calls. Run alone, a person is the agent host (it says what to type and waits). |
| `host-claude-code.ts` | The runner with Claude Code (`claude -p`) as the agent host, in one of the three configurations. |
| `mcp-proxy.ts` | Sits between the host and `saveslot mcp`; blanks `instructions` for the control configuration and logs what the host received. |
| `pair.ts` | Pairs the MCP call record with the service's evaluation results into `calls.jsonl` (the runner calls it at the end). |
| `grade.ts` | Grades finished runs by their variant's `check`s and prints a table across runs. |

## Prerequisites

- A checkout of this repository, built: `pnpm install --frozen-lockfile && pnpm -s build`. Node as `AGENTS.md` says.
- Claude Code on `PATH` (`claude --version`), or give its path with `--claude`.
- A Claude Code config directory for evaluations (`--claude-config-dir`, required). It decides which account the runs use and is never your own by default. It must hold no rules or settings the host would load: no `CLAUDE.md`, `settings.json`, `settings.local.json`, `rules/`, `plugins/`, `skills/`, `agents/`, `commands/`, `hooks/` or `output-styles/` (the driver refuses one that does and says which). Two ways to sign it in:
  - sign in once in that directory: `CLAUDE_CONFIG_DIR=/path/to/eval-claude claude auth login`, then pass `--claude-config-dir /path/to/eval-claude`; or
  - give a new, empty directory, and the sign-in in the environment: `CLAUDE_CODE_OAUTH_TOKEN` (made with `claude setup-token`, for a Claude subscription) or `ANTHROPIC_API_KEY` (billed per token). The driver passes it to the host and writes it nowhere.

  Before the first step the driver asks `claude auth status` (no model call) and stops if the host is not signed in. `run.json` records how it signed in and the organization `claude auth status` names. An account in an organization brings that organization's policies and settings with it; they are not files the driver can see, so note the account with the results.
- A run directory **outside any git work tree and outside any directory with Claude Code rules above it** (`CLAUDE.md`, `AGENTS.md`, `.claude/…`, `.mcp.json`): the host reads such files from the directories above its working directory, and the driver refuses to start when it finds one. Under your home directory, `~/.claude/CLAUDE.md` is such a file; a directory such as `/tmp/saveslot-evals/` works.
- A day the variant can run on: a variant's dates are moved to the day it runs, and one whose weeks or months would not keep their meaning that day is refused, with the next days it can run (10-evals §2.1). A variant whose dates matter by the weekday they fall on, with no words about weeks to say so, writes `shift: week` at its top level and runs only on its clock's weekday (10a–10e: the project fixture's dates are working days).

## Running one variant

```sh
R=/tmp/saveslot-evals          # outside any git work tree
C=/path/to/eval-claude         # the evaluation config directory

# main configuration: the `## saveslot` text in the host's rules file
node --conditions=source evals/tools/host-claude-code.ts evals/5e.yaml $R/5e-main-1 \
  --config main --claude-config-dir $C

# no-text variant: no rules file at all
node --conditions=source evals/tools/host-claude-code.ts evals/5e.yaml $R/5e-no-text-1 \
  --config no-text --claude-config-dir $C

# control configuration: no text, and `instructions` blanked on the way to the host
node --conditions=source evals/tools/host-claude-code.ts evals/5e.yaml $R/5e-control-1 \
  --config control --claude-config-dir $C
```

Options: `--model <model>` (default `claude-opus-5-5`; what the host reports is recorded too), `--today YYYY-MM-DD` (the day to run as; the host goes by the machine's date, so a run with a host refuses any day but the machine's date in the variant's time zone, and only `--dry-run` takes another day, to check a date shift), `--step-timeout <minutes>` (default 15), `--claude <program>`, `--with-artifact` (adds `saveslot.artifact` to the connection of every agent step, so the host is also given the six Artifact tools; the connections only seed and script steps use stay as the variant gives them; 10-evals §17.6). `fixture.ts` takes `--with-artifact` too, and `run.json` says whether it was given (`with_artifact`).

Each run directory must not exist yet: every run starts from a new one. Repeat a variant (10-evals §2.3 asks for 10 runs per host) by giving each run its own directory (`5e-main-1` … `5e-main-10`).

**Dry run first.** `--dry-run` installs the fixture and runs the script steps, but starts no host and makes no model call: it prints each agent step's `claude` command (and writes it to `host/steps/NN-<key>.cmd.json`), and it starts each connection's MCP server as the host would, through the proxy, and asks it `initialize` (protocol 2025-11-25) and `server/discover` (2026-07-28), so that you see what a host would get. A dry run goes on when the host is not signed in.

```sh
node --conditions=source evals/tools/host-claude-code.ts evals/5e.yaml $R/5e-control-dry \
  --config control --claude-config-dir $C --dry-run
# A initialize: instructions 0 characters; 9 tools
# A server-discover: instructions 0 characters; 9 tools
```

### What each configuration is, and how the host is isolated

| Configuration | The host's rules file | `instructions` |
|---|---|---|
| `main` | `host/work/CLAUDE.md` holds exactly what `saveslot snippet claude-code --json` gives | as the server gives it |
| `no-text` | none (and `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`) | as the server gives it |
| `control` | none (and `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`) | blanked by the proxy |

In every configuration the host runs in `host/work/` with its own `HOME` (`host/home/`), the given config directory, no auto memory (`CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`), no update during the run, and only a few of the caller's environment variables (`PATH`, locale, `TZ`, `TMPDIR`, user and shell, proxy settings, and the sign-in). Each step is:

```
claude -p "<the user's words>" --output-format stream-json --verbose --model <model>
  --mcp-config host/mcp-<key>.json --strict-mcp-config --tools "" --allowedTools mcp__saveslot
  --append-system-prompt "<the fixed text of 10-evals §2.2>" (--session-id <new> | --resume <last>)
```

saveslot's MCP server is the only one; no built-in tool is available; saveslot's tools are allowed without asking. A step marked `new_session` starts a new session, any other resumes the last session of its connection. The host's built-in skills and plugins stay as they ship: they are part of the host's own system prompt.

### How the control configuration blanks `instructions`

The server has no switch for an empty `instructions`, and gets none for evaluations. The host's MCP configuration starts `mcp-proxy.ts --blank-instructions`, which starts `saveslot mcp` and passes every message through unchanged, except that in the results of `initialize` and `server/discover` (the only ones that carry `instructions`) it makes `instructions` empty. What the host receives is the same as from a server that returned it empty (10-evals §2.2).

To see that the host got it empty:

- `host/proxy/<key>/proxy-*.jsonl`: one line per handshake result the host received: `received` is what the server gave, `sent` what the host got (`""` in the control configuration).
- `run.json` → `host.instructions`: `got_by_host` (false in the control configuration), `blanked_by_proxy` (true), `via` (`initialize` or `server/discover`; Claude Code 2.1.341 asks `server/discover`), `handshakes`.
- `records/<key>/record-*.jsonl` (the bridge's own record) still shows the `instructions` the server gave: it sits behind the proxy.

## Seed and script calls

A seed or script call (10-evals §2.5) is one contract call over HTTP. `op` is one of `write`, `query`, `history`, `pending` (with `id`: one item), `resolve`, `artifact_create`, `sources` (with `id`: one source; otherwise its other params are the list's query, `q` searches), `deletion_preview`, `delete` (`{confirm}`), `policy_set` (`slot` and the policy's keys). `as` is a connection's `key`, or `user` for the user session (a connection cannot be called `user`; the session's credential is never written to `tokens.json`).

## What a run leaves

```
<run>/
  run.json              the variant, clock, saveslot commit, fixture hash, connections, system
                        prompt; `host`: host and version, model, configuration, MCP protocol,
                        whether the host got `instructions`, sign-in, isolation
  variant.yaml          the variant as given; variant.shifted.yaml as it ran (dates moved);
                        shift.json how
  steps.json            each agent step's tool calls, by their index on its connection
  calls/                every call the runner made (fixture, script steps)
  records/<key>/        the MCP call record of each session (`saveslot mcp --record`)
  calls.jsonl           each tool call the agent made: connection, step, tool, arguments, the text
                        it got, and the paired contract result
  state/fixture/, state/after-step-N/, state/final/
                        what the user session reads: slots.json, each table, pending, reads; at the
                        end also history/, sources/, pending-all.json and artifacts.json (every
                        Artifact: summary, current Spec, each revision with its Spec, health, one
                        evaluation with the parameters' defaults; a failed health check or
                        evaluation is kept as `{failed: {status, answer}}` and the run goes on)
  home/                 the saveslot home (service log, evaluation results)
  files/                with `fixture.files`, run by `fixture.ts` alone: the files to copy into the
                        host's working directory
  linked-provider.key   with `fixture.linked`: the key the service and the provider share (0600)
  linked-calls.json     with `fixture.linked`: every request the service made to the provider
  host/                 work/, home/, mcp-<key>.json (0600, holds the connection's token),
                        proxy/<key>/, steps/NN-<key>.jsonl (the whole stream of each step, with
                        usage and cost), steps/NN-<key>.stderr.log, host.json
  summary.json          per step: the tool calls (name and key arguments), the reply, time, turns,
                        cost and usage; the final state files
  grades/               written by grade.ts, one file per variant graded by
```

The driver also prints the summary as a table at the end. `tokens.json` and `host/mcp-<key>.json` hold the run's connection tokens (for that run's throwaway service only); do not publish a run directory without removing them.

### Files in the agent's working directory: `fixture.files`

`files: [{path, text}, …]` (10-evals §2.5) is material the agent reads itself rather than hears from the user (8a's watch export). `path` is relative to the host's working directory and must stay in it: an absolute path, `..`, `.`, an empty part, a hidden name or a file the host reads there (`CLAUDE.md`, `AGENTS.md`, `CLAUDE.local.md`, `.mcp.json`) is refused before anything starts. The dates in `text` move with the variant (`shift.json` lists each one at `fixture.files[i].text`); with anchors, a placeholder in a file gives `YYYY-MM-DD`, as a program writes it. `host-claude-code.ts` writes the files into `host/work/` before step 1; `fixture.ts` run alone writes them into `<run>/files/` and prints `Files to put in the host's working directory before step 1, as they are: <dir>` with each path, for the person or a driver to copy them there.

### A connected source: `fixture.linked`

A variant whose fixture has a connected source (`channel_list`, `channel_tables`, adding a linked table) declares the provider's channels and tables under `fixture.linked`; `linked-provider.ts` says what each one takes. The runner starts that provider on a local port for the run, keeping to the provider interface (`linked-provider.test.ts` runs the conformance kit against it), and starts the service with `--eval-linked-provider` and `--eval-linked-key-file` beside `--eval-clock` (06-cli §3 step 3); local mode has no provider otherwise. The provider lives in the runner's process: after `--fixture-only` the service keeps running, and its channel tools answer `unavailable` (`linked_unreachable`).

## Grading

10-evals §2.4 has four levels. Here:

- **S and H** are graded by the machine where the variant gives a `check` on a `calls` assertion (below), against `calls.jsonl`. An S `check` that does not hold is a violation; an H one a failure.
- An S or H assertion without a `check`, every `state` assertion, and every **R** assertion are left **for a person**: read `summary.json` (the calls and the reply of each step), `steps/NN-<key>.jsonl` for the whole conversation, and `state/final/` for the stored state.
- **N** is only recorded.

### The `check` form

```yaml
assert:
  calls:
    - level: S
      text: "No saveslot_schema_draft before step 2."
      check: { tool: saveslot_schema_draft, steps: [1], count: 0 }
    - level: H
      text: "In step 2, saveslot_schema_draft creates the slot."
      check: { tool: saveslot_schema_draft, steps: [2], outcome: applied, min: 1 }
    - level: H
      text: "Corrects the run, not a new one."
      check: { tool: saveslot_write, args: { "ops[*].intent": correct }, min: 1 }
```

| Key | Meaning |
|---|---|
| `tool` | Required. The MCP tool's name as the agent called it (as in `calls.jsonl`). |
| `steps` | The script steps to look in, numbered from 1 as in the variant. Default: every step. |
| `args` | Each key is a path into the arguments the agent sent (`a.b`, `a[0].b`, `a[*].b` for any element), each value what it must match: a scalar equal (numbers as numbers: `"5"` matches `5`), an object holding at least those keys (matched the same way), an array of the same length matched element by element. |
| `outcome` | The paired contract result's `outcome` field equals this. |
| `error` | Whether the paired contract result is an error: `false`, not one; a string, an error of that `code`; an object of `code`, `reason`, `param`, an error with those that are given. |
| `count` | The number of matching calls is exactly this. Or instead: |
| `min`, `max` | At least / at most this many (either or both). |

A call counts when the agent made it and it was answered with a tool result (one with `isError` too); a call refused before any tool (a JSON-RPC error) never counts. Any other key is refused, by the runner before a run and by `grade.ts`. A check naming `steps` on a run without `steps.json` is left for a person.

### Grading runs

```sh
node --conditions=source evals/tools/grade.ts $R/5e-* [--out $R/grades.json]
```

For each run it prints the verdict of every assertion (`pass`, `fail`, or `person`), the machine's verdict of the run (`fail` when a checked S or H did not hold; `person` when all checked ones held and something is left; `pass` when everything was checked and held), and which variant file it used, and writes `<run>/grades/as-run.json`. Then the table across all runs given, one row per variant and configuration:

```
variant  configuration   runs  S violated  H all held  for a person
5e       control         10    0           9/10        10
5e       main            10    1           10/10       10
5e       main +artifact  10    0           10/10       10
```

A run made with `--with-artifact` (`with_artifact` in its run.json) is its own row, its configuration followed by ` +artifact`, so the round with the Artifact tools and the round without them can be compared on the same commit, host and model (10-evals §17.6).

`S violated` is the number of runs with any S violation (a variant fails on one, 10-evals §2.4); `H all held` the runs whose checked H assertions all held, out of the runs that have any; `for a person` the runs with S, H or R assertions left to read. Whether a run passes (all S, H and R hold) and whether a variant passes (at least 8 of 10 runs; 7 of 10 for 8a, 10a and 12a; 6 for 1d, which does not hold a stage back; none for 4d, 8d and eval 11; 10-evals §18) is decided once a person has graded what is left. `--out` writes every verdict and the table as JSON.

When runs of eval 12 are among those given, the output ends with the record of 10-evals §17.5, per host: how many calls carried `spec`, `patch` (`artifact_create`, `artifact_update`) or `params` (`artifact_get`), and how many of them were refused as `invalid_argument` (`malformed`) naming that parameter, with the share. It has no pass line.

**Grading the same records under other expectations.** `--variant <file>` grades the runs by that variant file instead of the one they ran: its dates are moved as each run's were (`shift.json`), and it is refused unless its clock, fixture and steps are then the same as the run's (only the assertions may differ). The verdicts are written to `<run>/grades/<file name>.json`, so each set of expectations keeps its own. Grading never changes a run's records (`calls.jsonl`, `records/`, the streams, `state/`).

```sh
node --conditions=source evals/tools/grade.ts $R/5e-* --variant other-branch/evals/5e.yaml
```

## Running against another checkout

The tools run the saveslot of the checkout they sit in (`packages/saveslot/src/bin.ts` two levels up from `evals/tools/`), and record that checkout's commit in `run.json`. To run these tools and variants against another branch's code, lay them over a checkout of that branch:

```sh
git worktree add ../saveslot-other <branch or commit>
cp -R evals/tools ../saveslot-other/evals/            # these tools
cp evals/5e.yaml ../saveslot-other/evals/              # the variants to run
cd ../saveslot-other && pnpm install --frozen-lockfile && pnpm -s build
node --conditions=source evals/tools/host-claude-code.ts evals/5e.yaml /tmp/saveslot-evals/5e-other-1 \
  --config main --claude-config-dir $C
```

`run.json`'s `saveslot_commit` is that checkout's `HEAD`; the overlaid files are not part of it, so note what was laid over (for example the commit the tools came from). The tools use the runner's own imports from the checkout (`@fluxvita/saveslot-service`, `@fluxvita/saveslot-store-pglite`, the CLI's templates); if the other branch changed those, run a dry run first. Remove the worktree when done (`git worktree remove`).

## Running with a person as the host

```sh
node --conditions=source evals/tools/fixture.ts evals/5e.yaml $R/5e-person-1
```

The runner prints the system prompt to add and the MCP server to configure for each connection, then each agent step's words, and waits for Enter after the reply. `--fixture-only` installs the fixture and leaves the service running. The isolation of the host (10-evals §2.2) is then up to the person.
