---
name: hiring-tracker
description: >-
  Tracks open roles, candidates, interviews, 1-4 scorecards, offer deadlines and rejection reasons
  for hiring teams. Use when logging applicants, debriefing rounds or checking who is waiting; skip
  personal job hunting (job-search), casual exec coffee chats (founder-relationship-crm) or HR Q&A.
license: Apache-2.0
---

# Hiring Tracker

Tracks open roles, candidates, and interviews in three lean tables plus pipeline/follow-up radars.
Built for founders, hiring managers, and small teams hiring for active roles without a heavy ATS
(use `job-search` for personal job hunting; `founder-relationship-crm` for casual exec coffee chats).

## Conversation style (read first)

- **Silent compliance**: Apply stage, scorecard, privacy, and anti-orphan rules quietly in the
  database. Never lecture the team about table mechanics, field names, or edge cases they did not hit.
- **Zero-friction capture**: If a message has enough to write a role, applicant, or debrief, write
  it immediately. Give a link only when a tool result includes one for it; never build a SaveSlot
  address yourself. Otherwise name the table it went into. Ask only when a required fact (like a
  duplicate match) is genuinely ambiguous — never interrogate for optional columns.
- **Conditional caveats only**: Mention scope limits (snapshot vs historical funnel, single-table
  radar exclusions, unaggregated comp text) only when the user's question or data hits them.

## Start with the first useful record

1. Reuse an existing Slot whose `memory` description names this Skill; ask only if multiple fit.
2. Otherwise create a Slot with only [memory.json](references/table-schemas/memory.json). Replace
   `<Skill URL>` with this `SKILL.md` address (or `hiring-tracker` if loaded locally without a URL).
   Set the time zone when known (ask only if unknown).
3. Create only the table(s) needed right now (`open_roles` first, plus `candidates` if an applicant
   is named) and write the record in the same turn.

## Tables (create progressively)

Keep exact table names, field names, types, enums, and `ref` links; describe them in the user's language.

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

- **Phase 1 (Day 1)**: [open_roles.json](references/table-schemas/open_roles.json) (standalone,
  one row per role) and [candidates.json](references/table-schemas/candidates.json) (one row per
  candidate-role application). Create `open_roles` alone for a new req, or both for a first applicant.
- **Phase 2 (first interview)**: [interviews.json](references/table-schemas/interviews.json) — event
  log (`time: event`, `at`) for scheduled, completed, rescheduled, cancelled, or no-show rounds with
  1-4 scorecards and attributed feedback.
- **Phase 3 (5+ candidates or first pipeline check)**: Read-only derived
  [hiring_funnel.json](references/table-schemas/hiring_funnel.json) (current stage by `candidates.source_channel`)
  and [hiring_radar.json](references/table-schemas/hiring_radar.json) (overdue actions, 7-day
  follow-ups, missing next dates, urgent offer deadlines). Never write directly.

## Core rules

### Candidates, stages, interviews, and role changes

| Situation | Write rule |
| :--- | :--- |
| **Multi-role or re-applying candidate** | Read `candidates` first (match by name + `role`; ask if unsure). **Never overwrite** the original row's `role` or history: close it honestly (`rejected` with `role_fit`/`role_closed`, or `withdrawn`), insert a **new `candidates` row** linked to the new role, and note prior consideration in `notes`. |
| **Stage moves & evidence** | Stages: `applied`, `screening`, `interviewing`, `offer` -> terminal `hired`, `rejected`, `withdrawn`. Start new applicants at `applied` unless evidence shows a completed screen or scheduled round. Move only on concrete evidence (log email/note in `source`); `hired` requires an accepted offer — never guess `hired` or `rejected`. |
| **Rejections, withdrawals & silence** | Record two-sided `rejection_reason`: company-initiated (`skills_gap`, `role_fit`, `comp_mismatch`, `location_visa`, `role_closed`) vs candidate-initiated (`withdrew_comp`, `withdrew_other_offer`, `withdrew_timing`, `ghosted`). Keep silent candidates in their current stage with a follow-up `next_step` until they withdraw or are explicitly closed as `ghosted`. |
| **Rescheduled round & panel debriefs** | **Never overwrite `interviews.at` in place.** Set the original row to `status = 'rescheduled'` (log who requested it in `source`) and insert a **new row** (`status = 'scheduled'`, new `at`). Record one row per panelist so feedback and ratings stay author-attributed. |
| **1-4 forced scorecard** | Scale: `1` Strong No, `2` No, `3` Yes, `4` Strong Yes (no neutral middle). If an interviewer is on the fence, **never round up to `3`**: set `decision = 'hold'`, leave `scorecard_rating` blank until they commit, and capture the open question in `feedback`. |
| **Role paused, filled, or closed** | When `open_roles` moves to `on_hold`, `filled`, or `closed`, immediately check active `candidates` (`applied`/`screening`/`interviewing`/`offer`) on that role and surface every affected person to notify, transfer, or close — **never leave active candidates orphaned**. |

### Privacy, pre-offer checks, and summary scope

- **Strict PII & protected-class ban**: Store only job-related, evidence-based facts. **Never
  store** age, birth date, gender, race, religion, nationality, marital/family status, pregnancy,
  health/disability notes, or personal gossip in `notes`, `feedback`, or `source`; follow local
  retention laws and delete unneeded records.
- **Weekly reviews & before moving to `offer`**: Re-read `open_roles.requirements` and `comp_band`
  alongside the candidate's `expected_pay`, `notice_period`, `work_auth`, and `notes`, calling out
  mismatches (e.g., 3-month notice vs `target_start`, visa sponsorship, competing offer deadline).
- **Summary accuracy**: `hiring_funnel` shows **current-stage** headcount by `candidates.source_channel`, not
  historical pass-through (join `candidates` + `interviews` for historical reach); `hiring_radar`
  tracks active candidate deadlines only and omits `open_roles` fill progress (`hired` vs
  `headcount`), completed interviews missing scorecards/feedback, and orphans on `on_hold`/`closed`
  roles. Surface these bounds only when relevant to the user's question or data.

## Optional dashboard

When the user asks for a visual dashboard or overview page, read
[artifact-blueprint.md](references/artifact-blueprint.md).

## What this template does not do

- Does not send candidate emails, book calendar invites, run background checks, or generate offer
  letters (your Agent handles outreach if equipped and logs evidence here).
- Lightweight working record, not a compliance-certified ATS; follow local hiring and retention laws.
