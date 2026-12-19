---
name: bills-subscriptions
description: >-
  Records subscriptions, free trials, bills and credit-card payments, each with its amount, next
  charge date and the last day to cancel or pay. Use when the user mentions a subscription, trial,
  renewal or bill, forwards a billing email, or asks what will be charged or must be cancelled soon.
license: Apache-2.0
---

# Bills & Subscriptions

Subscriptions, free trials, credit cards, rent and renewals in one list. Each item keeps the next
payment, the last day to act and what you need to do, so your Agent can remind you before money
leaves and follow up until it is handled.

Who it is for: Anyone who keeps paying for things they meant to cancel, or keeps one eye on card due
dates, rent and yearly renewals. No budgeting or bank connection needed.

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

- [Bills & renewals](references/table-schemas/bills_renewals.json): One row per subscription, trial,
  bill or card payment, with the next charge and the last day to act.
- [Payments & actions](references/table-schemas/payments_actions.json): What happened to a bill: one
  row per payment, cancellation or other action.

## How to keep it

### Next payment is not the deadline

Keep Next payment (when money leaves) and Act by (the last day to cancel, pay or decide) as separate
dates. If a renewal must be cancelled 7 days ahead, Act by is 7 days before Next payment. After each
charge, move Next payment forward by the frequency and log the charge in Payments & actions.

### Remind about the decision

Order reminders by what the person must do, not by date alone. Auto-paid items that need nothing
stay quiet. When reminding, include the amount, the Act by date and the manage or cancel link, and
ask what they decided; "later" is not done.

### Cancelled only with proof

A cancel request is not a cancellation, and a scheduled card payment is not a paid card. Set Status
to Cancelled or log a payment as Confirmed only with evidence: a confirmation email, a receipt or
the user saying it is done. Otherwise set To do to Verify.

### Unknown stays unknown

Leave unknown amounts and dates blank, never guess. A credit card amount is this statement only, not
next month. When a price changes, update Amount and log the old and new price in Payments & actions.
Credit card payments are transfers; do not add them to subscription spending.

## Guiding the person

Speak the person's language, plainly, and keep each message short. These are the steps they take; do
the obvious parts without asking.

1. **Connect your Agent.** Add SaveSlot to the Agent you use, and give it access to this Slot.
2. **Let your Agent find them.** Ask your Agent to read receipts, trial emails and renewal notices,
   or just list what you pay for. It shows you the candidates first; only what you confirm is saved.
3. **Decide before the deadline.** Ask what needs attention this week. Cancel, pay or keep, then
   tell your Agent; it logs what happened and keeps an item open until there is proof.

## What this template does not do

- SaveSlot does not connect to your bank, pay bills or cancel subscriptions for you. It cannot see
  charges nobody told it about.
- Reminders on time need an Agent that runs on a schedule; otherwise you see what is due when you
  open the page or ask.
