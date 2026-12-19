---
name: creator-partnerships
description: >-
  Records influencers and each paid collaboration with its fee, deliverables, post date, status and
  next follow-up. Use when the user mentions an influencer, a quote or brief, a collab post going
  live or a payment, or asks who to follow up with or book again.
license: Apache-2.0
---

# Influencer Collabs

Two tables for paid influencer collabs: Influencers, kept once and reused, and Collaborations, one
row per collab with its fee, deliverables, post date and next follow-up. Tell your Agent what an
influencer said; it updates the right collab.

Who it is for: In-house influencer marketers working solo and freelance influencer managers running
paid collabs for brands.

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

- [Influencers](references/table-schemas/influencers.json): Every influencer once, one row each.
- [Collaborations](references/table-schemas/collaborations.json): One row per collaboration. A
  status change corrects this row.

## How to keep it

### One profile per influencer, one row per collab

Read Influencers before writing and reuse the person; match by profile link, or by platform plus
handle, and ask when unsure. A new campaign is a new row in Collaborations, never an overwrite of
the last one.

### Status from evidence only

Move a collab through To contact → Contacted → Negotiating → Confirmed → In production → Posted →
Completed, plus Declined or Paused, only when a message, email or the user says so, and keep the
earlier value and the source. A quote is not an agreed fee, and a drafted email is not a sent one.
Payment is tracked apart from status.

### Never invent numbers

Never guess followers, rates or emails. Leave unknown fields blank. Record views or sales with the
date they were read, and never treat missing results as zero.

### Add tables when needed

Start with these two tables. When one collab has many posts to track, or the user starts gifting
products or paying commission, add a Content, Gifting or Affiliate table to this Slot when asked.

## Guiding the person

Speak the person's language, plainly, and keep each message short. These are the steps they take; do
the obvious parts without asking.

1. **Connect your Agent.** Add SaveSlot to the Agent you use, and give it access to this Slot.
2. **Bring your influencer list.** Share your spreadsheet, a few profile links or a CSV. Your Agent
   saves each influencer once and leaves followers, rates and emails blank unless they are in what you
   shared.
3. **Update a collab in one sentence.** Paste a reply or describe it: "Alice says USD 300, two
   Reels, posting Friday." Your Agent finds the open collab, updates it with the source and sets the
   next follow-up.

## What this template does not do

- It does not read Instagram or TikTok DMs on its own; paste the chat or share a screenshot.
- Recording a payment does not pay anyone, and a follow-up date does not send a reminder.
- It is not an influencer search or vetting tool, and it does not check ad-disclosure compliance.
