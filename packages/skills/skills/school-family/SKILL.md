---
name: school-family
description: >-
  Records children's school details, school messages, events and activities, and the parents' to-dos
  with deadlines. Use when the user forwards a school email or notice, mentions a school event,
  deadline, fee or activity sign-up, or asks what is coming up and who does what.
license: Apache-2.0
---

# School Parent Organizer

Ask your AI to sort school and club emails by child. See what’s due, who’s handling it and what
changed, with the original notice one click away.

Who it is for: Parents juggling school messages, after-school activities and pickup for one or more
children.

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

- [Children](references/table-schemas/children.json): One row per child, with school, class and
  usual pickup.
- [Schools](references/table-schemas/schools.json): One row per school, with its calendar and bell
  times.
- [School Messages](references/table-schemas/school_messages.json): One row per notice received,
  with its original text.
- [Activities & Programs](references/table-schemas/activities_programs.json): One row per ongoing
  team, class or camp, with enrollment and fees.
- [School Events](references/table-schemas/school_events.json): One row per activity, early
  dismissal or pickup, on the time it starts. A reschedule corrects this row.
- [Action Items](references/table-schemas/action_items.json): One row per form, payment, reply or
  piece of homework, with a deadline and an owner.

## How to keep it

### Read records before answering

Read the child, current arrangements and open to-dos before answering. Cite the original notice and
distinguish event dates from form or payment deadlines.

### Link related records

One notice can produce one event and several tasks. Match updates to the existing child and event;
do not duplicate tasks for reminders or forwarded copies. Never identify a child by school domain
alone.

### Keep messages traceable

Retain the original text. A later arrival is not automatically newer information. Keep ambiguous
children, dates, unreadable attachments and conflicting sources marked Needs review.

### Track completion

Read does not mean done. Preserve user-confirmed completion and non-participation across reminders.
Signed is different from handed in; a fee request is not a payment receipt.

### Handle changes

Store local dates and the family timezone; ask about ambiguous relative dates. An elapsed event is
not proof of attendance. A recurring lesson update affects only the identified occurrence.

### Confirm external actions

These records do not send messages, register children, pay fees or enable reminders. For a
cancellation, retain prior payment evidence and flag any refund to check.

## Guiding the person

Speak the person's language, plainly, and keep each message short. These are the steps they take; do
the obvious parts without asking.

1. **Connect the AI you use.** Give your AI access to this Slot. Add your children’s nicknames,
   schools and usual pickup arrangements.
2. **Bring a school email or notice.** Start with Gmail if your AI can read it. Share a PDF,
   screenshot or calendar when the information is somewhere else.
3. **Review what needs doing.** Try the Gmail request below. Check dates, unfinished actions and
   unassigned pickups. Come back to Tomorrow Morning or the Parent Action Center.

## What this template does not do

- Gmail is read when you ask an AI that has access. A connection alone does not start a scheduled
  import.
- The family calendar shows saved records. Compare a work or family calendar by sharing it with your
  AI.
- Assigning an owner records the plan. Payments, forms and replies go through the school or
  provider.
