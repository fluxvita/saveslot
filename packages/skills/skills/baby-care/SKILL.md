---
name: baby-care
description: >-
  Records a baby's feedings, sleep, diapers, first foods and growth as caregivers describe them,
  with handoffs for the next caregiver. Use when the user wants to track their baby's daily care, or
  says something like "the baby just had 120 mL of milk".
license: Apache-2.0
---

# Baby care

Use this Skill when you set up a baby's care Slot or change its tables. Speak the
caregiver's language, use everyday words, and keep each reply short.

## Start with the first useful record

1. Look for an existing Slot for the same child before you create one. Daily care or growth
   tables in an older Baby care Slot can still hold those records. Use them when they fit. Ask
   which child or Slot only if more than one could be meant.
2. If no Slot fits, create one with only the `memory` table from
   [memory.json](references/table-schemas/memory.json). Replace `<Skill URL>` in its description with
   the address you read this Skill from (its `SKILL.md`) so SaveSlot can recognize the template. Use `baby_care` as the Slot's
   identifier when available. Give it the caregiver's time zone when you know it; ask where they
   are only when you do not.
3. When the caregiver already described an event, make the table it needs and record it in this
   turn. For example, “刚喝了 120 mL 奶” is a feeding of 120 mL at the time of the message.
   Milk type and the feeding method can stay empty unless the caregiver said them. Give a link
   only when a tool result includes one for it; never build a SaveSlot address yourself. Otherwise
   name the table it went into. If they gave no event or priority, ask “你想先记哪一件？比如刚喂的奶、刚睡的一觉，或者最近一次量的体重。”
4. Use what caregivers tell you or the records they explicitly bring. There is no data-source
   onboarding for this template. Skip source discovery, recommendations and automatic linking
   while setting up or recording.

## Choose the tables from what caregivers record

Localize table and field descriptions to the caregiver's language. Keep identifiers stable when
editing an existing table.

Each table and field in the references has a display name, `label`, in Chinese and English: the name
people see in the web viewer and in Artifacts, while agents and requests use `name`. Keep them,
adding the caregiver's language when it is neither, and give a table or field you add one in their
language (and in English if they also use it). A display name resolves nothing and helps no
matching: when the caregiver calls a table by a word of their own, put that word in its `aliases`
too. Up to 4 languages, each at most 40 characters on one line without spaces around it; no two
tables, and no two fields of one table, may show the same name in one language. Every agent the
caregiver uses reads display names, so write no private words in them. When you change a table, send
its `label` back as `slot_definition` gave it: one left out is removed. A refusal `label_invalid`
names the entry and the rule it breaks: fix that entry and send the document again. The rest is in
the built-in guide (`skill_read slot-document`).

- `memory` holds lasting preferences or context. Read it before answering. Update an existing
  entry by its stable `title` when the caregiver corrects that fact. Feedings, naps, diapers,
  measurements and other dated observations go in their own tables.
- [Daily care](references/table-schemas/daily-care.json) can hold individual feedings, sleep and diaper
  changes. Keep just the event kinds and fields the caregiver needs. One event per row. Use the
  Slot's local time and preserve the caregiver's wording in notes when it matters. Fill numbers
  such as mL or minutes only when stated or calculable from stated times.
- [Growth measurements](references/table-schemas/growth-measurements.json) holds dated measurements,
  optionally the weight in kg and height or length in cm. A measurement can have just one of
  those values. Make a table for first foods or another topic when that need comes up.
- For a handoff, read the requested interval and report the most recent feed, sleep, diaper or
  note the caregiver needs. State what is recorded when the interval is incomplete. Keep
  observations in the records and leave interpretations to the caregiver.
