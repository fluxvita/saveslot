---
name: competitor-tracker
description: >-
  Records competitors, each change they make with the before and after and its source, and the
  conclusions drawn from those changes. Use when the user mentions a competitor's launch, price or
  positioning change, shares a competitor's page or announcement, or asks how competitors compare.
license: Apache-2.0
---

# Competitor Tracker

Three tables for keeping up with competitors: Competitors for what each product is today, Competitor
changes for every launch, price change or repositioning with the before and after, and Competitive
insights for what it means for you. Old prices and positions stay on record.

Who it is for: Product managers, founders and marketers who keep an eye on a handful of competing
products.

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

- [Competitors](references/table-schemas/competitors.json): One row per competitor.
- [Competitor changes](references/table-schemas/competitor_changes.json): One row per change, on the
  day you found it; the day it happened may be unknown.
- [Competitive insights](references/table-schemas/competitive_insights.json): One row per question
  you analysed.

## How to keep it

### Profile now, changes over time

Competitors holds what each product is now; Competitor changes holds what changed. When a price,
plan or position changes, first add a change row with Before, After and the date, then update the
profile. Never overwrite the old value without a change row.

### Every change has evidence

Every change links to its evidence: the official page, changelog, pricing page, announcement or a
dated screenshot. Rumors and second-hand reports stay Unverified until a primary source confirms
them. Merge reports of the same change into one row.

### Verify before you compare

Set Last verified whenever a profile is checked against the product itself. A failed check is not
“no change”. In comparisons, flag profiles not verified in the last 30 days instead of presenting
them as current.

### Add a feature matrix when needed

Write insights from changes and profiles, with the evidence named, and keep facts apart from your
judgment. When the user compares many features, add a Feature comparison table with one row per
competitor and feature instead of adding columns to Competitors.

## Guiding the person

Speak the person's language, plainly, and keep each message short. These are the steps they take; do
the obvious parts without asking.

1. **Connect your Agent.** Add SaveSlot to the Agent you use, and give it access to this Slot.
2. **Build the profiles.** Name the products you compete with. Your Agent fills each profile from
   their website and pricing page, notes where every fact came from, and sets the date it was verified.
3. **Record changes, then compare.** When a competitor launches something or changes its price, the
   Agent adds a change with evidence before updating the profile. The Competitor radar shows recent
   changes, stale profiles and open questions.

## What this template does not do

- SaveSlot does not watch competitor websites by itself. Ongoing checks need an Agent that can
  browse and run on a schedule.
- Private plans, sales quotes and internal numbers are recorded only when you supply them, and stay
  in this Slot.
