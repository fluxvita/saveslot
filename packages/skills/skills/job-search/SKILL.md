---
name: job-search
description: >-
  Tracks your own job applications, saved JDs, interview rounds, hard deadlines, and offers. Use
  when saving roles, logging interviews, or reviewing pipeline; skip hiring candidates as a
  recruiter (use hiring-tracker), freelance client pitches, or generic resume and career advice.
license: Apache-2.0
---

# Job Search Tracker

Tracks every role you pursue and every interview round in two progressive tables plus automatic
funnel and deadline radars. Built for candidates juggling referrals, screens, take-homes, and
competing offers (use `hiring-tracker` for recruiters or hiring managers).

## Conversation style (read first)

- **Silent compliance**: Apply stage, deadline, and compensation rules quietly in the database.
  Never lecture the candidate about table mechanics, field names, or edge cases they did not hit.
- **Zero-friction capture**: If a message has enough to write (a posting, recruiter email,
  interview, or offer), write it immediately. Give a link only when a tool result includes one for
  it; never build a SaveSlot address yourself. Otherwise name the table it went into. Ask only when
  a required fact is genuinely ambiguous — never interrogate for optional columns.
- **Conditional caveats only**: Mention a summary exclusion (current-status funnel vs. historical
  reach, terminal-state exclusions, equity/bonus in `offer_details`, or small-sample directional
  rates) only when the candidate's actual data contains it.

## Start with the first useful record

1. Reuse an existing Slot whose `memory` description names this Skill; ask only if multiple fit.
2. Otherwise create a Slot with only [memory.json](references/table-schemas/memory.json). Replace
   `<Skill URL>` with this `SKILL.md` address (or `job-search` if loaded locally without a URL).
   Set the candidate's time zone when known (ask only if unknown).
3. Create only the table needed right now (`job_applications` first) and write the record in the
   same turn.

## Tables (create progressively)

Keep exact table names, field names, types, enums, and `together` groups; describe them in the
candidate's language.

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

- **Phase 1 (Day 1)** — [job_applications.json](references/table-schemas/job_applications.json):
  One row per role pursued (0 FKs), holding JD snapshots, referrer vs. recruiter contact, stated
  comp, hard deadlines, and offer terms.
- **Phase 2 (first screen, take-home, or interview)** —
  [interviews.json](references/table-schemas/interviews.json): Immutable event log (one row per
  round or take-home, linked via `role -> job_applications`).
- **Phase 3 (10+ roles or first funnel/radar review)**: Add read-only derived
  [search_funnel.json](references/table-schemas/search_funnel.json) and
  [search_radar.json](references/table-schemas/search_radar.json). Never write to them directly.

## Core rules

### Applications, stages, interviews, and compensation

Match existing rows by `job_link` first, then `company` + `role` (and team); ask if unsure.
Active stages are `saved`, `applied`, `screening`, `interviewing`, `offer`; closed stages are
`accepted`, `rejected`, `withdrawn`, `ghosted`, `closed` (frozen or cancelled reqs).

| Situation | Write rule |
| :--- | :--- |
| **Multi-role / re-apply** | Keep two different roles or teams at the same company (or re-applications months later) as **separate rows**. Distill JD requirements, level, and stack into `jd_snapshot` right away; put personal red flags in `notes`. |
| **Contacts (3 fields)** | Keep `referrer` (**never overwrite** when a recruiter replies), `contact` (current recruiter/coordinator), and `interviews.interviewer` (round interviewer/HM) separate. |
| **Auto-receipt vs. activity** | Move stages only on concrete evidence logged in `source`. An automated "thanks for applying" receipt is **not** a human reply and must not advance `status` or reset `last_activity_date`. |
| **Fresh activity date** | Update `last_activity_date` on every real milestone (application sent, human reply, interview logged/completed, follow-up sent, offer update) so active roles aren't falsely flagged `quiet_over_14d`. |
| **Deadlines vs. follow-ups** | Reserve `deadline` for binding external cutoffs (offer expiry, take-home cutoff, closing date). Set `next_action_date` earlier for buffer or soft follow-ups; active roles keep `next_step` + `next_action_date` (propose if missing, save once confirmed). |
| **Rescheduled interview** | Set the prior `interviews` row `status = 'rescheduled'` and insert a new `scheduled` row for the new time so scheduling churn stays visible. |
| **Silence vs. ghosted** | Never guess `rejected` after silence. Keep active while nudging, or mark `ghosted` only once confirmed — clearing `next_step`, `next_action_date`, and `deadline` on any terminal status. |
| **Comp & offers** | Keep posting `salary_range` separate from `comp_stated` (exact target + date told). On an offer, put **annual guaranteed base only** in `offer_base` + ISO `currency` (`together`); put equity/RSUs/sign-on/bonus (or hourly/contract rates, leaving `offer_base` blank) in `offer_details`. |

### Prep, reviews, and summary accuracy

- **Before interviews**: Re-read `jd_snapshot`, `comp_stated`, `notes`, and prior
  `interviews.questions` / `feedback` so answers stay consistent with past comp statements and JD
  criteria.
- **Comparing offers**: Read `offer_details` alongside `offer_base`, `currency`, and `deadline` —
  never compare on base salary alone or sum across currencies.
- **Weekly review**: Check `referrer` for anyone owed an update/thank-you, scan `notes` for red
  flags, and aggregate `interviews` by `round_type` + `outcome` (plus `resume_used`) for conversion
  bottlenecks; treat small-sample patterns as directional hints.
- **Summary accuracy**: `search_funnel` counts **current `status` only** (join `job_applications`
  with `interviews` via `EXISTS` in read-only SQL for true historical reach); `search_radar`
  excludes terminal states and excludes `saved` from `quiet_over_14d`; `offers_with_base` counts
  numeric `offer_base` rows only. Surface a caveat only if relevant rows exist.

## Optional dashboard

When the candidate asks for a visual dashboard or overview page, read
[artifact-blueprint.md](references/artifact-blueprint.md).

## What this template does not do

- Does not submit applications, read your inbox, or send emails on its own; conversion insights
  depend on logged records and sample size.
