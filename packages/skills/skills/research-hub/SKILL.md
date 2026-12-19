---
name: research-hub
description: >-
  Records research questions, the sources read for each, and the findings drawn from them with how
  well supported they are. Use when the user starts researching a question, shares a paper, article
  or link to keep, notes a conclusion, or asks what they found and why.
license: Apache-2.0
---

# Research Hub

Three tables for research that lasts longer than one chat: Research topics for the questions you are
answering, Sources for everything you read, and Findings for what you now believe, with evidence for
and against. Any Agent can continue the research instead of starting over.

Who it is for: Independent researchers, consultants, product managers and writers who research
several questions over weeks or months.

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

- [Research topics](references/table-schemas/research_topics.json): One row per question you are
  researching.
- [Sources](references/table-schemas/sources.json): One row per article, report or file you
  collected.
- [Findings](references/table-schemas/findings.json): One row per conclusion, with the evidence for
  and against it.

## How to keep it

### Topics, sources and findings stay apart

Read Topics and Sources before writing. Add a source once, matched by link or title plus publisher,
and link it to its topic; never save the same article twice. Create a topic only for a new question,
not for each report.

### Every finding points to sources

A finding names the sources behind it in Supporting evidence and, when there is any,
Counter-evidence. A source summary says what one source claims; a finding says what you now think
after weighing several. Do not copy a summary into Findings.

### Fact, inference or hypothesis

Mark each finding as Fact, Inference or Hypothesis. Only something a credible source states directly
is a fact; an Agent’s reasoning is an inference or a hypothesis until the user confirms it. Unknown
dates and numbers stay blank.

### Revise, never overwrite

When new evidence changes a finding, update its status to Confirmed, Disputed or Outdated, say why,
and keep the earlier version in the history. Set Last researched on the topic, and Review on when
the user wants to look again.

## Guiding the person

Speak the person's language, plainly, and keep each message short. These are the steps they take; do
the obvious parts without asking.

1. **Connect your Agent.** Add SaveSlot to the Agent you use, and give it access to this Slot.
2. **Start with one question.** Tell your Agent what you want to understand. It creates the topic,
   saves each source it reads with a link and summary, and writes first findings marked as fact,
   inference or hypothesis.
3. **Add sources, revise conclusions.** Whenever you find an article or report, hand it over; the
   Agent checks for duplicates and links it to the topic. When new evidence changes a finding, the old
   version stays in its history.

## What this template does not do

- SaveSlot does not search the web by itself. Your Agent does the research and saves what it found
  here.
- Links are saved, not archived: if a page goes offline, only the summary you saved remains.
