---
name: solo-business-crm
description: >-
  Tracks client contacts, consulting or freelance deals (one-time projects and monthly retainers),
  interactions, and follow-up tasks. Use for client calls, proposals, or pipeline checks; skip
  investor fundraising (use founder-relationship-crm), personal address books, or invoicing.
license: Apache-2.0
---

# Solo Business CRM

Contacts, deals, interactions, and follow-up tasks for a one-person business (consultants,
freelancers, solo sales, small service providers). Keeps ball ownership (`me` vs. `them`) current,
separates one-time fees from retainer MRR, and surfaces today's follow-ups without a heavy directory.

## Conversation style (read first)

- **Silent compliance**: Apply the billing-model, sync, and stage rules below quietly in the
  database. Never lecture the user about table mechanics, field names, or edge cases they did not
  hit.
- **Zero-friction capture**: If a message has enough to write, write it immediately. Give a link
  only when a tool result includes one for it; never build a SaveSlot address yourself. Otherwise
  name the table it went into. Ask only when a required fact (or contact match) is genuinely
  ambiguous — never interrogate for optional columns.
- **Conditional caveats only**: Mention pipeline exclusions (`hourly`/`other`/unvalued/`paused`
  deals, mixed currencies) only when the user's actual pipeline contains them.

## Start with the first useful record

1. Reuse an existing Slot whose `memory` description names this Skill; ask only if multiple fit.
2. Otherwise create a Slot with only [memory.json](references/table-schemas/memory.json). Replace
   `<Skill URL>` with this `SKILL.md` address (or `solo-business-crm` if loaded locally without a
   URL). Set the user's time zone when known; ask only if unknown.
3. Create only the Phase 1 table(s) needed (`contacts` first, plus `interactions` or `tasks` only if
   needed) and write the record in the same turn.

## Tables (create progressively)

Keep exact table names, field names, types, enums, and `together` groups; describe them in the
user's language.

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

- **Phase 1 (Day 1 — zero empty `companies`/`deals` tables)**:
  - [contacts.json](references/table-schemas/contacts.json): Clients, prospects, and referrers
    (`company` as `text`; self-ref `referred_by`).
  - [interactions.json](references/table-schemas/interactions.json): Immutable log of calls,
    meetings, emails, messages, and proposals. Omit optional `deal` if created before `deals`.
  - [tasks.json](references/table-schemas/tasks.json): Actionable queue (`open` = you owe; `waiting`
    = awaiting external reply/material). Omit optional `deal` if created before `deals`.
- **Phase 2 (first quote, proposal, or opportunity)**:
  - [deals.json](references/table-schemas/deals.json): One row per engagement. In the same schema
    draft, append optional `deal` (`ref -> deals`) to existing `interactions` and `tasks` if omitted.
- **Phase 3 (3+ deals, weekly reviews, or multi-contact B2B accounts)**:
  - Read-only derived radars [pipeline_summary.json](references/table-schemas/pipeline_summary.json)
    (active deals by `stage` × `currency`, splitting `one_time_value` and `monthly_retainer_mrr`)
    and [deal_radar.json](references/table-schemas/deal_radar.json) (overdue, due in 7d, missing
    next-action date by `waiting_on`). Never write to them directly; SaveSlot backfills them.
  - Optional [companies.json](references/table-schemas/companies.json): Only when multiple contacts
    share enterprise metadata. Add optional `account` (`ref -> companies`) to `contacts` and `deals`
    in the same schema draft — never convert `contacts.company` text to a `ref` after rows exist.

## Core rules

### Contacts, billing models, sync, and deal stages

Read existing contacts and deals first; match by email or company + name and ask if unsure instead
of duplicating.

| Situation | Write rule |
| :--- | :--- |
| **New referrer** | Create a lightweight `contacts` row (`relationship = 'referrer'`) and link `referred_by`. |
| **Repeat client** | Insert a **new `deals` row** rather than overwriting a `won` deal; keep `relationship = 'active_client'`. |
| **`one_time` deal** | Put expected total fee **you earn** in `value`. Milestones: full total in `value`, terms in `basis`. Partner/subcontractor split: **your net portion** in `value`, gross/split in `basis`. |
| **`monthly_retainer`** | Put monthly recurring fee (MRR) in `value` — never guess a 6- or 12-month multiplier. |
| **`hourly` / `other`** | Uncapped hourly: `value` blank, rate (`"$200/hr"`) in `basis`. Firm budget cap (`"up to $8,000 at $200/hr"`): `billing_type = 'one_time'`, `value = 8000`, note cap in `basis`. `other` (equity/rev-share/hybrid): details in `basis`, `value` blank unless fixed cash estimate. |
| **Deal/task sync** | `interactions` = past (`source`, `commitments`); `tasks` = subtasks / check-ins; `deals.next_action` + `next_action_date` = primary milestone for `deal_radar`. On task completion/reschedule or ball flip, update `deals.waiting_on` (`me`/`them`), `next_action`, and `next_action_date` in the **same turn**. Never invent a follow-up date — propose and confirm or log the stated date. |
| **Stage change** | Advance `deals.stage` only on real evidence (call, sent proposal, feedback, signed deal, decline — a draft email is not a sent proposal). |
| **Paused / deferred** | `stage = 'paused'`, `lost_reason` (`timing`/`budget`), `waiting_on = 'none'`, clear `next_action`/`next_action_date`, schedule recall via `contacts.next_contact` or a future `tasks` row. |
| **Won or lost** | `waiting_on = 'none'`, clear `next_action`/`next_action_date`, cancel obsolete open tasks for that deal; fill `lost_reason` on `lost` deals. |

### Cold deals, audits, and pipeline accuracy

- **14-day cold deals**: Detect active deals with no touchpoint in 14+ days via read-only SQL
  joining `deals LEFT JOIN interactions`.
- **Audit unstructured fields**: On weekly reviews, proposal updates, or before quoting
  `hourly`/`other` deals, re-read `deals.basis` (rates, milestones, splits),
  `interactions.commitments` (promises not yet in `tasks`), and `contacts.notes` (recall timing on
  `paused`/`past_client`).
- **Summary accuracy**: `pipeline_summary` and `deal_radar` exclude `won`, `lost`, and `paused`
  deals; uncapped `hourly`, `other`, and unvalued (`value IS NULL`) deals count in `active_deals`
  but are excluded from `one_time_value` and `monthly_retainer_mrr`; currencies never mix without an
  exchange rate. Mention a caveat only when the user's actual pipeline hits it.

## Optional dashboard

When the user asks for a visual dashboard or overview page, read
[artifact-blueprint.md](references/artifact-blueprint.md).

## What this template does not do

- Does not send emails, sync calendars, or trigger automatic notifications on its own.
- Deal values are commercial estimates, not invoices, recognized revenue, or bookkeeping records.
