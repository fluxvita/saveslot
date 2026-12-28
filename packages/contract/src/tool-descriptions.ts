// The MCP tools' descriptions, in one place for the server's tool list and the CLI's per-command
// `--help` (05-surfaces «Tool descriptions»; 06-cli §3.5: "the form of `--help` is the same as the
// fixed lines of the MCP tool descriptions"). The server and the CLI both reach this package
// (02-architecture §11).
//
// A description is written in fixed lines (05 §9 «Each tool's description»): what it does;
// `Use for:` / `Not for:`; `Effect:` in one of the fixed wordings; `Precondition:` on the tools
// whose effect has no confirmation after it; `Returns:`; at most three facts. A tool is never
// written into the text by hand: each reference to one is a `ToolRef`, written as the tool's name
// on MCP and as its command in `--help` (`Voice`), as the rules are (agent-rules.ts). Where a tool
// and its command take an argument differently (a parameter's name, the command line's option), a
// `VoiceText` gives each its own words; tool-descriptions.test.ts holds where.
//
// A sentence that points to another tool is a `Piece` with `needs`: it appears only when that tool
// is in the credential's tool list (05 §9 "Sentences that appear by scope"). A sentence about what
// this version's kernel refuses is a `Piece` with `later`.

import { RESULT_BUDGET } from "@fluxvita/saveslot-contract-core";
import {
  commandOf,
  compose,
  type Piece,
  shown,
  type Text,
  TOOL_NAMES,
  type ToolName,
  type ToolRef,
  type Voice,
  type VoiceText,
  type Words,
  wordsText,
} from "./agent-rules.ts";

/** A reference to a tool in a description: its name, written as the voice writes it. */
const ref = (tool: ToolName): ToolRef => ({ tool });

/**
 * The budget of a result's text, in UTF-8 bytes (05 §3): bytes bound a host's tokens for every
 * script, where characters do not. The server's result budget, and the number its texts say.
 */
export { RESULT_BUDGET };

/** The budget as the texts write it: `36,000`. */
export const RESULT_BUDGET_TEXT = RESULT_BUDGET.toLocaleString("en-US");

/** The result limit, on the tools whose results can be long (05 §3 «Result budget»). */
const longResult = (then: string): Text => [`A result is ≤${RESULT_BUDGET_TEXT} bytes; ${then}`];

/** The same, on the tools that page past it by cursor: how to ask for less. */
const paged = (advice: string): Text => [`Pages past ${RESULT_BUDGET_TEXT} bytes: ${advice}`];

/**
 * The wordings `Effect:` may take (05-surfaces «Tool descriptions»: "`Effect:` uses only these
 * wordings"), by code: R3 of `instructions` and the tests go by them.
 */
export const EFFECT = {
  read: "Read-only.",
  write: [
    "Takes effect at once unless the receipt says it waits; ",
    ref("record_undo"),
    " can take it back.",
  ],
  decision:
    "Handles a pending item as the user decided; confirming can overwrite recorded values, or put a rename or a dropped table into effect.",
  "no-confirm": "Takes effect at once, with no confirmation step after it.",
  "no-confirm-or-waits":
    "Some changes take effect at once, with no confirmation step after it (new tables and fields, descriptions, aliases, looser constraints); the rest (a rename, a dropped table) wait as an item to confirm; the receipt says which.",
  "for-good": [
    "Deletes permanently after 24 hours; until then it can be cancelled with ",
    ref("pending_resolve"),
    ", unless a row it changes is written to or named as a premise.",
  ],
  "view-save":
    "Saves at once; the slot's data is untouched; earlier revisions are kept (the latest 100), and the user can restore one.",
  "view-delete":
    "Deletes the view and all its revisions at once; cannot be undone; the slot's data is untouched.",
} as const satisfies Readonly<Record<string, Words>>;

export type EffectCode = keyof typeof EFFECT;

/** A `Not for:` entry: the situation, and the tool for it, shown only when that tool is listed. */
export interface NotFor {
  readonly when: Words;
  readonly use: Words;
  readonly needs?: ToolName | readonly ToolName[];
}

/** A tool's description in its fixed lines (05 §9 «Each tool's description»). */
export interface Description {
  /** One sentence: what it does to what. */
  readonly what: Text;
  readonly useFor: Text;
  readonly notFor: readonly NotFor[];
  readonly effect: EffectCode;
  /** Only on the tools whose effect has no confirmation after it, or cannot be taken back. */
  readonly precondition?: Text;
  readonly returns: Text;
  /** At most three facts of meaning. */
  readonly facts?: readonly Text[];
}

/**
 * A description as the credential whose tool list is `tools` is given it, the tools written in
 * `voice`: their names on MCP, their commands in `--help`.
 */
export function composeDescription(
  d: Description,
  tools: ReadonlySet<ToolName>,
  voice: Voice = "names",
): string {
  const notFor = d.notFor
    .filter((n) => n.needs === undefined || shown({ text: "", needs: n.needs }, tools))
    .map((n) => `${wordsText(n.when, voice)} → ${wordsText(n.use, voice)}`);
  const lines = [
    compose(d.what, tools, { voice }),
    `Use for: ${compose(d.useFor, tools, { voice })}.${notFor.length > 0 ? ` Not for: ${notFor.join("; ")}.` : ""}`,
    `Effect: ${wordsText(EFFECT[d.effect], voice)}`,
    ...(d.precondition !== undefined
      ? [`Precondition: ${compose(d.precondition, tools, { voice })}`]
      : []),
    `Returns: ${compose(d.returns, tools, { voice })}`,
    ...(d.facts ?? []).map((f) => compose(f, tools, { voice })).filter((f) => f !== ""),
  ];
  return lines.join("\n");
}

/** The parts of a description's texts, for the checks over every piece. */
export function descriptionPieces(d: Description): readonly Piece[] {
  return [
    ...d.what,
    ...d.useFor,
    ...d.notFor.flatMap((n) => [n.when, n.use]),
    EFFECT[d.effect],
    ...(d.precondition ?? []),
    ...d.returns,
    ...(d.facts ?? []).flat(),
  ];
}

/** A `VoiceText`: the words for the tool's name, and those for its command. */
export const voiced = (names: string, commands: string): VoiceText => ({ names, commands });

/** Each tool's description. */
export const TOOL_DESCRIPTIONS = {
  slot_list: {
    what: ["Lists this user's slots and their tables."],
    useFor: [
      "seeing which slots and tables there are, or where something goes; not again in this conversation unless a schema update notice came",
    ],
    notFor: [
      { when: "fields and units", use: [ref("slot_describe")] },
      {
        when: "data",
        use: [ref("record_read"), ", ", ref("record_sql")],
      },
    ],
    effect: "read",
    returns: [
      "each slot's description (what it records and not), time zone, tables and common values.",
    ],
    facts: [
      [
        "Aliases are what the user calls tables and fields, to match their words; requests use the names.",
      ],
    ],
  },
  slot_describe: {
    what: ["Describes some tables."],
    useFor: ["before reading or writing by field name and unit, or adding a condition"],
    notFor: [{ when: "data", use: [ref("record_read")] }],
    effect: "read",
    returns: [
      "each table's kind (base: writable; derived: computed",
      { text: "; linked: from a provider", needs: "channel_list" },
      ") and time (event, state or none), rows and time range, columns with their rules (`2dp`: 2 decimal places), and table rules.",
    ],
  },
  slot_definition: {
    what: ["Gets one slot's whole schema document."],
    // Listed with saveslot.schema only, as slot_change is (05 §1): the document is for changing a slot.
    useFor: [["changing a slot: change it and hand it to ", ref("slot_change")]],
    notFor: [{ when: "only looking at the structure", use: [ref("slot_describe")] }],
    effect: "read",
    returns: [
      "the JSON as it is, IDs and `base_version` included, inside one boundary (hand it back without the tags).",
    ],
  },
  record_lookup: {
    what: ["Answers a question about this user's records from a few of their words."],
    useFor: [
      "a number, a total or average over a period, the latest few, asked in the user's words; no table name needed",
    ],
    notFor: [
      { when: "the row to change (no `ver` here)", use: [ref("record_read")] },
      { when: "joins, or its statement changed", use: [ref("record_sql")] },
    ],
    effect: "read",
    returns: [
      "the table, fields and conditions matched by names, aliases, option and recent values (not descriptions); the summary, groups, latest rows and statements it ran",
      { text: ["(changed, for ", ref("record_sql"), ")"], needs: "record_sql" },
      ". Several tables tied: none picked, the candidates listed; call again with `about` as one's `slot.table`. None: the closest tables or the slots.",
    ],
  },
  record_read: {
    what: ["Reads rows of one table."],
    useFor: [
      "records in a table (on a day, over a period, of a kind); the row to change, before changing it",
    ],
    notFor: [
      { when: "totals, joins", use: [ref("record_sql")] },
      { when: "how a row came to be", use: [ref("history_show")] },
      { when: "the user's words", use: [ref("source_find")] },
    ],
    effect: "read",
    returns: [
      [
        "rows with `ver` (pass it back to change the row) and state marks; an awaiting or disputed row carries its item ID (",
        ref("pending_show"),
        "); until resolved, the value read is current.",
      ],
    ],
    facts: [
      ["A state table's plans after a day: `valid_from` that day, no `valid_to`."],
      paged("on a long table ask for a period first."),
    ],
  },
  record_sql: {
    what: ["Runs one read-only SELECT (a restricted dialect), tables and fields by name."],
    useFor: ["joins, aggregates, time windows"],
    notFor: [
      { when: "row by row, or the row to change (no `ver` here)", use: [ref("record_read")] },
      { when: "as recorded back then", use: [ref("history_as_of")] },
      { when: "the user's words", use: [ref("source_find")] },
    ],
    effect: "read",
    returns: ["rows without `ver`, and a summary of the marks."],
    facts: [
      ['No `NOW()`: "today" is `saveslot_today()`, by `at`.'],
      longResult("then only the first rows: select a period, or aggregate."),
    ],
  },
  history_show: {
    what: ["Shows how one record came to be as it is."],
    useFor: ["why a value is what it is, who changed it, what it was; the #n of a write to undo"],
    notFor: [
      { when: "the current value", use: [ref("record_read")] },
      { when: "the user's words by content", use: [ref("source_find")] },
    ],
    effect: "read",
    returns: [
      "each change (#n, when, who, before and after, evidence)",
      ", the records it was based on",
      "and the tasks that read it.",
    ],
    facts: [paged("ask for fewer at a time.")],
  },
  history_as_of: {
    what: ["Shows a record as recorded at a past point."],
    useFor: ["how it looked back then, or to a read or task"],
    notFor: [{ when: "a past business date", use: ["`valid_at` of ", ref("record_read")] }],
    effect: "read",
    returns: ["the rows as then; their `ver` is historical, not for writing."],
    facts: [paged("on a state table, ask for one day or moment (`valid_at`).")],
  },
  history_changes: {
    what: ["Lists the changes to a table or row over a stretch of record time."],
    useFor: ['what changed since a point, or "since I last looked"'],
    notFor: [{ when: "all that happened to one row", use: [ref("history_show")] }],
    effect: "read",
    returns: ["each change's #n, writer, values before and after."],
    facts: [paged("ask for a shorter stretch.")],
  },
  source_find: {
    what: ["Lists or searches source data: the user's words, tool results, files."],
    useFor: ["what the user said, or where a value came from"],
    notFor: [{ when: "what a table holds", use: [ref("record_read")] }],
    effect: "read",
    returns: ["each source's ID, kind, slot, time, writer and opening words."],
    facts: [["This is the evidence, not the records."], paged("ask for a period or slot first.")],
  },
  source_get: {
    what: ["Reads one source in full."],
    useFor: ["a source's whole text"],
    notFor: [{ when: "searching", use: [ref("source_find")] }],
    effect: "read",
    returns: ["its text (a file's name, type, size, excerpt) and the values it supports."],
    facts: [longResult("a longer value shows its first 2,000 characters.")],
  },
  pending_list: {
    what: ["Lists the items waiting for the user's decision."],
    useFor: ["a receipt or read names an item, or the user asks what waits for them"],
    notFor: [{ when: "one item's detail", use: [ref("pending_show")] }],
    effect: "read",
    returns: [
      "conflicts, writes awaiting confirmation",
      ", flagged records",
      ", schema changes",
      ", deletions that can still be cancelled",
      "; longest waiting first. Open ones only by default; a resolved one is still read by its ID.",
    ],
  },
  pending_show: {
    what: ["Shows one pending item."],
    useFor: ["looking at an item before resolving it"],
    notFor: [{ when: "resolving", use: [ref("pending_resolve")], needs: "pending_resolve" }],
    effect: "read",
    returns: [
      "current value, proposal or candidates, what would change, how this connection can resolve it, `item_ver`; once resolved, how, when, by whom, in which #n.",
    ],
  },
  deletion_preview: {
    what: ["Previews what deleting some source data would remove; deletes nothing."],
    useFor: ["the user wants to forget some of what they said"],
    notFor: [
      {
        when: "a record should stop counting, the words staying",
        use: ["`revoke` of ", ref("record_write")],
        needs: "record_write",
      },
    ],
    effect: "read",
    returns: [
      "what would go and be recomputed, the sources left supporting nothing",
      { text: [", and the `dc_…` for ", ref("deletion_apply")], needs: "deletion_apply" },
      ".",
    ],
  },
  record_write: {
    what: ["Writes records to base tables of one slot."],
    useFor: [
      "the user states a new fact or change, says something was recorded wrong, or names a record that should not exist",
    ],
    notFor: [
      { when: "undoing a write", use: [ref("record_undo")] },
      { when: "another system's records by their key", use: [ref("record_upsert")] },
    ],
    effect: "write",
    returns: [
      "saved or pending, each field not in effect marked (candidate, awaiting confirmation…), the derived values affected.",
    ],
    facts: [
      [
        "Intents: `insert`; `update`, it changed or more is known; `correct`, recorded wrong",
        { text: "(finding the tasks that read it)", later: "P2" },
        "; `revoke`, it should not exist (history kept).",
      ],
      [
        "Not all or nothing: an error refuses all, but a part that becomes a candidate or awaits confirmation is held back, the rest applies; act on each field's result, never resend. Overwriting recorded changes waits, listed; revoking another writer's values may need the user in person.",
      ],
      [
        "Derived tables are read-only: write their sources. Writing deletes no words",
        {
          text: ["(that is ", ref("deletion_preview"), ", then ", ref("deletion_apply"), ")"],
          needs: ["deletion_preview", "deletion_apply"],
        },
        ".",
      ],
    ],
  },
  record_undo: {
    what: ["Undoes what one write changed on one row or entity."],
    useFor: ['"undo that change", "put it back as it was"'],
    notFor: [{ when: "a new correction", use: [ref("record_write")] }],
    effect: "write",
    returns: ["what was undone, what others changed since and was skipped, items made."],
    facts: [
      [
        "One call per row it changed (listed by its receipt",
        { text: ["or ", ref("history_changes")], needs: "history_changes" },
        "). Only what is still in effect is undone; others' later changes stay unless `include_later`. Undoing another writer's values may need the user in person. The write's open items stay.",
      ],
    ],
  },
  record_upsert: {
    what: ["Writes records fetched elsewhere into a table with a source key, by that key."],
    useFor: ["a batch of records you fetched with another tool or service"],
    notFor: [{ when: "what the user said", use: [ref("record_write")] }],
    effect: "write",
    returns: ["each record added, updated, unchanged, pending or skipped."],
    facts: [
      [
        "A record there is compared with what was last handed over: unchanged, nothing; changed, updated; changed here too, a candidate. New ones are added; ones the user revoked, skipped.",
      ],
    ],
  },
  pending_resolve: {
    what: ["Resolves one pending item as the user decided."],
    useFor: ["the user decided on an item or asked for its change"],
    notFor: [
      {
        when: "changing a value afterwards",
        use: [ref("record_write")],
        needs: "record_write",
      },
    ],
    effect: "decision",
    returns: ["the item, decision and new version, and its writes, each row with its new `ver`."],
    facts: [
      [
        "Only ways the detail lists: conflicts, awaiting and flagged need saveslot.write",
        [
          ", schema changes saveslot.schema",
          // The command `pending resolve` cancels no deletion (06-cli «Pending items»).
          voiced(", deletions saveslot.delete", ""),
        ],
        "; others are refused (`insufficient_scope`). One marked the user's own is not for you; `reject` is.",
      ],
      [
        "`confirm` applies the proposal; `reject` keeps the current value (the proposal stays in history; a schema draft is dropped). Resolved items stay closed: on a change of mind, write the value.",
        [
          voiced(
            "`cancel` restores what a deletion removed.",
            "A deletion is cancelled with saveslot deletion cancel instead; that restores what it removed.",
          ),
        ],
      ],
    ],
  },
  slot_create: {
    what: ["Creates a new slot from a schema document."],
    useFor: [
      "the user wants to record a kind of thing no slot fits",
      { text: [", after ", ref("skill_read")], needs: "skill_read" },
    ],
    notFor: [{ when: "a table for an existing slot", use: [ref("slot_change")] }],
    effect: "no-confirm",
    precondition: [
      "the user asked for this slot or such records, not a mention, question or supposition; unsure: ask.",
    ],
    returns: [
      "the tables as compiled and the schema version",
      { text: "(writes carry this `sv`)", needs: "record_write" },
      ".",
    ],
    facts: [
      [
        'Needs a connection over all slots. Describe the slot in one sentence (what it records and not): other agents pick where to write by it. Units are unit-vocabulary codes (km, min, CNY); per minute (heart rate) is `/min`. `aliases` goes on tables and fields only, never the slot: one list of strings for every language, as `["runs", "跑步"]`.',
      ],
    ],
  },
  slot_change: {
    what: ["Changes an existing slot's schema."],
    useFor: ["adding, renaming or dropping a table or field; changing descriptions or aliases"],
    notFor: [{ when: "a new kind of thing", use: [ref("slot_create")] }],
    effect: "no-confirm-or-waits",
    precondition: [
      "the user asked for it or to record what fits no table",
      // A draft that only adds linked tables holds no data and loses none if dropped (05 §4.3
      // «Exception»): submitted, then told.
      { text: ", or it only adds linked tables (just tell them after)", needs: "channel_tables" },
      "; your own or dropping a table with records (ask once; that covers its item): once they agree.",
    ],
    // Whether each change is in effect or waits is the Effect line's "the receipt says which".
    returns: [
      "each change's category and effect, the new schema version, unconfirmed drafts superseded.",
    ],
    facts: [
      [
        [
          "A never-written table may change time type, keys, references. Needs every table of the slot in range. Any change of a written table but wording or an added optional field ends deleting its records by source: tell the user first. Waiting changes are `schema_change` items for ",
          ref("pending_resolve"),
          ".",
        ],
      ],
    ],
  },
  deletion_apply: {
    what: [["Carries out a deletion previewed by ", ref("deletion_preview"), "."]],
    useFor: ["the deletion the user saw in the preview"],
    notFor: [
      {
        when: "a record that should stop counting",
        use: ["`revoke` of ", ref("record_write")],
        needs: "record_write",
      },
    ],
    effect: "for-good",
    precondition: ["the user has seen the preview and agreed."],
    returns: ["each row's result, and how to cancel within 24 hours."],
    facts: [
      [
        "It removes those words and every value from them, recomputing the rest from what remains. Sources left supporting nothing are listed: to forget them too, list them in the deletion.",
      ],
    ],
  },
  channel_list: {
    what: ["Lists this account's data sources."],
    useFor: ["finding sources to connect or seeing which are"],
    notFor: [{ when: "one source's tables", use: [ref("channel_tables")] }],
    effect: "read",
    returns: ["status, last sync, failures, `connect_at` to connect one. Reads no records."],
    facts: [
      [
        {
          // The case of slot_change's Precondition that needs no asking (05 §4.3 «Exception»), said
          // where an agent decides whether to ask: it may do so before it reads slot_change.
          text: [
            ref("slot_change"),
            " only adding linked tables: don't ask, just tell the user after.",
          ],
          needs: "slot_change",
        },
      ],
    ],
  },
  channel_tables: {
    what: ["Lists one data source's tables."],
    useFor: ["the `target` of a table to add as a linked table"],
    notFor: [{ when: "a linked table's rows", use: [ref("record_read")] }],
    effect: "read",
    returns: [
      "each table's fields, time field, structure version and `target`, and linked tables on it (marked when the source is newer).",
    ],
    facts: [
      [
        {
          text: [
            "To add tables, give ",
            ref("slot_change"),
            ' entries with `kind: "linked"` and the `link` here; if only these, don\'t ask, just tell the user after.',
          ],
          needs: "slot_change",
        },
      ],
    ],
  },
  skill_read: {
    what: ["Lists SaveSlot's guides to keeping a kind of record, or reads one."],
    useFor: [["the user wants to keep something no slot fits, before ", ref("slot_create")]],
    notFor: [{ when: "their slots", use: [ref("slot_list")] }],
    effect: "read",
    returns: ["each guide's id and when it fits; with id, the guide."],
  },
  artifact_blocks: {
    what: ["Lists the blocks for an Artifact, with writing guidance."],
    useFor: ["writing or changing a Spec"],
    notFor: [],
    effect: "read",
    returns: [
      [
        "shapes; with ",
        voiced("`block_type`", "a block type"),
        ", its JSON Schema and an example.",
      ],
    ],
  },
  artifact_list: {
    what: ["Lists boards and reports made for the user (Artifacts: always-current views)."],
    useFor: ["which boards exist; opening or changing one"],
    notFor: [],
    effect: "read",
    returns: ["ID, title, slot, revision, when and by whom last changed, health, link."],
  },
  artifact_get: {
    what: ["Reads an Artifact's Spec and revisions."],
    useFor: [
      ["its Spec and token to change it; what broke", voiced("", " (saveslot artifact health)")],
    ],
    notFor: [],
    effect: "read",
    returns: [
      "summary, revisions, the Spec's JSON",
      { text: ["(edit, pass to ", ref("artifact_update"), ")"], needs: "artifact_update" },
      [
        voiced(
          "; `evaluate`: an evaluation; `check`: broken parts by `path`.",
          "; --eval: an evaluation.",
        ),
      ],
    ],
  },
  artifact_create: {
    what: ["Creates an Artifact, test-running each query first."],
    useFor: ["a board or report that updates with the data"],
    notFor: [{ when: "a one-off chart", use: "just answer" }],
    effect: "view-save",
    returns: [
      "revision, token, link, warnings; or each error's `path` and code. `{{query.column}}` shows its unit.",
    ],
  },
  artifact_update: {
    what: ["Changes an Artifact: whole Spec or JSON Patch."],
    useFor: ["changing a board"],
    notFor: [{ when: "another one", use: [ref("artifact_create")] }],
    effect: "view-save",
    returns: ["revision, token, link, warnings."],
    facts: [["Restoring is the user's (viewer, `saveslot artifact restore`)."]],
  },
  artifact_delete: {
    what: ["Deletes an Artifact and all its revisions."],
    useFor: ["deleting a board"],
    notFor: [],
    effect: "view-delete",
    precondition: ["the user has seen its name and agreed, or asked to delete it."],
    returns: ["what went, how many revisions."],
    facts: [
      [
        {
          text: [
            "To redo: ",
            ref("artifact_get"),
            voiced(" its Spec first, then ", " --json first, then "),
            ref("artifact_create"),
            ".",
          ],
          needs: ["artifact_get", "artifact_create"],
        },
      ],
    ],
  },
} as const satisfies Readonly<Record<ToolName, Description>>;

/**
 * The fixed lines of each command that has a tool, by its words (`record read`), as `--help` gives
 * them (06-cli §3.5): the tool's description for a credential with every tool, the tools written as
 * their commands.
 */
export function commandHelp(): Readonly<Record<string, readonly string[]>> {
  const all = new Set<ToolName>(TOOL_NAMES);
  return Object.fromEntries(
    TOOL_NAMES.map((t) => [
      commandOf(t).slice("saveslot ".length),
      composeDescription(TOOL_DESCRIPTIONS[t], all, "commands").split("\n"),
    ]),
  );
}
