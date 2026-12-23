# @fluxvita/saveslot-skills

## 0.3.0

### Minor Changes

- e651346: The official skills write display names. Every table reference, and each of its fields, carries a display name (`label`) in Chinese and English, and so do the built-in tables `tablesOf` gives; a host's skill page lists a skill's tables by them. Where a skill guides writing or changing tables, it says what a display name is and is not (a name for people; requests use `name`, and a word the person uses goes in `aliases`), its limits, that changing a table hands `label` back as `slot_definition` gave it, and how to fix a `label_invalid` refusal, as the built-in guide `slot-document` does. saveslot 0.5 refuses `label`, so this starts the 0.3 line, which goes with saveslot 0.6.

### Patch Changes

- 64923e3: The Health Log skill (`fitness-log`) makes one Artifact page for a goal once the goal has at least two values to compare, from a connected source's history or from what the person said: a trend for one goal or an overview of several, made without asking and given by the link its result returns. With a single value it records it and says the page comes with the next one. It first looks for the Slot's existing pages with `artifact_list` and changes one that covers the goal rather than make another.
- 36bb91e: The `fitness-log` skill adds only the tables the person's goals need from a connected source, not every table the source offers, and adds more later when a new goal needs them or the person asks.

## 0.2.2

### Patch Changes

- d15ed22: The fitness-log skill no longer tells the agent to build a linked table's link from a bare target with `channels` as the provider: `channel_tables` now returns each table's `link` ready made, and the skill says to use it.

## 0.2.1

### Patch Changes

- dcb351f: The README says the CLI reads the skills from the service: `saveslot skill install <host> --skill <id>` installs one of them into the host's skill directory.
- a8ebd49: The official skills no longer ask the agent for a record's or a Slot's `open` link, which the receipts of saveslot 0.5 in server mode do not carry. An agent gives a link only when a tool result includes one, such as a source's connection address or an Artifact's link, never builds a SaveSlot address itself, and otherwise names the Slot and table where the result is.
- f703658: **Upgrade 15 official Skills with audited schemas, derived tables, and concise Agent guides.** All 15 non-health/non-baby official Skills (`bills-subscriptions`, `resale-profit`, `project-keeper`, `solo-business-crm`, `job-search`, `school-family`, `shop-orders`, `handmade-shop`, `content-studio`, `creator-partnerships`, `founder-relationship-crm`, `research-hub`, `competitor-tracker`, `industry-tracker`, and `hiring-tracker`) now ship with tightened enum and foreign-key constraints, 27 read-only derived summary tables, domain edge-case guardrails, concise `SKILL.md` conversation rules (87–101 lines), and on-demand `references/artifact-blueprint.md` dashboard blueprints.

## 0.2.0

### Minor Changes

- 2f25752: **The skills name the MCP tools of saveslot 0.5.** saveslot 0.5 renames its MCP tools (`group_action`, one job each), and the skills now name those tools only: `fitness-log` lists a person's connected sources with `channel_list`, a source's tables with `channel_tables`, and adds them in a `slot_create` or `slot_change` draft, where it named `saveslot_channels` and `saveslot_schema_draft`. Skills 0.1.x go with saveslot 0.4, and 0.2 and later with saveslot 0.5 and later (README, "Which saveslot version"): a host that upgrades its server to 0.5 upgrades this package with it. A test holds every tool name a skill gives to the current tool list.

### Patch Changes

- d39b6be: Recommend relevant data sources in the first Health Log setup reply. Give each source's connection address when available, otherwise point to the data sources page of the user's SaveSlot console.
  
  Show the template as Health Log in English and describe its coverage of meals, sleep, activity, weight and vital signs. Its published ID and links stay the same.

## 0.1.2

### Patch Changes

- d12f7ef: Use "skill" / 「技能」 instead of "template" / 「模板」 in all 17 official skills' `console.json` opener prompts (`en` and `zh-CN`), matching the official skill terminology shown in the console.

## 0.1.1

### Patch Changes

- 45c94b9: The fitness log skill now has the agent look at the sources the person connected with `saveslot_channels` and add their tables to the Slot as linked tables, instead of saying it has no tool for that and sending the person to subscribe the Slot themselves. Sources the person has not connected are given with the address where they connect them (`connect_at`).
  
  Until `saveslot_channels` gives each table's `link` in its output, the skill tells the agent how to write it (`provider` is always `channels`, `target` as listed); this wording is temporary and goes once the tool gives the `link`. After adding linked tables, the agent reads them before telling the person which sources it can read, instead of saying they are all in.

## 0.1.0

### Minor Changes

- d2cb872: The official skills are published as a package of their own, `@fluxvita/saveslot-skills`, so that every host (a hosted console, Agent plugins, later the CLI) reads one copy of them. Each is an Agent Skill package under `skills/<id>/` that tells an agent how to set up and keep one kind of record: `SKILL.md`, the table references under `references/table-schemas/`, the recommended data sources and the display text in English and Chinese (`console.json`). `console.json` may name the regions a skill is offered in (`regions`, of `global` and `cn`; all of them when absent); the two skills for recording children name `global` alone. These are not the `saveslot` skill, which the CLI generates from saveslot's own rules and routing, and none may be named `saveslot`; a skill's `description` is written for a model and is at most 300 characters.
  
  The package also holds the Skill package format and its checks (`checkSkillPackage`), the built-in table definitions (`BUILTIN_TEMPLATES`, also as `@fluxvita/saveslot-skills/schemas`), the catalog entry types and the types a host's own build on (`@fluxvita/saveslot-skills/catalog`, which needs no Node API), and a builder that checks every package and writes the catalog (`skills/index.json`) and the Skill files into a folder the caller names (`buildStatic`, `buildOfficialStatic`; `catalogOf` and `officialCatalog` give the catalog without writing).
