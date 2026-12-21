---
name: competitor-tracker
description: >-
  Tracks named competing products, battlecards (tier, pricing model, landmines, win/loss notes),
  before-and-after changes with evidence, and strategic insights. Use to log or compare direct
  rivals; skip macro industry trends, general topic research, or one-off product lookups.
license: Apache-2.0
---

# Competitor Tracker

Tracks competing products, live battlecards (tier, pricing model, landmines, win/loss notes),
evidence-backed before-and-after changes, and strategic insights across three lean base tables
plus an automatic radar. Built for PMs, founders, and product marketers monitoring direct rivals
over months (skip macro industry trends or one-off product lookups).

## Conversation style (read first)

- **Silent compliance**: Apply verification, evidence, and archival rules quietly in the database.
  Never lecture the user about table mechanics, field names, or edge cases they did not hit.
- **Zero-friction capture**: If a message names a rival or move with enough to write, write it
  immediately. Give a link only when a tool result includes one for it; never build a SaveSlot
  address yourself. Otherwise name the table it went into. Ask only when a required fact is
  genuinely ambiguous — never interrogate for optional columns.
- **Conditional caveats only**: Mention scope boundaries (unverified rumors vs confirmed moves,
  archived rivals in `changes_summary`, `draft`/`retired` insights, stale cards) only when the
  user's actual data hits them.

## Start with the first useful record

1. Reuse an existing Slot whose `memory` description names this Skill; ask only if multiple fit.
2. Otherwise create a Slot with only [memory.json](references/table-schemas/memory.json). Replace
   `<Skill URL>` with this `SKILL.md` address (or `competitor-tracker` if loaded locally without a
   URL). Set the time zone when known (ask only if unknown).
3. Create only the table needed right now (`competitors` first) and write the record in the same turn.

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

- **Phase 1 (Day 1)**: [competitors.json](references/table-schemas/competitors.json) — one row per
  competing product (live battlecard with `tier`, `status`, `pricing_model`, `landmine_questions`,
  `win_loss_notes`, `last_verified`). Standalone with zero foreign-key dependencies.
- **Phase 2 (first launch, price shift, rumor, or M&A)**:
  [competitor_changes.json](references/table-schemas/competitor_changes.json) — immutable event log
  on `found` date with `type`, `before`, `after`, `evidence`, and `verification`.
- **Phase 2/3 (first strategic question or synthesis)**:
  [competitive_insights.json](references/table-schemas/competitive_insights.json) — one row per
  strategic thesis (`status`: `draft`, `holding`, `revised`, `retired`).
- **Phase 3 (5+ changes or first radar summary)**: Read-only derived
  [changes_summary.json](references/table-schemas/changes_summary.json) (`total_changes`,
  `high_impact_changes`, `latest_found` by `type` and `verification`). Never write to it directly;
  SaveSlot backfills existing rows automatically.

## Core rules

### Evidence, verification, and lifecycle

| Situation | Write rule |
| :--- | :--- |
| **Unverified rumor or disputed chatter** | Log in `competitor_changes` (`verification = 'unverified'` or `'disputed'`) with the thread/tip in `evidence`. **Never overwrite** `competitors.pricing`, `main_features`, `core_value`, or `status`, and do not advance `last_verified`. |
| **Primary-confirmed change** | Log `competitor_changes` (`verification = 'confirmed'`, `before`, `after`, primary `evidence` such as official pricing page, changelog, release post, or dated screenshot) **first**, then update `competitors` and set `last_verified` to today. |
| **Private buyer-call intel / discount** | Log unadvertised discounts, bundles, or roadmap promises in `competitor_changes` (`verification = 'single_source'`) and append the tactic to `competitors.win_loss_notes` rather than overwriting public list `pricing`. Merge duplicate reports of the same move into one row. |
| **Acquired, pivoted, or shut-down rival** | Never delete the row (breaks `competitor_changes` refs and erases win/loss history). Log a `funding_ma` or `positioning` change row with `before`, `after`, and `evidence`, set `competitors.status` to `acquired`, `pivoted`, or `shut_down`, and refresh `last_verified`. |
| **Blocked, paywalled, or failed check** | A 403, paywall, or failed page check is **not** "no change" — report the failure and leave `last_verified` untouched. |
| **Deep feature matrix requested** | Add a separate `feature_comparison` table (one row per competitor and feature) instead of adding feature columns onto `competitors`. |

### Freshness, pre-call checks, and summary scope

- **Freshness alerts**: Advance `last_verified` only on primary-source checks. Flag `active` rivals
  with blank or >90-day `last_verified` as stale (recommend 30-day checks for `primary` deal rivals)
  instead of presenting old pricing or feature gaps as current truth.
- **Before buyer calls, comparisons, or reviews**: Re-read `competitors.pricing`,
  `landmine_questions`, and `win_loss_notes` for relevant active rivals to surface hidden upgrade
  gates (SSO tiers, seat minimums) and buyer objections; re-read `competitive_insights.evidence`
  after confirmed high-impact moves so outdated `holding` theses are promptly `revised` or `retired`.
- **Summary accuracy**: Keep `unverified`/`disputed` rumors separate from `confirmed` moves in
  `changes_summary` (archived rivals' historical moves also remain unless filtered by
  `competitors.status`); stale checks cover `status = 'active'` only (excluding `watching`,
  `acquired`, `pivoted`, `shut_down`); active theses cover `holding`/`revised` only (excluding
  `draft`/`retired`). Surface a caveat only when relevant rows exist.

## Optional dashboard

When the user asks for a visual dashboard or overview page, read
[artifact-blueprint.md](references/artifact-blueprint.md).

## What this template does not do

- Does not monitor competitor websites automatically; scheduled checks require an Agent with web
  browsing and scheduling (otherwise ask for a check in chat).
- Private quotes, sales call notes, and internal win/loss lessons are recorded only when shared and
  stay in this Slot.
