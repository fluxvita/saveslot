---
name: hiring-tracker
description: >-
  Records open roles, candidates with their stage and next step, and each interview with its
  feedback. Use when the user shares a resume or candidate email, schedules or debriefs an
  interview, moves a candidate on, or asks who is waiting on them.
license: Apache-2.0
---

# Hiring Tracker

Open roles, candidates and interviews in three tables. Each candidate keeps a stage, a next step, a
date and an owner, so your Agent can record a resume, an email or interview feedback from one
sentence and tell you who is waiting on you.

Who it is for: Founders, team leads and small teams hiring for a few roles without an applicant
tracking system, or anyone tired of chasing candidates across email, calendar and a spreadsheet.

## Start with the first useful record

1. Look for an existing Slot made from this template before you create one: its `memory` table's
   description names this Skill. A Slot made earlier may already hold the tables below; use them when
   they fit, and ask which Slot only if more than one could be meant.
2. If no Slot fits, create one with only the `memory` table from
   [memory.json](references/table-schemas/memory.json). Replace `<Skill URL>` in its description with
   the address you read this Skill from (its `SKILL.md`) so SaveSlot can recognize the template. Give
   it the person's time zone when you know it; ask where they are only when you do not.
3. When the person already said something to record, make the table it needs from the references
   below and record it in this turn. Give the record's `open` link. If they said nothing yet, ask what
   they want to record first.

## Tables

Make a table when the person first needs it, not all at once. Take each one as written: its name,
field names, types, units and time. Leave out fields the person does not need, and add a table or
field only when they ask for one. Describe tables and fields in the person's language.

Each table and field in the references has a display name, `label`, in Chinese and English: the
name people see in the web viewer and in Artifacts, while agents and requests use `name`. Keep them,
adding the person's language when it is neither, and give a table or field you add one in their
language (and in English when they mix the two). A display name resolves nothing and helps no
matching: when the person calls a table by a word of their own, put that word in its `aliases` too.
Up to 4 languages, each at most 40 characters on one line without spaces around it; no two tables,
and no two fields of one table, may show the same name in one language. Every agent of this person
reads display names, so write no private words in them. When you change a table, send its `label`
back as `slot_definition` gave it: one left out is removed. A refusal `label_invalid` names the
entry and the rule it breaks: fix that entry and send the document again. The rest is in the
built-in guide (`skill_read slot-document`).

- [Open roles](references/table-schemas/open_roles.json): One row per role you are hiring for.
- [Candidates](references/table-schemas/candidates.json): One row per candidate. A stage change
  corrects this row; interviews are in their own table.
- [Interviews](references/table-schemas/interviews.json): One row per interview round.

## How to keep it

### One candidate, one row

Read existing candidates before writing. Match by name and role; ask when unsure instead of adding a
duplicate. From a resume or an email, fill name, role and source channel, and start at New. Leave
anything the material does not say blank.

### Everyone in process has a next step

Every candidate who is not closed keeps a Next step, a Next action date and an Owner. When something
happens, update them together. If nothing is planned, suggest one, such as replying within three
working days, and save it only after the person agrees.

### Stages move on evidence

Move the stage only on evidence: a scheduled interview, written feedback, an offer that was sent, or
an acceptance. Keep the email or note in Source. A candidate who has not replied has not withdrawn,
and Hired needs an accepted offer. Never mark Rejected or Hired on a guess.

### Feedback keeps its author

Main stages are New, Screening, Interview, Offer, then Hired, Rejected or Withdrawn. Each round is a
row in Interviews linked to the candidate, with feedback under the interviewer who gave it; do not
turn a tone into a decision. Record only what the hiring decision needs: no health, family, age or
other personal details.

## Guiding the person

Speak the person's language, plainly, and keep each message short. These are the steps they take; do
the obvious parts without asking.

1. **Connect your Agent.** Add SaveSlot to the Agent you use, and give it access to this Slot.
2. **Bring what you already have.** Share your current spreadsheet, forward resumes or let your
   Agent read hiring emails. It matches candidates you already track instead of adding duplicates;
   anything unclear stays blank.
3. **Say what happened.** After an interview or a reply, tell your Agent. It logs the round with the
   interviewer's feedback, moves the stage only when there is evidence and sets the next step, date and
   owner.

## What this template does not do

- SaveSlot does not send emails, book interviews or issue offers on its own. Your Agent does that
  work if it has those tools, and saves the result here.
- This is a working record, not an applicant tracking system with compliance features. Follow the
  rules on candidate data where you hire, and delete records you no longer need.
