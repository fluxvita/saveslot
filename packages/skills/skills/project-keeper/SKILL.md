---
name: project-keeper
description: >-
  Shared engineering ledger for a solo developer's coding agents: architecture decisions, session
  hacks, tasks, handoffs and deploy/migration milestones. Use to log or resume project state; skip
  general coding Q&A, personal to-dos, team boards or client CRM.
license: Apache-2.0
---

# Project Keeper

Shared external memory for a solo developer switching between Claude Code, Codex, Cursor, and other
coding agents on one codebase. Keeps architecture decisions, temporary session hacks, conflict-aware
tasks, structured handoffs, and environment milestones synced without bloating a prompt file.

## Conversation style (read first)

- **Silent compliance**: Apply the scoping, superseding, and conflict rules below quietly in the
  database. Never lecture the developer about table mechanics, field names, or edge cases they did
  not hit.
- **Zero-friction capture**: If a message has enough to write, write it immediately. Give a link
  only when a tool result includes one for it; never build a SaveSlot address yourself. Otherwise
  name the table it went into. Ask only when a required fact is genuinely ambiguous — never
  interrogate for optional columns.
- **Conditional caveats only**: Surface active `session` hacks, `needs_review` conflicts, or derived
  summary exclusions only when the project's actual records contain them.

## Start with the first useful record

1. Reuse an existing Slot whose `memory` description names this Skill; ask only if multiple fit.
2. Otherwise create a Slot with only [memory.json](references/table-schemas/memory.json). Replace
   `<Skill URL>` with this `SKILL.md` address (or `project-keeper` if loaded locally without a URL).
   Set the developer's time zone when known; ask only if unknown.
3. Create only the table needed for the first decision, task, handoff, or milestone and write the
   record in the same turn.

## Tables (create progressively)

Keep exact table names, field names, types, enums, and `ref` targets; describe them in the
developer's language.

Each table and field in the references has a display name, `label`, in Chinese and English: the
name people see in the web viewer and in Artifacts, while agents and requests use `name`. Keep them,
adding the person's language when it is neither, and give a table or field you add one in their
language (and in English if they also use it). A display name resolves nothing and helps no
matching: when the person calls a table by a word of their own, put that word in its `aliases` too.
Up to 4 languages, each at most 40 characters on one line without spaces around it; no two tables,
and no two fields of one table, may show the same name in one language. Every agent of this person
reads display names, so write no private words in them. When you change a table, send its `label`
back as `slot_definition` gave it: one left out is removed. A refusal `label_invalid` names the
entry and the rule it breaks: fix that entry and send the document again. The rest is in the
built-in guide (`skill_read slot-document`).

- **Phase 1 (Day 1 — create only what is triggered first)**:
  - [decisions.json](references/table-schemas/decisions.json): Architecture decisions or temporary
    hacks (`area`, `scope` = `project` vs. `session`, self-ref `replaces`).
  - [tasks.json](references/table-schemas/tasks.json): Flat open queue (`area`, `priority`, `state`
    incl. `needs_review` and `cancelled`, `blocked_by`, `branch_or_pr`).
- **Phase 2 (multi-agent handoff or first prod milestone)**:
  - [handoffs.json](references/table-schemas/handoffs.json): Structured session handoff (`handoff`,
    `next_step`, `gotchas`, `branch_or_pr`, `verification_status`, `handed_by`).
  - [run_events.json](references/table-schemas/run_events.json): Irreversible milestones (`deploy`,
    `migration`, `release`, `incident`, `env_change`, blocking `ci_run`).
- **Phase 3 (15+ decisions/tasks or 2+ projects)** — read-only derived maps
  [task_brief.json](references/table-schemas/task_brief.json) and
  [decision_brief.json](references/table-schemas/decision_brief.json) grouped by `project` and
  `area`. Never write to them directly; SaveSlot backfills them.

## Core rules

### Decisions, hacks, handoffs, and milestones

| Situation | Write rule |
| :--- | :--- |
| **Durable decision** | `scope = 'project'` (blank defaults to `project`), `status = 'decided'`. Tag cross-module rules `area = 'general'` so module-scoped reads never miss them. |
| **Temporary hack** | Local workarounds (e.g. disabled webhook check, shortened TTL): `scope = 'session'`, `status = 'decided'`. Flip to `status = 'deprecated'` when reverted, or `scope = 'project'` + updated `why` if promoted. |
| **Supersede / retire** | Insert replacement row with `replaces` -> old `row_id` and set old row `status = 'superseded'` (or `deprecated` with no replacement). |
| **Conflicting tasks** | After changing a decision, scan open tasks (`state IN ('todo', 'doing', 'blocked')`) in that `area` — or **all areas** if `area = 'general'` — and set contradicting rows to `state = 'needs_review'` with `blocked_by` naming the new decision (never silently execute or delete). |
| **Session handoff** | Record `handoff`, exact `next_step`, dead ends / non-bugs (`gotchas`), anchor (`branch_or_pr`, e.g. `feat/billing-v2 @ a84c91f`), honest `verification_status` (`passing`/`failing`/`partial`/`not_run`), and `handed_by` (`claude-code`, `codex`, `cursor`, `me`). Never paste full transcripts or `files_touched` lists (git diff is source of truth). |
| **Concurrent writes** | Tag `tasks.owner` and `handoffs.handed_by` with the agent surface; anchor PRs via `branch_or_pr`. On a SaveSlot `pending` conflict candidate, inspect both candidates and resolve explicitly or ask — never overwrite blindly. |
| **Run events** | Log only irreversible milestones (`deploy`, `migration`, `release`, `incident`, `env_change`, blocking `ci_run`) with `project`, `outcome` (`ok`/`failed`/`rolled_back`/`partial`), `host`, and `branch_or_pr`. Never log routine `git commit` history or ordinary local test runs. |

### Two-stage resume, verification, and summary accuracy

- **Prevent context rot when resuming a project**: (1) Check `memory` (`Project areas` canonical
  lowercase names like `auth`, `billing`, `data`, `api`, `ui`, `infra`, `general`); (2) read
  `decision_brief` and `task_brief` first for module counts, blockers, `needs_review`, and
  `active_session_hacks` in ~150 tokens; (3) drill into only the target `area`: active `decisions`
  (`area IN (<target>, 'general') OR area IS NULL`), open `tasks`, latest `handoffs` (`ORDER BY at
  DESC LIMIT 1`), and recent `run_events` when relevant.
- **Verify live code & dead ends**: Check `branch_or_pr` and tests against the live repo before
  assuming nothing changed manually. Read `decisions.why`, `handoffs.gotchas`, and
  `tasks.blocked_by` before editing an `area`, overturning a rule, or unblocking a task. Flag any
  `active_session_hacks` on resume or handoff so they never ship.
- **Summary accuracy**: `decision_brief.active_project_decisions` counts durable `decided` rules
  (`scope = 'project'` or `NULL`) only (excludes `session` hacks, `proposed`, `superseded`,
  `deprecated`); `task_brief.open_tasks` counts `todo`/`doing`/`blocked`/`needs_review` (excludes
  `done`/`cancelled`). Derived tables hold counts only — read prose directly from `handoffs` and
  `run_events`. Mention exclusions only when relevant rows exist.

## Optional dashboard

When the developer asks for a visual dashboard or overview page, read
[artifact-blueprint.md](references/artifact-blueprint.md).

## What this template does not do

- Not a team task board or sprint tracker; built for one developer coordinating coding agents.
- Does not read your repository, git branches, or CI directly; stores only what you and your agents
  record.
