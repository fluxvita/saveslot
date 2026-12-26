# @fluxvita/saveslot-skills

The official SaveSlot skills. Each is a standard [Agent Skill](https://agentskills.io) package that
tells an agent how to set up and keep one kind of record in a Slot: what to record, the tables to
make, and how to talk the person through it. Every host (a hosted console, Agent plugins, the
SaveSlot service) installs this package and serves the same copy, instead of keeping its own. The
SaveSlot CLI bundles none: `saveslot skill install <host> --skill <id>` reads one from the service
and installs it in the host's skill directory.

It holds:

- `skills/<id>/`: one Skill package per kind of record; the folder name is the skill's id.
- The Skill package format and its checks (`checkSkillPackage`).
- The built-in table definitions (`BUILTIN_TEMPLATES`, also from
  `@fluxvita/saveslot-skills/schemas`, which needs no Node API).
- The catalog entry types and the types a host's own build on (`@fluxvita/saveslot-skills/catalog`,
  which needs no Node API).
- A builder that checks every package and writes the catalog and the Skill files into a folder the
  caller names.

## Which SaveSlot version

The skills name the MCP tools of the SaveSlot version they go with, and only those: a skill never
names two tools for one job. Install the skills that match the SaveSlot the agent is connected to:

| skills | SaveSlot | Tools named |
|---|---|---|
| 0.1.x | 0.4 | `saveslot_channels`, `saveslot_schema_draft` and the other `saveslot_*` tools |
| 0.2.x | 0.5 | `channel_list`, `channel_tables`, `slot_create`, `slot_change` and the other `group_action` tools |
| 0.3 and later | 0.6 and later | the same as 0.2; the table references and the built-in tables carry display names (`label`), which SaveSlot 0.5 refuses as an unknown key |

A host that upgrades its SaveSlot server to 0.5 or 0.6 upgrades this package with it.

SaveSlot itself depends on the line that names its tools (SaveSlot 0.5 on `^0.2.0`, 0.6 on `^0.3.0`) and serves
those skills to agents: over MCP with `skill_read`, over HTTP at `/v1/skills`. A release on the
line reaches users when they install or upgrade SaveSlot, and a hosted service when it is deployed
again. When SaveSlot renames its tools again, or the skills' tables come to use what an older
SaveSlot refuses (display names, from 0.3), the skills start a new line, and SaveSlot moves to its
range.

What a host decides on its own is not here: which skills it lists and in what order, which of the
recommended data sources it offers, and any older addresses it keeps serving.

### Not the `saveslot` skill

SaveSlot has a skill of its own, named `saveslot`, which `saveslot skill` in the CLI generates from
SaveSlot's own rules and routing: how an agent uses SaveSlot at all, whatever is recorded. The
skills here are about one kind of record each, are static text written once, and are loaded only
when a host decides one applies. None of them is named `saveslot`, and none sets aside the rules the
`saveslot` skill and the server's `instructions` carry.

## Install

```sh
npm install @fluxvita/saveslot-skills
```

Node 24.22.1 or later on the 24 line, or 26.12.1 or later. ESM only.

## The Skill package format

```
<id>/
├── SKILL.md                    required
├── references/table-schemas/   table references, one kernel table definition per file
├── recommended-sources.json    optional
└── console.json                required for an official skill
```

- **`SKILL.md`**: YAML front matter with `name` and `description`, and optionally `license`,
  `compatibility`, `metadata` and `allowed-tools`; no other key.
  - `name` uses lowercase letters, digits and single hyphens, at most 64 characters. It is the
    skill's id and must equal the folder name.
  - `description` is for agents: when to use the Skill, at most 300 characters (Agent Skills
    allows 1024; a host keeps every installed Skill's description in the model's context). Write it
    for a model, not as display text: one sentence on what the skill records, then what the user
    says or does when it applies, without selling lines or the display name.
  - `name` cannot be `saveslot`, the name of SaveSlot's own skill (above).
  - The body says when the skill fits, the conversation steps and how to record things.
- **`references/`**: what the agent reads as it needs it. `table-schemas/*.json` are references
  only; nothing makes the tables automatically. Each table and field in them has a display name
  (`label`) in Chinese and English, and a host's skill page shows a table by it. The description in
  `memory.json` contains `<Skill URL>`, which the agent replaces with the address it read the Skill
  from.
- **`recommended-sources.json`**: `[{"id", "name"}]`, in the order recommended.
- **`console.json`**: what a host shows for the skill.
  - `name`, `summary` (each in `en` and `zh-CN`) and `category` (`personal`, `work` or `family`)
    are required; `tags` are ids from `TEMPLATE_TAGS`.
  - `regions`: the service regions the skill is offered in, of `global` and `cn` (mainland
    China); all of them when absent. Skills for recording children name `global` alone.
  - `opener`: the message a person copies to their agent to start, in both languages;
    `{skill_url}` stands for the Skill's address.
  - `scenarios` (when to use it) and `examples` (things it records), each item in both languages.
- **Other limits**:
  - Text files only: at most 100 files, 256 KiB each, 1 MiB in all.
  - Relative links and code-span paths in Markdown point to files in the package and never climb
    out of it with `..`.
  - Link text at most 200 characters and targets at most 400, without brackets or parentheses; a
    line with a link at most 4000 characters.

## How a skill's tables are written

The built-in table definitions (`src/schemas/`) follow these rules; `problemsOf` checks
the ones a machine can check, and the tests compile every definition with the kernel.

**The table's time type**, by what one row is; the first question answered "yes" decides:

1. Something that happened, or a value measured, at a moment, where a second one is a new row:
   an **event** table (a weighing, a meal, a workout, a payment, an interview).
2. What holds for an entity over a period, where people say "from next month on" and ask what it
   was back then: a **state** table (a target weight, a daily calorie goal, a budget).
3. Anything else, a thing recognized by itself and corrected in place: a **timeless** table
   (contacts, products, positions, to-dos).

- A measurement is always an event: it says what was measured at that moment, not that it held
  until the next one.
- How to read "the current value" follows from the type, and the table's description says it: an
  event table's latest row by its time, a state table's current period, a timeless table's row.
- A list with a status or stage column is still timeless; what happened when goes to an event
  table of its own.
- An event table has one required time field: `zoned_datetime` when the source usually has a time
  of day (a day alone is written as 00:00 in the Slot's time zone, and the field's note says so),
  `date` when it is kept by day.

**Field types**:

| The column is | Type |
|---|---|
| A number with a unit in the kernel's unit vocabulary (kg, cm, km, min, kcal, g, mg, mL, %, `/min`, ms) | `quantity` with its `unit` |
| A number with another unit (mmHg, mmol/L, IU) | `integer`, or `decimal` with a `scale`; the unit in the field's note, one unit per field |
| A count, level or score | `integer`, with `min` / `max` where bounded |
| An amount of money beside a currency column | the amount `decimal` (`scale: 4`), the currency `text` (ISO 4217), grouped with `together` |
| One of a few values | `enum`, values in lowercase English that never change |
| Yes or no | `boolean` |
| A day / a moment | `date` / `zoned_datetime` |
| A row of another table of the Slot | `ref` |
| Anything else | `text` |

- Field names are short lowercase English with underscores, without a unit or a list of values;
  what people read goes in the label, in each language.
- What can be worked out is not stored, and one fact lives in one table.

## Adding or changing a skill

Change only `skills/<id>/` (and, for a built-in one, its table definition in `src/schemas/`) in a
pull request; the owners of `packages/skills/` review it. The package's tests, run by
`pnpm check`, require that:

- every package passes the format check and lists with a name, summary and category;
- every built-in table definition has a package;
- every table reference compiles with the kernel of this workspace as a new Slot's draft: a
  skill's references together, each alternative design of a table (two files naming one table)
  in its turn, derived tables included.

A change reaches hosts with the next release of this package (see `RELEASING.md`, "Packages on
their own version line"); each host then moves to that version.

## The builder

```ts
import { buildOfficialStatic, officialCatalog } from "@fluxvita/saveslot-skills";

// Every official skill's files at <out>/skills/<id>/…, and the catalog at
// <out>/skills/index.json. Only <out>/skills/ is replaced.
buildOfficialStatic(out);
// The catalog alone, for a host that needs only the skills' names.
buildOfficialStatic(out, { listOnly: true });
// The catalog without writing anything.
const { skills } = officialCatalog();
```

`buildStatic(out, packages)` and `catalogOf(packages)` do the same for packages the caller gives
(`{ id, files }[]`). They check every package first and write nothing when one fails, throwing an
error that names it. Each catalog entry has the skill's `id`, `name`, `summary`, `category`,
`tags`, `description`, `path` (`/skills/<id>/SKILL.md`), `regions`, `recommended_sources` and its
table `references`.

## License

Apache-2.0. See `LICENSE` and `NOTICE`.
