---
name: industry-tracker
description: >-
  Records what the user watches in an industry, each change found with its source and date, and the
  judgments those changes support. Use when the user shares industry news, a report or announcement,
  asks to check a market for changes, or asks what changed and what it means.
license: Apache-2.0
---

# Industry Tracker

Three tables for following an industry week after week: a Watchlist of what to check and how often,
Signals for each real change with its sources, and Insights for the judgments those changes support.
You read what changed and what it means, not every article.

Who it is for: Founders, investors and industry analysts who follow a market, a technology or a set
of companies every week.

## Start with the first useful record

1. Look for an existing Slot made from this template before you create one: its `memory` table's
   description names this Skill. A Slot made earlier may already hold the tables below; use them when
   they fit, and ask which Slot only if more than one could be meant.
2. If no Slot fits, create one with only the `memory` table from
   [memory.json](references/table-schemas/memory.json). Replace `<Skill URL>` in its description with
   the address you read this Skill from (its `SKILL.md`) so SaveSlot can recognize the template. Give
   it the person's time zone when you know it; ask where they are only when you do not.
3. When the person already said something to record, make the table it needs from the references
   below and record it in this turn. Give a link only when a tool result includes one for it; never
   build a SaveSlot address yourself. Otherwise name the table it went into. If they said nothing
   yet, ask what they want to record first.

## Tables

Make a table when the person first needs it, not all at once. Take each one as written: its name,
field names, types, units and time. Leave out fields the person does not need, and add a table or
field only when they ask for one. Describe tables and fields in the person's language.

- [Watchlist](references/table-schemas/watchlist.json): One row per company, topic or source you are
  watching.
- [Signals](references/table-schemas/signals.json): One row per event or change, on the day you
  found it; the day it happened may be unknown.
- [Insights](references/table-schemas/insights.json): One row per judgment drawn from the signals.

## How to keep it

### Agree on what to watch

Check only what is on the Watchlist, at its frequency and in its listed sources; propose new
subjects to the user instead of adding them yourself. Skip news that changes nothing for a subject.

### One change, one signal

Write a signal only for a real change, with Before and After where they apply. Merge reports of the
same event into one signal and list every source link. Rate importance by how it bears on the
watched subject, not by how loud the news is.

### No change is not a failed check

After each check, record the time and one of: Changed, No change, or Check failed with the reason. A
failed or blocked check must never be reported as no change. Mark a signal Verified only when a
primary source confirms it.

### Judgments keep their history

Insights cite the signals that support or contradict them. When the evidence turns, change the
status and say why rather than rewriting the old judgment. Add a Metrics table only when the user
wants to track numbers over time.

## Guiding the person

Speak the person's language, plainly, and keep each message short. These are the steps they take; do
the obvious parts without asking.

1. **Connect your Agent.** Add SaveSlot to the Agent you use, and give it access to this Slot.
2. **Agree on what to watch.** Tell your Agent the markets, technologies, companies or rules you
   care about. It proposes a watchlist with sources and a check frequency; you confirm it before
   anything is checked.
3. **Read the weekly brief.** An Agent that runs on a schedule checks each subject, saves only real
   changes and records failed checks separately. The Weekly brief shows what changed, what to verify
   and which judgments to revisit.

## What this template does not do

- Regular checks need an Agent that can browse and run on a schedule; otherwise ask for a check when
  you chat.
- Paywalled sites, logged-in pages and private feeds are checked only if your Agent has that access.
