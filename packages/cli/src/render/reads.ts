// The text of reads (docs/zh-CN/spec/06-cli.md §4.7, §6.1): `query` rows with their marks, and
// `history` as a timeline or as of a point. Written after the MCP renderer's text (05-surfaces §4,
// §6), with the next steps as CLI commands. Every string of a stored value goes inside the
// boundary; what stands outside is the renderer's wording and what passes a shape check.

import {
  type AffectedReason,
  type AsOfResult,
  type ChangesResult,
  DECISIONS,
  type FieldResultCode,
  type FlaggedReason,
  type LookupResult,
  type PremiseReason,
  type QueryResult,
  SOURCE_LEVELS,
  type SqlResult,
  type TimelineResult,
  type TimelineResultCode,
  VERSION_INTENTS,
} from "@fluxvita/saveslot-client";
import { warningsAndNotices } from "./results.ts";
import {
  bizTime,
  code,
  either,
  handle,
  inZone,
  join,
  type Line,
  name,
  num,
  type Part,
  t,
  taggedOnly,
  time,
  untrusted,
  cells as valueCells,
} from "./text.ts";
import {
  actorOf,
  arr,
  count,
  fieldOf,
  fieldValue,
  idOf,
  int,
  isObj,
  namedValues,
  obj,
  op,
  periodOf,
  type R,
  rowCount,
  str,
  tableOf,
  targetOf,
} from "./values.ts";

/**
 * A state row's stretch: an end left out, as one a deletion removed is (04-contract `history`
 * `as_of`: the key absent, the row marked `partially_deleted`), written "(deleted)", not read as
 * open; with both ends there, as any period.
 */
function rowPeriodOf(row: R): Part[] {
  const hasFrom = Object.hasOwn(row, "valid_from");
  const hasTo = Object.hasOwn(row, "valid_to");
  if (hasFrom && hasTo) return periodOf(row);
  const from = hasFrom ? untrusted(String(row["valid_from"])) : t`(deleted)`;
  if (hasTo && row["valid_to"] === null) return t`from ${from}`;
  const last = row["valid_to_inclusive"];
  if (!hasTo) return t`${from} until (deleted)`;
  return last !== undefined
    ? t`${from} to ${untrusted(String(last))} (inclusive)`
    : t`${from} until ${untrusted(String(row["valid_to"]))}`;
}

const said = (m: ReadonlyMap<string, () => Part[]>, x: unknown): Part[] | undefined =>
  typeof x === "string" ? m.get(x)?.() : undefined;
/**
 * A table of texts by the contract's codes: written as an object `satisfies Record<Code, …>`, so a
 * code the contract adds or drops fails to compile here (no hand-kept list falls behind).
 */
const textsBy = <K extends string>(o: Record<K, () => Part[]>): ReadonlyMap<string, () => Part[]> =>
  new Map(Object.entries(o) as [string, () => Part[]][]);

/** How many of a task's other reads `history as-of` names, as MCP does; the rest are counted. */
const OTHER_READS_NAMED = 3;

/** Why a row is flagged (04-contract-types §3 `FlaggedReason`), as MCP says it. */
const FLAGGED = textsBy<FlaggedReason>({
  duplicate_keys: () => t`the same duplicate keys as another record`,
});

/** The stretches of the row a mark covers (04-contract-types §3 `spans`): none when all of it. */
const spansOf = (x: R): Part[] => {
  const spans = arr(x["spans"]);
  return spans.length > 0 ? t`, ${join(spans.map(periodOf), t`, `)}` : [];
};

const AFFECTED = textsBy<AffectedReason>({
  correct: () => t`! a value read was corrected since`,
  revoke: () => t`! a record in a value read was revoked since`,
  retroactive: () => t`! the value at the business time read was changed afterwards`,
  plan_changed: () => t`! the future arrangement read has changed`,
});
const PREMISE_VERB = textsBy<PremiseReason>({
  correct: () => t`corrected`,
  update: () => t`changed`,
  revoke: () => t`revoked`,
  retroactive: () => t`changed retroactively`,
  plan_changed: () => t`changed for what comes after`,
  deleted: () => t`deleted`,
  schema_switched: () => t`dropped by a schema change`,
});

/**
 * A row's marks (05 §4.2), on its line, in MCP's words; premises changed, each on a line of its
 * own.
 */
function marksOf(m: unknown): { inline: Part[][]; below: Line[] } {
  const k = obj(m);
  const inline: Part[][] = [];
  for (const d of arr(k["disputed"])) {
    const x = obj(d);
    inline.push(
      t`! disputed (${idOf(x["item"])}: ${join(arr(x["fields"]).map(fieldOf), t`, `)}${spansOf(x)})`,
    );
  }
  for (const a of arr(k["awaiting"])) {
    const x = obj(a);
    const what =
      x["proposed"] === null
        ? t`proposed: revoke`
        : isObj(x["proposed_revert"])
          ? t`proposed: undo ${op(x["proposed_revert"]["undo"])}`
          : t`proposed: ${namedValues(x["proposed"])}`;
    // Which fields, and over which stretches, as MCP says them.
    const fields = arr(x["fields"]);
    const of =
      fields.length > 0 ? t`: ${join(fields.map(fieldOf), t`, `)}${spansOf(x)}` : spansOf(x);
    inline.push(t`! a change awaiting confirmation (${idOf(x["item"])}${of}): ${what}`);
  }
  for (const f of arr(k["flagged"])) {
    const x = obj(f);
    const related = isObj(x["related"]) ? t`: may duplicate ${targetOf(x["related"])}` : [];
    const why =
      x["reason"] !== undefined
        ? t`: ${said(FLAGGED, x["reason"]) ?? [untrusted(String(x["reason"]))]}`
        : [];
    inline.push(t`! flagged (${idOf(x["item"])}${why})${related}`);
  }
  if (k["corrected"] === true) inline.push(t`corrected`);
  if (isObj(k["revoked"])) inline.push(t`revoked (${op(k["revoked"]["seq"])})`);
  if (isObj(k["possibly_affected"])) {
    const reason = k["possibly_affected"]["reason"];
    inline.push(said(AFFECTED, reason) ?? t`! possibly affected (${untrusted(String(reason))})`);
  }
  if (k["partially_deleted"] === true) inline.push(t`partly deleted`);
  if (isObj(k["pending_deletion"])) {
    inline.push(t`a deletion in its grace period (${idOf(k["pending_deletion"]["item"])})`);
  }
  for (const r of arr(k["dangling_ref"])) {
    const x = obj(r);
    inline.push(
      t`! ${fieldOf(x["field"])} points to a record that was ${x["state"] === "deleted" ? t`deleted` : t`revoked`}`,
    );
  }
  if (k["computed_at_read"] === true) inline.push(t`computed when read, no ver`);
  if (k["linked"] === true) inline.push(t`fetched from its provider, no ver`);
  const below: Line[] = [];
  for (const p of arr(k["premise_changed"])) {
    const x = obj(p);
    const covers = arr(x["fields"]);
    const coverage =
      covers.length > 0
        ? t`covers this row's ${join(covers.map(fieldOf), t`, `)}`
        : t`covers the whole row`;
    // Its target's table (or slot) not seen: only what is of this row, as a whole sentence.
    if (x["hidden"] === true) {
      below.push(
        t`  ! premise changed: a record this row rests on, in a table you cannot see, changed in ${op(x["since"])}; ${coverage}`,
      );
      continue;
    }
    const fields = arr(x["premise_fields"]);
    const what = fields.length > 0 ? t`the ${join(fields.map(fieldOf), t`, `)} of ` : [];
    const verb = said(PREMISE_VERB, x["reason"]) ?? [untrusted(String(x["reason"]))];
    below.push(
      t`  ! premise changed: ${what}${targetOf(x["premise"])} (seen ${idOf(x["seen"])}) was ${verb} in ${op(x["since"])}; ${coverage}`,
    );
  }
  const total = int(k["premise_changed_total"]);
  if (total !== undefined) below.push(t`  ${num(total)} premises changed in all`);
  return { inline, below };
}

/**
 * Input marks (05 §4.2): the counts, and the open items among them; `among` names what they are
 * among (a derived row's inputs, the rows a statement read).
 */
export function inputMarksOf(x: unknown, among: () => Part[] = () => t`its inputs`): Part[] {
  if (!isObj(x)) return [];
  const counts: Part[][] = [];
  for (const [k, label] of [
    ["flagged", () => t`flagged`],
    ["disputed", () => t`disputed`],
    ["awaiting", () => t`awaiting confirmation`],
    ["premise_changed", () => t`with a changed premise`],
    // `sql`'s marks_summary only (04-contract-types `SqlResult`).
    ["possibly_affected", () => t`possibly affected since this connection read them`],
  ] as const) {
    const n = int(x[k]);
    if (n !== undefined && n > 0) counts.push(t`${num(n)} ${label()}`);
  }
  const items = arr(x["items"]);
  const listed =
    items.length > 0
      ? t` (${join(
          items.map((i) => [idOf(i)]),
          t`, `,
        )})`
      : [];
  return counts.length > 0 ? t`! among ${among()}: ${join(counts, t`, `)}${listed}` : [];
}

/**
 * The fields of a read's rows, in the order they first come: every row's values are written under
 * these, so a row that does not give one of them (a value a deletion left out, 04-contract
 * `partially_deleted`) does not move its other values under another field's name.
 */
function fieldsOf(rows: readonly unknown[]): string[] {
  const fields = new Set<string>();
  for (const r of rows) for (const f of Object.keys(obj(obj(r)["values"]))) fields.add(f);
  return [...fields];
}

/**
 * A read row's values under the read's `fields`. Tagged: each as JSON, the values next to each
 * other in one boundary, a field the row does not give written `(deleted)` outside any boundary.
 * Otherwise: `field value` for each, `field (deleted)` for one not given. None for a read whose
 * rows give no field.
 */
function valuesOf(values: unknown, fields: readonly string[]): Part[] {
  if (fields.length === 0) return [];
  const given = obj(values);
  const tagged: Part[][] = [];
  const named: Part[][] = [];
  let run: unknown[] = [];
  const close = () => {
    if (run.length > 0) tagged.push([valueCells(run, [])]);
    run = [];
  };
  for (const f of fields) {
    if (Object.hasOwn(given, f)) {
      run.push(given[f]);
      named.push(namedValues({ [f]: given[f] }));
    } else {
      close();
      tagged.push(t`(deleted)`);
      named.push(t`${fieldOf(f)} (deleted)`);
    }
  }
  close();
  return [either(join(tagged, t` | `), join(named, t`, `))];
}

/**
 * One row of a read: its ID and ver, its period, its values, its marks. Tagged, the values share
 * one boundary, written as JSON (06 §6.4, as 05-surfaces «Per-row boundary»), but for a field the
 * row does not give (valuesOf); the marks after it, an untrusted fragment in one in a boundary of
 * its own.
 */
function rowLine(row: R, fields: readonly string[], historical: boolean, first: boolean): Line[] {
  const m = marksOf(row["marks"]);
  const head: Part[] = [];
  const ref = row["row"] ?? row["entity"] ?? undefined;
  if (first && ref !== undefined) head.push(idOf(ref));
  if (first && row["ver"] !== undefined) {
    head.push(...t` ver=${idOf(row["ver"])}`);
    if (historical) head.push(...t` (a historical version, not for writing)`);
  }
  // A state table's entity by its key, on the entity's first stretch, as on MCP.
  if (first && isObj(row["entity_key"])) head.push(...t` ${namedValues(row["entity_key"])}`);
  if (row["key"] !== undefined) head.push(...t` ${namedValues(row["key"])}`);
  const cells: Part[][] = [];
  // A state row has a stretch, even with an end left out.
  if (Object.hasOwn(row, "entity") && !Object.hasOwn(row, "key")) cells.push(rowPeriodOf(row));
  const values = valuesOf(row["values"], fields);
  if (values.length > 0) cells.push(values);
  const tail = [...m.inline, inputMarksOf(row["input_marks"])].filter((x) => x.length > 0);
  const line = join([head.length > 0 ? head : t` `, ...cells, ...tail], t` | `);
  return [line, ...m.below, ...detailOf(row["detail"])];
}

const LEVELS: ReadonlySet<string> = new Set<string>(SOURCE_LEVELS);
/** A field's literal result (04-contract-types §4.1 `RowDetail`). */
const LITERAL = textsBy<"hit" | "miss" | "na">({
  hit: () => t`literal hit`,
  miss: () => t`literal miss`,
  na: () => t`literal not applicable`,
});

/**
 * `--detail detailed` (06 §4.7, as 05 §4.1 words it): below the row, its last change and when; each
 * field's literal result and source level, a ref field's summary of the record it names; each
 * premise in effect, changed or not. One on a table you cannot see: only what is of this row.
 */
function detailOf(d: unknown): Line[] {
  if (!isObj(d)) return [];
  const out: Line[] = [
    t`  last changed in ${op(d["seq"])}, recorded ${time(String(d["recorded_at"] ?? ""))}`,
  ];
  for (const [field, v] of Object.entries(obj(d["fields"]))) {
    const x = obj(v);
    const level = x["level"] !== undefined ? t`, ${code(String(x["level"]), LEVELS)}` : [];
    const literal = said(LITERAL, x["literal"]) ?? [untrusted(String(x["literal"]))];
    const ref = isObj(x["ref"]) ? t` · names ${namedValues(x["ref"]["values"])}` : [];
    out.push(t`  ${fieldOf(field)}: ${literal}${level}${ref}`);
  }
  for (const p of arr(d["premises"])) {
    const x = obj(p);
    const covers = arr(x["fields"]);
    const coverage =
      covers.length > 0
        ? t`covers this row's ${join(covers.map(fieldOf), t`, `)}`
        : t`covers the whole row`;
    const state =
      x["state"] === "changed"
        ? t`changed: ${said(PREMISE_VERB, x["reason"]) ?? [untrusted(String(x["reason"]))]}${x["since"] !== undefined ? t` in ${op(x["since"])}` : []}`
        : t`unchanged`;
    if (x["hidden"] === true) {
      out.push(t`  premise: a record in a table you cannot see · ${coverage} · ${state}`);
      continue;
    }
    const fields = arr(x["premise_fields"]);
    const what = fields.length > 0 ? t`the ${join(fields.map(fieldOf), t`, `)} of ` : [];
    const declared = obj(x["declared"]);
    out.push(
      t`  premise: ${what}${targetOf(x["premise"])} (seen ${idOf(x["seen"])}) · ${coverage} · declared in ${op(declared["seq"])} by ${actorOf(declared["actor"])} · ${state}`,
    );
  }
  return out;
}

/**
 * The names of a read's columns, after a row's head (its ID and ver, a derived row's group key):
 * its period on a state table, then the fields of its rows in the order they first come. Only the
 * tagged output has it, where a row's values are written without their fields; none with no rows.
 */
function columnsOf(rows: readonly unknown[]): Line[] {
  if (rows.length === 0) return [];
  const first = obj(rows[0]);
  const names: Part[][] = [];
  if (Object.hasOwn(first, "entity") && !Object.hasOwn(first, "key")) names.push(t`period`);
  for (const f of fieldsOf(rows)) names.push(fieldOf(f));
  return names.length > 0
    ? [taggedOnly(t`columns after ${headOf(first)}: ${join(names, t` | `)}`)]
    : [];
}

/**
 * What a row's line starts with, as its rows give it: a derived or linked row has no ver; a state
 * table with an entity key has it after `ver`, on the line of an entity's first stretch.
 */
function headOf(row: R): Part[] {
  if (row["key"] !== undefined) return t`the row's group key`;
  if (row["ver"] !== undefined && isObj(row["entity_key"]))
    return t`the row's ID, ver and entity key`;
  if (row["ver"] !== undefined) return t`the row's ID and ver`;
  return t`the row's ID`;
}

/** The rows of a read: an entity's segments together, its ID and ver on the first only. */
function rowsOf(rows: readonly unknown[], historical = false): Line[] {
  const out: Line[] = [];
  const fields = fieldsOf(rows);
  let last: unknown;
  for (const r of rows) {
    const row = obj(r);
    const entity = row["entity"];
    const first = entity === undefined || entity !== last;
    last = entity;
    out.push(...rowLine(row, fields, historical, first));
  }
  return out;
}

/** How much of a page was shown, and the next page as a CLI option. */
export function pageOf(r: R, shown: number, unit: () => Part[]): Line[] {
  const next = str(r["next_cursor"]);
  const total = int(r["total"]);
  const out: Line[] = [];
  if (total !== undefined && shown < total)
    out.push(t`${num(shown)} of ${num(total)} ${unit()} shown`);
  if (next !== undefined) out.push(t`next page: the same command with --cursor ${handle(next)}`);
  return out;
}

/** `saveslot record read` (06 §4.7): the table, its rows with their marks, the page. */
export function queryResult(r: QueryResult): Line[] {
  const rows = r.rows;
  return [
    t`${tableOf(r.table)} · ${name(r.slot)} schema v${count(r.sv)} · ${rowCount(rows.length)}`,
    ...columnsOf(rows),
    ...rowsOf(rows),
    // Rows in a stretch an executed deletion erased are not listed, as MCP says.
    ...(r.partially_deleted === true
      ? [t`rows that lie at this moment in a stretch a deletion erased are left out`]
      : []),
    ...(r.linked !== undefined ? linkedOf(r.linked, "query") : []),
    ...pageOf(r as unknown as R, rows.length, () => t`rows`),
    ...warningsAndNotices(r),
  ];
}

/**
 * What reading a linked table used, as MCP says it (05 §6 `record_read`; 04-contract «Reading
 * linked tables»): the range asked of its provider, the default window when no time was given and
 * the option for another, and what the provider left out for this caller, its reason inside.
 * `given`: the call gave its own period (`record lookup`), so no default window is said.
 */
export function linkedOf(x: unknown, of: "query" | "sql" | "lookup", given = false): Line[] {
  if (!isObj(x)) return [];
  const range = obj(x["range"]);
  const which = of === "sql" ? t`${tableOf(x["table"])}: ` : [];
  const asked =
    x["whole"] === true
      ? t`all of it, with no time range (fetched whole for a derived table computed from it)`
      : isObj(x["range"])
        ? t`${time(String(range["from"] ?? ""))} to ${range["to"] !== undefined ? time(String(range["to"])) : t`now and on`}`
        : t`no time range (a table with no time)`;
  const hours = int(x["default_window_hours"]);
  const last =
    hours === undefined
      ? []
      : hours % 24 === 0
        ? t`the last ${num(hours / 24)} days`
        : t`the last ${num(hours)} hours`;
  const another =
    of === "sql"
      ? t`FOR VALID_TIME FROM … TO … after the table's name`
      : of === "lookup"
        ? t`--period`
        : t`--valid-during`;
  const window =
    hours === undefined || given
      ? []
      : of === "sql"
        ? t` (the references with no time condition keep ${last}; ${another} for another range)`
        : t` (no time condition given: ${last}; ${another} for another range)`;
  // As MCP: a linked row has no ver, and the provider may give it otherwise next time.
  const out: Line[] = [
    t`${which}fetched from its provider just now, for ${asked}${window}; rows of a linked table have no ver and may differ next time`,
  ];
  for (const f of arr(x["filtered"])) {
    const g = obj(f);
    const span =
      g["from"] !== undefined || g["to"] !== undefined
        ? t` ${g["from"] !== undefined ? untrusted(String(g["from"])) : t`…`} to ${g["to"] !== undefined ? untrusted(String(g["to"])) : t`…`}`
        : [];
    const withheld = arr(g["fields"]).map((n) => String(n));
    out.push(
      t`not shown to you by the provider${span}${withheld.length > 0 ? t`, fields ${untrusted(withheld.join(", "))}` : []}: ${untrusted(String(g["reason"] ?? ""))}${g["reason_truncated"] === true ? t` (cut)` : []}`,
    );
  }
  return out;
}

const NUMERIC: ReadonlySet<string> = new Set(["integer", "decimal", "quantity"]);

/**
 * `saveslot record sql` (06 §4.7): a compact table. The slots read and their schema versions, the marks
 * over the rows read, the columns (a quantity's with its unit), a line per row, the page. A
 * number column's decimal text is shown as a number when it is one; every other cell is a value,
 * inside.
 */
export function sqlResult(r: SqlResult): Line[] {
  const rows = arr(r.rows);
  const slots = Object.entries(obj(r.sv)).map(([s, v]) => t`${name(s)} schema v${count(v)}`);
  return [
    t`${join(slots, t`, `)} · ${rowCount(rows.length)}`,
    ...rowsTable(r.columns, r.rows, r.marks_summary),
    ...arr(r.linked).flatMap((l) => linkedOf(l, "sql")),
    ...pageOf(r as unknown as R, rows.length, () => t`rows`),
    ...warningsAndNotices(r),
  ];
}

/**
 * Rows as `saveslot record sql` writes them: the marks over the rows read, the columns (a quantity's with
 * its unit), a line per row. A number column's decimal text is shown as a number when it is one;
 * every other cell is a value, inside. Shared with an Artifact's evaluated queries.
 */
export function rowsTable(columnsOf: unknown, rowsOf: unknown, marksSummary: unknown): Line[] {
  const rows = arr(rowsOf);
  const columns = arr(columnsOf).map(obj);
  const marks = inputMarksOf(marksSummary, () => t`the rows read`);
  const head = columns.map((c) => {
    const unit = str(c["unit"]);
    return t`${name(String(c["name"] ?? ""))}${unit !== undefined ? t` (${untrusted(unit)})` : []}`;
  });
  const cell = (v: unknown, i: number): Part[] =>
    typeof v === "string" && NUMERIC.has(String(columns[i]?.["type"])) ? [num(v)] : fieldValue(v);
  return [
    ...(marks.length > 0 ? [marks] : []),
    join(head, t` | `),
    ...rows.map((x) => join(arr(x).map(cell), t` | `)),
  ];
}

const INTENTS: ReadonlySet<string> = new Set<string>(VERSION_INTENTS);
const DECISION: ReadonlySet<string> = new Set<string>(DECISIONS);

/**
 * An entry's intent and how it came about, as MCP says it (05 §4 `history_show`): an undo leads
 * with what it undoes, the intent as recorded after it (an undo records the caller's intent, or the
 * undone write's); a resolution names its item and decision; a whole-slot deletion its item; a
 * schema switch its version.
 */
function intentOf(x: R): Part[] {
  const intent = code(String(x["intent"] ?? ""), INTENTS);
  if (!isObj(x["via"])) return [intent];
  const v = obj(x["via"]);
  if (v["undo"] !== undefined) return t`undo of ${op(v["undo"])} (recorded as ${intent})`;
  if (v["resolve"] !== undefined)
    return t`${intent}, resolving ${idOf(v["resolve"])} with ${code(String(v["decision"] ?? ""), DECISION)}`;
  if (v["deletion"] !== undefined)
    return t`${intent}, by deletion ${idOf(v["deletion"])} (${untrusted(String(v["action"] ?? ""))})`;
  if (isObj(v["schema"]))
    return t`${intent}, by the switch to schema v${count(obj(v["schema"])["sv"])}`;
  return t`${intent}, by ${untrusted(JSON.stringify(v))}`;
}

const RESULT = textsBy<FieldResultCode | TimelineResultCode>({
  applied: () => t``,
  candidate: () => t` (candidate, not in effect)`,
  awaiting: () => t` (awaiting confirmation, not in effect)`,
  corroborated: () => t` (unchanged; added as evidence)`,
  noop: () => t` (unchanged)`,
  removed: () => t` (removed by a deletion)`,
  // No longer a contribution after a deletion's replay (04-contract-types §5.1 `TimelineResultCode`).
  dropped: () => t` (no longer in effect after a deletion)`,
});
const resultOf = (x: unknown): Part[] =>
  said(RESULT, x ?? "applied") ?? t` (${untrusted(String(x))})`;

/** The sources of a change: IDs and, with --sources, the words (inside). */
function sourcesOf(x: unknown): Part[] {
  const s = obj(x);
  const parts: Part[][] = [];
  for (const v of arr(s["value"])) {
    const src = obj(v);
    const text =
      src["text"] !== undefined && src["removed"] !== true
        ? t` ${untrusted(String(src["text"]))}`
        : [];
    parts.push(
      t`${idOf(src["id"])}${src["correction"] === true ? t` (correction)` : []}${removedOf(src)}${text}`,
    );
  }
  for (const v of arr(s["operation"]))
    parts.push(t`operation ${idOf(obj(v)["id"])}${removedOf(obj(v))}`);
  return parts.length > 0 ? t`  source ${join(parts, t`; `)}` : [];
}

/** A source whose deletion was carried out (`SourceRef.removed`): its ID stays, no words, no reason (05 §6 `history_show`). */
const removedOf = (src: R): Part[] => (src["removed"] === true ? t` (removed by a deletion)` : []);

/** `saveslot history` as a timeline (06 §4.7): each change, newest first; who read it. */
export function timelineResult(r: TimelineResult): Line[] {
  const x0 = r as unknown as R;
  const entries = arr(x0["entries"]);
  const out: Line[] = [
    t`${targetOf(x0["target"])} · current ver=${idOf(x0["ver"])} · ${num(entries.length)} changes`,
    // A stretch of record time an executed deletion erased: the changes right after it give no
    // before, as on MCP.
    ...(x0["partially_deleted"] === true
      ? [
          t`A deletion erased part of this record's history: the changes right after it do not show the value before.`,
        ]
      : []),
  ];
  for (const e of entries) {
    const x = obj(e);
    const fields = Object.entries(obj(x["fields"])).map(([f, v]) => {
      const changes = Array.isArray(v) ? v : [v];
      return join(
        changes.map((c0) => {
          const c = obj(c0);
          // The words of `history changes`; without `exists`, only that existence is what changed.
          if (f === "*")
            return t`${typeof c["exists"] !== "boolean" ? fieldOf(f) : c["exists"] ? t`restored` : t`revoked`}${resultOf(c["result"])}${sourcesOf(c["sources"])}`;
          const change = Object.hasOwn(c, "before")
            ? t`${fieldValue(c["before"])} -> ${fieldValue(c["after"])}`
            : fieldValue(c["after"]);
          return t`${fieldOf(f)} ${change}${resultOf(c["result"])}${sourcesOf(c["sources"])}`;
        }),
        t`; `,
      );
    });
    const period = isObj(x["valid"]) ? t` (${periodOf(x["valid"])})` : [];
    // A restatement or a clearing writes no field: said for what it is.
    const premises = Array.isArray(x["premises"]) ? arr(x["premises"]) : undefined;
    const none =
      premises === undefined
        ? []
        : premises.length === 0
          ? t`premises cleared`
          : t`premises restated`;
    // Fields dropped since are not in `fields`, as on MCP.
    const dropped =
      x["dropped_fields"] === true
        ? t`; also wrote fields dropped since (history as-of at ${op(x["seq"])} shows them)`
        : [];
    out.push(
      t`${op(x["seq"])} ${inZone(x["recorded_at"], x0["timezone"])} ${intentOf(x)}${period}  ${actorOf(x["actor"])}  ${fields.length > 0 ? join(fields, t`; `) : none}${dropped}`,
    );
    out.push(...timelinePremiseLines(premises ?? []));
  }
  const reads = arr(x0["reads"]);
  if (reads.length > 0) {
    out.push(
      t`read by: ${join(
        reads.map((x) => {
          const rd = obj(x);
          const task = rd["task"] !== undefined ? t` · task ${untrusted(String(rd["task"]))}` : [];
          return t`${idOf(rd["read"])} (${op(rd["seq"])}) · ${actorOf(rd["actor"])}${task} · ${inZone(rd["at"], x0["timezone"])}`;
        }),
        t`; `,
      )}`,
    );
  }
  return [...out, ...pageOf(x0, entries.length, () => t`changes`), ...warningsAndNotices(r)];
}

/**
 * The premises a timeline entry declared (05-surfaces §6 `timeline`; 04-contract-types §4.5
 * `TimelineEntry.premises`), one a line under it: what it rests on and the version seen, then
 * whether it changed since (and how, in which operation), or no longer holds (superseded or
 * cleared since). A target in a table this credential cannot see says only that, and its state.
 */
function timelinePremiseLines(premises: readonly unknown[]): Line[] {
  return premises.map((p) => {
    const q = obj(p);
    if (q["hidden"] === true) {
      const state =
        q["state"] === "changed"
          ? t`changed in ${op(q["since"])}`
          : q["state"] === "ended"
            ? t`no longer in force (superseded or cleared since)`
            : t`unchanged`;
      return t`  premise: a record in a table you cannot see; ${state}`;
    }
    const fields = arr(q["fields"]);
    const what = fields.length > 0 ? t`the ${join(fields.map(fieldOf), t`, `)} of ` : [];
    const state =
      q["state"] === "changed"
        ? t`${said(PREMISE_VERB, q["reason"]) ?? [untrusted(String(q["reason"]))]} in ${op(q["since"])}`
        : q["state"] === "ended"
          ? t`no longer in force (superseded or cleared since)`
          : t`unchanged`;
    return t`  premise: ${what}${targetOf(q["target"])} (seen ${idOf(q["ver"])}); ${state}`;
  });
}

/**
 * `saveslot history as-of` (06 §4.7): the rows as they were then, not for writing. `validAt`, the
 * `--valid-at` given: taken on state tables only, an empty result then says no stretch held it
 * rather than that the entity did not exist (05 §6 `history_as_of`).
 */
export function asOfResult(r: AsOfResult, validAt?: string): Line[] {
  const at = obj((r as unknown as R)["as_of"]);
  const rows = r.rows;
  // A task's other reads of the target (`task:…`, latest first): the latest few by name, to see
  // one of them, and how many in all (the list has no limit); this is the last.
  const reads = (r.other_reads ?? []).map((x) => obj(x));
  const others =
    reads.length === 0
      ? []
      : [
          t`this task read it ${num(reads.length)} more ${reads.length === 1 ? t`time` : t`times`}${reads.length > OTHER_READS_NAMED ? t`, the latest` : []}: ${join(
            reads
              .slice(0, OTHER_READS_NAMED)
              .map((x) => t`${idOf(x["read"])} (${op(x["seq"])}, ${inZone(x["at"], r.timezone)})`),
            t`, `,
          )}; this is the last; to see one of them, give read:${idOf(reads[0]?.["read"])} as the point`,
        ];
  return [
    t`as of ${op(at["seq"])}${at["recorded_at"] !== undefined ? t` (${inZone(at["recorded_at"], r.timezone)})` : []} · schema v${count(r.sv)}`,
    ...others,
    ...(rows.length > 0
      ? [...columnsOf(rows), ...rowsOf(rows, true)]
      : r.partially_deleted === true
        ? []
        : validAt !== undefined
          ? [
              t`nothing recorded then holds ${untrusted(validAt)}: the entity had no records yet, or had no value at that moment; run it without --valid-at to see all its stretches then`,
            ]
          : [t`it did not exist yet`]),
    // Left out for what a deletion removed (04-contract `history` as_of): not "nothing then".
    ...(r.partially_deleted === true
      ? [t`part of what was recorded then has since been deleted and is left out`]
      : []),
    ...pageOf(r as unknown as R, rows.length, () => t`rows`),
    ...warningsAndNotices(r),
  ];
}

/**
 * `saveslot history changes` (06 §4.7): the table, the range, then each change newest first: its
 * operation, moment, intent, who, which row or entity, and what changed. A revoke or taking one
 * back is `revoked` / `restored`.
 */
export function changesResult(r: ChangesResult): Line[] {
  const x0 = r as unknown as R;
  const list = arr(x0["changes"]);
  const range =
    x0["since"] === 0
      ? t`from the start to ${op(x0["until"])}`
      : t`after ${op(x0["since"])} up to ${op(x0["until"])}`;
  const out: Line[] = [t`${targetOf(x0["target"])} · ${range} · ${num(list.length)} changes`];
  // A stretch an executed deletion erased is not one without changes, as MCP says.
  const erased = x0["partially_deleted"] === true;
  if (list.length === 0 && x0["total"] === 0 && !erased) out.push(t`no changes`);
  for (const e of list) {
    const x = obj(e);
    // A side from content deleted since is not given (`partially_deleted`): "not shown", as on MCP.
    const deleted = x["partially_deleted"] === true;
    // A row not there from this operation on (a single `"*"` with `before` only): nothing is after
    // it, so a field's missing `after` is `—`, not a hidden value.
    const star = obj(x["fields"])["*"];
    const removal = isObj(star) && !Object.hasOwn(star, "after");
    const side = (c: R, k: "before" | "after"): Part[] =>
      !Object.hasOwn(c, k) && deleted && !(removal && k === "after")
        ? t`not shown`
        : fieldValue(c[k]);
    const fields = Object.entries(obj(x["fields"])).map(([f, v]) =>
      join(
        (Array.isArray(v) ? v : [v]).map((c0) => {
          const c = obj(c0);
          // An end left out (from content a deletion removed) is "(deleted)", not open.
          const period = isObj(c["valid"]) ? t` (${rowPeriodOf(obj(c["valid"]))})` : [];
          if (f === "*") {
            // One side only: not a revoke (05 §6 `history_changes`, as on MCP).
            const one = !Array.isArray(v);
            const byDeletion =
              x["intent"] === "deletion" || (one && x["intent"] === "deletion_cancelled");
            if (!Object.hasOwn(c, "after") && byDeletion)
              return t`removed by a deletion from here on; if that deletion is still pending it can be cancelled (see saveslot pending)${period}`;
            if (one && !Object.hasOwn(c, "after")) return t`no longer recorded`;
            if (one && !Object.hasOwn(c, "before"))
              return c["after"] === false
                ? t`recorded as revoked from here on`
                : t`the deleted stretch ends here`;
            // A state table's stretch with `before` only in another entry: it has no record from
            // here on (an undone fill), or what it has is not shown; not a revoke.
            if (!Object.hasOwn(c, "after"))
              return deleted ? t`not shown${period}` : t`no longer recorded${period}`;
            return t`${c["before"] === true ? t`revoked` : t`restored`}${period}`;
          }
          const change =
            Object.hasOwn(c, "before") || (deleted && x["intent"] !== "insert")
              ? t`${side(c, "before")} -> ${side(c, "after")}`
              : side(c, "after");
          return t`${fieldOf(f)} ${change}${period}`;
        }),
        t`; `,
      ),
    );
    const target = obj(x["target"]);
    out.push(
      t`${op(x["seq"])} ${inZone(x["recorded_at"], x0["timezone"])} ${code(String(x["intent"] ?? ""), INTENTS)}  ${actorOf(x["actor"])}  ${idOf(target["row"] ?? target["entity"])}  ${join(fields, t`; `)}${deleted ? t` · partly deleted: what is not shown came from content deleted since` : []}`,
    );
  }
  if (erased) out.push(t`part of this range was deleted; changes in it cannot be read`);
  return [...out, ...pageOf(x0, list.length, () => t`changes`), ...warningsAndNotices(r)];
}

/** What a word of `about` matched: "spending → a table alias", "food → category = food". */
function lookupMatchOf(m: R): Part[] {
  const term = untrusted(String(m["term"] ?? ""));
  switch (m["kind"]) {
    case "table":
      return t`${term} → the table name`;
    case "table_alias":
      return t`${term} → a table alias`;
    case "slot":
      return t`${term} → the slot name`;
    case "field":
      return t`${term} → the field ${fieldOf(m["field"])}`;
    case "field_alias":
      return t`${term} → an alias of ${fieldOf(m["field"])}`;
    case "enum_value":
      return t`${term} → ${fieldOf(m["field"])} = ${untrusted(String(m["value"] ?? ""))}`;
    default:
      return [term];
  }
}

const lookupMatchedOf = (xs: unknown): Part[] => join(arr(xs).map(obj).map(lookupMatchOf), t`; `);

/** "14 rows · amount total 1234.50 CNY · average 88.18 CNY · lowest … · highest …". */
function lookupSummaryOf(s: R, state: boolean): Part[] {
  const n = int(s["count"]) ?? 0;
  const parts: Part[][] = [t`${num(n)} ${state ? t`segments` : t`rows`}`];
  for (const f of arr(s["fields"]).map(obj)) {
    const unit = str(f["unit"]);
    const u = unit !== undefined ? t` ${untrusted(unit)}` : [];
    const shown: [string, Part[]][] = [
      ["sum", t`${fieldOf(f["field"])} total`],
      ["avg", t`average`],
      ["min", t`lowest`],
      ["max", t`highest`],
    ];
    for (const [k, label] of shown)
      if (f[k] !== undefined) parts.push(t`${label} ${num(String(f[k]))}${u}`);
  }
  return join(parts, t` · `);
}

/** A candidate table: its name, description, the words it matched, how to ask for it. */
const lookupCandidateOf = (c: R): Line =>
  t`${tableOf(c["table"])}: ${untrusted(String(c["description"] ?? ""))}${
    arr(c["matched"]).length > 0 ? t` (matched: ${lookupMatchedOf(c["matched"])})` : []
  } · saveslot record lookup ${tableOf(c["table"])}`;

/** A statement it ran, with its parameters: both inside, as given. */
function lookupStatementOf(label: () => Part[], q: unknown): Line[] {
  const x = obj(q);
  if (typeof x["sql"] !== "string") return [];
  return [
    t`${label()}: ${untrusted(x["sql"])}`,
    t`  parameters: ${untrusted(JSON.stringify(arr(x["params"])))}`,
  ];
}

/**
 * `saveslot record lookup` (06 §4.7): as MCP `record_lookup`'s text (05 §6). Answered: the table and
 * the period, the words matched, the summary, the groups, the latest rows (as `record sql` shows
 * them), the statements it ran. `ambiguous` and `no_match` list what to ask for next.
 */
export function lookupResult(r: LookupResult): Line[] {
  const x = r as unknown as R;
  if (x["status"] === "ambiguous") {
    return [
      t`More than one table matched; none was picked. Ask again for one of them:`,
      ...arr(x["candidates"]).map(obj).map(lookupCandidateOf),
      ...warningsAndNotices(r),
    ];
  }
  if (x["status"] === "no_match") {
    const closest = arr(x["closest"]).map(obj);
    const omitted = int(x["slots_omitted"]);
    return [
      t`No table matched.`,
      ...(closest.length > 0
        ? [t`Closest:`, ...closest.map(lookupCandidateOf)]
        : [
            t`This user's slots:`,
            ...arr(x["slots"])
              .map(obj)
              .map(
                (s) =>
                  t`${name(String(s["slot"] ?? ""))}${
                    s["description"] !== undefined
                      ? t` (${untrusted(String(s["description"]))})`
                      : []
                  }: ${join(
                    arr(s["tables"]).map((x) => [tableOf(x)]),
                    t`, `,
                  )}`,
              ),
            ...(omitted !== undefined && omitted > 0 ? [t`${num(omitted)} more slots`] : []),
          ]),
      ...warningsAndNotices(r),
    ];
  }
  const p = obj(x["period"]);
  const when = isObj(x["period"])
    ? t`${bizTime(String(p["from"] ?? ""))} to ${bizTime(String(p["to"] ?? ""))} (${untrusted(String(p["timezone"] ?? ""))})${
        p["applied"] === false ? t`, not applied` : []
      }`
    : t`all of it`;
  const state = obj(x["time"])["type"] === "state";
  const summary = obj(x["summary"]);
  const n = int(summary["count"]) ?? 0;
  const out: Line[] = [t`${tableOf(x["table"])} · ${when}`];
  if (arr(x["matched"]).length > 0) out.push(t`matched: ${lookupMatchedOf(x["matched"])}`);
  const marks = inputMarksOf(x["marks_summary"], () => t`the rows read`);
  if (marks.length > 0) out.push(marks);
  out.push(...arr(x["linked"]).flatMap((l) => linkedOf(l, "lookup", isObj(x["period"]))));
  if (n === 0)
    out.push(
      x["latest"] !== undefined
        ? t`no records in this period; the latest one is ${bizTime(String(x["latest"]))}`
        : t`no records`,
    );
  else out.push(lookupSummaryOf(summary, state));
  const groups = arr(x["groups"]).map(obj);
  if (groups.length > 0) {
    if (x["groups_truncated"] === true)
      out.push(
        t`Only the first ${num(groups.length)} groups are shown. Use a shorter period to see later groups.`,
      );
    out.push(t`by period:`);
    for (const g of groups)
      out.push(t`  ${bizTime(String(g["from"] ?? ""))}: ${lookupSummaryOf(g, false)}`);
  }
  const rows = obj(x["rows"]);
  if (Array.isArray(rows["rows"]) && Array.isArray(rows["columns"])) {
    out.push(t`latest ${rowCount(arr(rows["rows"]).length)}:`);
    out.push(...sqlResult({ ...(rows as object), sv: {} } as unknown as SqlResult).slice(1));
  }
  const q = obj(x["queries"]);
  out.push(
    ...lookupStatementOf(() => t`summary`, q["summary"]),
    ...lookupStatementOf(() => t`groups`, q["groups"]),
    ...lookupStatementOf(() => t`rows`, q["rows"]),
    ...lookupStatementOf(() => t`latest`, q["latest"]),
    t`changed, a statement goes to saveslot record sql to ask further`,
    ...warningsAndNotices(r),
  );
  return out;
}
