---
name: project-keeper
description: >-
  Records a software project's decisions, tasks, handoffs between coding agents and notable run
  events. Use when the user or an agent makes a decision, adds or finishes a task, ends a session
  and hands off, or asks what was decided or what is still open.
license: Apache-2.0
---

# Project Keeper

Decisions, tasks and handoffs that every coding agent on the project reads before it starts.

Who it is for: Solo developers who switch between Claude Code, Codex and other local agents on the
same project.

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

- [Decisions](references/table-schemas/decisions.json): One row per decision and why it was made.
- [Run events](references/table-schemas/run_events.json): One row per thing that happened while
  working.
- [Tasks](references/table-schemas/tasks.json): One row per task.
- [Handoffs](references/table-schemas/handoffs.json): One row per handoff between agents or people.

## How to keep it

### Record a decision and what it replaces

When a choice is made in the session, it writes it to Decisions with the reason, and marks the
decision it replaces as no longer in force.

### Read the current state before starting

When the user starts or resumes work on the project, read the decisions in force, the open tasks and
the latest handoff first.

### Write a handoff at the end of a session

Before the session ends it writes what was done, what is left and what to watch for.

### Flag tasks that contradict a decision

When a decision changes, it looks for open tasks that no longer fit and flags them instead of
quietly doing them.

## What this template does not do

- Not a task board for a team. It is one person’s projects across their own agents.
- Does not read your code or your repository. It keeps what the agents write down.
