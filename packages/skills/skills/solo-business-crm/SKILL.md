---
name: solo-business-crm
description: >-
  Records contacts and their companies, deals with stage and value, each interaction and follow-up
  tasks. Use when the user mentions talking to a client or lead, a proposal or deal update, a
  follow-up to do, or asks who to contact or which deal is stuck.
license: Apache-2.0
---

# Solo Business CRM

Contacts, companies, deals, interactions and tasks for a one-person business. Tell your Agent what
happened; it updates the deal, logs the conversation and adds the next follow-up.

Who it is for: Independent consultants, freelancers, solo sales people and small service providers.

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

- [Contacts](references/table-schemas/contacts.json): The people you sell to or work with, one row
  per person.
- [Companies](references/table-schemas/companies.json): Organizations behind your contacts and
  deals, one row each.
- [Interactions](references/table-schemas/interactions.json): What already happened: one row per
  call, email or meeting.
- [Deals](references/table-schemas/deals.json): Each piece of potential business, one row each. A
  stage change corrects this row; what happened on which day is in interactions.
- [Tasks](references/table-schemas/tasks.json): What happens next: follow-ups you owe and replies
  you are waiting for.

## How to keep it

### Reuse existing people and deals

Read existing contacts, companies and deals before writing. Match people by email or company plus
name; ask when unsure instead of creating a duplicate. A person can have several deals.

### Past in Interactions, next in Tasks

Log what happened in Interactions with the source, and what happens next in Tasks with a due date.
Every open deal keeps a next action and date. Derive the last contact from Interactions; never
invent a follow-up date.

### Keep facts, guesses and suggestions apart

Record what the client said as fact, and keep your guesses and suggestions out of status fields.
Change a deal stage only on evidence, and keep the earlier value. A drafted email is not a sent one.

## Guiding the person

Speak the person's language, plainly, and keep each message short. These are the steps they take; do
the obvious parts without asking.

1. **Connect your Agent.** Add SaveSlot to the Agent you use, and give it access to this Slot.
2. **Bring your client list.** Share a spreadsheet, a few emails or meeting notes with your Agent.
   It matches existing people instead of creating duplicates; missing facts stay blank.
3. **Log each conversation in one sentence.** After a call, say what happened. Your Agent splits it
   into the contact, the deal, the interaction and the next task, and asks when something is ambiguous.

## What this template does not do

- A task does not send messages or reminders; use your usual tools to reach the client.
- Deal values are estimates, not invoices or payments.
