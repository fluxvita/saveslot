// How a slot's schema document is written (05-surfaces «Tool descriptions», `slot_create`): the
// built-in guide `slot-document` of `skills` (04-contract «skills»), read on demand instead of
// being given in `slot_create`'s parameter to every agent before any work. One source: the service
// serves it, and the tools point to it.

import { FIELD_TYPES } from "@fluxvita/saveslot-contract-core";

/** The built-in guide's id among the skills: never hidden, listed first. */
export const SLOT_DOCUMENT_ID = "slot-document";

/** When to read it, as the skills list gives it. */
export const SLOT_DOCUMENT_DESCRIPTION =
  "How to write the schema document slot_create and slot_change take: the slot, its tables and fields. Read it before writing one.";

/** The guide's text (its one file, `SKILL.md`). */
export const SLOT_DOCUMENT_GUIDE: string = [
  "# Writing a slot's schema document",
  "",
  "slot_create takes a whole document for a new slot; slot_change takes the whole document slot_definition gives, changed. Both are written as here.",
  "",
  "## The slot",
  "",
  "- `slot`: ASCII letters, digits, `_`, a letter first.",
  "- `base_version`: `null`, or left out, for a new slot (slot_change keeps the one slot_definition gives).",
  "- `timezone`: an IANA name, the user's local one as your environment gives it (the local time zone, or the current local time you are told); not from the language, and a server's clock (often UTC) is not the user's. Only when you have none, ask the user.",
  "- `description`: one sentence, what the slot records and what it does not: other agents pick where to write by it.",
  "- `tables`: the tables below.",
  "",
  "## A table",
  "",
  '- `name`, `kind: "base"`, `description`, `time`, `fields`.',
  '- `time`: `{type: "event", field}` for happenings (`field` a required date); `{type: "state", granularity: "date"}` for values over time; or `{type: "none"}`.',
  "- `entity_key` (a state table's, beside `time`, not in it): the required fields naming one thing.",
  "",
  "## A field",
  "",
  `- \`name\`, \`type\` (${FIELD_TYPES.map((x) => `\`${x}\``).join(", ")}), \`description\`, \`required: true\` if always given.`,
  "- `quantity` has `unit` (a unit-vocabulary code: km, min, CNY; per minute, as a heart rate, is `/min`); `enum` has `values`; `ref` has `ref: {table, target}` (`row`, or `entity` of a state table).",
  "",
  "## A derived table",
  "",
  '- `kind: "derived"`, `name`, `description`, `rule: {sql, time_dependency}`, `fields` (`name`, `description`).',
  "- `sql`: one SELECT on one base table, its columns `AS <field>`.",
  '- `time_dependency`: `"bucketed"` if grouped by date, else `"none"`.',
  "",
  "## Limits and words",
  "",
  "- At most 100 tables, 200 fields each.",
  "- At most 8 `aliases` on a table or field, the user's words for it: they help matching, never replace names.",
  "- Every agent of this user reads names, descriptions and aliases: no private words in them.",
  "",
].join("\n");
