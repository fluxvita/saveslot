---
name: founder-relationship-crm
description: >-
  Tracks investors, partners, double opt-in warm intros, fundraising stages (soft circles vs signed
  SAFEs), data room status and promised follow-ups. Use for founder network and raises; skip client
  sales (use solo-business-crm), bulk recruiting, or generic fundraising advice.
license: Apache-2.0
---

# Founder Relationship CRM

Contacts, fundraising/partnership threads, double opt-in warm intros, conversations, promised
follow-ups, and raise rollups for founders, indie builders, and solo BD managing investors, angels,
partners, advisors, and key hires (use `solo-business-crm` for client sales).

## Conversation style (read first)

- **Silent compliance**: Apply deduplication, intro direction, fundraising certainty, and syndicate
  rules quietly. Never lecture the founder on table mechanics, field names, or edge cases not hit.
- **Zero-friction capture**: If a message has enough to write, write it immediately. Give a link
  only when a tool result includes one for it; never build a SaveSlot address yourself. Otherwise
  name the table it went into. Ask only when a required fact is genuinely ambiguous — never ask for
  optional columns.
- **Conditional caveats only**: Mention rollup exclusions (non-fundraising rows, blank
  `amount`/`currency`, blank `waiting_on`, separate `tasks`/`contacts.next_contact`, verbal
  `soft_circled` vs signed) only when actual data contains them.

## Start with the first useful record

1. Reuse an existing Slot whose `memory` description names this Skill; ask only if multiple fit.
2. Otherwise create a Slot with only [memory.json](references/table-schemas/memory.json). Replace
   `<Skill URL>` with this `SKILL.md` address (or `founder-relationship-crm` if loaded locally
   without a URL). Set time zone when known (ask only if unknown).
3. Create only needed tables (`contacts`, plus `tasks` or `interactions` omitting optional
   `opportunity` until `opportunities` exists) and write the record in the same turn.

## Tables (create progressively)

Keep exact table names, field names, types, enums, and `together` groups; describe them in the
founder's language.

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

- **Phase 1 (Day 1)**: [contacts.json](references/table-schemas/contacts.json) (plain-text `company`,
  `relationship_type`, `stage_focus`, `check_size` text — no empty fund tables); add
  [interactions.json](references/table-schemas/interactions.json) and
  [tasks.json](references/table-schemas/tasks.json) on first touchpoint/promise (omit `opportunity`
  ref until `opportunities` exists).
- **Phase 2 (active raise, partnerships, hires, intros)**: Add
  [opportunities.json](references/table-schemas/opportunities.json) and
  [introductions.json](references/table-schemas/introductions.json), attaching optional `opportunity`
  ref to `interactions` and `tasks` in the same update.
- **Phase 3 (weekly review & live desk)**: Read-only derived
  [fundraising_summary.json](references/table-schemas/fundraising_summary.json) (`none`) and
  [opportunity_radar.json](references/table-schemas/opportunity_radar.json) (`now`); never write directly.
- **Phase 3 Optional (multi-partner firms)**: Add [companies.json](references/table-schemas/companies.json)
  only for 2+ partners sharing firm data; add optional `account` ref to `contacts`/`opportunities`
  without altering `contacts.company`.

## Core rules

### People, warm intros, fundraising stages, and syndicates

Read `contacts` first and reuse existing people (match by email or `company` + `name`; ask if unsure).
Change `closeness` only when asked. **Never create a fake `"Me"` or founder row in `contacts`.** For
intro candidates, cite recorded `contacts` as a labeled suggestion — never store `"might know"` in `introductions`.

| Situation | Write rule |
| :--- | :--- |
| **Warm intro `received`** | One row in `introductions` updated in place (`asked` -> `opt_in_pending` -> `made` -> `done`, or `declined`), keeping original `date`. `introducer` = connector, `introduced_to` = target, **`person = NULL`** (founder). |
| **Warm intro `given`** | Same lifecycle; `person` = Contact A, `introduced_to` = Contact B, **`introducer = NULL`** (founder). |
| **Opt-in & thank-you loop** | `opt_in_pending` once connector forwards blurb awaiting opt-in. Set `done` only after meeting **and** thanking the introducer; log thank-you reminder in `tasks` while `status` is `made`. |
| **Verbal / conditional commit** | `soft_circled` with stated check in `amount`, contingencies in `basis` (never probability-weight `amount`). **Never** mark `committed` without a signed SAFE, note, or term sheet. |
| **Signed vs wired cash** | `committed` = legally signed SAFE/note/term sheet awaiting wire; `closed` = funds wired in bank (or partnership/hire live). |
| **`passed` vs `dropped`** | Declined -> `passed` + `pass_reason` (`traction`, `timing`, `stage_fit`, etc.) so warm passes stay on monthly `investor_update` lists (`contacts.next_contact`). Archived dead lead -> `dropped`. |
| **Syndicate / SPV check** | **One** `opportunities` row linked to syndicate lead (`contact`) with total SPV `amount`; list angel backers in `basis` (angels may have `contacts` rows with SPV note in `background`). Separate row with `amount` only for a direct check outside the SPV. |
| **Multi-partner fund** | **One** `opportunities` row per fund check linked to lead partner; list co-partners in `basis` so one fund's allocation is never double-counted. |

### Promises, periodic reviews, and rollup scope

- **Ball ownership & promises**: Log deliverables (deck, cohorts, intro offer, thank-you loop) in
  `tasks` with `due` (never invent unstated dates) and `basis`. Keep `waiting_on` (`me`/`them`/`none`),
  `data_room_status` (`not_sent`/`sent`/`viewed`), and `next_action_date` current on open `opportunities`.
- **Re-read unstructured fields**: Check `contacts.stage_focus`, `contacts.check_size`,
  `contacts.background`, and `opportunities.basis` when (1) screening investors / prepping intro asks
  (compare stage/check range vs round target in `memory`), (2) running weekly reviews / closing
  (contingencies, lead/cohort gates, co-investors, co-partners, cap/side-letter notes), and (3)
  prepping monthly `investor_update` runs (`passed` contacts with `timing`/`traction` + recent
  `investor_update` interactions).
- **Rollup scope accuracy**: `fundraising_summary` sums `type = 'fundraising'` per `currency` only
  (excludes non-fundraising types, blank `amount`/`currency`, `passed`/`dropped`; separates
  `soft_circled` from `committed`/`closed`). `opportunity_radar` covers open rows (not
  `closed`/`passed`/`dropped`) by `type` and `waiting_on` (blank `waiting_on` sits outside
  `waiting_on = 'me'` overdue counts; promises live in `tasks`; warm passes live in
  `contacts.next_contact`). Surface a caveat only when relevant rows exist.

## Optional dashboard

When the founder asks for a visual dashboard or overview page, read
[artifact-blueprint.md](references/artifact-blueprint.md).

## What this template does not do

- Does not send emails, messages, or calendar invites; amounts/stages are tracking notes (not legal
  terms, contracts, or cap-table math); not a client CRM (`solo-business-crm`) or bulk ATS.
