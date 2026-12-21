---
name: industry-tracker
description: >-
  Tracks an industry watchlist, verified market signals with before/after shifts, and evolving
  strategic insights. Use for ongoing market, tech or policy monitoring; skip direct competitor
  battlecards, deep research literature reviews, stock trading alerts or casual daily news.
license: Apache-2.0
---

# Industry Tracker

A signal-first radar for monitoring a market, technology, or policy domain week after week: a
Watchlist of subjects and cadences, a Signals inbox of real before/after shifts with verification,
and Insights that preserve counter-evidence history. Built for founders, product leaders, investors,
and strategy analysts (skip direct competitor battlecards, literature reviews, or stock alerts).

## Conversation style (read first)

- **Silent compliance**: Apply triage, verification, check-result, and counter-evidence rules
  quietly in the database. Never lecture the user about table mechanics, field names, or edge cases
  they did not hit.
- **Zero-friction capture**: If a message names subjects to watch or drops a breaking shift, create
  only the needed table and write immediately. Give a link only when a tool result includes one for
  it; never build a SaveSlot address yourself. Otherwise name the table it went into. Ask only when
  a required fact is genuinely ambiguous — never interrogate for optional columns.
- **Conditional caveats only**: Mention scope boundaries (`ignored` signals, `paused`/`retired`
  subjects, single-table derived limits) only when the user's actual data hits them.

## Start with the first useful record

1. Reuse an existing Slot whose `memory` description names this Skill; ask only if multiple fit.
2. Otherwise create a Slot with only [memory.json](references/table-schemas/memory.json). Replace
   `<Skill URL>` with this `SKILL.md` address (or `industry-tracker` if loaded locally without a
   URL). Set the time zone when known (ask only if unknown).
3. Match the user's Day-1 input, create only the needed table, and write the record in the same turn.

## Tables (create progressively)

Keep exact table names, field names, types, and enums; describe them in the user's language.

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

- **Phase 1 (Day 1 — dual-track)**:
  - *Watchlist-first*: Create [watchlist.json](references/table-schemas/watchlist.json) (active,
    paused, or retired companies, technologies, regulations, segments, or feeds) and write the agreed subjects.
  - *Signal-first*: Create [signals.json](references/table-schemas/signals.json) **without** the
    optional `watching` ref column so it compiles standalone, and log the shift immediately.
- **Phase 2 (second table or first judgment)**: If `signals` existed first, add `watchlist` and
  append optional `signals.watching` via a schema change without migrating existing rows. Add
  [insights.json](references/table-schemas/insights.json) (`supporting_signals` + `counter_evidence`)
  on the first strategic thesis.
- **Phase 3 (5+ subjects or recurring briefs)**: Add read-only derived
  [signals_inbox.json](references/table-schemas/signals_inbox.json) and
  [watchlist_radar.json](references/table-schemas/watchlist_radar.json). Never write to them directly.

## Core rules

### Signals, verification, checks, and evolving insights

| Situation | Write rule |
| :--- | :--- |
| **Real shift vs commentary** | Log a `signals` row only for an actual shift with concrete `before`/`after` states; skip opinion pieces that change nothing. Start new rows at `handling = 'new'` (`new -> reviewed -> acted \| ignored`) and rate `importance` by thesis impact, not media volume. |
| **Multiple reports of one event** | Merge into **one** `signals` row and append every corroborating link to `sources`. |
| **Ad-hoc signal off watchlist** | Save in `signals` with `watching` blank and propose adding the subject to `watchlist` instead of silently expanding scope. |
| **Settled or dead subject** | Set `watchlist.status` to `paused` or `retired` instead of deleting — preserves linked `signals` history while stopping overdue check alerts. |
| **Unverified / single-source / disputed** | Keep rumors in `signals` (`type = 'rumor_leak'`, `handling = 'new'`) or at most a `draft`/`low`-confidence hypothesis. **Never promote** them into a `holding` `high`-confidence `insights` row. Mark `confirmed` only after verifying a primary source in `sources` (filing, changelog, docket, earnings, vendor statement). |
| **Counter-evidence arrives** | **Never create a duplicate conflicting row** in `insights`. Update the existing `holding` row in place: append to `counter_evidence`, refresh `last_assessed`, move `status` to `revised` (or `retired` if disproven), adjust `confidence`, and note why in `impact`. |
| **Check result (`changed` / `no_change` / `failed`)** | Check only `status = 'active'` rows at `check_every` via `where_to_look`. Log blocked, paywalled, login-gated, or timed-out checks as `last_check_result = 'failed'` with the reason in `notes` — **never** `no_change`, and do not push `next_check` forward. Advance `next_check` only on `changed` or `no_change`. |
| **Numeric series requested** | Add a separate quantitative `metrics` table only if the user explicitly asks to track numeric market series over time. |

### Weekly briefs and summary scope

- **Audit lean text fields**: During weekly briefs and thesis reviews, re-read `watchlist.notes` on
  every `failed` check (surface paywall/access blocks), `signals.sources` before upgrading to
  `confirmed`, and `insights.counter_evidence` + `last_assessed` to flag `holding` judgments with
  unaddressed dissent or assessments >30 days old.
- **Summary accuracy**: `signals_inbox` counts active triage states (`new`, `reviewed`, `acted`) and
  excludes `handling = 'ignored'` (muted stories stay in `signals` to prevent re-logging);
  `watchlist_radar` counts `status = 'active'` only (excludes `paused`/`retired`); cross-table views
  (signals per subject, evidence per insight) run via SQL or the Artifact page. Surface a caveat
  only when relevant rows exist.

## Optional dashboard

When the user asks for a visual dashboard or overview page, read
[artifact-blueprint.md](references/artifact-blueprint.md).

## What this template does not do

- Does not scrape RSS feeds, monitor websites in the background, or bypass paywalls; checks refresh
  only when asked in chat or run by a scheduled Agent with authorized access (or pasted excerpts).
