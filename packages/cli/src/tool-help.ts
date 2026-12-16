// What each command that corresponds to an MCP tool does, written in the fixed lines of the tool's
// description (06-cli §3.5: "the form of `--help` is the same as the fixed lines of the MCP tool
// descriptions", 05-surfaces «Tool descriptions»): what it does; `Use for:` / `Not for:`;
// `Effect:` in the fixed wording; `Precondition:` on `slot create`, `slot change` and `deletion
// apply`; `Returns:`; at most three facts. The words are the tools' descriptions for a credential
// with every tool, the tools named as the commands; the arguments are the tool's (`--args`) for the
// writes, and the command line's for the reads (its usage lines above).

/** The fixed lines for each command that corresponds to a tool, by its words (`record read`). */
export const TOOL_HELP: Readonly<Record<string, readonly string[]>> = {
  "slot list": [
    "Lists this user's slots and their tables.",
    "Use for: first, when you do not know the slots and tables, or where something goes; not again in this conversation unless a schema update notice came. Not for: fields and units → saveslot slot describe; data → saveslot record read, saveslot record sql.",
    "Effect: Read-only.",
    "Returns: each slot's description (what it records and not), time zone and tables.",
  ],
  "slot describe": [
    "Describes some tables.",
    "Use for: before reading or writing by field name and unit, or adding a condition. Not for: data → saveslot record read.",
    "Effect: Read-only.",
    "Returns: each table's kind (base or derived; event, state or no time), fields and units, references, row count and time range.",
  ],
  "slot definition": [
    "Gets one slot's whole schema document.",
    "Use for: changing a slot: change it and hand it to saveslot slot change. Not for: only looking at the structure → saveslot slot describe.",
    "Effect: Read-only.",
    "Returns: the JSON as it is, IDs and `base_version` included, inside one boundary (hand it back without the tags).",
  ],
  "record read": [
    "Reads rows of one table.",
    "Use for: records in a table (on a day, over a period, of a kind); the row to change, before changing it. Not for: totals, joins → saveslot record sql; how a row came to be → saveslot history show; the user's words → saveslot source find.",
    "Effect: Read-only.",
    "Returns: rows with `ver` (pass it back to change the row) and state marks; an awaiting or disputed row carries its item ID (saveslot pending show); until resolved, the value read is current.",
    "A state table's plans after a day: `valid_from` that day, no `valid_to`.",
    "A result is ≤36,000 bytes; then a cursor: on a long table ask for a period first.",
  ],
  "record sql": [
    "Runs one read-only SELECT (a restricted dialect), tables and fields by name.",
    "Use for: joins, aggregates, time windows. Not for: row by row, or the row to change (no `ver` here) → saveslot record read; as recorded back then → saveslot history as-of; the user's words → saveslot source find.",
    "Effect: Read-only.",
    "Returns: rows without `ver`, and a summary of the marks.",
    'No `NOW()`: "today" is `saveslot_today()`, by `at`.',
    "A result is ≤36,000 bytes; then only the first rows: select a period, or aggregate.",
  ],
  "history show": [
    "Shows how one record came to be as it is.",
    "Use for: why a value is what it is, who changed it, what it was; the #n of a write to undo. Not for: the current value → saveslot record read; the user's words by content → saveslot source find.",
    "Effect: Read-only.",
    "Returns: each change (#n, when, who, before and after, evidence) and the tasks that read it.",
    "A result is ≤36,000 bytes; then a cursor: ask for fewer at a time.",
  ],
  "history as-of": [
    "Shows a record as recorded at a past point.",
    "Use for: how it looked back then, or to a read or task. Not for: a past business date → `valid_at` of saveslot record read.",
    "Effect: Read-only.",
    "Returns: the rows as then; their `ver` is historical, not for writing.",
    "A result is ≤36,000 bytes; then a cursor: ask for one day (`valid_at`).",
  ],
  "history changes": [
    "Lists the changes to a table or row over a stretch of record time.",
    'Use for: what changed since a point, or "since I last looked". Not for: all that happened to one row → saveslot history show.',
    "Effect: Read-only.",
    "Returns: each change's #n, writer, values before and after.",
    "A result is ≤36,000 bytes; then a cursor: ask for a shorter stretch.",
  ],
  "source find": [
    "Lists or searches source data: the user's words, tool results, files.",
    "Use for: what the user said, or where a value came from. Not for: what a table holds → saveslot record read.",
    "Effect: Read-only.",
    "Returns: each source's ID, kind, slot, time, writer and opening words.",
    "This is the evidence, not the records.",
    "A result is ≤36,000 bytes; then a cursor: ask for a period or slot first.",
  ],
  "source get": [
    "Reads one source in full.",
    "Use for: a source's whole text. Not for: searching → saveslot source find.",
    "Effect: Read-only.",
    "Returns: its text (a file's name, type, size, excerpt) and the values it supports.",
    "A result is ≤36,000 bytes; a longer value shows its first 2,000 characters.",
  ],
  "pending list": [
    "Lists the items waiting for the user's decision.",
    "Use for: a receipt or read names an item, or the user asks what waits for them. Not for: one item's detail → saveslot pending show.",
    "Effect: Read-only.",
    "Returns: conflicts, writes awaiting confirmation, schema changes; longest waiting first. Open ones only by default; a resolved one is still read by its ID.",
  ],
  "pending show": [
    "Shows one pending item.",
    "Use for: looking at an item before resolving it. Not for: resolving → saveslot pending resolve.",
    "Effect: Read-only.",
    "Returns: current value, proposal or candidates, what would change, how this connection can resolve it, `item_ver`; once resolved, how, when, by whom, in which #n.",
  ],
  "deletion preview": [
    "Previews what deleting some source data would remove; deletes nothing.",
    "Use for: the user wants to forget some of what they said. Not for: a record should stop counting, the words staying → `revoke` of saveslot record write.",
    "Effect: Read-only.",
    "Returns: what would go and be recomputed, the sources left supporting nothing, and the `dc_…` for saveslot deletion apply.",
  ],
  "record write": [
    "Writes records to base tables of one slot.",
    "Use for: the user states a new fact or change, says something was recorded wrong, or names a record that should not exist. Not for: undoing a write → saveslot record undo; another system's records by their key → saveslot record upsert.",
    "Effect: Takes effect at once, except what the receipt says waits for the user to decide; saveslot record undo can take it back.",
    "Returns: saved or pending, each field's result (`applied`, `candidate`, `awaiting`…), the derived values affected.",
    "Intents: `insert`; `update`, it changed or more is known; `correct`, recorded wrong; `revoke`, it should not exist (history kept).",
    "Not all or nothing: an error refuses all, but a part that becomes a candidate or awaits confirmation is held back, the rest applies; act on each field's result, never resend. Overwriting recorded changes waits, listed; revoking another writer's values may need the user in person.",
    "Derived tables are read-only: write their sources. Writing deletes no words (that is saveslot deletion preview, then saveslot deletion apply).",
  ],
  "record undo": [
    "Undoes what one write changed on one row or entity.",
    'Use for: "undo that change", "put it back as it was". Not for: a new correction → saveslot record write.',
    "Effect: Takes effect at once, except what the receipt says waits for the user to decide; saveslot record undo can take it back.",
    "Returns: what was undone, what others changed since and was skipped, items made.",
    "One call per row it changed (listed by its receipt or saveslot history changes). Only what is still in effect is undone; others' later changes stay unless `include_later`. Undoing another writer's values may need the user in person. The write's open items stay.",
  ],
  "record upsert": [
    "Writes records fetched elsewhere into a table with a source key, by that key.",
    "Use for: a batch of records you fetched with another tool or service. Not for: what the user said → saveslot record write.",
    "Effect: Takes effect at once, except what the receipt says waits for the user to decide; saveslot record undo can take it back.",
    "Returns: each record added, updated, unchanged, pending or skipped.",
    "A record there is compared with what was last handed over: unchanged, nothing; changed, updated; changed here too, a candidate. New ones are added; ones the user revoked, skipped.",
  ],
  "pending resolve": [
    "Resolves one pending item as the user decided.",
    "Use for: the user decided on an item they have seen. Not for: changing a value afterwards → saveslot record write.",
    "Effect: Handles a pending item as the user decided; confirming can overwrite recorded values, or put a rename or a dropped table into effect.",
    "Returns: the item, decision and new version, and its writes, each row with its new `ver`.",
    "Only ways the detail lists for this connection: conflicts and awaiting need saveslot.write, schema changes saveslot.schema; others are refused (`insufficient_scope`). One marked the user's own is not for you; `reject` is.",
    "`confirm` applies the proposal; `reject` keeps the current value (the proposal stays in history; a schema draft is dropped). Resolved items stay closed: on a change of mind, write the value.",
  ],
  "slot create": [
    "Creates a new slot from a schema document.",
    "Use for: the user wants to record a kind of thing no slot fits, after saveslot skill read. Not for: a table for an existing slot → saveslot slot change.",
    "Effect: Takes effect at once, with no confirmation step after it.",
    "Precondition: the user has seen the tables, fields and units and agreed, or picked a template themselves where the tables show, or asks for an empty slot.",
    "Returns: the tables as compiled and the schema version (writes carry this `sv`).",
    "Needs a connection over all slots. Describe the slot in one sentence (what it records and not): other agents pick where to write by it. Units are unit-vocabulary codes (km, min, CNY); per minute (heart rate) is `/min`.",
  ],
  "slot change": [
    "Changes an existing slot's schema.",
    "Use for: adding, renaming or dropping a table or field; changing descriptions or aliases. Not for: a new kind of thing → saveslot slot create.",
    "Effect: Some changes take effect at once, with no confirmation step after it (new tables and fields, descriptions, aliases, looser constraints); the rest (a rename, a dropped table) wait for the user to decide; the receipt says which.",
    "Precondition: the user has seen the change and agreed.",
    "Returns: each change, in effect or waiting, and the new schema version.",
    "A never-written table can change its time type, keys and references. Every table of the slot must be in range. A waiting change is a `schema_change` item for saveslot pending resolve.",
  ],
  "deletion apply": [
    "Carries out a deletion previewed by saveslot deletion preview.",
    "Use for: the deletion the user saw in the preview. Not for: a record that should stop counting → `revoke` of saveslot record write.",
    "Effect: Deletes permanently after 24 hours; until then it can be cancelled with saveslot pending resolve.",
    "Precondition: the user has seen the preview and agreed.",
    "Returns: each row's result, and how to cancel within 24 hours.",
    "It removes those words and every value from them, recomputing the rest from what remains. Sources left supporting nothing are listed: to forget them too, list them in the deletion.",
  ],
  "channel list": [
    "Lists the data sources (channels) of the user's account.",
    "Use for: the user asks what sources they have connected. Not for: one source's tables → saveslot channel tables.",
    "Effect: Read-only.",
    "Returns: each channel, whether connected, its last sync and if it failed, where to connect it; no records.",
  ],
  "channel tables": [
    "Lists the tables one data source offers.",
    "Use for: the `target` of a table to add as a linked table. Not for: a linked table's rows → saveslot record read.",
    "Effect: Read-only.",
    "Returns: each table's fields, time field, structure version and `target`, and linked tables on it (marked when the source is newer).",
    "Each has its `link` ready: one saveslot slot change with an entry a table adds a whole source.",
  ],
  "skill read": [
    "Lists saveslot's guides to keeping a kind of record, or reads one.",
    "Use for: the user wants to keep something no slot fits, before saveslot slot create. Not for: their slots → saveslot slot list.",
    "Effect: Read-only.",
    "Returns: each guide's id and when it fits; with id, the guide.",
  ],
};
