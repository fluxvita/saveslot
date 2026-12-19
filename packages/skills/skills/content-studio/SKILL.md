---
name: content-studio
description: >-
  Records content ideas, each piece from draft to publishing, where it was posted with its numbers,
  and brand deals. Use when the user has a content idea, drafts or schedules a post, shares how a
  post performed, or mentions a brand deal, its deliverables or payment.
license: Apache-2.0
---

# Creator Hub

One workspace for a social creator: an inspiration library, every piece of content from idea to
delivery, each post per platform with its results, and the brand deals behind them. Any Agent can
pick up a piece where the last conversation left off.

Who it is for: Social creators, influencers and UGC creators who post on X, LinkedIn, Instagram,
TikTok, YouTube or Xiaohongshu and take brand deals.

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

- [Inspirations](references/table-schemas/inspirations.json): One row per idea worth keeping.
- [Content](references/table-schemas/content.json): One row per piece of content, from idea to
  published.
- [Publications](references/table-schemas/publications.json): One row per post on one platform,
  planned or published. A planned post has no published time yet.
- [Brand deals](references/table-schemas/brand_deals.json): One row per brand deal. A status change
  corrects this row.

## How to keep it

### Inspiration is not a plan

Inspirations hold what was found; Content holds what the creator decided to make. When scanning for
ideas, add at most five a day that fit the creator, keep the source link, and merge reports of the
same event into one row. Create a Content row only when the creator adopts an idea, then link it and
set the inspiration to Adopted.

### One piece, many posts

A piece of content is written once and gets one Publications row per platform, with that platform’s
copy. Clips cut from a long video are separate content rows. When continuing a piece, read its
draft, hook and next step first; keep the creator’s stance and voice, and update the next step after
each session.

### Planned is not posted

Fill Published and Post link only after the creator says it went out. Leave metrics blank when
unknown, never 0, and set Stats as of whenever numbers change. A draft the Agent wrote is not final
until the creator confirms it.

### Deals link to deliverables

One brand deal links to every content row it needs. Deliverables handed to the brand need no
Publications row. Track payment separately from delivery, and flag delivered deals that are still
unpaid. Add a Deliverables or Payments table only when the creator asks.

## Guiding the person

Speak the person's language, plainly, and keep each message short. These are the steps they take; do
the obvious parts without asking.

1. **Connect your Agent.** Add SaveSlot to the Agent you use, and give it access to this Slot.
2. **Save ideas as they come.** Tell your Agent an idea, paste a link or a brand email. Ideas you
   are not sure about go to Inspirations; what you decide to make becomes Content with a next step.
   Agents that browse on a schedule can add a few fitting ideas each day.
3. **Continue, post and get paid.** Next time, ask any Agent to continue a piece: it reads the draft
   and next step first. Say where it went out and add the link; for brand work, say when it is
   delivered and when the money arrives.

## What this template does not do

- SaveSlot does not post, schedule or pull analytics from any platform. Posting stays in your apps
  or scheduler.
- Daily inspiration needs an Agent that can browse and run on a schedule; otherwise add ideas when
  you chat.
