---
name: founder-relationship-crm
description: >-
  Records investors, partners and other contacts, their companies, each conversation, introductions,
  opportunities and promised follow-ups. Use when the user mentions meeting or hearing from an
  investor or partner, an intro made or asked for, a fundraising lead, or what they owe someone.
license: Apache-2.0
---

# Founder Relationship CRM

Contacts, companies, opportunities, interactions, tasks and introductions for founders. Remember who
you met and how, what you promised and who introduced whom.

Who it is for: Founders, indie developers and solo business developers keeping up with investors,
partners and peers.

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

- [Contacts](references/table-schemas/contacts.json): The people in your network, one row per
  person.
- [Companies](references/table-schemas/companies.json): Funds, startups and companies your contacts
  belong to, one row each.
- [Interactions](references/table-schemas/interactions.json): Conversations that already happened,
  one row each.
- [Introductions](references/table-schemas/introductions.json): Who introduced whom and what came of
  it, one row per introduction asked for or made.
- [Opportunities](references/table-schemas/opportunities.json): Fundraising, partnerships, hires and
  customers, one row each. A stage change corrects this row.
- [Tasks](references/table-schemas/tasks.json): Promises you made, follow-ups you owe and replies
  you are waiting for.

## How to keep it

### Remember people and how you met

Read existing contacts before writing and reuse them; match by email or company plus name and ask
when unsure. Keep how you met, background and closeness; change closeness only when the user says
so.

### Keep every promise visible

When someone, including the user, promises something, put it in Tasks with a due date and its
source. Offered introductions are tasks too, until they are made. Log what happened in Interactions;
never invent a follow-up date.

### Recorded relationships only

Introductions hold only what was asked for or actually happened. When suggesting who might connect
the user to someone, label it a suggestion and cite the recorded contacts; never store "might know"
as a relationship.

## Guiding the person

Speak the person's language, plainly, and keep each message short. These are the steps they take; do
the obvious parts without asking.

1. **Connect your Agent.** Add SaveSlot to the Agent you use, and give it access to this Slot.
2. **Bring your notes on people.** Share meeting notes, an investor list or a few emails. Your Agent
   saves each person once, with how you met and what is in play.
3. **Say what you promised.** When you offer an intro or a deck, tell your Agent. It becomes a task
   with a date, and appears on Today until it is done.

## What this template does not do

- Recording an introduction does not send any message; make it through your own channels.
- Fundraising amounts and stages are your notes, not commitments or legal terms.
