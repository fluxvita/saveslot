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
  "slot_create takes a whole document for a new slot. slot_change takes the document slot_definition gives, changed: the slot level whole (a description left out is removed), and in `tables` only the tables to add or change, each whole with its IDs (a rename is known by its ID): what a listed table leaves out is removed, but a field left out is refused (list it in `drop_fields`); tables not listed stay as they are, so adding a table takes only the new one. Both are written as here.",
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
  "## When you need them",
  "",
  '- `external_key` (not on a state table): the record\'s ID in its source system, 1–4 `text`, `enum` or `integer` fields; two, as `["origin", "external_id"]`, when records come from several systems. Importing again then updates instead of adding.',
  '- `granularity: "instant"` in a state table\'s `time`: values that change within a day.',
  '- `min` / `max` on an `integer`, `decimal` or `quantity` field: the range of its values. `scale` (decimal places, 0–12) with `rounding` (`"half_up"` or `"half_even"`) on `quantity` and `decimal`.',
  '- `duplicate_keys` (not on a state table): groups of fields, as `[["date", "food"]]`; a new record matching one opens a pending item; it is never refused.',
  '- `together` on a table: groups of fields only meaningful together, as `[["start", "end"]]`, one unit when writes conflict; not the `external_key` fields.',
  "- A linked table (a channel's table in this slot): `kind: \"linked\"`, and the `link` channel_tables gives for the table, copied; slot_change's `document` parameter says the rest.",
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
  '- At most 8 `aliases` on a table or field (a slot has none), the user\'s words for it, one list for every language: `["runs", "跑步"]`. They help matching, never replace names.',
  '- `label` on a table or field: its name for people, by language, `{"zh-CN": "跑步记录", "en": "Runs"}`, at most 4 languages of 40 characters (code points, after NFC); a linked table takes one on the table only. Not a name, and it helps no matching: put the user\'s word in `aliases` too. Hand it back as it is when you change the table: left out, it is removed.',
  "- Every agent of this user reads names, descriptions, aliases and labels: no private words in them.",
  "",
].join("\n");
