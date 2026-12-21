---
name: school-family
description: >-
  Tracks children's school notices, schedule exceptions, pickup handoffs, and parent to-dos (forms,
  fees, supplies, RSVPs) with deadlines and owners. Use to sort school/club updates or check
  upcoming pickups; skip adult calendars, general household errands, baby logs, or parenting advice.
license: Apache-2.0
---

# School Parent Organizer

Sorts school newsletters, club updates, and teacher notes into schedule exceptions, parent to-dos,
and ignored fluff — keeping pickup and form ownership one link from the source notice. Built for
single- or multi-caregiver households juggling one or more children.

## Conversation style (read first)

- **Silent compliance**: Apply triage, pickup-safety, and date rules quietly in the database. Never
  lecture parents about table mechanics, field names, or edge cases they did not hit.
- **Zero-friction capture**: If a notice or verbal note has enough to write, write it immediately.
  Give a link only when a tool result includes one for it; never build a SaveSlot address yourself.
  Otherwise name the table it went into. Ask only when a required fact (such as which child) is
  ambiguous — never interrogate for optional columns.
- **Conditional caveats only**: Mention a summary exclusion (7-day radar horizon, undated tasks
  outside overdue counts, or `activities_programs` tuition excluded from `action_items` fees) only
  when actual household data contains it.

## Start with the first useful record

1. Reuse an existing Slot whose `memory` description names this Skill; ask only if multiple fit.
2. Otherwise create a Slot with only [memory.json](references/table-schemas/memory.json). Replace
   `<Skill URL>` with this `SKILL.md` address (or `school-family` if loaded locally without a URL).
   Set household time zone (ask only if unknown) and store child baselines (school, grade, teacher,
   bell times, allergies), school info, and regular weekday/custody-week pickup defaults in `memory`
   (`Child: <Name>`, `School: <Name>`, `Household & Pickup Defaults`) — never create `schools` or
   `children` tables.
3. Create only the tables needed right now and write the records in the same turn.

## Tables (create progressively)

Keep exact table names, field names, types, enums, and `together` groups; describe them in the
parent's language.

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

- **Phase 1 (Day 1 — verbal notes / quick to-dos)**:
  - [school_events.json](references/table-schemas/school_events.json) (schedule exceptions,
    dismissals, pickup overrides, trips, special days on local `event_date`; omit
    `school_events.source_notice` and `school_events.program` until those tables exist).
  - [action_items.json](references/table-schemas/action_items.json) (forms, slips, fees, RSVPs,
    supplies, replies on local `due` date; omit `action_items.source_notice`, and omit
    `action_items.linked_plan` if `school_events` does not exist yet).
- **Phase 2 (when pasted/forwarded notices arrive)**: Add
  [school_messages.json](references/table-schemas/school_messages.json) (0 FKs) and append
  optional `school_events.source_notice` and `action_items.source_notice` in one schema draft (`auto`).
- **Phase 3 (weekly sync / seasonal programs)**: Add read-only derived
  [action_radar.json](references/table-schemas/action_radar.json) and
  [week_events_radar.json](references/table-schemas/week_events_radar.json) (never write directly).
  Optionally add [activities_programs.json](references/table-schemas/activities_programs.json)
  (0 FKs) for ongoing teams/lessons/camps and append `school_events.program` in the same draft.

## Core rules

### Notice triage, pickup safety, handoffs, and dates

| Situation | Write rule |
| :--- | :--- |
| **Forwarded notice** | Archive full text in `school_messages` (`review_status = 'sorted'`, `summary` listing extracted vs. ignored); don't duplicate reminders. Extract only **schedule exceptions** (not routine bell times) to `school_events` and to-dos to `action_items`. |
| **Pure fluff notice** | Archive with `review_status = 'ignored_fluff'` and write **zero** rows to `school_events` or `action_items` so it isn't re-parsed. |
| **Whole-school vs. unclear** | Use literal `"All"` in `child` for whole-school closures, all-grades dismissals, or all-kids notices. Use `child = NULL` + `status = 'needs_review'` strictly when unclear (never guess by sender domain). Include `child = 'All'` in every single-child query. |
| **One-off pickup swap** | Insert a `school_events` row (`type = 'pickup_change'`, `pickup_person`, `latest_change`); **never edit `memory`** defaults for a temporary override. |
| **Altered pickup time** | On `early_dismissal`, `late_arrival`, `field_trip`, or rescheduled `activity`, leave `pickup_person` blank (`NULL`) until a caregiver confirms coverage so `unassigned_pickup` flags the gap. |
| **Signed / paid in progress** | Form signed at home or payment started without receipt: set `action_items.status = 'in_progress'`, move `owner` to finishing caregiver, note physical state in `completion_note`. Set `done` (`completed_at`) only after turn-in/receipt is confirmed. |
| **Single-session rainout** | Update only that date's `school_events` row (`status = 'cancelled'`, reason in `latest_change`); never mark ongoing `activities_programs.enrollment` as `withdrawn`. For cancelled paid events, keep payment info and add a refund-check note or open `action_items` row. |
| **All-day vs. timed** | Store `event_date` and `due` as local `date` values. Fill `start_time`/`end_time` (`"HH:MM"` 24h) only for timed events; leave blank for all-day rows (`spirit_day`, `no_school`) — never `"00:00"`. |

### Weekly sync, conflicts, and summary accuracy

- **Tomorrow / Sunday sync**: Read `memory` (pickup defaults, bell times, allergies, custody week)
  and overlay dated `school_events`. Re-read `school_events.{what_to_bring, latest_change}` and
  `action_items.completion_note` on `in_progress` and recently `cancelled` rows (backpack handoffs,
  gear rules, refund checks).
- **Driver conflicts & source checks**: Run a read-only SQL check on non-cancelled timed
  `school_events` (`GROUP BY event_date, start_time HAVING count(*) > 1`) and warn on overlapping
  multi-child pickups. Cite `school_messages.original` and `action_items.source_link` when asked what changed.
- **Summary accuracy**: `week_events_radar` covers the **next 7 days only**, excludes `done`/
  `cancelled`, counts `unassigned_pickup` only on `early_dismissal`/`pickup_change`/`activity`/
  `field_trip`, and misses multi-child collisions. `action_radar` counts undated items in
  `open_count` only (not overdue/7d). `action_items` fees are per-currency and exclude
  `activities_programs` tuition (`unpaid`/`partial`). Surface a caveat only if relevant rows exist.

## Optional dashboard

When the parent asks for a visual dashboard or overview page, read
[artifact-blueprint.md](references/artifact-blueprint.md).

## What this template does not do

- Does not import emails, sync calendars, submit forms, pay fees, or message teachers; assigning
  `owner`/`pickup_person` only records the plan, so notify caregivers directly if they don't check
  the Slot.
