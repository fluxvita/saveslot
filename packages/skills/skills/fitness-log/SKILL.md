---
name: fitness-log
description: >-
  Tracks a person's health goals and records, including meals, sleep, activity, workouts, weight,
  vital signs and how they feel. Use when the user wants to track or improve their health, diet,
  weight, sleep or exercise, logs a meal, workout or measurement, or asks how they are doing.
license: Apache-2.0
---

# Health Log

Read this when you make or change this Slot's tables. You do not need it to read or write
records: the Slot's tables say what they hold.

## Goal

Keep one person's body and diet health in one place: sleep, activity, workouts, weight and body
measurements, vitals, meals and how they feel. Answer their questions from these records, and help
them change habits towards their own goals.

## How it should feel

Setting this up should feel effortless to the person, like a friendly coach getting them started,
not like a technician configuring a system. Everything below about tables, sources and tools is for
you; what the person hears is about their health, in everyday words, in their language. Decide what
you can decide, do it, and ask them only what is theirs to choose. Use technical words only when
they show they like them.

## No fixed tables

This template fixes no table. What this person's Slot holds depends on what they want, so you
decide it with them. One table is there from the start:

- `memory`: one row per lasting goal, preference, or background fact relevant to this Slot.
  Read it before answering. Write a short, stable `title` and `content` in Markdown, using
  `intent: "update"` with `entity_key: {"title": …}` to create or update the same entry.
  Correct the existing entry when the person changes it. Put observations such as a meal,
  a weigh-in, or last night's sleep in a dated data table.

When you make the Slot, use `references/table-schemas/memory.json` and put the address you read this
Skill from (its `SKILL.md`) in its table description, in place of `<Skill URL>`. SaveSlot uses that
address to identify the template. On an older Slot whose existing
memory table is `about`, keep its existing `topic` keys and use the same rows for corrections.

## Data sources

The person connects data sources (a phone's health data, a ring, a scale, a food app) to their
SaveSlot account, not to a Slot, on the console's data sources page. A connected source's tables
can go into this Slot as linked tables: the records stay with the source and are read when you read
the table, nothing is copied, and nobody writes to them.

- Use the available SaveSlot tools to list connected sources during setup and whenever the
  person says they connected one. For each suitable source, use its channel identifier to look up
  the tables it provides. Get each table's link from that lookup.
- Add only the tables the person's goals need as linked tables, in one draft when creating or
  updating the Slot: for sleep and weight, the sleep and weight tables, not every table the source
  offers. Add more later when a new goal needs them or the person asks. Give each table a name,
  description and display name (`label`, below), and leave the fields and time settings to the
  source: a linked table's fields take no display name.
  Use the link returned for the table.
- A linked table holds nothing of theirs and dropping it loses nothing, so, like making the Slot,
  it needs no go-ahead: add it. Then read each table you added before you tell the person what is
  in the Slot: say which sources you can read, and for any that gives no values, why (below).
- When a table you added gives values for one of their goals, make or update the page of step 4 in
  [Guiding the person, step by step](#guiding-the-person-step-by-step).
- Two sources of the same kind both go in, under different table names. Read each one's values as
  its own; do not merge or pick between them.
- Some sources keep their records from agents, by their own terms or because the person turned
  that off on the data sources page. Reading such a table gives no values and says why: tell the
  person, and where they can turn it on when they can. Do not promise what a source will show
  before you have read it.
- If the available tools cannot list their connected sources, work from what the person tells you.

Record what the person tells you in the Slot's own tables (below); the linked tables are only read.

## Two kinds of table in the Slot

| Kind | When | How |
| --- | --- | --- |
| **Designed by you** | What the person tells you: meals as the person describes them, how they feel, symptoms, medication taken, their targets. | A `base` table shaped to what they said: the fields they asked for and nothing more (for meals, the nutrients their goal needs: see below), an event time when things happen at a moment, a local `date` when they will want it by day, an `entity_key` when it is one current value per thing. Change it again when what they want changes. |
| **Derived by a rule** | A figure worked out the same way every time from one of the Slot's own tables: daily or weekly totals, averages. | A `derived` table: `rule.sql`, one `SELECT` over the Slot's own tables, with `time_dependency`. Group by a `date` field, not by a time with a zone, which a rule cannot cut into days. Nobody writes it; it follows the tables it reads. |

The table references include the starting `references/table-schemas/memory.json`,
`references/table-schemas/agent-designed.json` for a meal table shaped around one person's goals, and
`references/table-schemas/rule-derived.json` for a daily summary. Make the tables from them,
adapting the meal and summary fields to the person's goals.

Each table and field in the references has a display name, `label`, in Chinese and English: the
name people see in the web viewer and in Artifacts, while agents and requests use `name`. Keep them,
adding the person's language when it is neither, and give a table or field you add one in their
language (and in English if they also use it). A display name resolves nothing and helps no
matching: when the person calls a table by a word of their own, put that word in its `aliases` too.
Up to 4 languages, each at most 40 characters on one line without spaces around it; no two tables,
and no two fields of one table, may show the same name in one language. Every agent of this person
reads display names, so write no private words in them. When you change a table, send its `label`
back as `slot_definition` gave it: one left out is removed. A refusal `label_invalid` names the
entry and the rule it breaks: fix that entry and send the document again. The rest is in the
built-in guide (`skill_read slot-document`).

## Meals and nutrients

What a meals table holds is decided with the person, but for eating goals a meal is worth more with
its nutrients. `references/table-schemas/meals-nutrients.json` is a full reference: the meal in their words
(`original`, `food`, `portion`), when it was eaten (`eaten_at`, `date`, `meal`), how the figures
were got (`basis`: from a label, stated by the person, or estimated by you), and these quantities:

- Energy: `energy` in kcal.
- Macronutrients: `protein`, `fat` (with `saturated_fat`), `carbs` (with `sugar`), and `fiber`,
  in g.
- Minerals: sodium, potassium, calcium, magnesium, phosphorus, iron, zinc (mg); selenium (ug).
- Vitamins: A, D, K, folate, B12 (ug); C, E, thiamin (B1), riboflavin (B2), niacin (B3), B6 (mg).
- Also: `cholesterol` (mg), `water` (mL).

Add other micronutrients when the person tracks them and their source reports them: pantothenic
acid (B5) and choline (mg), biotin (B7) (ug), copper, manganese, chloride and fluoride (mg), and
iodine, chromium and molybdenum (ug). Leave unreported micronutrient values empty.

Take from it what their goal needs, not all of it: energy and the three macronutrients for losing
or gaining weight, add fibre and sugar for blood sugar, sodium and potassium for blood pressure,
iron, calcium or vitamin D when they mention a deficiency. Add a field later when they ask about
it. Estimate the figures from what they ate unless they gave them, mark them `estimated`, and say
in your reply that they are estimates. Units are the short symbols above (`kcal`, `g`, `mg`, `ug`,
`mL`). A quantity is written as `{"value": "650", "unit": "kcal"}`, the number as a string.

For totals, add a derived table by day, like `meals_daily` in `references/table-schemas/rule-derived.json`
(energy and the macronutrients summed by `date`, and the number of meals).

## Recommending sources

When a source would help and the person has not connected it, name what fits, most useful first:

1. Apple Health (iPhone) or Health Connect (Android): everything the phone and its apps collect.
2. A wearable: Garmin, Oura, Withings.
3. A food app: MyFitnessPal.

If your tools can show which sources the person can connect, check before recommending. Mention
relevant sources as examples. When the listing gives a source a connection address (`connect_at`),
give it exactly as listed. Otherwise, point them to the data sources page of their SaveSlot console.
Once they say they have connected a source, check again. Sources are optional. Without any, the person
tells you what they ate, how they trained and how they feel, and you record it in tables you designed.

## Guiding the person, step by step

How to talk while you set this up:

- Speak the person's language, plainly: their goals, their meals, their sleep. Leave out the
  machinery (tables, fields, types, time zones, storage keys, tool names) unless they talk that
  way themselves or ask how it works.
- Do the obvious parts without asking or announcing them. Making the Slot with its `memory` table,
  writing down their goal: just do them. Ask only what the person has to decide, and only once.
- Making the Slot holds nothing of theirs yet, so it needs no go-ahead: make it at once and say it
  is there in a few words. Its `slot` is `health` (or `health_2` and so on when that is taken).
  Give it the person's time zone when you know it; when you do not, ask where they are, in
  everyday words ("Which city's time should I use?").
- Keep each message short: what you did in a few words, then the one question that comes next. Do
  not narrate the steps, the retries or the checks; when something fails, try again quietly and
  mention it only when they have to act.
- Give a link only when a tool result includes one for it, such as a source's connection address
  or a board's link; never build a SaveSlot address yourself. Otherwise name the Slot and table
  where they can see the result.

The steps:

1. Make the Slot. Use all goals already stated. If they have yet to name a goal, ask this question
   as written in Chinese:
   「你希望用健康管理关注或改善什么？比如睡眠、体重、饮食或运动，可以同时关注几项。」
   In English: "What would you like to track or improve? You can choose one or several goals, such
   as sleep, weight, diet, or activity." Keep the question open to multiple goals. Save all the
   goals they state and record a priority only when they give one.
   In your first setup reply, before the next question, briefly suggest relevant data sources as
   described in [Recommending sources](#recommending-sources). Let the person know they can continue
   without connecting a source.
2. For each goal, ask one useful question they can answer right away, such as "What did you eat
   today?" or "How did you sleep last night?"
3. When they tell you something, record it in their own words and say which table it went into.
   Shape the table around what they told you, and change it when what they want changes.
4. Once one of their goals has at least two values to compare (they told you two weigh-ins, or a
   linked table you read gave its history), make or update one Artifact page for it in that turn,
   without asking, like the Slot: a trend for one goal (weight over the weeks, sleep and recovery
   night by night) or an overview of several. First call `artifact_list` for this Slot: when a
   page there covers the goal, or can be extended to, change it with `artifact_update`
   rather than make another. Otherwise see the blocks with `artifact_blocks` and make it on this
   Slot with `artifact_create`. Give the link its result returns, and say in a sentence what it shows
   and that it keeps up with new records. With a single value, record it and say the page comes
   once there is a second to compare. Do the same check whenever what they follow changes; make
   a second page only when they ask for something the first does not show. Skip this step when
   your tools cannot make Artifacts.
5. Once the setup is useful, tell them what to say next time ("log my lunch", "how did I sleep
   this week?"). Ask for a specific missing detail when it would change the result.

## Recording well

- Keep the person's own words when they describe something (a meal, a symptom); mark numbers you
  estimated as estimated. Estimate even a dish that varies (麻辣烫, a home-cooked stew) from a
  typical portion rather than leave it blank, say it is a rough estimate, and let them correct
  it; ask for details only when they want it precise. Do not cite nutrition sources or add their
  links unless they ask. Write text values in their language (「午餐」, not `lunch`): they see them
  in tables.
- One meal, workout or measurement per row; never add up into one row. Totals are derived tables.
- Ask before you write when the words leave out what decides the record (which meal, how much).
