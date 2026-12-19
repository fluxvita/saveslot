---
name: job-search
description: >-
  Records job applications with their stage and next step, and each interview. Use when the user
  shares a job posting, applies, gets a recruiter or company email, has or prepares for an
  interview, receives an offer or rejection, or asks what needs doing next.
license: Apache-2.0
---

# Job Search Tracker

Job applications and interviews in two tables. Each role keeps its stage, the next step and when to
do it, so your Agent can record a posting, an email or an interview from one sentence and tell you
what needs you this week.

Who it is for: Anyone applying to several roles at once: graduates, people changing jobs, or anyone
tired of keeping a spreadsheet up to date by hand.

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

- [Job applications](references/table-schemas/job_applications.json): One row per role you are
  pursuing. A stage change corrects this row; interviews are in their own table.
- [Interviews](references/table-schemas/interviews.json): One row per interview round.

## How to keep it

### One role, one row

Read existing applications before writing. Match by job link, or by company and role; ask when
unsure instead of adding a duplicate. From a posting link, fill company, role, location, salary and
a short job description, and start at Saved. Leave anything the posting does not say blank.

### Every open role has a next step

Every role that is not closed keeps a Next step and a Next action date. When something happens,
update both. If the person has nothing planned, suggest one, such as following up after two quiet
weeks, and save it only after they agree.

### Stages move on evidence

Move the stage only on evidence: an invitation, a scheduled call, a rejection or an offer, and keep
the email or message in Source. An automatic "thanks for applying" is not a reply, and three quiet
weeks are not a rejection. Never mark Rejected or Accepted on a guess.

### Interviews are rows, not stages

Main stages are Saved, Applied, Screening, Interview, Offer, then Accepted, Rejected, Withdrawn or
Closed. Each round is a row in Interviews linked to the role; after an interview, save the
questions, how it went and any promised next date. Add a Contacts or Resume versions table only when
the person asks.

## Guiding the person

Speak the person's language, plainly, and keep each message short. These are the steps they take; do
the obvious parts without asking.

1. **Connect your Agent.** Add SaveSlot to the Agent you use, and give it access to this Slot.
2. **Bring what you already have.** Paste a job link, share your current spreadsheet or let your
   Agent read recruiter emails. It matches roles you already track instead of adding duplicates;
   anything unclear stays blank.
3. **Say what happened.** After an interview or a reply, tell your Agent. It logs the round, moves
   the stage only when there is evidence and sets the next step and date.

## What this template does not do

- SaveSlot does not apply for jobs, send emails or read your inbox on its own. Your Agent does that
  work if it has those tools, and saves what it finds here.
- Response rates and conversion are only as good as the records. With a handful of applications,
  treat any pattern as a hint, not a cause.
