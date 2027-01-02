// Each tool's result as text (docs/zh-CN/spec/05-surfaces.md §4, §6, §7), in English (05 §9
// «Language»): the elements 05 §6 requires, the marks of 05 §4.2, the warnings and notices of 05 §4.3,
// the next steps of 05 §7.
//
// What stands outside the boundary (05 §5): saveslot's wording; what the service itself made
// (IDs, versions, operation numbers, the moments it recorded, counts, the names of slots, tables
// and fields); its own codes, from the constant sets here; a field's value only when JSON gives it
// as a number, a boolean or null, or the number of a quantity. Every string a field holds, every
// name given to a connection or a writer, every message, every code not in its set goes inside,
// whatever it looks like: a string that has the shape of an ID is not therefore the service's.
//
// Lookups are by Map or own property only: a code from a result may be any string, `constructor`
// and `__proto__` among them. A result whose shape a renderer does not know, and a renderer that
// fails, give JSON as written instead: a call always has its text.

import {
  type AffectedReason,
  ARTIFACT_BLOCK_TYPES,
  AUTO_APPLY_CLASSES,
  CANDIDATE_CAUSES,
  CHANGE_CLASSES,
  DECISIONS as CONTRACT_DECISIONS,
  FIELD_TYPES as CONTRACT_FIELD_TYPES,
  GRANULARITIES as CONTRACT_GRANULARITIES,
  ITEM_TYPES as CONTRACT_ITEM_TYPES,
  SCOPES as CONTRACT_SCOPES,
  DELETION_ORIGINS,
  ERROR_REASONS,
  type ErrorCode,
  type FieldResultCode,
  type FlaggedReason,
  HISTORY_MODES,
  ITEM_CREATED_REASONS,
  ITEM_STATUSES,
  itemsText,
  LOOKUP_GROUP_BY,
  POLICY_SETTER_SHOWN,
  type PremiseReason,
  REF_TARGETS,
  ROUNDINGS,
  SCHEMA_CHANGE_CODES,
  SEGMENT_KEYS,
  SOURCE_KINDS,
  SOURCE_LEVELS,
  type SourcesGetResult,
  SQL_REASONS,
  SUPERSEDED_REASONS,
  TIME_DEPENDENCIES,
  type TimelineResultCode,
  type TombstoneReason,
  VALIDATION_DETAIL_CODES,
  VERSION_INTENTS,
  type Warning,
  type WriteResult,
} from "@fluxvita/saveslot-contract";
import { blockCatalog, CHANNELS_PROVIDER, releasedSkill } from "@fluxvita/saveslot-service";
import { RESULT_KIND, type ResultKind, type ToolName } from "./names.ts";
import { pageNarrowBy } from "./narrow.ts";
import { BUDGET, CUT_LENGTHS, SHORTENED } from "./result-budget.ts";
import { shownInPart } from "./spec-shown.ts";
import {
  cells,
  code,
  confirmHandle,
  confirmUrl,
  cursorHandle,
  id,
  join,
  jsonBlock,
  type Line,
  localTime,
  name,
  num,
  ownWords,
  type Part,
  released,
  render,
  renderJson,
  renderTable,
  t,
  tableBlock,
  time,
  untrusted,
  viewerLink,
  viewerPath,
} from "./text.ts";
import { WITHHELD_WHY } from "./tools.ts";

type R = Readonly<Record<string, unknown>>;

/** The kinds of evidence segment the write tools take, by their keys (05 §7). */
const SEGMENT_KINDS: ReadonlySet<string> = new Set(Object.keys(SEGMENT_KEYS));
const isObj = (x: unknown): x is R => typeof x === "object" && x !== null && !Array.isArray(x);
const obj = (x: unknown): R => (isObj(x) ? x : {});
const arr = (x: unknown): readonly unknown[] => (Array.isArray(x) ? x : []);
const str = (x: unknown): string | undefined => (typeof x === "string" ? x : undefined);
const int = (x: unknown): number | undefined =>
  typeof x === "number" && Number.isSafeInteger(x) ? x : undefined;
const own = (o: R, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);

/** A shape the renderer relies on; anything else goes to JSON as written. */
function need(ok: boolean): void {
  if (!ok) throw new Error("a result of a shape the renderer does not know");
}

/** The first of `makers` the string is of the shape of, or untrusted. */
function as(v: string, ...makers: readonly ((s: string) => Part)[]): Part {
  for (const make of makers) {
    try {
      return make(v);
    } catch {}
  }
  return untrusted(v);
}

/** A code of the service's from `set`, or untrusted. */
const codeIn = (x: unknown, set: ReadonlySet<string>): Part =>
  typeof x === "string" && set.has(x) ? code(x, set) : untrusted(String(x ?? ""));

/** A sentence of a table, by its code; undefined when the code is not one. */
const said = (table: ReadonlyMap<string, () => Part[]>, x: unknown): Part[] | undefined => {
  const f = typeof x === "string" ? table.get(x) : undefined;
  return f?.();
};

const keysOf = (m: ReadonlyMap<string, unknown>): ReadonlySet<string> => new Set(m.keys());
/**
 * A table of texts by the contract's codes: written as an object `satisfies Record<Code, …>`, so a
 * code the contract adds or drops fails to compile here (no hand-kept list falls behind).
 */
const textsBy = <K extends string>(o: Record<K, () => Part[]>): ReadonlyMap<string, () => Part[]> =>
  new Map(Object.entries(o) as [string, () => Part[]][]);

/** An ID the service made; untrusted when it is not one. */
const idOf = (x: unknown): Part => as(String(x ?? ""), id);
/** A moment the service recorded; untrusted when it is not one. */
const timeOf = (x: unknown): Part => as(String(x ?? ""), time);
/**
 * A moment the service recorded, as the slot's wall clock shows it (05 §4.1: `YYYY-MM-DD HH:mm`
 * in the slot's time zone); as recorded when the zone or the moment is not one this can read.
 */
function inZone(x: unknown, zone: unknown): Part {
  const at = typeof x === "string" ? Date.parse(x) : Number.NaN;
  if (typeof zone !== "string" || Number.isNaN(at)) return timeOf(x);
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(at);
    const get = (k: string) => parts.find((p) => p.type === k)?.value ?? "";
    return as(
      `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`,
      localTime,
    );
  } catch {
    return timeOf(x);
  }
}

/**
 * What an op is called, one and many: a record of `record_upsert`'s is "record n", by its index in
 * the call's `records`, the number its error path gives (05 §6 «Writing by source key», §7).
 */
interface Unit {
  readonly one: Part[];
  readonly many: Part[];
}
const OP: Unit = { one: t`op`, many: t`ops` };
const RECORD: Unit = { one: t`record`, many: t`records` };

/** An operation number. */
const op = (x: unknown): Part[] =>
  t`#${int(x) !== undefined ? num(int(x) as number) : untrusted(String(x))}`;
/** A count or schema version. */
const count = (x: unknown): Part =>
  int(x) !== undefined ? num(int(x) as number) : untrusted(String(x));
/** "1 row" or "3 rows". */
const rowCount = (x: unknown): Part[] => (x === 1 ? t`1 row` : t`${count(x)} rows`);

/** A table's name, `slot.table` or `table`: names; untrusted when it is not made of names. */
function tableOf(x: unknown): Part[] {
  const s = String(x ?? "");
  const parts = s.split(".");
  if (parts.length <= 2 && parts.every((p) => /^[A-Za-z][A-Za-z0-9_]{0,62}$/.test(p))) {
    return join(
      parts.map((p) => name(p)),
      t`.`,
    );
  }
  return [untrusted(s)];
}

/** A field name; untrusted when it is not one. `*` is a row's being there. */
const fieldOf = (x: unknown): Part[] =>
  x === "*" ? t`whether it exists` : [as(String(x ?? ""), name)];

/** Who did something: the system, or the name it was given (untrusted), and its state. */
function actorOf(x: unknown): Part[] {
  const a = obj(x);
  if (a["kind"] === "system") return t`system`;
  const label = str(a["name"]) ?? str(a["id"]) ?? "";
  const state =
    a["state"] === "revoked" ? t` (revoked)` : a["state"] === "disabled" ? t` (disabled)` : [];
  return [untrusted(label), ...state];
}

/** A stored string: untrusted; the text shows a long one in part and says so (text.ts). */
const stored = (s: string): Part[] => [untrusted(s)];

/**
 * A field's value (05 §4.1, §5): JSON's numbers, booleans and null, and a quantity's number,
 * outside the boundary; every string inside, whatever it looks like.
 */
function fieldValue(v: unknown): Part[] {
  if (v === null || v === undefined) return t`—`;
  if (typeof v === "boolean") return [code(String(v), BOOLEANS)];
  if (typeof v === "number") return [as(String(v), num)];
  // Shown in part past the text's limit, the text saying so (text.ts); none of these values is a
  // column `fields` can leave out: a read's columns are cells (valuesOf).
  if (typeof v === "string") return [untrusted(v)];
  if (isObj(v) && Object.hasOwn(v, "value") && Object.hasOwn(v, "unit")) {
    const value = v["value"];
    return t`${typeof value === "string" ? as(value, num) : fieldValue(value)} ${untrusted(String(v["unit"]))}`;
  }
  return stored(JSON.stringify(v));
}

const BOOLEANS: ReadonlySet<string> = new Set(["true", "false"]);

/**
 * The fields of a read's rows, in the order they first come: every row's cells are written under
 * these, so a row that does not give one of them (a value a deletion left out, 04-contract
 * `partially_deleted`) does not move its other values under another field's name.
 */
function fieldsOf(rows: readonly unknown[]): string[] {
  const fields = new Set<string>();
  for (const r of rows) for (const f of Object.keys(obj(obj(r)["values"]))) fields.add(f);
  return [...fields];
}

/**
 * A read row's values under the read's `fields` (05-surfaces «Per-row boundary»): each value
 * written as JSON, the values next to each other in one boundary; a field the row does not give
 * is written `(deleted)`, outside any boundary, as an end a deletion removed is (rowPeriodOf).
 * None for a read whose rows give no field.
 */
const valuesOf = (values: unknown, fields: readonly string[], leavable: boolean): Part[] => {
  const given = obj(values);
  const out: Part[][] = [];
  let run: [string, unknown][] = [];
  const close = () => {
    if (run.length > 0) out.push([cells(run, { leavable })]);
    run = [];
  };
  for (const f of fields) {
    if (Object.hasOwn(given, f)) run.push([f, given[f]]);
    else {
      close();
      out.push(t`(deleted)`);
    }
  }
  close();
  return join(out, t` | `);
};

/** Values with their fields: `field value, field value`. */
const namedValues = (values: unknown): Part[] =>
  join(
    Object.entries(obj(values)).map(([f, v]) => t`${fieldOf(f)} ${fieldValue(v)}`),
    t`, `,
  );

/** The day before a date: the inclusive end of a period that ends at it (05 §4.1). */
function dayBefore(d: string): string {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() - 1);
  return Number.isNaN(x.getTime()) ? d : x.toISOString().slice(0, 10);
}

/** A period of business time (05 §4.1). */
function periodOf(x: unknown): Part[] {
  const p = obj(x);
  const from = p["valid_from"];
  const to = p["valid_to"];
  const last = p["valid_to_inclusive"];
  if (from === null || from === undefined) {
    // Open at the start too: a write-back taking back a revoke of the whole time (09 §1.2).
    if (to === null || to === undefined) return t`all time`;
    return last !== undefined ? t`through ${timeOf(last)} (inclusive)` : t`until ${timeOf(to)}`;
  }
  if (to === null || to === undefined) return t`from ${timeOf(from)}`;
  if (last !== undefined) return t`${timeOf(from)} to ${timeOf(last)} (inclusive)`;
  return t`${timeOf(from)} until ${timeOf(to)}`;
}

/**
 * A state row's stretch (05 §4.1): an end left out, as one a deletion removed is (04-contract
 * `history` `as_of`: the key absent, the row marked `partially_deleted`), written "(deleted)", not
 * read as open; with both ends there, as any period.
 */
function rowPeriodOf(row: R): Part[] {
  const hasFrom = Object.hasOwn(row, "valid_from");
  const hasTo = Object.hasOwn(row, "valid_to");
  if (hasFrom && hasTo) return periodOf(row);
  const from = hasFrom ? timeOf(row["valid_from"]) : t`(deleted)`;
  if (hasTo && row["valid_to"] === null) return t`from ${from}`;
  const last = row["valid_to_inclusive"];
  if (!hasTo) return t`${from} until (deleted)`;
  return last !== undefined
    ? t`${from} to ${timeOf(last)} (inclusive)`
    : t`${from} until ${timeOf(row["valid_to"])}`;
}

/**
 * A row's or entity's reference: its table and ID. A table dropped since, by its own ID too: another
 * may have the name it had.
 */
function targetOf(x: unknown): Part[] {
  const r = obj(x);
  const ref = r["row"] ?? r["entity"];
  const dropped = r["dropped_table"];
  const table =
    dropped === undefined
      ? tableOf(r["table"])
      : t`${tableOf(r["table"])} (dropped, ${idOf(dropped)})`;
  return ref !== undefined ? t`${table} ${idOf(ref)}` : table;
}

const AFFECTED = textsBy<AffectedReason>({
  correct: () => t`⚠ a value you read was corrected since`,
  revoke: () => t`⚠ a record in a value you read was revoked since`,
  retroactive: () => t`⚠ the value at the business time you read was changed afterwards`,
  plan_changed: () => t`⚠ the future arrangement you read has changed`,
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

/** Why a row is flagged (04-contract-types §3 `FlaggedReason`). */
const FLAGGED = textsBy<FlaggedReason>({
  duplicate_keys: () => t`the same duplicate keys as another record`,
});

/** The stretches of the row a mark covers (04-contract-types §3 `spans`): none when all of it. */
const spansOf = (x: R): Part[] => {
  const spans = arr(x["spans"]);
  return spans.length > 0 ? t`, ${join(spans.map(periodOf), t`, `)}` : [];
};

/** A row's marks (05 §4.2), on its line; premises changed, each on a line of its own. */
function marksOf(m: unknown): { inline: Part[][]; below: Line[] } {
  const k = obj(m);
  const inline: Part[][] = [];
  for (const d of arr(k["disputed"])) {
    const x = obj(d);
    inline.push(
      t`⚠ disputed (${idOf(x["item"])}: ${join(arr(x["fields"]).map(fieldOf), t`, `)}${spansOf(x)})`,
    );
  }
  for (const a of arr(k["awaiting"])) {
    const x = obj(a);
    // A mark that carries no proposal names the item only (its detail has the proposal).
    const what =
      x["proposed"] === null
        ? t`: proposed: revoke`
        : isObj(x["proposed_revert"])
          ? t`: proposed: undo ${op(x["proposed_revert"]["undo"])}`
          : isObj(x["proposed"]) && Object.keys(x["proposed"]).length > 0
            ? t`: proposed: ${namedValues(x["proposed"])}`
            : [];
    // Which fields, and over which stretches, as a conflict's mark says them.
    const fields = arr(x["fields"]);
    const of =
      fields.length > 0 ? t`: ${join(fields.map(fieldOf), t`, `)}${spansOf(x)}` : spansOf(x);
    inline.push(t`⚠ a change awaiting confirmation (${idOf(x["item"])}${of})${what}`);
  }
  for (const f of arr(k["flagged"])) {
    const x = obj(f);
    const related = isObj(x["related"]) ? t`: may duplicate ${targetOf(x["related"])}` : [];
    const why =
      x["reason"] !== undefined
        ? t`: ${said(FLAGGED, x["reason"]) ?? [untrusted(String(x["reason"]))]}`
        : [];
    inline.push(t`⚠ flagged (${idOf(x["item"])}${why})${related}`);
  }
  if (k["corrected"] === true) inline.push(t`corrected`);
  if (isObj(k["revoked"])) inline.push(t`revoked (${op(k["revoked"]["seq"])})`);
  if (isObj(k["possibly_affected"])) {
    const reason = k["possibly_affected"]["reason"];
    inline.push(said(AFFECTED, reason) ?? t`⚠ possibly affected (${untrusted(String(reason))})`);
  }
  if (k["partially_deleted"] === true) inline.push(t`partly deleted`);
  if (isObj(k["pending_deletion"])) {
    inline.push(t`a deletion in its grace period (${idOf(k["pending_deletion"]["item"])})`);
  }
  for (const r of arr(k["dangling_ref"])) {
    const x = obj(r);
    inline.push(
      t`⚠ ${fieldOf(x["field"])} points to a record that was ${x["state"] === "deleted" ? t`deleted` : t`revoked`}`,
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
        t`  ⚠ premise changed: a record this row rests on, in a table you cannot see, changed in ${op(x["since"])}; ${coverage}`,
      );
      continue;
    }
    const fields = arr(x["premise_fields"]);
    const what = fields.length > 0 ? t`the ${join(fields.map(fieldOf), t`, `)} of ` : [];
    const verb = said(PREMISE_VERB, x["reason"]) ?? [untrusted(String(x["reason"]))];
    below.push(
      t`  ⚠ premise changed: ${what}${targetOf(x["premise"])} (seen ${idOf(x["seen"])}) was ${verb} in ${op(x["since"])}; ${coverage}`,
    );
  }
  const total = int(k["premise_changed_total"]);
  if (total !== undefined) below.push(t`  ${num(total)} premises changed in all`);
  return { inline, below };
}

/** Input marks of a derived row (05 §4.2). */
function inputMarksOf(x: unknown): Part[] {
  if (!isObj(x)) return [];
  const counts: Part[][] = [];
  for (const [k, label] of [
    ["flagged", () => t`flagged`],
    ["disputed", () => t`disputed`],
    ["awaiting", () => t`awaiting confirmation`],
    ["premise_changed", () => t`with a changed premise`],
  ] as const) {
    const n = int(own(x, k));
    if (n !== undefined && n > 0) counts.push(t`${num(n)} ${label()}`);
  }
  // The open items among them, by ID (at most 10, 04-contract-types §3 `InputMarks`).
  const items = arr(own(x, "items"));
  const listed = items.length > 0 ? t` (${join(items.map(idOf), t`, `)})` : [];
  return counts.length > 0 ? t`⚠ among its inputs: ${join(counts, t`, `)}${listed}` : [];
}

/**
 * One row of a read (05 §6 `record_read`): its ID and ver, an entity's key, a state row's
 * period, outside; its values in the row's boundary (valuesOf); saveslot's flags after it, an untrusted
 * fragment in one (a proposed value, the name of who changed it last) in a boundary of its own.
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
  // A state table's entity by its key, on the entity's first stretch; a derived row's group key.
  if (first && isObj(row["entity_key"])) head.push(...t` ${namedValues(row["entity_key"])}`);
  if (row["key"] !== undefined) head.push(...t` ${namedValues(row["key"])}`);
  const cells: Part[][] = [];
  // A state row has a stretch, even with an end left out.
  if (Object.hasOwn(row, "entity") && !Object.hasOwn(row, "key")) cells.push(rowPeriodOf(row));
  // A value cut short: `fields` can leave its column out on record_read, not on history_as_of.
  const values = valuesOf(row["values"], fields, !historical);
  if (values.length > 0) cells.push(values);
  // Someone else changed it last: the name, inside the untrusted boundary as every writer's is.
  const by =
    first && isObj(row["changed_by"]) ? t`last changed by ${actorOf(row["changed_by"])}` : [];
  const tail = [...m.inline, inputMarksOf(row["input_marks"]), by].filter((x) => x.length > 0);
  const line = join([head.length > 0 ? head : t`  `, ...cells, ...tail], t` | `);
  return [line, ...m.below, ...detailLines(row["detail"])];
}

/** A field's literal result (04-contract-types §4.1 `RowDetail`). */
const LITERAL = textsBy<"hit" | "miss" | "na">({
  hit: () => t`literal hit`,
  miss: () => t`literal miss`,
  na: () => t`literal not applicable`,
});

/**
 * `detail: "detailed"` (05 §4.1): on indented lines below the row, its last change and when; each
 * field's literal result and source level, a ref field's summary of the record it names; each
 * premise in effect (05 §4.2: target, fields, version seen, the write declaring it), changed or
 * not. One on a table you cannot see: only what is of this row.
 */
function detailLines(d: unknown): Line[] {
  if (!isObj(d)) return [];
  const out: Line[] = [t`  last changed in ${op(d["seq"])}, recorded ${timeOf(d["recorded_at"])}`];
  for (const [name, v] of Object.entries(obj(d["fields"]))) {
    const x = obj(v);
    const level = x["level"] !== undefined ? t`, ${codeIn(x["level"], LEVELS)}` : [];
    const literal = said(LITERAL, x["literal"]) ?? [untrusted(String(x["literal"]))];
    const ref = isObj(x["ref"]) ? t` · names ${namedValues(x["ref"]["values"])}` : [];
    out.push(t`  ${fieldOf(name)}: ${literal}${level}${ref}`);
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
 * The names of a read's columns, after a row's head (its ID and ver, an entity's key, a derived
 * row's group key): its period on a state table, then the fields of its rows in the order they
 * first come (the `fields` asked for, or all; a field the first row does not give is named from
 * the rows after it). A field's name is a name's shape, outside the boundary (05 §4); none for a
 * read with no rows.
 */
function columnsOf(rows: readonly unknown[]): Line[] {
  if (rows.length === 0) return [];
  const first = obj(rows[0]);
  const cells: Part[][] = [];
  if (Object.hasOwn(first, "entity") && !Object.hasOwn(first, "key")) cells.push(t`period`);
  for (const f of fieldsOf(rows)) cells.push(fieldOf(f));
  return cells.length > 0 ? [t`Columns after ${headOf(first)}: ${join(cells, t` | `)}`] : [];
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

/** `N of total`, or `N` when the result gives no total. */
const ofTotal = (shown: number, total: unknown): Part[] =>
  int(total) !== undefined ? t`${num(shown)} of ${num(int(total) as number)}` : t`${num(shown)}`;

/** The same with the noun: "1 row", "1 of 3 rows". */
const rowsOfTotal = (shown: number, total: unknown): Part[] =>
  int(total) !== undefined ? t`${num(shown)} of ${rowCount(total)}` : rowCount(shown);

/** Why a result shows fewer than asked: cut at the result budget (05 §3 «Result budget»). */
const cutAt = (r: R): Part[] =>
  isObj(r["truncated"]) ? t` (cut at the result limit of ${num(BUDGET)} bytes)` : [];

/** In sql, the latest rows first. */
const sqlLatest = (): Part[] => t`ORDER BY a time column DESC with a condition on it`;

/** How a read cut at the budget gets the latest rows instead (05 §3 «Result budget»). */
const latestOf = (r: R, how: () => Part[]): Part[] =>
  isObj(r["truncated"]) ? t`; for the latest first, ${how()}` : [];

/**
 * The page's end (05 §4.2 `truncated`): shown of the result's own total, and the next page's
 * handle, as the service signed it.
 */
function pageOf(
  r: R,
  shown: number,
  unit: () => Part[],
  /** The kind of result: what its tool can be narrowed by, as a refusal for its size names it. */
  kind: ResultKind,
  /** How to read the latest first, where the result is not already in that order. */
  latest?: () => Part[],
): Line[] {
  const next = str(r["next_cursor"]);
  if (next === undefined && !isObj(r["truncated"])) return [];
  const narrow = narrowParts(pageNarrowBy(kind, r));
  return [
    t`Showing ${ofTotal(shown, r["total"])} ${unit()}${cutAt(r)}${next !== undefined ? t`; next page: cursor=${as(next, cursorHandle)}` : []}${narrow.length > 0 ? t`; or narrow the request (${join(narrow, t`, `)})` : []}${latest !== undefined ? latestOf(r, latest) : []}`,
  ];
}

/** The warnings' own sentences, with an op called as `unit` calls it. */
const warningsFor = (unit: Unit) =>
  textsBy<Warning["code"]>({
    // What to do the next time (05 §4.3): over MCP an op cannot say which segment backs which field.
    multi_segment_unmapped: () =>
      t`this ${unit.one} cites several evidence segments, so each field takes them all as its source; next time, give each ${unit.one} only the segments its values come from (evidence_refs), or name each field's (evidence_by_field)`,
    unit_converted: () => t`converted to the field's unit`,
    rounded: () => t`rounded to the field's precision`,
    timezone_assumed: () => t`a moment without a zone was taken in the slot's time zone`,
    time_truncated: () => t`the time was cut to the table's granularity`,
    local_time_shifted: () =>
      t`a local time the clock skips (a change of time) was taken later by the skipped length`,
    local_time_ambiguous: () =>
      t`a local time the clock shows twice (a change of time) was taken as the earlier`,
    // Said of several at once, whose origins may differ (04-contract-types §7 `FallbackOrigin`).
    ver_fallback: () => t`no ver was given: the latest you had, read or written, was used`,
    sv_fallback: () => t`no sv was given: the latest you had, read or written, was used`,
    item_ver_fallback: () =>
      t`no item_ver was given: the latest you had, read or written, was used`,
    renamed: () => t`a former name was used`,
    overwrote_corroborated: () => t`a value corroborated by other evidence was overwritten`,
    pending_deletion_on_target: () =>
      t`a row written to is affected by a deletion in its grace period: after this write, that deletion can no longer be cancelled`,
    clock_behind_log: () =>
      t`this machine's clock is behind the log's end; the time recorded is the log's end`,
    evidence_unreferenced: () =>
      t`an evidence segment is cited by no ${unit.one}: stored as source data, but no value comes from it`,
    evidence_not_stored: () => t`evidence not stored: nothing it backs was recorded`,
    premise_ver_fallback: () =>
      t`a premise without ver: the latest you had, read or written, was used`,
    premise_already_changed: () =>
      t`a premise had changed since you read it; the row carries "premise changed"`,
    external_key_skipped: () => t`some ${unit.many} were skipped; each says why above`,
    external_key_resync: () =>
      t`rows lose their source key: a connector syncing the same record again adds another row`,
    single_field_external_key: () =>
      t`the source key has one field: IDs from several source systems may collide`,
    group_key_free_text: () =>
      t`a derived table groups by a free-text field: deleting it clears the whole group`,
    sql_rewritten: () => t`an expression of the query was read in another form`,
    query_empty: () => t`a query returned no rows in the trial run`,
    scalar_missing: () => t`a value a block shows on its own was null in the trial run`,
    query_unused: () => t`a query is used by no block`,
    derived_candidate: () =>
      t`a query's aggregate matches a derived table, or recurs in other Artifacts of the slot: a derived table can hold it`,
    insight_literal_number: () =>
      t`an insight's body has a number outside {{…}}: refer to it as {{query.column}} instead`,
    period_not_applied: () => t`the table has no date, so the period was not applied`,
    group_by_unavailable: () =>
      t`the table cannot be grouped by period in this version: only the summary is given`,
  });
const WARNINGS = warningsFor(OP);
const WARNINGS_OF_RECORDS = warningsFor(RECORD);
/** The warnings' sentences for ops called as `unit` calls them. */
const warningsOf = (unit: Unit) => (unit === RECORD ? WARNINGS_OF_RECORDS : WARNINGS);

/** Where a fallback version came from (04-contract-types §7 `FallbackOrigin`). */
function originOf(w: R): Part[] {
  if (w["read"] !== undefined) return t`the one you last read (${idOf(w["read"])})`;
  if (w["from_write"] !== undefined) return t`the one your receipt of ${op(w["from_write"])} gave`;
  return t`the one your own last write gave`;
}

/**
 * A warning with what it carries (05 §4.3), for the codes this version gives; undefined for the
 * others, which are said by WARNINGS alone.
 */
function warningDetail(w: R, unit: Unit = OP): Part[] | undefined {
  const c = w["code"];
  if (c === "evidence_not_stored") {
    // The request's segments and each op's own (04-contract-types §7), by index: all of them when
    // no op entered an event; else the own segments of the ops by source key that did not.
    const parts: Part[][] = [];
    const request = arr(w["evidence"]).map((i) => [num(int(i) ?? 0)]);
    if (request.length > 0) parts.push(t`segments ${join(request, t`, `)}`);
    for (const e of arr(w["op_evidence"]).map(obj)) {
      const own = arr(e["evidence"]).map((i) => [num(int(i) ?? 0)]);
      parts.push(t`${unit.one} ${num(int(e["op"]) ?? 0)}'s own segments ${join(own, t`, `)}`);
    }
    return parts.length > 0
      ? t`evidence not stored, as nothing it backs was recorded: ${join(parts, t`; `)}`
      : undefined;
  }
  if (c === "external_key_skipped") {
    const ops = arr(w["ops"]).map((i) => [num(int(i) ?? 0)]);
    return ops.length > 0
      ? t`${one(ops.length, unit.one, unit.many)} ${join(ops, t`, `)} skipped; each says why above`
      : undefined;
  }
  if (c === "unit_converted") {
    const from = obj(w["from"]);
    const to = obj(w["to"]);
    return t`${fieldOf(w["field"])} converted: ${fieldValue({ value: from["value"], unit: from["unit"] })} → ${fieldValue({ value: to["value"], unit: to["unit"] })}`;
  }
  // A table's or a field's former name (05 §4.3: `duration 已改名为 minutes`); a field's with its
  // table when the warning names one. Restricted SQL gives a field's without a table where the
  // statement reads one, so the text does not say which of the two it is.
  if (c === "pending_deletion_on_target") {
    if (w["item"] === undefined) return undefined;
    const due = w["expires_at"] !== undefined ? t`, due ${timeOf(w["expires_at"])}` : [];
    return t`a row written to is affected by a deletion in its grace period (${idOf(w["item"])}${due}): after this write, that deletion can no longer be cancelled. Tell the user.`;
  }
  if (c === "renamed") {
    // A fact only, beside names that may be untrusted (05 §4.3); without both names, the code's
    // own sentence.
    if (w["from"] === undefined || w["to"] === undefined) return undefined;
    const table = w["table"] !== undefined ? t`${tableOf(w["table"])}: ` : [];
    return t`${table}${tableOf(w["from"])} was renamed to ${tableOf(w["to"])}`;
  }
  // The caller's expression and what it was read as (11-restricted-sql «Time»): the first is the
  // caller's own text, both inside the boundary.
  if (c === "sql_rewritten") {
    if (w["from"] === undefined || w["to"] === undefined) return undefined;
    const line = int(w["line"]);
    return t`${line !== undefined ? t`line ${num(line)}: ` : []}${untrusted(String(w["from"]))} was read as ${untrusted(String(w["to"]))}`;
  }
  if (c === "multi_segment_unmapped") {
    const fields = arr(w["fields"]).map((f) => fieldOf(f));
    return t`${join(fields, t`, `)}: ${said(warningsOf(unit), c) as Part[]}`;
  }
  if (c === "rounded") {
    return t`${fieldOf(w["field"])} rounded to ${count(w["scale"])} decimal places: ${as(String(w["from"] ?? ""), num)} → ${as(String(w["to"] ?? ""), num)}`;
  }
  if (c === "timezone_assumed") {
    const where =
      w["field"] !== undefined
        ? t`${fieldOf(w["field"])}: `
        : w["param"] !== undefined
          ? t`${untrusted(String(w["param"]))}: `
          : [];
    return t`${where}a moment without a time zone was taken in ${untrusted(String(w["timezone"] ?? ""))}${w["to"] !== undefined ? t`: ${untrusted(String(w["to"]))}` : []}`;
  }
  // A local time its zone skips or shows twice (04-contract-types §1.3): the caller's
  // text and what it was taken as, both inside the boundary.
  if (c === "local_time_shifted" || c === "local_time_ambiguous") {
    if (w["from"] === undefined || w["to"] === undefined) return undefined;
    const where =
      w["field"] !== undefined
        ? t`${fieldOf(w["field"])}: `
        : w["param"] !== undefined
          ? t`${untrusted(String(w["param"]))}: `
          : [];
    const from = untrusted(String(w["from"]));
    const to = untrusted(String(w["to"]));
    return c === "local_time_shifted"
      ? t`${where}${from} does not exist in its time zone (the clock skips it); taken as ${to}`
      : t`${where}${from} occurs twice in its time zone (the clock goes back); the earlier was taken: ${to}`;
  }
  // 05 §4.3: `sleep.notes has no date, so the period was not applied: all of it is given`.
  if (c === "period_not_applied" && w["table"] !== undefined)
    return t`${tableOf(w["table"])} has no date, so the period was not applied: all of it is given`;
  if (c === "group_by_unavailable" && w["table"] !== undefined)
    return t`${tableOf(w["table"])} cannot be grouped by period in this version: only the summary is given`;
  if (c === "time_truncated") {
    return t`${untrusted(String(w["param"] ?? ""))}: the table records by day; ${timeOf(w["from"])} was taken as ${timeOf(w["to"])}`;
  }
  if (c === "ver_fallback") {
    return t`no ver was given; ${idOf(w["ver"])} was used, ${originOf(w)}`;
  }
  if (c === "sv_fallback") {
    return t`no sv was given; schema v${count(w["sv"])} was used, ${originOf(w)}`;
  }
  if (c === "item_ver_fallback") {
    return t`no item_ver was given; ${idOf(w["item_ver"])} was used, ${originOf(w)}`;
  }
  // A premise's index is within its op's premises, as the CLI says it (render/reminders.ts).
  if (c === "premise_ver_fallback" && w["ver"] !== undefined) {
    return t`premise ${count(w["premise"])} has no ver; ${idOf(w["ver"])} was used, ${originOf(w)}`;
  }
  if (c === "premise_already_changed" && w["since"] !== undefined) {
    return t`premise ${count(w["premise"])} had changed since it was read (${op(w["since"])}); the row carries "premise changed"`;
  }
  if (c === "overwrote_corroborated" && w["field"] !== undefined) {
    const all = arr(w["sources"]);
    const sources = all.slice(0, OPS_NAMED).map((x) => [idOf(x)]);
    const more = all.length > OPS_NAMED ? t` and ${num(all.length - OPS_NAMED)} more` : [];
    return t`${fieldOf(w["field"])} (${periodOf(w["valid"])}) was overwritten, though other source data backed it${sources.length > 0 ? t`: ${join(sources, t`, `)}${more}` : []}`;
  }
  if (c === "clock_behind_log") {
    return t`this machine's clock is ${behindBy(w["behind_seconds"])} behind the log's end; the time recorded is the log's end`;
  }
  if (c === "evidence_unreferenced") {
    const segments = arr(w["evidence"]).map((i) => [count(i)]);
    return segments.length === 1
      ? t`evidence segment ${join(segments, t`, `)} is cited by no ${unit.one}: stored as source data, but no value comes from it`
      : t`evidence segments ${join(segments, t`, `)} are cited by no ${unit.one}: stored as source data, but no value comes from them`;
  }
  return undefined;
}

/** How far behind (04-contract-types §7 `clock_behind_log`): seconds, minutes or hours, rounded. */
function behindBy(x: unknown): Part[] {
  const s = int(x);
  if (s === undefined) return [untrusted(String(x))];
  if (s < 60) return t`${num(s)} s`;
  if (s < 2 * 3600) return t`${num(Math.round(s / 60))} min`;
  return t`${num(Math.round(s / 3600))} h`;
}

/** The targets a `schema_updated` notice names at most; the rest are counted. */
const CHANGED_NAMED = 10;

/**
 * A notice (05 §4.3): `pending_items`, `schema_updated`, `deletion_overdue` and
 * `migration_progress` as sentences; the codes this version does not give are shown as written,
 * inside the boundary. A schema_updated notice's slot and
 * targets (`table` or `table.field`, 04-contract-types §7) stay inside the boundary.
 */
function noticeLine(n: R, now: Date): Line {
  if (n["code"] === "pending_items") {
    const items = int(n["count"]) === 1 ? t`1 pending item` : t`${count(n["count"])} pending items`;
    return t`Notice: ${tableOf(n["slot"])} has ${items}, the oldest open for ${openFor(n["oldest_opened_at"], now)} (pending_list shows them)`;
  }
  if (n["code"] === "schema_updated") {
    const changed = arr(n["changed"]);
    const named = changed.slice(0, CHANGED_NAMED).map((c) => [untrusted(String(c))]);
    const more =
      changed.length > CHANGED_NAMED ? t` and ${num(changed.length - CHANGED_NAMED)} more` : [];
    const what = changed.length > 0 ? t`; changed: ${join(named, t`, `)}${more}` : [];
    return t`Notice: the schema of ${untrusted(String(n["slot"] ?? ""))} was updated from v${count(n["from"])} to v${count(n["to"])}${what} (slot_describe shows it)`;
  }
  // A deletion due and not yet carried out (05 §4.3 `deletion_overdue`): its item.
  if (n["code"] === "deletion_overdue" && n["item"] !== undefined) {
    return t`Notice: a deletion in ${tableOf(n["slot"])} (${idOf(n["item"])}) is past its time and not carried out yet (pending_show ${idOf(n["item"])} shows it)`;
  }
  if (n["code"] === "migration_progress" && n["target_sv"] !== undefined) {
    const where =
      n["item"] !== undefined
        ? t`pending_show ${idOf(n["item"])} shows it`
        : t`pending_list shows its items`;
    return t`Notice: ${tableOf(n["slot"])} is moving to schema v${count(n["target_sv"])}: ${count(n["done"])} of ${count(n["total"])} done (${where})`;
  }
  return t`Notice: ${untrusted(JSON.stringify(n))}`;
}

/** The ops a merged warning names at most; the rest are counted. */
const OPS_NAMED = 5;

/**
 * Warnings and notices (05 §4.3): one line each; notices at most 3. Warnings of one code on one
 * field (or none) are one line, with how many and which ops: a long write would otherwise give a
 * line for each op. The line gives their detail when it is the same for all of them; otherwise the
 * code's own sentence and the field, so that no one warning's values stand for the others'.
 * `unit` is what an op is called: "record" for `record_upsert`'s (05 §6 «Writing by source key»).
 */
function remindersOf(r: R, now: Date, unit: Unit = OP): Line[] {
  const out: Line[] = [];
  const sentences = warningsOf(unit);
  const groups = new Map<string, R[]>();
  for (const w of arr(r["warnings"]).map(obj)) {
    // A renamed warning is about one name: each name its own (two renames are not one note). A
    // rewritten expression is about one expression, and a local time a change of time moved or
    // chose is about one value: each its own line. A pending deletion too, with every op that
    // wrote to a row it affects or named one as a premise.
    const about =
      w["code"] === "renamed"
        ? [w["table"] ?? null, w["from"] ?? null, w["to"] ?? null]
        : w["code"] === "sql_rewritten"
          ? [w["line"] ?? null, w["from"] ?? null, w["to"] ?? null]
          : w["code"] === "local_time_shifted" || w["code"] === "local_time_ambiguous"
            ? [w["field"] ?? w["param"] ?? null, w["from"] ?? null, w["to"] ?? null]
            : w["code"] === "pending_deletion_on_target"
              ? (w["item"] ?? null)
              : // An Artifact's warning is about one place in its Spec (05 §6): each its own line.
                (w["field"] ?? w["path"] ?? null);
    const k = JSON.stringify([String(w["code"]), about]);
    groups.set(k, [...(groups.get(k) ?? []), w]);
  }
  for (const ws of groups.values()) {
    const first = ws[0] as R;
    const c = first["code"];
    const known = said(WARNINGS, c) !== undefined;
    if (!known) {
      for (const _ of ws) out.push(t`Note: ${untrusted(String(c))}`);
      continue;
    }
    if (ws.length === 1) {
      const at = int(first["op"]);
      const text = warningDetail(first, unit) ?? (said(sentences, c) as Part[]);
      out.push(
        t`Note (${codeIn(c, keysOf(WARNINGS))}${at !== undefined ? t`, ${unit.one} ${num(at)}` : []}${typeof first["path"] === "string" ? t`, at ${untrusted(first["path"])}` : []}): ${text}`,
      );
      continue;
    }
    // The same detail for all of them, as each would be drawn: drawn once.
    const drawn = ws.map((w) => {
      const d = warningDetail(w, unit);
      // Each drawing has a boundary number of its own: compared without it.
      return d === undefined
        ? undefined
        : render([d]).replace(/untrusted-data-[0-9a-f]{16}/g, "untrusted-data");
    });
    const same = drawn[0] !== undefined && drawn.every((d) => d === drawn[0]);
    const text = same
      ? (warningDetail(first, unit) as Part[])
      : first["field"] !== undefined
        ? t`${fieldOf(first["field"])}: ${said(sentences, c) as Part[]}`
        : (said(sentences, c) as Part[]);
    const ops = ws.map((w) => int(w["op"])).filter((n): n is number => n !== undefined);
    const named = ops.slice(0, OPS_NAMED).map((n) => [num(n)]);
    const more = ops.length > OPS_NAMED ? t` and ${num(ops.length - OPS_NAMED)} more` : [];
    const which = ops.length > 0 ? t`: ${join(named, t`, `)}${more}` : [];
    out.push(
      t`Note (${codeIn(c, keysOf(WARNINGS))}, ${num(ws.length)} times${ops.length > 0 ? t`, ${unit.many}` : []}${which}): ${text}`,
    );
  }
  for (const n of arr(r["notices"]).slice(0, 3)) out.push(noticeLine(obj(n), now));
  return out;
}

const FIELD_TYPES: ReadonlySet<string> = new Set<string>(CONTRACT_FIELD_TYPES);
const GRANULARITIES: ReadonlySet<string> = new Set<string>(CONTRACT_GRANULARITIES);

// --- catalog -----------------------------------------------------------------------------------

/** A table's kind and time type, as a catalog or a schema document gives them. */
function tableKind(tb: R): Part[] {
  const tm = obj(tb["time"]);
  // A linked table: fetched from its provider, read-only, an event table or one without time.
  const kind = tb["kind"] === "linked" ? t`linked · read-only` : t`base`;
  return tb["kind"] === "derived"
    ? t`derived · read-only`
    : tm["type"] === "event"
      ? t`${kind} · event, by ${fieldOf(tm["field"])}`
      : tm["type"] === "state"
        ? t`${kind} · state, by ${codeIn(tm["granularity"], GRANULARITIES)}`
        : t`${kind} · without time`;
}

/** The tables of a catalog's list page. */
const tablesIn = (r: R) =>
  arr(r["slots"]).reduce<number>((n, s) => n + arr(obj(s)["tables"]).length, 0);

const ROUNDING: ReadonlySet<string> = new Set<string>(ROUNDINGS);
const REF_TARGET: ReadonlySet<string> = new Set<string>(REF_TARGETS);

/**
 * A table's or field's display names (07 «Display names»; 05 §6 `slot_describe`): every language
 * given, by tag, `tag name` each, all of them inside one boundary (one pair of tags an object, not one a
 * language: a table of 200 fields stays within the result budget). None: nothing. slot_list does
 * not show them.
 */
function labelOf(v: unknown): Line {
  if (!isObj(v)) return [];
  // By tag, so the order is the label's own and not how it was stored (its JCS text sorts them).
  const entries = Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return entries.length > 0
    ? t` · label: ${untrusted(entries.map(([tag, name]) => `${tag} ${String(name)}`).join(", "))}`
    : [];
}

/**
 * ` · aliases: …` for a table or field that has aliases: stored text of the schema's author, all of
 * an object's inside one boundary, as its display names (05 §6 `slot_describe`); an alias holding a
 * comma or a double quote is quoted, so the list reads back one alias as one.
 */
function aliasesOf(v: unknown): Line {
  const aliases = arr(v);
  return aliases.length > 0 ? t` · aliases: ${untrusted(itemsText(aliases.map(String)))}` : [];
}

/** ` · aliases: …` of a table in slot_list (05 §6): each alias inside a boundary of its own. */
function aliasesListed(v: unknown): Line {
  const aliases = arr(v);
  return aliases.length > 0
    ? t` · aliases: ${join(
        aliases.map((a) => untrusted(String(a))),
        t`, `,
      )}`
    : [];
}

/** The rounding a field's precision takes when it names none (03-data-model 10 «Precision and rounding»). */
const DEFAULT_ROUNDING = "half_up";

/**
 * A field's type cell (05 §6 `slot_describe`): the type, its unit, its places as `2dp`, and its
 * rounding only when it is not the default.
 */
function fieldType(fd: R): Part[] {
  const unit = fd["unit"] !== undefined ? t` ${untrusted(String(fd["unit"]))}` : [];
  const p = obj(fd["precision"]);
  const scale = int(p["scale"]);
  const rounding =
    p["rounding"] !== undefined && p["rounding"] !== DEFAULT_ROUNDING
      ? t` ${codeIn(p["rounding"], ROUNDING)}`
      : [];
  const decimals = scale !== undefined ? t` ${num(scale)}dp${rounding}` : [];
  return t`${codeIn(fd["type"], FIELD_TYPES)}${unit}${decimals}`;
}

/**
 * A field's rules cell (05 §6 `slot_describe`): what the kernel checks of its values, before the
 * description: required, its range, its values, what it refers to; `-` when none.
 */
function fieldRules(fd: R): Part[] {
  const rules: Part[][] = [];
  if (fd["required"] === true) rules.push(t`required`);
  // Bounds as the schema gives them: decimal strings, shown as numbers when they are numbers.
  if (fd["min"] !== undefined) rules.push(t`≥ ${as(String(fd["min"]), num)}`);
  if (fd["max"] !== undefined) rules.push(t`≤ ${as(String(fd["max"]), num)}`);
  const values = arr(fd["values"]);
  if (values.length > 0)
    rules.push(
      t`one of ${join(
        values.map((v) => [untrusted(String(v))]),
        t`, `,
      )}`,
    );
  if (isObj(fd["ref"])) {
    const ref = fd["ref"];
    rules.push(t`refers to ${tableOf(ref["table"])} (${codeIn(ref["target"], REF_TARGET)})`);
  }
  return rules.length > 0 ? join(rules, t`, `) : t`-`;
}

/**
 * One row of a table's columns (05 §6 `slot_describe`): `name | type | rules | description`, the
 * description, aliases and display names last, inside their boundaries.
 */
function catalogField(fd: R): Line {
  return t`  ${fieldOf(fd["name"])} | ${fieldType(fd)} | ${fieldRules(fd)} | ${stored(String(fd["description"] ?? ""))}${aliasesOf(fd["aliases"])}${labelOf(fd["label"])}`;
}

/**
 * A linked table's facts from its provider (05 §6 `slot_list`; 04-contract «Reading linked tables»):
 * ` · from its provider, about 132 rows · … to …`, hints asked just now; or that it cannot tell them
 * now. Nothing for another table.
 */
function linkFactsOf(tb: R): Part[] {
  const link = obj(tb["link"]);
  if (!isObj(link["facts"])) return [];
  const f = link["facts"];
  if (f["unavailable"] === true)
    return t` · from its provider; its rows and time span cannot be told now`;
  const rows = f["rows"] !== undefined ? t`, about ${rowCount(f["rows"])}` : [];
  const span =
    f["earliest"] !== undefined && f["latest"] !== undefined
      ? t` · ${inZone(f["earliest"], tb["timezone"])} to ${inZone(f["latest"], tb["timezone"])}`
      : [];
  return t` · from its provider${rows}${span} (as it says now)`;
}

/**
 * A table's data profile (05 §3 `slot_list`): ` · 132 rows · 2026-03-02 to 2026-11-08`, and
 * after it, as a fact, the scale hint when the table has one: the lines are the ones the result
 * gives (no thousands separators, 05 §4.1). Nothing is said of a table without a profile.
 */
function profileOf(tb: R): Part[] {
  if (!isObj(tb["profile"])) return [];
  const p = tb["profile"];
  const range = obj(p["time_range"]);
  const tm = obj(tb["time"]);
  // An event table's range: both ends are values of the time field (instants as the slot's wall
  // clock, 05 §4.1). A state table's: the period of 05 §4.1, its `to` exclusive.
  const at = (x: unknown) =>
    typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) ? timeOf(x) : inZone(x, tb["timezone"]);
  const span = !isObj(p["time_range"])
    ? []
    : tm["type"] === "state"
      ? t` · ${periodOf({
          valid_from: range["from"],
          valid_to: range["to"] ?? null,
          ...(tm["granularity"] === "date" && typeof range["to"] === "string"
            ? { valid_to_inclusive: dayBefore(range["to"]) }
            : {}),
        })}`
      : t` · ${at(range["from"])} to ${at(range["to"])}`;
  const scale = obj(p["scale"]);
  const hint =
    scale["level"] === "large"
      ? t` · many rows (over ${count(scale["comfortable_rows"])}): writes and derived-table refreshes on this table are slower than on a small table`
      : scale["level"] === "beyond_tested"
        ? t` · beyond the tested range (tested up to ${count(scale["tested_rows"])} rows): writes, derived-table refreshes and reads at a past time may be much slower`
        : [];
  return t` · ${count(p["rows"])} ${p["rows"] === 1 ? t`row` : t`rows`}${span}${hint}`;
}

/**
 * What dropping a table does to its records, shared by slot_describe and slot_definition so the
 * two texts cannot drift apart (05 §6; 03-data-model 07 «Who confirms dropping a table»).
 */
const DROP_CONSEQUENCE = t`out of current reads; they stay in the history, and it cannot be made a current table again`;

/** The fixed note slot_definition gives when the schema document has at least one table (05 §6). */
const DROP_TABLE_NOTE = t`Dropping a table (drop_tables) takes its records ${DROP_CONSEQUENCE}. slot_describe gives each table's record count.`;

/**
 * Who a result is rendered for, as far as its text depends on it: an empty catalog's next step
 * depends on whether the credential sees every slot and may change schemas (05 §9 «Slot list» 4).
 */
export interface RenderFor {
  /** Its slots are limited to some (a connection scoped to them). */
  readonly scoped: boolean;
  /** It has `saveslot.schema` (`slot_create` is among its tools). */
  readonly schema: boolean;
  /** It has `saveslot.delete` (`deletion_apply` is among its tools); unknown when not given. */
  readonly delete?: boolean;
  /** It has `saveslot.write` (`record_write` is among its tools); unknown when not given. */
  readonly write?: boolean;
  /** It has `saveslot.artifact` (`artifact_get` is among its tools); unknown when not given. */
  readonly artifact?: boolean;
  /**
   * The local service serves it: an Artifact has no `link` there, and its place to open it is
   * `saveslot open /artifacts/{id}` (13-web-viewer/01-origins §2).
   */
  readonly local?: boolean;
  /**
   * The call's arguments, for what a result does not say of itself: which revision's Spec
   * artifact_get gives (its `rev`).
   */
  readonly args?: Readonly<Record<string, unknown>>;
}

/**
 * The next step when the credential sees no slot: the sentence `instructions` has in place of the
 * slot list (05 §9 «Slot list» 4), word for word (reads.test.ts checks they are the same).
 * Also in the catalog's answer, since not every host gives the model the server's instructions.
 */
export function noSlotsLine(who: RenderFor): Line {
  if (who.scoped) {
    return t`There are no slots in what this connection can see. A new slot is made by the user on the command line with saveslot slot create, or through a connection that can see every slot and change schemas.`;
  }
  return who.schema
    ? t`This user has no slots yet. When they ask for one, or to keep records of something, create it with slot_create (not on a mention, question or supposition; unsure: ask); plan it from a fitting guide (skill_read), then tell them its tables, fields and units: it takes effect at once. Show a plan first if they ask for one.`
    : t`This user has no slots yet; they make one on the command line with saveslot slot create.`;
}

/** A result given as JSON as written (05 §5): its lead, the JSON, and the lines after it. */
interface JsonResult {
  readonly json: true;
  readonly lead: Line[];
  /** What goes inside the boundary; the whole result when not given. */
  readonly body?: unknown;
  readonly tail?: Line[];
}

const AUTO_APPLY: ReadonlySet<string> = new Set<string>(AUTO_APPLY_CLASSES);

/**
 * Who set a slot's policy, as `actorOf` writes them, the name shown to POLICY_SETTER_SHOWN
 * characters and then `…`: what slot_definition's text takes for it does not depend on who set the
 * policy nor what they are called (contract-core `schemaDocumentBytes`).
 */
function setterOf(x: unknown): Part[] {
  const a = obj(x);
  const name = str(a["name"]);
  if (name === undefined) return actorOf(x);
  const cs = Array.from(name);
  if (cs.length <= POLICY_SETTER_SHOWN) return actorOf(x);
  return actorOf({ ...a, name: `${cs.slice(0, POLICY_SETTER_SHOWN).join("")}…` });
}

/**
 * The slot's policy, read-only, as a paragraph of its own (05 §6 `slot_definition`): the lines
 * of the CLI's `saveslot policy show`, the high-impact tables included, with the rule for values
 * in effect and the source ranks.
 */
function policyLines(x: unknown): Line[] {
  const p = obj(x);
  const auto = arr(p["auto_apply"]).map((c) => [codeIn(c, AUTO_APPLY)]);
  const rank = obj(p["rank"]);
  const high = arr(p["high_impact"]).map((h) => {
    const e = obj(h);
    const fields = arr(e["fields"]).map((f) => [untrusted(String(f))]);
    return t`${untrusted(String(e["table"] ?? ""))}${fields.length > 0 ? t` (${join(fields, t`, `)})` : []}`;
  });
  const only = arr(p["user_session_only"]).some(
    (e) => obj(e)["type"] === "schema_change" && obj(e)["decision"] === "confirm",
  );
  return [
    t`The slot's policy (read-only): version ${count(p["policy_version"])}, set by ${setterOf(p["set_by"])} at ${timeOf(p["set_at"])} in ${op(p["seq"])}`,
    auto.length > 0
      ? t`  take effect without confirmation: ${join(auto, t`, `)}`
      : t`  every schema change awaits confirmation`,
    p["undo_revoke_others"] === "user_confirms"
      ? t`  an Agent undoing or revoking what others wrote: needs the user's own confirmation`
      : t`  an Agent undoing or revoking what others wrote: takes effect at once`,
    only
      ? t`  a schema change awaiting confirmation that takes something away or changes it: only the user can confirm it, in person`
      : t`  a schema change awaiting confirmation that takes something away or changes it: any connection with saveslot.schema can confirm it`,
    high.length > 0
      ? t`  high impact besides the defaults: ${join(high, t`; `)}`
      : t`  high impact: the defaults only`,
    t`  value in effect: ${codeIn(p["effective_value_rule"], EFFECTIVE_VALUE)}; source ranks: user stated ${count(rank["user_stated"])}, agent inferred ${count(rank["agent_inferred"])}, miss ${count(rank["miss"])}`,
  ];
}

const EFFECTIVE_VALUE: ReadonlySet<string> = new Set(["keep_current"]);

function catalog(r: R, now: Date, who?: RenderFor): Line[] | JsonResult {
  need(
    (r["level"] === "schema" && isObj(r["document"])) ||
      (r["level"] === "table" && Array.isArray(r["tables"])) ||
      Array.isArray(r["slots"]),
  );
  if (r["level"] === "schema") {
    const doc = obj(r["document"]);
    // A draft's document is the version it would become (04-contract-types §4.2 `draft`).
    const which =
      r["draft"] !== undefined
        ? t`${tableOf(r["slot"])} · schema v${count(r["sv"])} as draft ${idOf(r["draft"])} would make it`
        : t`${tableOf(r["slot"])} · schema v${count(r["sv"])}`;
    return {
      json: true,
      lead: [
        // For a credential that can submit a draft, how to change the schema and what dropping a
        // table does (05 §5 «A JSON source result», §6): slot_definition is listed only with
        // saveslot.schema, yet a credential without it may call it by name (05 §1).
        who?.schema === true
          ? t`${which}: the full schema document, as JSON. To change the schema, edit this document and submit it without the tags.`
          : t`${which}: the full schema document, as JSON.`,
        ...(who?.schema === true && arr(doc["tables"]).length > 0 ? [DROP_TABLE_NOTE] : []),
      ],
      // Only the document inside the boundary: what slot_change takes back (05 §6).
      body: r["document"],
      tail: [...(isObj(r["policy"]) ? policyLines(r["policy"]) : []), ...remindersOf(r, now)],
    };
  }
  if (r["level"] === "table") {
    const out: Line[] = [];
    let slotShown: string | undefined;
    for (const x of arr(r["tables"])) {
      const tb = obj(x);
      // The slot's line once for its tables in a row: not again before each table of it.
      const head = JSON.stringify([tb["slot"], tb["sv"], tb["timezone"]]);
      if (head !== slotShown) {
        out.push(
          t`${tableOf(tb["slot"])} · schema v${count(tb["sv"])} · ${untrusted(String(tb["timezone"] ?? ""))}`,
        );
        slotShown = head;
      }
      // The header: what the kernel says of the table, then the author's text (05 §6).
      out.push(
        t`Table ${tableOf(tb["table"])} (${tableKind(tb)})${profileOf(tb)}${linkFactsOf(tb)} · ${stored(String(tb["description"] ?? ""))}${aliasesOf(tb["aliases"])}${labelOf(tb["label"])}`,
      );
      // Only a base table has records of its own to lose (07 «Who confirms dropping a table»), and
      // only a credential that may drop tables is told (05 §6); when who is not given, it is said.
      const rows = obj(tb["profile"])["rows"];
      const base = tb["kind"] !== "derived" && tb["kind"] !== "linked";
      if (who?.schema !== false && base && typeof rows === "number" && rows > 0) {
        out.push(
          t`  dropping it takes its ${count(rows)} ${rows === 1 ? t`row` : t`rows`} ${DROP_CONSEQUENCE}`,
        );
      }
      const fields = arr(tb["fields"]);
      if (fields.length > 0) {
        out.push(t`  Columns (name | type | rules | description):`);
        for (const f of fields) out.push(catalogField(obj(f)));
      }
      const rules: Line[] = [];
      const key = arr(tb["entity_key"]);
      if (key.length > 0) rules.push(t`  entity key: ${join(key.map(fieldOf), t`, `)}`);
      // The source key (05 §6 `slot_list` «External key»), its fields as the table declares them.
      const source = arr(tb["external_key"]);
      if (source.length > 0) rules.push(t`  source key: ${join(source.map(fieldOf), t` + `)}`);
      // What the table declares, as declared: a new row matching one group is saved and flagged.
      for (const g of arr(tb["duplicate_keys"])) {
        rules.push(t`  duplicate keys: ${join(arr(g).map(fieldOf), t` + `)}`);
      }
      for (const g of arr(tb["together"])) {
        rules.push(t`  conflict unit: ${join(arr(g).map(fieldOf), t` + `)}`);
      }
      // A derived table's rule: its ID and version, and the base fields it depends on.
      if (isObj(tb["rule"])) {
        const rule = tb["rule"];
        const deps = arr(rule["depends_on"]);
        rules.push(
          t`  rule ${as(String(rule["id"] ?? ""), name)} v${count(rule["version"])}${
            deps.length > 0 ? t` · depends on ${join(deps.map(tableOf), t`, `)}` : []
          }`,
        );
      }
      if (rules.length > 0) out.push(t`  Table rules:`, ...rules);
    }
    return [...out, ...remindersOf(r, now)];
  }
  const out: Line[] = [];
  for (const s of arr(r["slots"])) {
    const slot = obj(s);
    // The slot's description after its time zone, inside the boundary (05 §6 `slot_list`).
    const described =
      typeof slot["description"] === "string" ? t` · ${stored(slot["description"])}` : [];
    // A migration under way (04-contract-types §4.2 `migration`): to which version; a failed
    // build's item, which says why.
    const m = obj(slot["migration"]);
    const migrating = !isObj(slot["migration"])
      ? []
      : m["state"] === "failed" && m["item"] !== undefined
        ? t` · migrating to schema v${count(m["target_sv"])}: it failed; pending_show ${idOf(m["item"])} says why`
        : t` · migrating to schema v${count(m["target_sv"])}`;
    out.push(
      t`${tableOf(slot["slot"])} · schema v${count(slot["sv"])} · ${untrusted(String(slot["timezone"] ?? ""))}${described}${migrating}`,
    );
    const hints = hintsOf(slot["hints"]);
    if (hints.length > 0) out.push(t`  ${hints}`);
    for (const x of arr(slot["tables"])) {
      const tb = obj(x);
      const kind =
        tb["kind"] === "derived"
          ? t`derived · read-only`
          : tb["kind"] === "linked"
            ? t`linked · read-only`
            : t`base`;
      out.push(
        t`  ${tableOf(tb["table"])} (${kind}) ${stored(String(tb["description"] ?? ""))}${aliasesListed(tb["aliases"])}`,
      );
    }
  }
  const omitted = int(r["hints_omitted"]) ?? 0;
  if (omitted > 0)
    out.push(
      omitted === 1
        ? t`1 slot on this page has no hints listed this time; list again, or list that slot alone, to see them.`
        : t`${num(omitted)} slots on this page have no hints listed this time; list again, or list those slots alone, to see them.`,
    );
  // With no credential to go by, the bare fact; on MCP the credential's next step (05 §6).
  if (out.length === 0) out.push(who === undefined ? t`No slots yet.` : noSlotsLine(who));
  return [...out, ...pageOf(r, tablesIn(r), () => t`tables`, "catalog"), ...remindersOf(r, now)];
}

/** The orders of magnitude of a slot's rows (04-contract-types §4.2 `hints.rows_about`). */
const ROWS_ABOUT: ReadonlySet<string> = new Set(["<10", "10+", "100+", "1k+", "10k+", "100k+"]);

/**
 * A slot's hints on a line of their own (05 §6 `slot_list`): `common: …` (the values joined, one
 * holding a comma or a quote quoted, the whole string inside the boundary), `latest: <date>`, `about 1k+ rows`; the ones there are none of
 * left out. Empty when the slot has no hints.
 */
function hintsOf(x: unknown): Part[] {
  if (!isObj(x)) return [];
  const parts: Part[][] = [];
  const common = arr(x["common"]).map((v) => String(v));
  if (common.length > 0) parts.push(t`common: ${untrusted(itemsText(common))}`);
  if (typeof x["latest"] === "string") parts.push(t`latest: ${time(x["latest"])}`);
  if (typeof x["rows_about"] === "string")
    parts.push(t`about ${ownWords(x["rows_about"], ROWS_ABOUT)} rows`);
  return join(parts, t` · `);
}

// --- query and history --------------------------------------------------------------------------

/**
 * The entity a page of a state table's rows is all of, by its key (05 §6 `record_read`:
 * "entity"); undefined when the page holds more than one entity, or rows without one. The business
 * range the read asked for is not in the result, so the first line does not say it.
 */
function oneEntity(rows: readonly unknown[]): unknown {
  const entities = new Set(rows.map((x) => obj(x)["entity"]));
  const first = obj(rows[0]);
  return entities.size === 1 && first["entity"] !== undefined && isObj(first["entity_key"])
    ? first["entity_key"]
    : undefined;
}

/**
 * What reading a linked table used (05 §6 `record_read`; 04-contract «Reading linked tables»): the range
 * asked of its provider, whether it was the default window, and what the provider filtered out for
 * this caller, its reason as outside text.
 */
function linkedOf(x: unknown, of: "query" | "sql" | "lookup" = "query"): Line[] {
  if (!isObj(x)) return [];
  const range = obj(x["range"]);
  // sql (05 §6 `record_sql`): which table, and another range asked after its name; fetched
  // whole for a derived table computed from it, no range at all.
  const which = of === "sql" ? t`${tableOf(x["table"])}: ` : [];
  const another =
    of === "sql"
      ? t`add FOR VALID_TIME FROM … TO … after the table's name`
      : of === "lookup"
        ? t`give period`
        : t`pass valid_from and valid_to`;
  const asked =
    x["whole"] === true
      ? t`all of it, with no time range (fetched whole for a derived table computed from it)`
      : isObj(x["range"])
        ? t`${stored(String(range["from"]))} to ${range["to"] !== undefined ? stored(String(range["to"])) : t`now and on`}`
        : t`no time range (a table with no time)`;
  const hours = int(x["default_window_hours"]);
  const last =
    hours === undefined
      ? []
      : hours % 24 === 0
        ? t`the last ${num(hours / 24)} days`
        : t`the last ${num(hours)} hours`;
  // In sql the fetch may be wider than the default window (another reference's range, or the table
  // fetched whole for a rule): the references with no time condition keep it all the same.
  const window =
    hours === undefined
      ? []
      : of === "sql"
        ? t` (the references with no time condition keep ${last}; ${another} for another range)`
        : t` (no time condition given: ${last}; ${another} for another range)`;
  const out: Line[] = [
    t`${which}Fetched from its provider just now, for ${asked}${window}; rows of a linked table have no ver and may differ next time.`,
  ];
  for (const f of arr(x["filtered"])) {
    const g = obj(f);
    const span =
      g["from"] !== undefined || g["to"] !== undefined
        ? t` ${g["from"] !== undefined ? stored(String(g["from"])) : t`…`} to ${g["to"] !== undefined ? stored(String(g["to"])) : t`…`}`
        : [];
    const withheld = arr(g["fields"]).map((n) => String(n));
    out.push(
      t`Not shown to you by the provider${span}${withheld.length > 0 ? t`, fields ${stored(withheld.join(", "))}` : []}: ${stored(String(g["reason"] ?? ""))}${g["reason_truncated"] === true ? t` (cut)` : []}`,
    );
  }
  return out;
}

function query(r: R, now: Date): Line[] {
  need(Array.isArray(r["rows"]) && typeof r["table"] === "string");
  const rows = arr(r["rows"]);
  const entity = oneEntity(rows);
  return [
    t`${tableOf(r["table"])} · ${tableOf(r["slot"])} schema v${count(r["sv"])}${entity !== undefined ? t` · entity ${namedValues(entity)}` : []} · ${rowsOfTotal(rows.length, r["total"])}`,
    ...columnsOf(rows),
    ...rowsOf(rows),
    // Rows in a stretch an executed deletion erased are not listed (04-contract-types §4.2).
    ...(r["partially_deleted"] === true
      ? [t`Rows that lie at this moment in a stretch a deletion erased are left out.`]
      : []),
    ...linkedOf(r["linked"]),
    ...pageOf(
      r,
      rows.length,
      () => t`rows`,
      "query",
      () => t`pass order with one of its time fields and dir desc`,
    ),
    ...remindersOf(r, now),
  ];
}

// --- sources ------------------------------------------------------------------------------------

const KINDS: ReadonlySet<string> = new Set<string>(SOURCE_KINDS);
const LEVELS: ReadonlySet<string> = new Set<string>(SOURCE_LEVELS);
// What a source was to a target: its value, its operation, or only its interval (the contract's
// `SourcesGetResult.produced[].role`; a role it does not name fails to compile here).
type Role = NonNullable<SourcesGetResult["produced"]>[number]["role"];
const ROLES: ReadonlySet<string> = new Set(
  Object.keys({ value: true, operation: true, interval: true } satisfies Record<Role, true>),
);
/** How a source served a target, as a phrase. */
const roleOf = (role: unknown): Part[] =>
  role === "interval"
    ? t`as the source of its interval`
    : role === "value" || role === "operation"
      ? t`as its ${codeIn(role, ROLES)} source`
      : t`as ${codeIn(role, ROLES)}`;

/** A source's kind, with the correction mark (a mark, not a kind: 05 §6 `source_find`). */
const kindOf = (s: R): Part[] =>
  t`${codeIn(s["kind"], KINDS)}${s["correction"] === true ? t` (correction)` : []}`;

/** A file reference: its name, type and size, each as stored. */
const fileRef = (f: R): Part[] =>
  t`file ${stored(String(f["name"] ?? ""))} (${stored(String(f["mime"] ?? ""))}, ${num(Number(f["size"] ?? 0))} bytes)`;

/**
 * Until when a pending deletion can be cancelled, or why it no longer can (04-contract-types
 * `CancelLimit`). `due`: when it is carried out itself.
 */
function cancelWhen(x: R, due: unknown): Part[] {
  if (!isObj(x["uncancellable"]))
    return t`can be cancelled until ${timeOf(x["cancellable_until"] ?? due)}, unless a row it changes is written to`;
  const u = x["uncancellable"];
  // A reason of a later version is not known here: said without one.
  const why =
    u["reason"] === "row_erased"
      ? t`: another deletion of the same row (${idOf(u["deletion"])}) was carried out`
      : u["reason"] === "row_written"
        ? t`: ${op(u["op"])} wrote to a row it changes`
        : [];
  return t`can no longer be cancelled${why}; what it deletes is erased at ${timeOf(due)}`;
}

/** The other deletion that ends it sooner, where one does. */
function cancelSooner(x: R, indent: Part[] = []): Line[] {
  if (x["cancellable_until"] === undefined) return [];
  return [
    t`${indent}Another deletion of the same row (${idOf(x["cancellable_until_by"])}) is carried out at ${timeOf(x["cancellable_until"])}, and this one can no longer be cancelled after it. To keep this content, cancel before that.`,
  ];
}

/** A source pending deletion or removed: its state, in place of its content. */
function deletionOf(d: unknown): Part[] | undefined {
  if (!isObj(d)) return undefined;
  if (d["state"] === "pending")
    return d["overdue"] === true
      ? t`pending deletion (${idOf(d["item"])}, overdue: its grace period ended ${timeOf(d["expires_at"])}, not carried out yet; it will be tried again)`
      : t`pending deletion (${idOf(d["item"])}, ${cancelWhen(d, d["expires_at"])})`;
  const why = said(REMOVED_WHY, d["reason"]);
  return t`deleted (${timeOf(d["at"])}${why !== undefined ? t`, ${why}` : d["reason"] !== undefined ? t`, ${untrusted(String(d["reason"]))}` : []})`;
}

/** Why a source was removed (04-contract-types `TombstoneReason`), in words. */
const REMOVED_WHY = textsBy<TombstoneReason>({
  expiry: () => t`its deletion was carried out`,
  restore_backfill: () => t`deleted before a backup was restored`,
  import_placeholder: () => t`already deleted in the data imported`,
});

/**
 * `source_find` (05 §6): a list or a search, a line a source (its ID, kind, slot, when it
 * was recorded, the writer, and the start of its text or its file; its state when it is pending
 * deletion or removed); or one source, with its text or file and what it produced. What was stored
 * goes inside the boundary.
 */
function sources(r: R, now: Date, who?: RenderFor): Line[] {
  // `mode: "deletion_preview"` gives the operation `deletion_preview`'s result (05 §1).
  if (typeof r["confirm"] === "string" && isObj(r["totals"]))
    return r["kind"] === "slot" ? slotDeletionPreview(r) : deletionPreview(r, now, who);
  if (r["mode"] === "get") {
    need(typeof r["id"] === "string");
    const out: Line[] = [
      t`${idOf(r["id"])} ${kindOf(r)} · ${tableOf(r["slot"])} · level ${codeIn(r["level"], LEVELS)} · recorded ${timeOf(r["recorded_at"])} by ${actorOf(r["actor"])}${r["stated_at"] !== undefined ? t` · said at ${timeOf(r["stated_at"])}` : []}`,
    ];
    const gone = deletionOf(r["deletion"]);
    if (gone !== undefined) return [...out, t`  ${gone}`, ...remindersOf(r, now)];
    if (r["text"] !== undefined) out.push(t`  Text: ${stored(String(r["text"]))}`);
    if (isObj(r["file"])) {
      const f = obj(r["file"]);
      out.push(t`  ${fileRef(f)}, sha256 ${stored(String(f["sha256"] ?? ""))}`);
      if (f["origin"] !== undefined) out.push(t`    origin: ${stored(String(f["origin"]))}`);
      if (f["excerpt"] !== undefined) out.push(t`    excerpt: ${stored(String(f["excerpt"]))}`);
    }
    const produced = arr(r["produced"]);
    if (produced.length === 0) out.push(t`  It produced nothing in the tables you can see.`);
    else {
      out.push(t`  It produced:`);
      for (const p of produced) {
        const e = obj(p);
        const fields = arr(e["fields"]);
        out.push(
          t`    ${targetOf(e["target"])} in ${op(e["seq"])}: ${fields.length > 0 ? join(fields.map(fieldOf), t`, `) : t`the row`}, ${roleOf(e["role"])}`,
        );
      }
      // At most 50 listed, the earliest; no paging (04-contract-types `SourcesGetResult`).
      const total = r["produced_total"];
      if (typeof total === "number" && total > produced.length)
        out.push(t`    ${num(total - produced.length)} more not listed`);
    }
    return [...out, ...remindersOf(r, now)];
  }
  need(Array.isArray(r["sources"]));
  const items = arr(r["sources"]);
  // The count, of the total when it differs; latest first when more follow. Not "the latest n": a
  // later page is not (05 §4 `source_find`).
  const total =
    typeof r["total"] === "number" && r["total"] !== items.length ? r["total"] : undefined;
  const out: Line[] = [
    t`${num(items.length)}${total !== undefined ? t` of ${num(total)}` : []} sources${r["mode"] === "search" ? t` found` : []}${str(r["next_cursor"]) !== undefined ? t`, latest first` : []}`,
  ];
  for (const it of items) {
    const s = obj(it);
    const gone = deletionOf(s["deletion"]);
    const said =
      gone !== undefined
        ? t` · ${gone}`
        : s["excerpt"] !== undefined
          ? t` · ${stored(String(s["excerpt"]))}`
          : isObj(s["file"])
            ? t` · ${fileRef(obj(s["file"]))}`
            : [];
    out.push(
      t`${idOf(s["id"])} ${kindOf(s)} · ${tableOf(s["slot"])} · ${timeOf(s["recorded_at"])} · ${actorOf(s["actor"])}${said}`,
    );
  }
  return [...out, ...pageOf(r, items.length, () => t`sources`, "sources"), ...remindersOf(r, now)];
}

/** The marks over the rows a statement read (05 §6 `record_sql`): how many, and where to look. */
function sqlMarksOf(x: unknown): Line[] {
  if (!isObj(x)) return [];
  const counts: Part[][] = [];
  for (const [k, label] of [
    ["disputed", () => t`disputed`],
    ["awaiting", () => t`awaiting confirmation`],
    ["flagged", () => t`flagged`],
    ["premise_changed", () => t`with a changed premise`],
    ["possibly_affected", () => t`possibly affected since this connection read them`],
  ] as const) {
    const n = int(own(x, k));
    if (n !== undefined && n > 0) counts.push(t`${num(n)} ${label()}`);
  }
  const lines: Line[] = [];
  if (counts.length > 0) {
    const items = arr(own(x, "items"));
    const listed = items.length > 0 ? t` (${join(items.map(idOf), t`, `)})` : [];
    lines.push(
      t`⚠ Among the rows this result read: ${join(counts, t`, `)}${listed}. To look at them row by row, use record_read.`,
    );
  }
  if (own(x, "partially_deleted") === true) {
    lines.push(
      t`⚠ Part of the data at this instant has since been deleted; the result leaves it out.`,
    );
  }
  return lines;
}

/**
 * `record_sql` (05 §4, §6): the slots read with their schema versions, the marks over the rows
 * read, then the table inside one boundary: the columns (a quantity's with its unit) and a line
 * per row. No next page over MCP (05 §3): when there are more rows, the text says so.
 */
function sql(r: R, now: Date): Table {
  need(isObj(r["sv"]) && Array.isArray(r["columns"]) && Array.isArray(r["rows"]));
  const columns = arr(r["columns"]).map(obj);
  const rows = arr(r["rows"]);
  need(rows.every((x) => Array.isArray(x) && x.length === columns.length));
  need(columns.every((c) => typeof c["name"] === "string"));
  const slots = Object.entries(obj(r["sv"])).map(([s, v]) => t`${tableOf(s)} schema v${count(v)}`);
  const more = r["next_cursor"] !== undefined || isObj(r["truncated"]);
  const total = int(r["total"]);
  // Without a total the count shown must not read as all of them (05 §6).
  const shown =
    more && total === undefined
      ? t`the first ${rowCount(rows.length)}`
      : rowsOfTotal(rows.length, total);
  return {
    table: true,
    lead: [t`${join(slots, t`, `)} · ${shown}`, ...sqlMarksOf(r["marks_summary"])],
    header: columns.map((c) => {
      const unit = str(c["unit"]);
      return unit !== undefined ? `${String(c["name"])} (${unit})` : String(c["name"]);
    }),
    rows: rows as readonly (readonly unknown[])[],
    // What each linked table read used, before the note on more rows; kept however few rows the
    // budget shows (05 §6 `record_sql`).
    tail: [
      ...arr(r["linked"]).flatMap((x) => linkedOf(x, "sql")),
      ...(more
        ? [
            total !== undefined
              ? t`Showing the first ${num(rows.length)} of ${num(total)} rows${cutAt(r)}. Add conditions or aggregate (max_rows is at most 1,000)${latestOf(r, sqlLatest)}.`
              : t`Showing the first ${rowCount(rows.length)}${cutAt(r)}; there are more. Add conditions or aggregate (max_rows is at most 1,000)${latestOf(r, sqlLatest)}.`,
          ]
        : []),
      ...remindersOf(r, now),
    ],
  };
}

// --- saveslot_lookup (05 §6) ----------------------------------------------------------------------

/** A decimal the service computed; untrusted when it is not one. */
const decOf = (x: unknown): Part => as(String(x ?? ""), num);

/** What a word matched: "food → category = food", "spending → a table alias". */
function matchOf(m: R): Part[] {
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
    case "text_value":
      return t`${term} → ${fieldOf(m["field"])} = ${untrusted(String(m["value"] ?? ""))}`;
    default:
      return [term];
  }
}

const matchedOf = (xs: unknown): Part[] => join(arr(xs).map(obj).map(matchOf), t`; `);

/** "3 rows · duration total 165 min · average 55 min · lowest 40 min · highest 70 min". */
function summaryOf(s: R, state: boolean): Part[] {
  const n = int(s["count"]) ?? 0;
  const head = state
    ? t`${num(n)} ${n === 1 ? t`segment` : t`segments`}`
    : t`${num(n)} ${n === 1 ? t`row` : t`rows`}`;
  const parts: Part[][] = [head];
  for (const f of arr(s["fields"]).map(obj)) {
    const unit = str(f["unit"]);
    const u = unit !== undefined ? t` ${untrusted(unit)}` : [];
    for (const [k, label] of [
      ["sum", () => t`total`],
      ["avg", () => t`average`],
      ["min", () => t`lowest`],
      ["max", () => t`highest`],
    ] as const) {
      if (f[k] === undefined) continue;
      parts.push(
        k === "sum"
          ? t`${fieldOf(f["field"])} ${label()} ${decOf(f[k])}${u}`
          : t`${label()} ${decOf(f[k])}${u}`,
      );
    }
  }
  return join(parts, t` · `);
}

/** A candidate table: its name, description, the words that matched, and how to call again. */
const candidateOf = (c: R): Line =>
  t`${tableOf(c["table"])}: ${untrusted(String(c["description"] ?? ""))}${
    arr(c["matched"]).length > 0 ? t` (matched: ${matchedOf(c["matched"])})` : []
  } · about: "${tableOf(c["table"])}"`;

/**
 * A statement that ran, and its parameters, both inside the boundary: the statement holds names a
 * renderer cannot tell from words put in its place.
 */
const statementOf = (label: string, q: unknown): Line[] => {
  const x = obj(q);
  if (typeof x["sql"] !== "string") return [];
  return [
    t`${label === "summary" ? t`SQL (summary)` : label === "groups" ? t`SQL (groups)` : label === "rows" ? t`SQL (rows)` : t`SQL (latest)`}: ${untrusted(x["sql"])}`,
    t`Parameters: ${untrusted(JSON.stringify(arr(x["params"])))}`,
  ];
};

/**
 * `saveslot_lookup` (05 §6): by `status`, none of them an error. Answered: the table and the
 * period, the words matched, the summary, the groups, the latest rows (as `saveslot_sql`'s table),
 * then the statements that ran.
 */
function lookup(r: R, now: Date): Line[] | Table {
  if (r["status"] === "ambiguous") {
    return [
      t`More than one table matched; call again with \`about\` as one of them:`,
      ...arr(r["candidates"]).map(obj).map(candidateOf),
      ...remindersOf(r, now),
    ];
  }
  if (r["status"] === "no_match") {
    const closest = arr(r["closest"]).map(obj);
    const slots = arr(r["slots"]).map(obj);
    const omitted = int(r["slots_omitted"]);
    return [
      t`No table matched.`,
      ...(closest.length > 0
        ? [t`Closest:`, ...closest.map(candidateOf)]
        : [
            t`This user's slots:`,
            ...slots.map(
              (s) =>
                t`${tableOf(s["slot"])}${
                  s["description"] !== undefined ? t` (${untrusted(String(s["description"]))})` : []
                }: ${join(arr(s["tables"]).map(tableOf), t`, `)}`,
            ),
            ...(omitted !== undefined && omitted > 0 ? [t`${num(omitted)} more slots`] : []),
          ]),
      ...remindersOf(r, now),
    ];
  }
  need(r["status"] === "answered" && isObj(r["summary"]) && isObj(r["queries"]));
  const p = obj(r["period"]);
  const when = isObj(r["period"])
    ? t`${timeOf(p["from"])} to ${timeOf(p["to"])} (${untrusted(String(p["timezone"] ?? ""))})${
        p["applied"] === false ? t`, not applied` : []
      }`
    : t`all of it`;
  const state = obj(r["time"])["type"] === "state";
  const summary = obj(r["summary"]);
  const n = int(summary["count"]) ?? 0;
  const lead: Line[] = [t`${tableOf(r["table"])} · ${when}`];
  if (arr(r["matched"]).length > 0) lead.push(t`Matched: ${matchedOf(r["matched"])}`);
  lead.push(...sqlMarksOf(r["marks_summary"]));
  if (n === 0) {
    lead.push(
      r["latest"] !== undefined
        ? t`No records in this period; the latest one is ${timeOf(r["latest"])}.`
        : t`No records.`,
    );
  } else lead.push(summaryOf(summary, state));
  const groups = arr(r["groups"]).map(obj);
  if (groups.length > 0) {
    if (r["groups_truncated"] === true)
      lead.push(
        t`Only the first ${num(groups.length)} groups are shown. Use a shorter period to see later groups.`,
      );
    lead.push(t`By period:`);
    for (const g of groups) lead.push(t`${timeOf(g["from"])}: ${summaryOf(g, false)}`);
  }
  lead.push(...arr(r["linked"]).flatMap((x) => linkedOf(x, "lookup")));
  const q = obj(r["queries"]);
  const tail: Line[] = [
    ...statementOf("summary", q["summary"]),
    ...statementOf("groups", q["groups"]),
    ...statementOf("rows", q["rows"]),
    ...statementOf("latest", q["latest"]),
    t`Changed, a statement goes to record_sql to ask further.`,
    ...remindersOf(r, now),
  ];
  const rows = obj(r["rows"]);
  if (!Array.isArray(rows["rows"]) || !Array.isArray(rows["columns"])) return [...lead, ...tail];
  const columns = arr(rows["columns"]).map(obj);
  const list = arr(rows["rows"]);
  need(list.every((x) => Array.isArray(x) && x.length === columns.length));
  const cut = isObj(r["truncated"]);
  lead.push(
    cut
      ? t`Latest ${rowCount(list.length)} (fewer shown to fit):`
      : t`Latest ${rowCount(list.length)}:`,
  );
  return {
    table: true,
    lead,
    header: columns.map((c) => {
      const unit = str(c["unit"]);
      return unit !== undefined ? `${String(c["name"])} (${unit})` : String(c["name"]);
    }),
    rows: list as readonly (readonly unknown[])[],
    tail,
  };
}

/** A version's intent (04-contract-types §5.1 `VersionIntent`). */
const INTENTS: ReadonlySet<string> = new Set<string>(VERSION_INTENTS);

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

/** The sources of a change: IDs and, when expanded, the words (untrusted). */
function sourcesOf(x: unknown): Part[] {
  const s = obj(x);
  const parts: Part[][] = [];
  for (const v of arr(s["value"])) {
    const src = obj(v);
    const text =
      src["text"] !== undefined && src["removed"] !== true
        ? t` ${stored(String(src["text"]))}`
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

/**
 * How a write came about, when not by a plain write (05 §6 `history_show`: "one triggered by
 * `resolve`, a deletion or an undo states the reason"): resolving an item with a decision, or
 * undoing an operation. Any other shape is shown as written, inside the boundary.
 */
function viaOf(x: unknown): Part[] {
  if (x === undefined) return [];
  const v = obj(x);
  if (Object.hasOwn(v, "resolve") && Object.keys(v).length === 2 && Object.hasOwn(v, "decision")) {
    return t`, resolving ${idOf(v["resolve"])} with ${codeIn(v["decision"], DECISIONS)}`;
  }
  if (Object.hasOwn(v, "undo") && Object.keys(v).length === 1) return t`, undoing ${op(v["undo"])}`;
  return t`, by ${stored(JSON.stringify(x))}`;
}

/**
 * An entry's intent and how it came about. An undo records the caller's intent, or the undone
 * write's when the caller gave none (09-event-format), so "revoke" alone could read as a revoke
 * where the row came back: an undo leads with what it undoes, and says the intent is as recorded.
 */
function intentOf(x: R): Part[] {
  const v = obj(x["via"]);
  if (Object.hasOwn(v, "undo") && Object.keys(v).length === 1) {
    return t`undo of ${op(v["undo"])} (recorded as ${codeIn(x["intent"], INTENTS)})`;
  }
  return t`${codeIn(x["intent"], INTENTS)}${viaOf(x["via"])}`;
}

/** How many of a task's other reads are named; the rest are counted (`other_reads` has no limit). */
const OTHER_READS_NAMED = 3;

/**
 * A task's other reads of the target (`as_of: task:…`, 04-contract `other_reads`, latest first):
 * the latest few by name, so that one of them can be seen, and how many in all; this is the last.
 * A task label run again and again reads a row many times and the reads are kept, so the list is
 * not given whole. Read IDs and numbers are saveslot's own.
 */
function otherReadsOf(r: R): Line[] {
  const reads = arr(r["other_reads"]).map(obj);
  if (reads.length === 0) return [];
  const each = reads
    .slice(0, OTHER_READS_NAMED)
    .map((x) => t`${idOf(x["read"])} (${op(x["seq"])}, ${inZone(x["at"], r["timezone"])})`);
  const which = reads.length > OTHER_READS_NAMED ? t`, the latest` : [];
  return [
    t`This task read it ${num(reads.length)} more ${reads.length === 1 ? t`time` : t`times`}${which}: ${join(each, t`, `)}; this is the last; to see one of them, give as_of read:${idOf(reads[0]?.["read"])}.`,
  ];
}

function history(r: R, now: Date, who?: RenderFor): Line[] {
  if (r["mode"] === "changes") return changesOf(r, now);
  need(Array.isArray(r["entries"]) || (r["mode"] === "as_of" && Array.isArray(r["rows"])));
  if (r["mode"] === "as_of") {
    const at = obj(r["as_of"]);
    const rows = arr(r["rows"]);
    // valid_at is taken on state tables only: an empty result then says no stretch held it, not
    // that the entity did not exist (05 §6 `history_as_of`).
    const validAt = who?.args?.["valid_at"];
    return [
      // Before the first operation (`seq` 0) there is no moment to give (04-contract `as_of`).
      t`As of ${op(at["seq"])}${at["recorded_at"] !== undefined ? t` (${inZone(at["recorded_at"], r["timezone"])})` : []} · schema v${count(r["sv"])}`,
      ...otherReadsOf(r),
      ...(rows.length > 0
        ? [...columnsOf(rows), ...rowsOf(rows, true)]
        : r["partially_deleted"] === true
          ? []
          : typeof validAt === "string"
            ? [
                t`Nothing recorded then holds ${untrusted(validAt)}: the entity had no records yet, or had no value at that moment; read without valid_at to see all its stretches then.`,
              ]
            : [t`It did not exist yet.`]),
      // Left out for what a deletion removed (04-contract `history` as_of): not "nothing then".
      ...(r["partially_deleted"] === true
        ? [t`Part of what was recorded then has since been deleted and is left out.`]
        : []),
      ...pageOf(r, rows.length, () => t`rows`, "history"),
      ...remindersOf(r, now),
    ];
  }
  const entries = arr(r["entries"]);
  const out: Line[] = [
    t`${targetOf(r["target"])} · current ver=${idOf(r["ver"])} · ${ofTotal(entries.length, r["total"])} changes`,
    // A stretch of record time an executed deletion erased (04-contract-types `TimelineResult`):
    // the changes right after it give no before; not "no value then".
    ...(r["partially_deleted"] === true
      ? [
          t`A deletion erased part of this record's history: the changes right after it do not show the value before.`,
        ]
      : []),
  ];
  for (const e of entries) {
    const x = obj(e);
    // A field changed over several stretches of a state table is an array: one part per stretch.
    const fields = Object.entries(obj(x["fields"])).map(([f, v]) =>
      join(
        (Array.isArray(v) ? v : [v]).map((p) => {
          const c = obj(p);
          const change = Object.hasOwn(c, "before")
            ? t`${fieldValue(c["before"])} → ${fieldValue(c["after"])}`
            : fieldValue(c["after"]);
          const period = isObj(c["valid"]) ? t` (${periodOf(c["valid"])})` : [];
          // The words of `history_changes`; without `exists`, only that existence is what changed.
          if (f === "*")
            return t`${typeof c["exists"] !== "boolean" ? fieldOf(f) : c["exists"] ? t`restored` : t`revoked`}${period}${resultOf(c["result"])}${sourcesOf(c["sources"])}`;
          return t`${fieldOf(f)} ${change}${period}${resultOf(c["result"])}${sourcesOf(c["sources"])}`;
        }),
        t`; `,
      ),
    );
    // The widest interval of the write (05 §4.3), on state tables.
    const period = isObj(x["valid"]) ? t` (${periodOf(x["valid"])})` : [];
    // A restatement or a clearing writes no field: said for what it is.
    const premises = Array.isArray(x["premises"]) ? arr(x["premises"]) : undefined;
    const none =
      premises === undefined
        ? t`no change`
        : premises.length === 0
          ? t`premises cleared`
          : t`premises restated`;
    // Fields dropped since are not in `fields` (04-contract-types `TimelineEntry.dropped_fields`).
    const dropped =
      x["dropped_fields"] === true
        ? t`; also wrote fields dropped since (history_as_of at ${op(x["seq"])} shows them)`
        : [];
    out.push(
      t`${op(x["seq"])} ${inZone(x["recorded_at"], r["timezone"])} ${intentOf(x)}${period}  ${actorOf(x["actor"])}  ${fields.length > 0 ? join(fields, t`; `) : none}${dropped}`,
    );
    out.push(...timelinePremiseLines(premises ?? []));
  }
  const reads = arr(r["reads"]);
  if (reads.length > 0) {
    out.push(
      t`Read by: ${join(
        reads.map((x) => {
          const rd = obj(x);
          const task = rd["task"] !== undefined ? t` · task ${untrusted(String(rd["task"]))}` : [];
          return t`${idOf(rd["read"])} (${op(rd["seq"])}) · ${actorOf(rd["actor"])}${task} · ${inZone(rd["at"], r["timezone"])}`;
        }),
        t`; `,
      )}`,
    );
  }
  return [
    ...out,
    ...pageOf(r, entries.length, () => t`changes`, "history"),
    ...remindersOf(r, now),
  ];
}

/**
 * The premises a timeline entry declared (05-surfaces §6 `timeline`; 04-contract-types §4.5
 * `TimelineEntry.premises`), one a line under it: what it rests on and the version seen, then
 * whether it changed since (and how, in which operation), or no longer holds (superseded or
 * cleared since). A target in a table the caller cannot see says only that, and its state.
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

/** A `"*"` with `before` only in a deletion's entry (05 §6 `history_changes`). */
const removedByDeletion = (): Part[] =>
  t`removed by a deletion from here on; if that deletion is still pending it can be cancelled (see pending_list)`;

/**
 * `history_show` with `mode: "changes"` (05 §6): the range, then each change on a line of its own,
 * newest first: operation, moment, intent, who, which row, and the fields that changed with their
 * values before and after. A revoke or taking one back is `revoked` / `restored`, not a value.
 */
function changesOf(r: R, now: Date): Line[] {
  need(Array.isArray(r["changes"]) && typeof int(r["since"]) === "number");
  const list = arr(r["changes"]);
  const range =
    r["since"] === 0
      ? t`from the start to ${op(r["until"])}`
      : t`after ${op(r["since"])} up to ${op(r["until"])}`;
  const out: Line[] = [
    t`${targetOf(r["target"])} · ${range} · ${ofTotal(list.length, r["total"])} changes`,
  ];
  // A stretch an executed deletion erased is not one without changes (05 §6 `changes`).
  const erased = r["partially_deleted"] === true;
  if (list.length === 0 && r["total"] === 0 && !erased) out.push(t`No changes.`);
  for (const e of list) {
    const x = obj(e);
    // A side that came from content deleted since is not given (`partially_deleted`): in such a
    // change a missing side is "not shown", never `—` (cleared) nor left out (no value before).
    // An inserted row has no earlier value either way.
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
        (Array.isArray(v) ? v : [v]).map((p) => {
          const c = obj(p);
          // An end left out (from content a deletion removed) is "(deleted)", not open.
          const period = isObj(c["valid"]) ? t` (${rowPeriodOf(obj(c["valid"]))})` : [];
          if (f === "*") {
            // One side only (05 §6 `history_changes`). `before` only: the row is not there from here
            // on, taken away by a deletion (the start of an erased stretch, a confirmation, or the
            // cancellation of a later one), or, in a write's entry, by the revoke that alone kept
            // its record ending. `after` only: the end of an erased stretch, or a row recorded as
            // revoked from here on. On a state table, a stretch a deletion's entry leaves with
            // `before` only.
            const one = !Array.isArray(v);
            const byDeletion =
              x["intent"] === "deletion" || (one && x["intent"] === "deletion_cancelled");
            if (!Object.hasOwn(c, "after") && byDeletion) return t`${removedByDeletion()}${period}`;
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
              ? t`${side(c, "before")} → ${side(c, "after")}`
              : side(c, "after");
          return t`${fieldOf(f)} ${change}${period}`;
        }),
        t`; `,
      ),
    );
    const target = obj(x["target"]);
    out.push(
      t`${op(x["seq"])} ${inZone(x["recorded_at"], r["timezone"])} ${codeIn(x["intent"], INTENTS)}  ${actorOf(x["actor"])}  ${idOf(target["row"] ?? target["entity"])}  ${join(fields, t`; `)}${deleted ? t` · partly deleted: what is not shown came from content deleted since` : []}`,
    );
  }
  if (erased) out.push(t`Part of this range was deleted; changes in it cannot be read.`);
  return [...out, ...pageOf(r, list.length, () => t`changes`, "history"), ...remindersOf(r, now)];
}

// --- pending ------------------------------------------------------------------------------------

const ITEM_TYPES: ReadonlySet<string> = new Set<string>(CONTRACT_ITEM_TYPES);
/** 04-contract-types §4.8 `ItemReason`: the reasons an item is opened with, and a deletion's origins. */
const ITEM_REASONS: ReadonlySet<string> = new Set<string>([
  ...ITEM_CREATED_REASONS,
  ...DELETION_ORIGINS,
]);
const ITEM_STATUS: ReadonlySet<string> = new Set<string>(ITEM_STATUSES);
const DECISIONS: ReadonlySet<string> = new Set<string>(CONTRACT_DECISIONS);
const reasonOf = (x: unknown): Part[] => (x === undefined ? [] : t` · ${codeIn(x, ITEM_REASONS)}`);

/**
 * What an item is about: its target, or its slot when it has none (a `schema_change` item is the
 * slot's schema as a whole).
 */
const itemWhere = (x: R): Part[] =>
  x["target"] !== undefined ? itemTarget(x["target"]) : t`slot ${tableOf(x["slot"])}`;

/** An item's reason, unless it only says the item's type again (`schema_change`). */
const itemReason = (x: R): Part[] => (x["reason"] === x["type"] ? [] : reasonOf(x["reason"]));

function itemTarget(x: unknown): Part[] {
  const tg = obj(x);
  const unit = arr(tg["unit"]);
  // A state table's item: the stretches it is about (04-contract-types `ItemTarget.spans`).
  const spans = arr(tg["spans"]);
  return t`${targetOf(tg)}${unit.length > 0 ? t` ${join(unit.map(fieldOf), t`, `)}` : []}${spans.length > 0 ? t` (${join(spans.map(periodOf), t`; `)})` : []}`;
}

/**
 * What carrying out an item would change (04-contract-types `AwaitingImpact`; 05 §6
 * `pending_list`, `record_write`): the stretches it would overwrite, the gaps it would fill,
 * the writes it would undo; one line each, indented by `pad`. In a receipt's awaiting or candidate
 * part, an item's detail, and a conflict's candidates alike. A kind this version does not know is
 * still shown, as written, inside the boundary.
 */
function impactLines(x: unknown, pad: string): Line[] {
  const im = obj(x);
  const out: Line[] = [];
  const indent = (l: Part[]): Line => [...padded(pad), ...l];
  const seen = new Set<string>();
  const once = (k: string, v: unknown) => {
    const key = `${k} ${JSON.stringify(v)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  for (const o of arr(own(im, "overwritten"))) {
    const e = obj(o);
    if (!once("overwritten", e)) continue;
    const period = isObj(e["valid"]) ? t`${periodOf(e["valid"])}: ` : [];
    out.push(
      indent(
        t`overwrite ${period}${fieldOf(e["field"])} ${fieldValue(e["value"])} (${op(e["seq"])}, ${actorOf(e["actor"])})`,
      ),
    );
  }
  for (const g of arr(own(im, "filled_gaps"))) {
    const e = obj(g);
    if (!once("filled_gaps", e)) continue;
    const period = isObj(e["valid"]) ? periodOf(e["valid"]) : t`the whole time`;
    const why = e["revoked_by"] !== undefined ? t` (revoked by ${op(e["revoked_by"])})` : [];
    // One per field and stretch (04-contract-types `AwaitingImpact.filled_gaps`): named as overwrite is.
    const field = e["field"] !== undefined ? t`${fieldOf(e["field"])} ` : [];
    out.push(indent(t`fill ${field}${period}, which has no value${why}`));
  }
  for (const v of arr(own(im, "reverted"))) {
    const e = obj(v);
    if (!once("reverted", e)) continue;
    out.push(
      indent(
        t`undo ${op(e["seq"])} (${actorOf(e["actor"])}): ${join(arr(e["fields"]).map(fieldOf), t`, `)}`,
      ),
    );
  }
  // High impact ②: the rows still referring to the row it revokes; they keep its ID.
  const referrers = arr(own(im, "referrers"));
  if (referrers.length > 0) {
    out.push(
      indent(
        t`leave ${num(referrers.length)} ${referrers.length === 1 ? t`row` : t`rows`} referring to it (their value kept; read as pointing at a revoked record): ${join(
          referrers.map((r) => t`${targetOf(r)} (${fieldOf(obj(r)["field"])})`),
          t`; `,
        )}`,
      ),
    );
  }
  for (const [k, v] of Object.entries(im)) {
    if (k === "overwritten" || k === "filled_gaps" || k === "reverted" || k === "referrers")
      continue;
    out.push(indent(t`${untrusted(k)}: ${stored(JSON.stringify(v))}`));
  }
  return out;
}

/**
 * The head of an impact: "Carrying it out would:" over its lines. With nothing listed, an undo
 * says that confirming it records the undo and changes no value read now; anything else says
 * nothing more.
 */
function impactHead(lines: Line[], isUndo: boolean): Line[] {
  if (lines.length > 0) return [t`  Carrying it out would:`, ...lines];
  return isUndo ? [t`  Confirming it records this undo; no value read now changes.`] : [];
}

/**
 * Whose writes confirming an item would undo (an impact's `reverted`), as a sentence to tell the
 * user: each write's operation, writer and fields. None when it undoes no write.
 */
function revertedTell(x: unknown): Line[] {
  const reverted = arr(own(obj(x), "reverted"));
  if (reverted.length === 0) return [];
  return [
    t`  Tell the user that confirming it undoes ${join(
      reverted.map((v) => {
        const e = obj(v);
        return t`${op(e["seq"])} by ${actorOf(e["actor"])} (${join(arr(e["fields"]).map(fieldOf), t`, `)})`;
      }),
      t`; `,
    )}.`,
  ];
}

/** A write take_previous takes back or hides: its operation, its writer and the fields it loses. */
const revertedWrite = (w: unknown): Part[] => {
  const x = obj(w);
  const fields = arr(x["fields"]);
  return t`${op(x["seq"])} (${actorOf(x["actor"])})${fields.length > 0 ? t`: ${join(fields.map(fieldOf), t`, `)}` : []}`;
};

/** Spaces before a line's text: saveslot's own. */
function padded(pad: string): Part[] {
  if (pad === "    ") return t`    `;
  if (pad === "      ") return t`      `;
  return t`  `;
}

/** The proposal of an awaiting item (04-contract-types §4.8 `proposal`): what it would write. */
function proposalOf(x: unknown): Part[] {
  const p = obj(x);
  // `include_later`: the later writes on what it undoes go with it (04-contract-types `revert`).
  const what = isObj(p["revert"])
    ? t`undo ${op(obj(p["revert"])["undo"])}${obj(p["revert"])["include_later"] === true ? t` and the later writes on what it wrote` : []}`
    : p["set"] !== undefined
      ? namedValues(p["set"])
      : t`revoke`;
  const period = isObj(p["valid"]) ? t` ${periodOf(p["valid"])}` : [];
  return t`${what}${period} (${op(p["seq"])}, ${actorOf(p["actor"])}, ${codeIn(p["intent"], INTENTS)})`;
}

/**
 * How long an item has been open (05 §6 `pending_list`: "how long it has been open"): whole
 * minutes, hours, or days from 48 hours on; as recorded when the moment is not one this can read.
 */
function openFor(opened: unknown, now: Date): Part[] {
  const at = typeof opened === "string" ? Date.parse(opened) : Number.NaN;
  if (Number.isNaN(at)) return [timeOf(opened)];
  const minutes = Math.max(0, Math.floor((now.getTime() - at) / 60_000));
  if (minutes < 60) return t`${num(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return t`${num(hours)} h`;
  return t`${num(Math.floor(hours / 24))} d`;
}

/**
 * A merge base part of which a deletion has since removed (04-contract-types
 * `ConflictDetail.previous.partially_deleted`): the missing values are not "no value then", and
 * take_previous writes back what is there after the deletion.
 */
const previousDeleted = (x: R): Part[] =>
  x["partially_deleted"] === true
    ? t`; part of it has since been deleted and is left out, and take_previous writes back what is there after the deletion`
    : [];

/**
 * A side of a closed item part of which a deletion has since removed (04-contract-types
 * `ConflictDetail.effective`, `AwaitingDetail.current`, `FlaggedDetail`: `partially_deleted`):
 * the missing values are not "no value then".
 */
const sideDeleted = (x: R): Part[] =>
  x["partially_deleted"] === true ? t`; part of it has since been deleted and is left out` : [];

/**
 * A side of an item (its effective side, the merge base, an awaiting item's current values): a
 * state table's by stretch, each with the write that gave it when the stretch says so; other
 * tables' by field. `no value` for a stretch without one: on a state table a stretch without a value
 * is all there is to a revoke (05-time), so the entity is never `no row` there. `no row` when an
 * event or timeless table's row does not exist.
 */
function sideOf(x: R): Part[] {
  const spans = arr(x["spans"]);
  if (x["exists"] === false && spans.length === 0) return t`no row`;
  if (spans.length > 0) {
    return join(
      spans.map((sp) => {
        const s = obj(sp);
        const values = s["values"] === null ? t`no value` : namedValues(s["values"]);
        const by = s["seq"] !== undefined ? t` (${op(s["seq"])}, ${actorOf(s["actor"])})` : [];
        return t`${periodOf(s)} ${values}${by}`;
      }),
      t`; `,
    );
  }
  const values = namedValues(x["values"]);
  return values.length > 0 ? values : t`no value`;
}

/** Whether a side gives the write behind it by stretch rather than as a whole. */
const byStretch = (x: R): boolean => arr(x["spans"]).some((sp) => obj(sp)["seq"] !== undefined);

const SUPERSEDED: ReadonlySet<string> = new Set<string>(SUPERSEDED_REASONS);

/**
 * What each of a conflict's decisions would do (05 §6 `pending_list`: "Choices"), for the
 * decisions this credential has; what take_previous would undo is listed once, above. Any other
 * decision is named by its code.
 */
function conflictChoices(r: R): Line[] {
  const candidates = arr(r["candidates"]).map((c) => obj(c)["index"]);
  const prev = obj(r["previous"]);
  const undoes = arr(r["reverted_by_previous"]).length > 0 ? t`; see what it would undo above` : [];
  const out: Line[] = [];
  for (const d of arr(r["decisions"])) {
    if (d === "keep_effective") out.push(t`    keep_effective: keep the value in effect (above)`);
    else if (d === "take_candidate") {
      // With one candidate the parameter can be left out (05 §9.1 `candidate`).
      if (candidates.length === 1) {
        out.push(t`    take_candidate: put candidate ${count(candidates[0])} in effect`);
      } else {
        for (const k of candidates) {
          out.push(
            t`    take_candidate candidate=${count(k)}: put candidate ${count(k)} in effect`,
          );
        }
      }
    } else if (d === "take_previous") {
      out.push(
        t`    take_previous: go back to the value at ${op(prev["seq"])} (${sideOf(prev)}${previousDeleted(prev)})${undoes}`,
      );
    } else out.push(t`    ${codeIn(d, DECISIONS)}`);
  }
  return out;
}

/** The decisions each item type takes (04-contract §6: kind × decision). */
const DECISIONS_BY_TYPE: ReadonlyMap<string, readonly string[]> = new Map([
  ["conflict", ["keep_effective", "take_candidate", "take_previous"]],
  ["awaiting_confirmation", ["confirm", "reject"]],
  ["flagged", ["keep", "revoke"]],
  ["schema_change", ["confirm", "reject"]],
  ["deletion", ["cancel"]],
]);

/** The scope deciding on each item type takes (04-contract §6), as the service checks it. */
const DECISION_SCOPE: ReadonlyMap<string, string> = new Map([
  ["conflict", "saveslot.write"],
  ["awaiting_confirmation", "saveslot.write"],
  ["flagged", "saveslot.write"],
  ["schema_change", "saveslot.schema"],
  ["deletion", "saveslot.delete"],
]);
const SCOPES: ReadonlySet<string> = new Set(DECISION_SCOPE.values());

/**
 * Whether this credential has the scope deciding on an item of the type takes (05 §6
 * `pending_list`): not when it lacks it, as a read-only one does; yes when that is not known.
 */
function mayDecide(type: unknown, who: RenderFor | undefined): boolean {
  const need = DECISION_SCOPE.get(String(type));
  if (who === undefined || need === undefined) return true;
  if (need === "saveslot.write") return who.write !== false;
  if (need === "saveslot.schema") return who.schema;
  return who.delete !== false;
}

/** Why a candidate is one (04-contract-types `CandidateCause`). */
const CAUSES: ReadonlySet<string> = new Set<string>(CANDIDATE_CAUSES);

/**
 * A target deletions still pending affect (05 §6 `pending_list`, §7 `pending_deletion_target`):
 * which deletions, when the last of them is due, and that a decision waits until they have run;
 * cancelling them, what that brings back, that it is only for the user to ask, and what it needs:
 * each call when this connection may cancel (`saveslot.delete`; a refusal goes to a call that may
 * decide, and always writes them), otherwise that it cannot. No retry as it is.
 */
function blockedBy(
  subject: Part[],
  deletions: unknown,
  expiresAt: unknown,
  mayCancel = true,
): Part[] {
  const ids = arr(deletions);
  if (ids.length === 0) {
    return t`${subject} is affected by a deletion still pending: decide after it has run.`;
  }
  const one = ids.length === 1;
  const decide = one ? t`decide after it has run.` : t`decide after they have all run.`;
  return t`${subject} is affected by ${one ? t`a deletion` : t`deletions`} still pending (${whichAndDue(ids, expiresAt)}): ${decide}${cancelling(ids, mayCancel)}`;
}

/**
 * A draft whose switch a deletion still pending holds up (05 §6 `pending_list`): it would rebuild
 * a table the deletion affects, which could then not be cancelled. The draft stays as it is.
 */
function switchBlockedBy(deletions: unknown, expiresAt: unknown, mayCancel = true): Part[] {
  const ids = arr(deletions);
  const one = ids.length <= 1;
  const which = ids.length > 0 ? t` (${whichAndDue(ids, expiresAt)})` : [];
  return t`its switch rebuilds a table ${one ? t`a deletion still pending affects` : t`deletions still pending affect`}${which}, and ${one ? t`it` : t`they`} could not be cancelled after that. Confirm this same draft after ${one ? t`it has run` : t`they have all run`}.${ids.length > 0 ? cancelling(ids, mayCancel) : []}`;
}

const whichAndDue = (ids: readonly unknown[], expiresAt: unknown): Part[] =>
  t`${join(ids.map(idOf), t`, `)}; due ${ids.length === 1 ? [] : t`at the latest `}${timeOf(expiresAt)}`;

/**
 * The other way on: cancelling them, what that brings back, and that it is only for the user to
 * ask; each call and what it needs when this connection may cancel, otherwise that it cannot.
 */
function cancelling(ids: readonly unknown[], mayCancel = true): Part[] {
  const one = ids.length === 1;
  return mayCancel
    ? t` Cancelling ${one ? t`it` : t`them`} (${join(
        ids.map((x) => t`pending_resolve ${idOf(x)} cancel`),
        t`, `,
      )}, which ${one ? t`needs` : t`need`} saveslot.delete) brings back what ${one ? t`it` : t`they`} removed: do it only if the user asks.`
    : t` Cancelling ${one ? t`it` : t`them`} brings back what ${one ? t`it` : t`they`} removed and is only for the user to ask for; this connection cannot cancel ${one ? t`it` : t`them`} (needs saveslot.delete): tell the user that they, or a connection allowed to, do it.`;
}

/** An undo that waited, of what a deletion made the first creation since (04-contract `decisions_refused`). */
const CREATION_NOT_UNDONE = (): Part[] =>
  t`Cannot be confirmed: after a deletion, what it would undo is the write that creates this row or entity, which cannot be undone. Tell the user; reject this; to change a value, write it, and to have the row or entity gone, revoke it.`;

/** Which fields, where the item says (`decisions_refused.fields`). */
const leftEmpty = (d: R): Part[] => {
  const fields = arr(d["fields"]);
  return fields.length === 0 ? [] : t` (${join(fields.map(fieldOf), t`, `)})`;
};

/** Why a decision cannot be taken now, and what to do instead; none for a pair not known here. */
function whyRefused(d: R): Part[] | undefined {
  const { decision, reason } = d;
  if (decision !== "confirm" && decision !== "take_previous") return undefined;
  if (decision === "confirm" && reason === "first_creation") return CREATION_NOT_UNDONE();
  const what =
    reason === "row_left_absent"
      ? t`it would leave the entity without a value on any day`
      : reason === "required_left_empty"
        ? t`it would leave a required field without a value${leftEmpty(d)}`
        : undefined;
  if (what === undefined) return undefined;
  return decision === "confirm"
    ? t`Cannot be confirmed: ${what}. Tell the user; reject this; to change a value, write it, and to have the row or entity gone, revoke it.`
    : t`Cannot go back to before (take_previous): ${what}. Tell the user; another decision has to be chosen.`;
}

/**
 * An open item's choices (05 §6 `pending_list`: "Choices"): the decisions the detail lists,
 * which are those this credential may take. None listed on an open item: this connection lacks the
 * scope its type takes, and says which, so that the item is not taken for one nobody can decide. A
 * closed item has none and says nothing here.
 */
function choicesOf(r: R, who?: RenderFor): Line[] {
  if (r["status"] !== "open") return [];
  // Blocked: no decision for now, whatever the scope (04-contract «An item whose target is affected by a deletion that is still pending»).
  if (isObj(r["blocked"])) {
    const b = obj(r["blocked"]);
    const mayCancel = mayDecide("deletion", who);
    // A draft held up can still be rejected (the detail's decisions say whether by this one).
    if (r["type"] === "schema_change") {
      const left = arr(r["decisions"]).map((d) => [codeIn(d, DECISIONS)]);
      return [
        t`  Cannot be confirmed for now: ${switchBlockedBy(b["deletions"], b["expires_at"], mayCancel)}`,
        ...(left.length > 0 ? [t`  Choices: ${join(left, t` / `)}`] : []),
      ];
    }
    return [
      t`  No decision for now: ${blockedBy(t`its target`, b["deletions"], b["expires_at"], mayCancel)}`,
    ];
  }
  // Each with its reason; of one not known here, only that it cannot be done now.
  const refused: Line[] = arr(r["decisions_refused"])
    .map(obj)
    .map(
      (d) => t`  ${whyRefused(d) ?? t`Cannot be done now: ${codeIn(d["decision"], DECISIONS)}.`}`,
    );
  const decisions = arr(r["decisions"]);
  if (decisions.length === 0) {
    const need = DECISION_SCOPE.get(String(r["type"]));
    return need === undefined
      ? refused
      : [
          ...refused,
          t`  This connection cannot decide on it: deciding a ${codeIn(r["type"], ITEM_TYPES)} item needs ${codeIn(need, SCOPES)}. Tell the user; they decide with a connection or session that has it.`,
        ];
  }
  const choices =
    r["type"] === "conflict"
      ? [t`  Choices:`, ...conflictChoices(r)]
      : [
          t`  Choices: ${join(
            decisions.map((d) => [codeIn(d, DECISIONS)]),
            t` / `,
          )}`,
        ];
  return [...refused, ...choices, ...inPersonLines(r)];
}

/**
 * An item's type as its decision tells it, when the item could not be looked up (04-contract §6:
 * kind × decision): `confirm` / `reject` are taken by two types, which keep the same way out.
 */
const typeByDecision = (decision: unknown): string | undefined =>
  [...DECISIONS_BY_TYPE].find(([, ds]) => ds.includes(String(decision)))?.[0];

/** What this connection can still do on an item only the user may confirm: what removes nothing. */
function stillYours(item: unknown, type: unknown): Part[] {
  if (type === "conflict")
    return t`keep what is in effect (pending_resolve ${idOf(item)} keep_effective)`;
  if (type === "flagged") return t`keep it (pending_resolve ${idOf(item)} keep)`;
  return t`reject it (pending_resolve ${idOf(item)} reject)`;
}

/**
 * Why only the user in person may take it (05-surfaces «Items only the user in person can
 * confirm»): a schema change, because the slot's policy leaves those that remove or change data to
 * them (`user_session_only`); an item of a write, because it would remove another writer's values
 * (`undo_revoke_others`); an item whose type is not known here, no reason guessed.
 */
const whyInPerson = (type: unknown): Part[] =>
  type === "schema_change"
    ? t`the slot's policy leaves schema changes that take away or change what they see to them`
    : type === "awaiting_confirmation" || type === "conflict" || type === "flagged"
      ? t`it would remove values another writer wrote`
      : t`only they may decide it`;

/**
 * A decision refused because only the user in person may take it (05 §7 `insufficient_scope`):
 * the item, that the user does it themselves (the command locally, the confirmation page's address
 * in server mode), what this connection can still do, and no retry.
 */
function inPersonNext(x: R): Part[] {
  const item = x["item"];
  const decision = codeIn(x["decision"], DECISIONS);
  // What it can still do by its type, looked up; else as the decision tells it, not taken for one
  // that rejects. Why only the user may: by the type looked up only, no reason guessed.
  const type = x["type"] ?? typeByDecision(x["decision"]);
  const candidate = x["candidate"] !== undefined ? t` --candidate ${count(x["candidate"])}` : [];
  const way =
    typeof x["confirm_url"] === "string"
      ? t`hand them this address to do it in their browser, signed in as themselves (valid 10 minutes, once): ${confirmUrl(x["confirm_url"])}`
      : x["local"] === true
        ? t`hand them the command: saveslot pending resolve ${idOf(item)} ${decision}${candidate}`
        : t`hand them its confirmation page's address, which pending_show ${idOf(item)} gives`;
  return t`Only the user in person can take ${decision} on ${idOf(item)}: ${whyInPerson(x["type"])}. Tell them, and ${way}. Do not send it again, nor do it with their user session. This connection can still ${stillYours(item, type)}.`;
}

/**
 * The decisions only the user in person may take, and the address of the page where they take
 * them (05-surfaces «Confirmation page for the user in person»; R8): given in server mode only.
 */
function inPersonLines(r: R): Line[] {
  const url = r["confirm_url"];
  const only = arr(r["user_session_only"]);
  if (only.length === 0) return [];
  const taken = join(
    only.map((d) => [codeIn(d, DECISIONS)]),
    t` / `,
  );
  const way =
    typeof url === "string"
      ? t`hand them this address to do it in their browser, signed in as themselves (valid 10 minutes, once): ${confirmUrl(url)}`
      : t`hand them the ${one(only.length, t`command`, t`commands`)}: ${join(
          only.map((d) => t`saveslot pending resolve ${idOf(r["id"])} ${codeIn(d, DECISIONS)}`),
          t`; `,
        )}`;
  const tell = r["type"] === "schema_change" ? t`the changes (above)` : t`whose (above)`;
  return [
    t`  Only the user in person can take ${taken}: ${whyInPerson(r["type"])}. Tell them ${tell}, and ${way}. Do not do it on their behalf; this connection can still ${stillYours(r["id"], r["type"])}.`,
  ];
}

/**
 * How a closed item ended (04-contract-types §4.8): the decision that resolved it, which candidate,
 * by whom and when, with the note given; or what superseded it, by which operation and when.
 */
function closedLines(r: R): Line[] {
  const out: Line[] = [];
  // A deletion carried out at its expiry (04-contract-types `ItemResolution`): when, by which
  // operation; no decision.
  if (isObj(r["resolution"]) && r["resolution"]["executed"] === true) {
    const res = obj(r["resolution"]);
    out.push(t`  Carried out: ${op(res["seq"])}, ${timeOf(res["at"])}`);
  } else if (isObj(r["resolution"])) {
    const res = obj(r["resolution"]);
    const note = res["note"] !== undefined ? t` · note ${stored(String(res["note"]))}` : [];
    // take_candidate: which candidate, by the index the candidates above are listed with.
    const which = res["candidate"] !== undefined ? t` ${count(res["candidate"])}` : [];
    const at = res["at"] !== undefined ? t`, ${timeOf(res["at"])}` : [];
    out.push(
      t`  Resolved: ${codeIn(res["decision"], DECISIONS)}${which} (${op(res["seq"])}, ${actorOf(res["actor"])}${at})${note}`,
    );
  }
  if (isObj(r["superseded"])) {
    const sup = obj(r["superseded"]);
    const by = sup["by"] !== undefined ? t` by ${op(sup["by"])}` : [];
    const at = sup["at"] !== undefined ? t` (${timeOf(sup["at"])})` : [];
    out.push(t`  Superseded: ${codeIn(sup["reason"], SUPERSEDED)}${by}${at}`);
  }
  return out;
}

/** An item's first line (05 §6 `pending_show`): ID, type, where, reason, status, opened, version. */
const itemHead = (r: R, where: Part[], now: Date): Line =>
  t`${idOf(r["id"])} ${codeIn(r["type"], ITEM_TYPES)} · ${where}${reasonOf(r["reason"])} · ${codeIn(r["status"], ITEM_STATUS)} · opened ${openFor(r["opened_at"], now)} ago (${timeOf(r["opened_at"])}) by ${actorOf(r["opened_by"])}${r["item_ver"] !== undefined ? t` · version ${idOf(r["item_ver"])}` : []}`;

/**
 * Deletions and when each is carried out, in the order given (`cancel_first`, `still_pending`);
 * with what limits cancelling one besides, where given (`CancelLimit`).
 */
const deletionsDue = (xs: readonly unknown[]): Part[] =>
  join(
    xs.map((v) => {
      const d = obj(v);
      const limit = isObj(d["uncancellable"])
        ? t`, can no longer be cancelled`
        : d["cancellable_until"] !== undefined
          ? t`, can be cancelled only until ${timeOf(d["cancellable_until"])}`
          : [];
      return t`${idOf(d["deletion"])} (due ${timeOf(d["expires_at"])}${limit})`;
    }),
    t`, `,
  );

/**
 * A deletion item's detail (05 §6 `pending_show`; 04-contract-types `DeletionDetail`), as
 * `saveslot deletion status` gives it (06-cli §5.3): the item, what it deletes and until when it
 * can be cancelled, or that its grace period ended; each place's state, the same lines as the
 * receipt's; how it ended. Cancelling is named only as the user's to ask for.
 */
function deletionItem(r: R, now: Date, who?: RenderFor): Line[] {
  const totals = obj(r["totals"]);
  const until = timeOf(r["expires_at"]);
  const open = r["status"] === "open";
  const when = open
    ? r["overdue"] === true
      ? t` · overdue: its grace period ended ${until}, not carried out yet; it will be tried again`
      : t` · it ${cancelWhen(r, r["expires_at"])}`
    : obj(r["resolution"])["decision"] === "cancel"
      ? []
      : t` · its grace period ended ${until}`;
  // Its target names the slot only (04-contract-types `DeletionDetail`).
  const slot = r["slot"] ?? obj(r["target"])["slot"];
  const out: Line[] = [
    itemHead(r, t`slot ${tableOf(slot)}`, now),
    t`  Deletes ${sourceCount(int(totals["sources"]) ?? 0)} and ${rowCount(int(totals["rows"]) ?? 0)}, recomputing ${derivedCount(int(totals["derived"]) ?? 0)}${when}`,
    ...deletionStates(r["states"], true),
    ...closedLines(r),
  ];
  if (open) out.push(...cancelSooner(r, t`  `));
  // Past its grace period, or when it can no longer be cancelled, nothing is left to decide,
  // whatever the scope.
  if (open && arr(r["decisions"]).includes("cancel")) {
    out.push(
      mayDecide("deletion", who)
        ? t`  Cancelling brings back what was deleted; do it only if the user asks: pending_resolve ${idOf(r["id"])} cancel`
        : t`  Cancelling brings back what was deleted and is only for the user to ask for; this connection cannot cancel it (needs saveslot.delete): tell the user that they, or a connection allowed to, do it.`,
    );
  } else if (r["overdue"] !== true && !isObj(r["uncancellable"])) out.push(...choicesOf(r, who));
  const first = arr(r["cancel_first"]);
  if (first.length > 0) {
    out.push(
      t`  Deletions of the same or connected rows confirmed after this one: ${deletionsDue(first)}. If the user wants those back too, cancel them first, in this order: cancelling this one first may leave them impossible to cancel, and each is then carried out when it is due.`,
    );
  }
  return [...out, ...remindersOf(r, now)];
}

function pending(r: R, now: Date, who?: RenderFor): Line[] {
  need(typeof r["id"] === "string" || Array.isArray(r["items"]));
  // The moments are as the service recorded them (UTC): a pending result does not give the slot's
  // time zone (05 §4.1 asks for it), and a second read only to learn it is not worth it.
  if (r["id"] !== undefined) {
    if (r["type"] === "schema_change") return schemaChangeItem(r, now, who);
    if (r["type"] === "deletion") return deletionItem(r, now, who);
    const out: Line[] = [itemHead(r, itemTarget(r["target"]), now)];
    // A flagged item (04-contract-types §4.8 `FlaggedDetail`): the key group that matched, the
    // flagged row's values on it, and the rows it may duplicate.
    if (r["type"] === "flagged") {
      const keys = arr(r["keys"]);
      if (keys.length > 0) {
        const values = isObj(r["matched_values"]) ? t` (${namedValues(r["matched_values"])})` : [];
        out.push(
          t`  Duplicate keys matched: ${join(keys.map(fieldOf), t` + `)}${values}${sideDeleted(r)}`,
        );
      }
      for (const rel of arr(r["related"])) out.push(t`  May duplicate ${targetOf(rel)}`);
    }
    if (isObj(r["effective"])) {
      const e = r["effective"];
      // By stretch, each stretch names its write; otherwise the side's own.
      const by = byStretch(e) ? [] : t` (${op(e["seq"])}, ${actorOf(e["actor"])})`;
      out.push(t`  In effect: ${sideOf(e)}${by}${sideDeleted(e)}`);
    }
    const candidateImpact = obj(r["candidate_impact"]);
    for (const c of arr(r["candidates"])) {
      const x = obj(c);
      const what = x["values"] !== undefined ? namedValues(x["values"]) : t`revoke`;
      const period = isObj(x["valid"]) ? t` ${periodOf(x["valid"])}` : [];
      // The version it carried and why it is a candidate (04-contract-types `Candidate`).
      const ver = x["ver"] !== undefined ? t`, ver=${idOf(x["ver"])}` : [];
      const cause = x["cause"] !== undefined ? t`, ${codeIn(x["cause"], CAUSES)}` : [];
      out.push(
        t`  Candidate ${count(x["index"])}: ${what}${period} (${op(x["seq"])}, ${actorOf(x["actor"])}, ${codeIn(x["intent"], INTENTS)}${ver}${cause})`,
      );
      // Taking it would be high impact: what it would change.
      const im = own(candidateImpact, String(x["index"]));
      if (isObj(im)) {
        out.push(t`    Taking candidate ${count(x["index"])} would:`, ...impactLines(im, "      "));
      }
    }
    // A candidate put back by a cancelled deletion: the item it came from (`related_item`).
    if (r["related_item"] !== undefined) {
      out.push(t`  Its candidate came from ${idOf(r["related_item"])} (pending_show shows it).`);
    }
    if (isObj(r["previous"])) {
      const p = r["previous"];
      out.push(t`  Before (${op(p["seq"])}): ${sideOf(p)}${previousDeleted(p)}`);
    }
    const reverted = arr(r["reverted_by_previous"]);
    if (reverted.length > 0) {
      out.push(t`  take_previous would undo: ${join(reverted.map(revertedWrite), t`; `)}`);
    }
    out.push(...droppedLines(r, t`  take_previous would not write back`));
    if (isObj(r["proposal"])) {
      out.push(t`  Proposed: ${proposalOf(r["proposal"])}`);
      out.push(...droppedLines(obj(r["proposal"]["revert"]), t`  It would not write back`));
    }
    if (isObj(r["current"]))
      out.push(t`  In effect now: ${sideOf(r["current"])}${sideDeleted(r["current"])}`);
    if (isObj(r["impact"])) {
      const isUndo = isObj(obj(r["proposal"])["revert"]);
      // What confirming it would do is not said of one that cannot be confirmed (`choicesOf` says why).
      const can = !arr(r["decisions_refused"]).some((d) => obj(d)["decision"] === "confirm");
      if (can) out.push(...impactHead(impactLines(r["impact"], "    "), isUndo));
      out.push(...revertedTell(r["impact"]));
      if (r["status"] === "open") out.push(t`  Not in effect; the value in effect is unchanged.`);
    }
    out.push(...closedLines(r), ...choicesOf(r, who));
    return [...out, ...remindersOf(r, now)];
  }
  const items = arr(r["items"]);
  // One slot on the page: it heads the list (05 §6 `pending_list`).
  const slots = new Set(items.map((i) => obj(i)["slot"]));
  const slot = slots.size === 1 && items.length > 0 ? t`${tableOf(obj(items[0])["slot"])} · ` : [];
  const out: Line[] = [t`${slot}${ofTotal(items.length, r["total"])} pending items`];
  for (const i of items) {
    const x = obj(i);
    const status =
      x["status"] !== undefined && x["status"] !== "open"
        ? t` · ${codeIn(x["status"], ITEM_STATUS)}`
        : [];
    // An open item's decisions by its type (04-contract §6), so that one is not guessed: the
    // detail lists those this connection may take.
    const takes = DECISIONS_BY_TYPE.get(String(x["type"]));
    const open = x["status"] === undefined || x["status"] === "open";
    // Blocked by a deletion still pending: no decision named, and the detail says which deletion.
    const decide =
      open && x["blocked"] === true && x["type"] === "schema_change" && mayDecide(x["type"], who)
        ? t` · cannot be confirmed for now: its switch rebuilds a table a deletion still pending affects (pending_show ${idOf(x["id"])} says which); it can be rejected`
        : open && x["blocked"] === true && x["type"] !== "schema_change"
          ? t` · no decision for now: a deletion still pending affects its target (pending_show ${idOf(x["id"])} says which)`
          : open && x["type"] === "deletion"
            ? x["overdue"] === true
              ? []
              : t` · in its grace period (pending_show ${idOf(x["id"])} shows until when)`
            : open && takes !== undefined && !mayDecide(x["type"], who)
              ? t` · this connection cannot decide on it (needs ${codeIn(DECISION_SCOPE.get(String(x["type"])), SCOPES)})`
              : open && takes !== undefined
                ? t` · decide with ${join(
                    takes.map((d) => [codeIn(d, DECISIONS)]),
                    t` / `,
                  )}`
                : [];
    out.push(
      t`${idOf(x["id"])} ${codeIn(x["type"], ITEM_TYPES)} · ${itemWhere(x)}${itemReason(x)}${status} · opened ${openFor(x["opened_at"], now)} ago${x["overdue"] === true ? t` · overdue, not yet deleted; will be retried` : []}${decide}`,
    );
  }
  return [...out, ...pageOf(r, items.length, () => t`items`, "pending"), ...remindersOf(r, now)];
}

// --- write and resolve ---------------------------------------------------------------------------

/** Whether a deletion took some of what this receipt gave at first (05 §6 «Replay»). */
const partDeleted = (r: R): boolean =>
  r["replayed"] === true && arr(r["omitted"]).includes("deleted_content");

/**
 * One field's result in a receipt (05 §6 `record_write`). `cut`: a replay some of whose content a
 * deletion took (`partDeleted`), where a value not given is one deleted, not the lack of one.
 * `closed`: its item was closed by a later op of the request (`closedInRequest`).
 */
function fieldResult(f: string, x: unknown, cut: boolean, closed: boolean): Part[] {
  const c = obj(x);
  const period = isObj(c["valid"]) ? t` ${periodOf(c["valid"])}` : [];
  const result = str(c["result"]) ?? "applied";
  if (result === "candidate") return t`${fieldOf(f)}${period} not in effect (see below)`;
  if (result === "awaiting")
    return closed
      ? t`${fieldOf(f)}${period} not in effect, nothing to confirm (see below)`
      : t`${fieldOf(f)}${period} awaits confirmation (see below)`;
  if (result === "corroborated")
    return t`${fieldOf(f)}${period} unchanged; this was added as its evidence`;
  if (result === "noop") return [];
  const before = Object.hasOwn(c, "before") ? t`${fieldValue(c["before"])} → ` : [];
  // A stale ver, this field untouched since (04-contract §5.4 `applied`).
  const merged =
    c["merged"] === true ? t` (nobody changed this field since the version you gave: merged)` : [];
  const lost =
    cut && f !== "*" && !["after", "no_value", "uncovered"].some((k) => Object.hasOwn(c, k));
  const after = lost ? t`(a value deleted since)` : fieldValue(c["after"]);
  return t`${fieldOf(f)}${period} ${before}${after}${merged}`;
}

/** The conflict item's decisions (05 §6 `record_write`: "To resolve"). */
const CONFLICT_DECISIONS = ["keep_effective", "take_candidate", "take_previous"] as const;

/**
 * A field that became a candidate (05 §6 `record_write`): its value at the version the write
 * gave (the merge base: what the caller read only if it gave the version it read), the value in
 * effect and who gave it, the item and its version, and how to resolve it. With a fallback `ver`,
 * which version that was and where it came from.
 */
function candidateLines(f: string, c: R, at: number, r: R): Line[] {
  const prev = obj(c["previous"]);
  const by = obj(c["by"]);
  // An op by source key gives no version: its merge base is what was last delivered.
  const byKey = obj(arr(r["ops"])[at])["outcome"] !== undefined;
  const base = byKey ? t`it was last delivered` : t`the version you gave`;
  const fallback = arr(r["warnings"])
    .map(obj)
    .find((w) => w["code"] === "ver_fallback" && int(w["op"]) === at);
  const given =
    fallback !== undefined
      ? t`at the version used (${idOf(fallback["ver"])}, ${originOf(fallback)}, ${op(prev["seq"])})`
      : byKey
        ? t`when it was last delivered (${op(prev["seq"])})`
        : t`at the version you gave (${op(prev["seq"])})`;
  const values = obj(prev["values"]);
  // A state table gives the merge base by stretch: each stretch's value of this field.
  const spans = arr(prev["spans"])
    .map(obj)
    .map((sp) => {
      const v = obj(sp["values"]);
      return t`${periodOf(sp)} ${Object.hasOwn(v, f) ? fieldValue(v[f]) : t`no value`}`;
    });
  const then =
    prev["exists"] === false
      ? t`the row did not exist`
      : spans.length > 0
        ? t`it was ${join(spans, t`; `)}`
        : Object.hasOwn(values, f)
          ? t`it was ${fieldValue(values[f])}`
          : t`it had no value`;
  const who = by["seq"] !== undefined ? t` by ${actorOf(by["actor"])} (${op(by["seq"])})` : [];
  // What the user is told: who changed it after the version given, and that this did not happen.
  const tell =
    by["seq"] !== undefined
      ? t`  Tell the user this was not done: ${actorOf(by["actor"])} changed the record (${op(by["seq"])}) after ${base}; ask what they want before resolving.`
      : t`  Tell the user this was not done: the record was changed after ${base}; ask what they want before resolving.`;
  const item = c["item"];
  const ref = arr(r["pending"])
    .map(obj)
    .find((p) => p["id"] === item);
  const version = ref?.["item_ver"] !== undefined ? t` (version ${idOf(ref["item_ver"])})` : [];
  // A replay, what it was compared with taken by a deletion since: that it is a candidate, and
  // where, without the values.
  if (partDeleted(r) && ["item", "effective", "previous"].some((k) => !Object.hasOwn(c, k))) {
    const where = item !== undefined ? t` in conflict item ${idOf(item)}${version}` : [];
    const ended = closedRef(ref, true);
    return [
      t`  ${fieldOf(f)}: not in effect: it became a candidate${where}. Some of what it was compared with has been deleted since.`,
      ...(ended.length > 0
        ? ended
        : item !== undefined
          ? [t`  pending_show ${idOf(item)} shows how it stands now.`]
          : [t`  pending_list shows the items open now.`]),
    ];
  }
  // Taking it would be high impact: what it would change.
  const taking = isObj(c["impact"])
    ? [t`  Taking your value would:`, ...impactLines(c["impact"], "    ")]
    : [];
  // A revoke that became a candidate on the whole row (`*`): the unit is the row's existence and
  // `effective` is null by the contract (04-contract-types FieldResult), which is not "no value".
  // The row existed at the version given (a revoke of a row that did not exist is no candidate)
  // and was changed since by another write, not revoked (a second revoke would be the same value).
  // A replay may lack the version alone: what is given is still told.
  const ver = c["current_ver"] !== undefined ? t`, ver=${idOf(c["current_ver"])}` : [];
  // What to do about it, unless a replayed receipt's item has been closed since.
  const closed = closedRef(ref, true);
  const todo =
    closed.length > 0
      ? closed
      : [
          tell,
          ...taking,
          t`  To resolve: pending_resolve ${idOf(item)} (${join(
            CONFLICT_DECISIONS.map((d) => [code(d, DECISIONS)]),
            t` / `,
          )})`,
        ];
  if (f === "*" && (c["after"] === null || c["after"] === undefined) && prev["exists"] !== false) {
    return [
      t`  The whole row: ${given} it existed; it has been changed since${who}${ver}, and still exists. Your revoke did not take effect: it is a candidate in conflict item ${idOf(item)}${version}; the row stays as it is. pending_show ${idOf(item)} shows its values in effect.`,
      ...todo,
    ];
  }
  return [
    t`  ${fieldOf(f)}: ${given} ${then}; now it is ${fieldValue(c["effective"])}, set${who}${ver}. Your value ${fieldValue(c["after"])} did not take effect: it is a candidate in conflict item ${idOf(item)}${version}; the value in effect stays ${fieldValue(c["effective"])}.`,
    ...todo,
  ];
}

/**
 * A write awaiting confirmation (05 §6 `record_write`: "When a high-impact write goes to awaiting
 * confirmation"): the parts that await, the item and its version, what carrying it out would
 * change, and that it is not in effect until the user agrees and it is confirmed. One block per
 * item of an op: the item's impact is the op's, given on each of its parts.
 */
function awaitingLines(parts: readonly { f: string; c: R }[], r: R, isUndo: boolean): Line[] {
  const first = parts[0];
  if (first === undefined) return [];
  const item = first.c["item"];
  const ref = arr(r["pending"])
    .map(obj)
    .find((p) => p["id"] === item);
  const version = ref?.["item_ver"] !== undefined ? t` (version ${idOf(ref["item_ver"])})` : [];
  const cut = partDeleted(r);
  const what = join(
    parts.map(({ f, c }) => {
      const period = isObj(c["valid"]) ? t` ${periodOf(c["valid"])}` : [];
      // A replay whose value a deletion took does not say it had none.
      const value = Object.hasOwn(c, "after")
        ? t` ${fieldValue(c["after"])}`
        : cut
          ? []
          : t` no value`;
      return t`${fieldOf(f)}${period}${value}`;
    }),
    t`; `,
  );
  // Closed by a later op of the same request (04-contract-types `status`): nothing to ask.
  if (closedInRequest(r, item)) {
    return [
      t`  ${what}: not carried out. Later ops of this request left it nothing to revert, so ${idOf(item)} is closed; nothing is left to decide.`,
    ];
  }
  const lines = impactLines(first.c["impact"], "    ");
  // A replayed receipt's item closed since: what it was, and how it ended; nothing to ask.
  const closed = closedRef(ref, true);
  if (closed.length > 0) {
    return [t`  ${what}: awaited confirmation in ${idOf(item)}${version}.`, ...closed];
  }
  // A replay, what it would change taken by a deletion since: never asked about as if it changed
  // nothing.
  if (cut && (item === undefined || !isObj(first.c["impact"]))) {
    return [
      t`  ${what}: awaited confirmation${item !== undefined ? t` in ${idOf(item)}${version}` : []}, not in effect. Some of what it would change has been deleted since.`,
      item !== undefined
        ? t`  pending_show ${idOf(item)} shows what it would change now: look at it before asking the user.`
        : t`  pending_list shows the items open now.`,
    ];
  }
  // Only the user in person may confirm it (05 §6 "Items only the user in person can confirm"):
  // in a write receipt, every item of cause other_writer.
  if (ref?.["reason"] === "other_writer") {
    const url = ref["confirm_url"];
    const way =
      typeof url === "string"
        ? t`hand them this address to confirm it in their browser, signed in as themselves (valid 10 minutes, once): ${confirmUrl(url)}`
        : t`hand them the command: saveslot pending resolve ${idOf(item)} confirm`;
    return [
      t`  ${what}: awaits confirmation in ${idOf(item)}${version}; it would remove values another writer wrote${lines.length > 0 ? t`:` : t`.`}`,
      ...lines,
      ...revertedTell(first.c["impact"]),
      t`  Not in effect; the value in effect is unchanged. This time the user has to confirm it themselves: tell them in this reply whose values it would remove (above, who wrote them and in which write), and ${way}. A confirm by you is refused; do not do it with their user session either. You can reject it yourself (pending_resolve ${idOf(item)} reject), and the other writer's values then stay as they are.`,
    ];
  }
  const head =
    lines.length > 0
      ? [
          t`  ${what}: awaits confirmation in ${idOf(item)}${version}. Carrying it out would:`,
          ...lines,
        ]
      : [
          t`  ${what}: awaits confirmation in ${idOf(item)}${version}.`,
          ...(isUndo ? [t`  Confirming it records this undo; no value read now changes.`] : []),
        ];
  return [
    ...head,
    ...revertedTell(first.c["impact"]),
    t`  Not in effect; the value in effect is unchanged. Tell the user the above in this reply and ask them; what they said before this item appeared is not agreement to it. Once they agree: pending_resolve ${idOf(item)} confirm (or reject).`,
  ];
}

/**
 * The fields a revert does not write back, dropped from the schema since (04-contract-types
 * `dropped_fields`: an undo's receipt and item, a conflict item, and their decisions).
 */
function droppedLines(x: R, what: Part[]): Line[] {
  const fields = arr(x["dropped_fields"]);
  return fields.length === 0
    ? []
    : [t`${what}: ${join(fields.map(fieldOf), t`, `)} (dropped from the schema since)`];
}

/**
 * An undo's parts not undone, and the later writes undone with it (05 §6 `record_write`). Those
 * later writes are left out when the op awaits confirmation: its impact lists them already.
 */
function undoLines(u: R, awaiting: boolean): Line[] {
  const out: Line[] = [...droppedLines(u, t`  not written back`)];
  for (const s of arr(u["skipped_superseded"])) {
    const x = obj(s);
    // On a state table, the stretch skipped (04-contract-types §5.1 `undo.skipped_superseded`).
    const valid = x["valid"] !== undefined ? t` (${periodOf(x["valid"])})` : [];
    out.push(
      t`  skipped ${fieldOf(x["field"])}${valid}: changed since by ${op(x["by"])} (${actorOf(x["actor"])}), no longer what ${op(u["of"])} wrote; to undo it too, write the undo again with include_later: true (it will await confirmation)`,
    );
  }
  for (const l of awaiting ? [] : arr(u["reverted_later"])) {
    const x = obj(l);
    out.push(
      t`  also undoes ${op(x["seq"])} (${actorOf(x["actor"])}): ${join(arr(x["fields"]).map(fieldOf), t`, `)}`,
    );
  }
  return out;
}

/** An entity key as given back (04-contract-types `EntityKeyText`): its text, or by field. */
const keyText = (k: unknown): Part[] =>
  isObj(k)
    ? join(
        Object.entries(k).map(([f, v]) => t`${fieldOf(f)} ${untrusted(String(v))}`),
        t`, `,
      )
    : [untrusted(String(k))];

/**
 * How each field of a state-table write resolved (04-contract §5.2 «next_change is resolved per field»; 05 §6
 * `record_write`), beyond the interval its parts already show: a start taken as now, a
 * correction's stretch, the stretches without a value it filled, and the unchanged value where a
 * default end met the next change. Fields whose line would read the same share it.
 */
function resolvedLines(x: R): Line[] {
  const lines = new Map<string, { fields: string[]; text: Part[] }>();
  const add = (f: string, text: Part[]) => {
    // Each drawing has a boundary number of its own: compared without it.
    const k = render([text]).replace(/untrusted-data-[0-9a-f]{16}/g, "untrusted-data");
    const line = lines.get(k) ?? { fields: [], text };
    line.fields.push(f);
    lines.set(k, line);
  };
  for (const [f, v] of Object.entries(obj(x["resolved"]))) {
    const ri = obj(v);
    if (ri["from_as"] === "now") {
      add(f, t`start taken as now (${timeOf(ri["valid_from"])}): no valid_from was given`);
    }
    if (ri["from_as"] === "corrected_span" || ri["to_as"] === "corrected_span") {
      add(f, t`the correction applies to the stretch it corrects`);
    }
    const filled = arr(ri["filled"]);
    if (filled.length > 0) {
      add(f, t`fills ${join(filled.map(periodOf), t`; `)}, which had no value`);
    }
    if (isObj(ri["next_change"])) {
      const next = ri["next_change"];
      const then = next["value"] === null ? t`no value` : fieldValue(next["value"]);
      // A day table's change is at a date: its last day, inclusive, as the period above says it
      // (05 §4.1); a moment table's at an instant, which the period ends before.
      const at = next["at"];
      add(
        f,
        typeof at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(at)
          ? t`Tell the user it now holds through ${timeOf(dayBefore(at))} (inclusive), and that what is recorded from ${timeOf(at)} on (${then}) is unchanged.`
          : t`Tell the user it now holds up to ${timeOf(at)}, and that what is recorded from then on (${then}) is unchanged.`,
      );
    }
  }
  return [...lines.values()].map(
    ({ fields, text }) => t`  ${join(fields.map(fieldOf), t`, `)}: ${text}`,
  );
}

/**
 * Each op's lines. `record_upsert`'s are its records, called "record n" by their index in the
 * call's `records` (05 §6 «Writing by source key»), the number the error path gives.
 */
function receiptOps(r: R, tool?: ToolName): Line[] {
  const unit = tool === "record_upsert" ? RECORD : OP;
  const out: Line[] = [];
  const cut = partDeleted(r);
  if (cut && !isObj(r["original_deleted"])) {
    out.push(
      t`Some of what this receipt gave at first may have been deleted since, and is then left out; the write itself was recorded. Read the record for how it is now.`,
    );
  }
  for (const [at, o] of arr(r["ops"]).entries()) {
    const x = obj(o);
    if (!Object.hasOwn(x, "target")) {
      // A replay's op by source key that entered no event (05 §6 «Replay»).
      out.push(
        t`${unit.one} ${count(x["op_index"])}: unchanged or skipped then; its details were not recorded`,
      );
      continue;
    }
    // By source key (05 §6 «Writing by source key»): an unchanged op is in the summary only; a skipped one
    // says why.
    if (x["outcome"] === "unchanged") continue;
    if (x["outcome"] === "skipped") {
      out.push(t`${unit.one} ${num(at)} skipped: ${skipReasonOf(x, unit)}`);
      continue;
    }
    // A receipt shortened to fit has no field results: that is not "no change".
    let what: Part[];
    if (!Object.hasOwn(x, "fields")) what = t`field results left out of this receipt`;
    else {
      const fields: Part[][] = [];
      for (const [f, v] of Object.entries(obj(x["fields"]))) {
        for (const one of Array.isArray(v) ? v : [v]) {
          const p = fieldResult(f, one, cut, closedInRequest(r, obj(one)["item"]));
          if (p.length > 0) fields.push(p);
        }
      }
      what =
        fields.length > 0
          ? join(fields, t`; `)
          : !cut
            ? t`no change`
            : Object.keys(obj(x["fields"])).length === 0
              ? t`no field results given; any there were have been deleted since`
              : t`no change among the fields still given`;
    }
    const created = x["created_entity"] === true ? t` · new entity` : [];
    const undo = isObj(x["undo"]) ? x["undo"] : undefined;
    const undoes = undo !== undefined ? t` (undoes ${op(undo["of"])})` : [];
    const how = OUTCOMES.has(String(x["outcome"]))
      ? t`${codeIn(x["intent"], INTENTS)} by source key, ${codeIn(x["outcome"], OUTCOMES)}`
      : codeIn(x["intent"], INTENTS);
    out.push(
      t`${targetOf(x["target"])} ${how}${undoes}: ${what}${x["ver"] !== undefined ? t` (ver=${idOf(x["ver"])})` : []}${created}`,
    );
    // A new entity by its key: the keys the table had, so that a key written wrong shows.
    // Keys written like the new one (05 §6 `record_write`): first, on lines of their own, with
    // why they are alike and how to put it right.
    const alike = arr(x["similar_keys"]).map(obj);
    if (alike.length > 0) {
      out.push(
        t`  Keys already in the table written alike: ${join(
          alike.map(
            (k) =>
              t`${keyText(k["key"])} (${said(SIMILAR_MATCH, k["match"]) ?? need(false) ?? []}${k["revoked"] === true ? t`; revoked` : []})`,
          ),
          t`; `,
        )}`,
      );
      out.push(
        t`  If it is the same one: revoke the entity just created (revoke, without a period), then write by the existing key`,
      );
    }
    const keys = arr(x["existing_keys"]);
    if (keys.length > 0)
      out.push(t`  Keys already in the table: ${join(keys.map(keyText), t`; `)}`);
    out.push(...resolvedLines(x));
    out.push(...opPremiseLines(x));
    const awaiting = new Map<unknown, { f: string; c: R }[]>();
    for (const [f, v] of Object.entries(obj(x["fields"]))) {
      for (const one of Array.isArray(v) ? v : [v]) {
        const c = obj(one);
        if (c["result"] === "candidate") out.push(...candidateLines(f, c, at, r));
        if (c["result"] === "awaiting") {
          const list = awaiting.get(c["item"]) ?? [];
          list.push({ f, c });
          awaiting.set(c["item"], list);
        }
      }
    }
    for (const parts of awaiting.values()) out.push(...awaitingLines(parts, r, undo !== undefined));
    if (undo !== undefined) out.push(...undoLines(undo, awaiting.size > 0));
  }
  const more = int(r["ops_omitted"]);
  if (more !== undefined && more > 0) {
    out.push(
      t`${num(more)} more ${unit.many} are left out of this receipt: history_changes shows them`,
    );
  }
  return out;
}

/** The outcomes of an op by source key that have a line of their own (05 §6). */
const OUTCOMES: ReadonlySet<string> = new Set(["created", "updated", "pending"]);

/** Why an op by source key was skipped (04-contract-types §5.1 `skip_reason`; 05 §6). */
function skipReasonOf(x: R, unit: Unit): Part[] {
  switch (x["skip_reason"]) {
    case "revoked":
      return t`its row was revoked in ${op(x["revoked_by"])}`;
    case "pending_deletion":
      return t`its source key has a deletion that can still be undone (${idOf(x["deletion"])})`;
    case "ref_skipped":
      return t`${unit.one} ${num(int(x["ref_op"]) ?? 0)}, which it refers to, was skipped`;
    default:
      need(false);
      return [];
  }
}

/** Why keys are alike (05 §6 `record_write`; `keymatch@1`). */
const SIMILAR_MATCH = textsBy<"fold" | "affix" | "edit">({
  fold: () => t`differs only in case, width or white space`,
  affix: () => t`one is the start or the end of the other`,
  edit: () => t`differs by a character or two`,
});

/**
 * What an op declared on its premises (05 §6 `record_write` «Premises of a write»; 04-contract-types §5.1
 * `OpResult.premises`), under the op: a clearing, a restatement, then each premise with what it
 * rests on and the version seen; one that had changed since it was read says the row now carries
 * "premise changed".
 */
function opPremiseLines(x: R): Line[] {
  if (!Array.isArray(x["premises"])) return [];
  const premises = arr(x["premises"]);
  if (premises.length === 0) return [t`  Cleared this row's premise declarations`];
  const out: Line[] = [];
  // No field written: a restatement, its values as they were.
  if (isObj(x["fields"]) && Object.keys(x["fields"]).length === 0)
    out.push(t`  Restated on its premises as they are now (values not changed)`);
  for (const p of premises) {
    const q = obj(p);
    const fields = arr(q["fields"]);
    const what = fields.length > 0 ? t`the ${join(fields.map(fieldOf), t`, `)} of ` : [];
    const changed =
      q["state"] === "changed"
        ? t`; it had changed since you read it (${op(q["since"])}): this row now carries "premise changed"`
        : [];
    out.push(t`  Rests on ${what}${targetOf(q["target"])} (seen ${idOf(q["ver"])})${changed}`);
  }
  return out;
}

/** A verb agreeing with a count: its singular form for 1. */
const one = (n: number, singular: Part[], plural: Part[]): Part[] => (n === 1 ? singular : plural);

/**
 * The rows whose premises this change marked or unmarked (05 §6 `record_write`; 04-contract-types
 * §5.1 `PremiseAffected`): those now marked, listed by table (a row once however many of its
 * declarations), those not listed (beyond the list, or in tables the caller cannot see) counted;
 * then those whose premises are back to the values declared.
 */
function premiseAffectedLines(r: R): Line[] {
  if (!isObj(r["premise_affected"])) return [];
  const a = r["premise_affected"];
  const out: Line[] = [];
  const marked = int(a["count"]) ?? 0;
  if (marked > 0) {
    const byTable = new Map<string, { table: unknown; ids: unknown[] }>();
    for (const e of arr(a["rows"])) {
      const target = obj(obj(e)["target"]);
      const id = target["row"] ?? target["entity"];
      const key = String(target["table"]);
      const group = byTable.get(key) ?? { table: target["table"], ids: [] };
      if (!group.ids.includes(id)) group.ids.push(id);
      byTable.set(key, group);
    }
    const listed = [...byTable.values()].reduce((n, g) => n + g.ids.length, 0);
    const list = [...byTable.values()].map(
      (g) => t`${tableOf(g.table)} ${join(g.ids.map(idOf), t`, `)}`,
    );
    const more = marked > listed ? t` (and ${rowCount(marked - listed)} not listed)` : [];
    out.push(
      t`${rowCount(marked)} ${one(marked, t`rests`, t`rest`)} on what this change touched and now ${one(marked, t`carries`, t`carry`)} "premise changed"${list.length > 0 ? t`: ${join(list, t`; `)}` : []}${more}`,
    );
  }
  const matched = int(a["matched"]) ?? 0;
  if (matched > 0) {
    out.push(
      t`${rowCount(matched)} ${one(matched, t`rests`, t`rest`)} on premises back to the values declared and no longer ${one(matched, t`carries`, t`carry`)} "premise changed"`,
    );
  }
  return out;
}

/**
 * The derived values a write changed (04-contract-types `DerivedChange`; 05 §6 `record_write`):
 * one line per derived row (its table and group key), each field it changed before and after.
 */
function derivedLines(r: R): Line[] {
  const rows = new Map<string, { table: unknown; key: unknown; fields: Part[][] }>();
  const changes = arr(r["derived"]);
  for (const d of changes) {
    const x = obj(d);
    const id = `${String(x["table"])} ${JSON.stringify(x["key"] ?? null)}`;
    const row = rows.get(id) ?? { table: x["table"], key: x["key"], fields: [] };
    const before =
      x["before"] === null || x["before"] === undefined ? t`—` : fieldValue(x["before"]);
    row.fields.push(t`${fieldOf(x["field"])} ${before} → ${fieldValue(x["after"])}`);
    rows.set(id, row);
  }
  const out: Line[] = [];
  for (const row of rows.values()) {
    const key = Object.entries(obj(row.key));
    const keyed = key.length > 0 ? t` (${namedValues(row.key)})` : [];
    out.push(t`Derived: ${tableOf(row.table)}${keyed}: ${join(row.fields, t`; `)}`);
  }
  const total = int(r["derived_total"]);
  if (r["replayed"] === true) {
    if (total !== undefined && total > 0) {
      out.push(
        t`Derived: ${num(total)} derived rows were written; a replay does not give their values.`,
      );
    }
  } else if (total !== undefined && total > changes.length) {
    out.push(
      t`${num(total - changes.length)} more derived changes are not listed in this receipt.`,
    );
  }
  return out;
}

/** The items a receipt's op lines already name with their version and next step. */
function itemsSaid(r: R): Set<unknown> {
  const said = new Set<unknown>();
  for (const o of arr(r["ops"])) {
    for (const v of Object.values(obj(obj(o)["fields"]))) {
      for (const p of Array.isArray(v) ? v : [v]) {
        const c = obj(p);
        if (c["result"] === "candidate" || c["result"] === "awaiting") said.add(c["item"]);
      }
    }
  }
  return said;
}

function receiptTail(r: R, now: Date, unit: Unit = OP): Line[] {
  // Right after the derived values (05 §6).
  const out: Line[] = [...derivedLines(r), ...premiseAffectedLines(r)];
  const said = itemsSaid(r);
  for (const p of arr(r["pending"])) {
    const x = obj(p);
    if (x["merged"] === true) {
      out.push(
        t`Merged into ${idOf(x["id"])} (it holds other writes' candidates too); look at it with pending_show ${idOf(x["id"])} first.`,
      );
      continue;
    }
    if (x["refreshed"] === true) {
      out.push(
        t`Your write changed the target of an open item ${idOf(x["id"])}; it is still open; look at it with pending_show ${idOf(x["id"])} first.`,
      );
      continue;
    }
    // Said above with its version and what to do: not again.
    if (said.has(x["id"])) continue;
    const closed = closedRef(x);
    if (closed.length > 0) {
      out.push(t`Item: ${idOf(x["id"])} ${codeIn(x["type"], ITEM_TYPES)}.`, ...closed);
      continue;
    }
    out.push(
      t`Pending: ${idOf(x["id"])} ${codeIn(x["type"], ITEM_TYPES)}${x["item_ver"] !== undefined ? t` (version ${idOf(x["item_ver"])})` : []}. Before resolving a change with a large effect, tell the user and get their agreement; then pending_resolve.`,
    );
  }
  const morePending = int(r["pending_omitted"]);
  if (morePending !== undefined && morePending > 0) {
    out.push(
      t`${num(morePending)} pending items are left out of this receipt: pending_list shows them`,
    );
  }
  for (const s of arr(r["superseded"])) {
    const x = obj(s);
    // Why each was closed (04-contract-types §4.8 `SupersededReason`), as the item's details say it.
    const why = x["reason"] !== undefined ? t` · ${codeIn(x["reason"], SUPERSEDED)}` : [];
    out.push(
      t`Superseded: ${idOf(x["item"])} ${codeIn(x["type"], ITEM_TYPES)}${why}. Tell the user this proposal no longer applies because of this change; pending_show ${idOf(x["item"])} shows what it proposed and who proposed it.`,
    );
  }
  if (isObj(r["affected_reads"])) {
    out.push(t`Earlier reads used the old value: ${stored(JSON.stringify(r["affected_reads"]))}`);
  }
  return [...out, ...remindersOf(r, now, unit), ...shortened(r)];
}

/** A receipt shortened to fit the budget says so (05 §3), and only what its status says. */
function shortened(r: R): Line[] {
  const omitted = arr(r["omitted"]);
  if (!omitted.includes("field_results") && !omitted.includes("lists")) return [];
  // A decision's write gives no status of its own (04-contract-types `ResolveResult.write`): not
  // said to have taken effect, nor not to.
  if (r["replayed"] === true || r["status"] === undefined) {
    return [t`The receipt was shortened to fit. history_changes shows all of it.`];
  }
  return r["status"] === "pending"
    ? [
        t`The receipt was shortened to fit; the write is recorded, not all of it in effect. history_changes shows all of it.`,
      ]
    : [
        t`The receipt was shortened to fit; the write took effect. history_changes shows all of it.`,
      ];
}

const STATUSES: ReadonlySet<string> = new Set(
  Object.keys({ saved: true, pending: true } satisfies Record<WriteResult["status"], true>),
);

/** The field results of a receipt's ops, every part. */
const resultsOf = (r: R): string[] =>
  arr(r["ops"]).flatMap((o) =>
    Object.values(obj(obj(o)["fields"])).flatMap((v) =>
      (Array.isArray(v) ? v : [v]).map((p) => String(obj(p)["result"] ?? "applied")),
    ),
  );

/** How a receipt's write stands (05 §6 `record_write`, the first line). */
function statusOf(r: R): Part[] {
  if (r["status"] !== "pending") return t`Saved`;
  const results = resultsOf(r);
  // A shortened receipt keeps no field results (budget.ts): its items say what awaits, and the
  // rest cannot be told apart, so it says no more than is so.
  const cut = arr(r["omitted"]).includes("field_results");
  const awaits = arr(r["pending"]).some(
    (p) => obj(p)["type"] === "awaiting_confirmation" && openRef(obj(p)),
  );
  if (results.includes("awaiting") || (cut && awaits)) return t`Recorded, awaiting confirmation`;
  if (cut) return t`Recorded, not all of it in effect`;
  return results.some((x) => x === "applied" || x === "corroborated")
    ? t`Recorded, partly not in effect`
    : t`Recorded, not in effect`;
}

/** An item of a receipt still open: a replayed receipt says how each stands now (`PendingRef.state`). */
const openRef = (x: R): boolean => x["state"] === undefined || x["state"] === "open";

/**
 * Whether the item a part of a write went to was closed by a later op of the same request, left
 * nothing to revert: the receipt lists it superseded, or, that list cut to fit, says `saved`
 * (04-contract-types `status`: pending while an item of a part is open).
 */
const closedInRequest = (r: R, item: unknown): boolean =>
  r["status"] === "saved" || arr(r["superseded"]).some((x) => obj(x)["item"] === item);

/** An item a replayed receipt names, closed since: how, and that nothing is left to decide. */
function closedRef(x: R | undefined, nested = false): Line[] {
  if (x === undefined || openRef(x)) return [];
  const how =
    x["state"] === "superseded"
      ? t`superseded`
      : x["decision"] !== undefined
        ? t`resolved with ${codeIn(x["decision"], DECISIONS)}`
        : t`resolved`;
  const line = t`${idOf(x["id"])} has been ${how} since; nothing is left to decide.`;
  return [nested ? [...t`  `, ...line] : line];
}

/** The slot of a receipt, from its targets' qualified table names (`slot.table`). */
function slotOf(r: R): Part[] {
  // The first op with a target: a replay's op by source key that entered no event has none.
  const first = arr(r["ops"]).find((o) => isObj(obj(o)["target"]));
  const table = str(obj(obj(first)["target"])["table"]);
  const slot = table?.includes(".") === true ? table.split(".")[0] : undefined;
  return slot !== undefined ? t`${as(slot, name)} ` : [];
}

/**
 * A receipt's link to the viewer's page of what it touched (05 §6 «The link in a receipt»), outside
 * the boundary: `View: <link>`; in local mode, from its `path`, `View: saveslot open <path>`. None
 * when it has neither, or one not of its shape.
 */
function viewLine(r: R): Line[] {
  const link = viewerLink(r["link"]);
  if (link !== undefined) return [t`View: ${link}`];
  const path = viewerPath(r["path"]);
  return path !== undefined ? [t`View: saveslot open ${path}`] : [];
}

function write(r: R, now: Date, _who?: RenderFor, tool?: ToolName): Line[] {
  need(Array.isArray(r["ops"]) && STATUSES.has(String(r["status"])));
  const status = statusOf(r);
  const seq = r["seq"] !== undefined ? t` · ${op(r["seq"])}` : t` · nothing recorded`;
  const out: Line[] = [];
  if (r["replayed"] === true) {
    // An undo is not a new record: the same undo a second time changes the row, so doing it again
    // takes a new key (05 §6 «Replay»; why record_undo keeps idempotency_key).
    out.push(
      tool === "record_undo"
        ? t`This is the receipt of an earlier identical request; nothing new was recorded. If you really mean to undo it once more (say, the undo was itself undone), submit it again with a new idempotency_key.`
        : t`This is the receipt of an earlier identical request; nothing new was recorded. If this really is a new record, submit it again with an idempotency_key.`,
    );
  }
  if (isObj(r["original_deleted"])) {
    out.push(
      t`The original write was deleted (${idOf(r["original_deleted"]["deletion"])}); it was not written again.`,
    );
  }
  // Every op by source key unchanged or skipped: nothing recorded, no operation (05 §6).
  const nothing = r["seq"] === undefined && r["replayed"] !== true;
  out.push(
    nothing
      ? t`No change; nothing was recorded · ${slotOf(r)}schema v${count(r["sv"])}`
      : t`${status} · ${slotOf(r)}schema v${count(r["sv"])}${seq}`,
    ...viewLine(r),
  );
  if (isObj(r["external_key_summary"])) {
    const k = r["external_key_summary"];
    // A replay leaves out the counts its log does not hold (04-contract-types §5.1): not 0.
    const n = (f: string) => num(int(k[f]) ?? 0);
    const unchanged = k["unchanged"] === undefined ? [] : t` · unchanged ${n("unchanged")}`;
    const skipped = k["skipped"] === undefined ? [] : t` · skipped ${n("skipped")}`;
    out.push(
      t`By source key: created ${n("created")} · updated ${n("updated")}${unchanged} · pending ${n("pending")}${skipped}`,
    );
  }
  return [
    ...out,
    ...receiptOps(r, tool),
    ...receiptTail(r, now, tool === "record_upsert" ? RECORD : OP),
  ];
}

function resolve(r: R, now: Date): Line[] {
  need(typeof r["id"] === "string" && typeof r["decision"] === "string");
  const head = t`${idOf(r["id"])} ${codeIn(r["type"], ITEM_TYPES)}: ${codeIn(r["decision"], DECISIONS)} · ${codeIn(r["status"], ITEM_STATUS)}${r["item_ver"] !== undefined ? t` · version ${idOf(r["item_ver"])}` : []}`;
  const replayed =
    r["replayed"] === true
      ? [t`This item was already resolved this way; nothing new was changed.`]
      : [];
  // The write the decision triggered: its operation and schema version first (05 §6). It is
  // replayed with the decision: what a deletion took of it is told as in a write's.
  const w: R | undefined = isObj(r["write"])
    ? { ...r["write"], ...(r["replayed"] === true ? { replayed: true } : {}) }
    : undefined;
  const receipt =
    w !== undefined
      ? [
          ...(w["seq"] !== undefined
            ? [t`Wrote ${op(w["seq"])} · ${slotOf(w)}schema v${count(w["sv"])}`]
            : []),
          ...receiptOps(w),
          ...receiptTail(w, now),
        ]
      : [];
  // take_previous: the writes it took back or hid, as the item's details listed them.
  const reverted = arr(r["reverted_by_previous"]);
  const undid = [
    ...(reverted.length > 0 ? [t`Undid: ${join(reverted.map(revertedWrite), t`; `)}`] : []),
    ...droppedLines(r, t`Not written back`),
  ];
  // A schema decision (05 §6 `pending_resolve`): switched, and to which version; or rejected.
  const sc = obj(r["schema"]);
  const schema = !isObj(r["schema"])
    ? []
    : sc["switched"] === true
      ? [
          t`Switched to schema v${count(sc["sv"])}. Write with sv ${count(sc["sv"])}.`,
          ...(sc["slot"] !== undefined
            ? [t`Slot renamed to ${tableOf(sc["slot"])}: name it so from now on.`]
            : []),
          ...sourceDeletionLost(sc["source_deletion_lost"], "", true),
        ]
      : migrationOf(sc);
  const cancelled = isObj(r["cancelled"]) ? cancelledLines(r) : [];
  return [head, ...replayed, ...undid, ...schema, ...cancelled, ...receipt, ...remindersOf(r, now)];
}

/**
 * A schema decision that did not switch (05 §6 `pending_resolve`): confirmed, its migration still
 * building or failed (04-contract-types `MigrationStatus`); otherwise rejected.
 */
function migrationOf(sc: R): Line[] {
  const m = obj(sc["migration"]);
  const v = count(m["target_sv"]);
  if (m["state"] === "building") {
    return [t`Migrating to schema v${v} (pending_show ${idOf(m["item"])} shows its state).`];
  }
  if (m["state"] === "failed") {
    return [t`Migrating to schema v${v} failed; the old version stays current.`];
  }
  return [t`Not switched: the draft is rejected, the slot stays as it is.`];
}

/**
 * A deletion's `cancel` (05 §6 `pending_resolve`; 04-contract-types §5.2 `cancelled`): what it
 * brought back, row by row with its new `ver`; the writes in effect only because of the deletion,
 * pending again; the items put back; what stays as it is because of a write within the grace
 * period; the derived values it changed. `rejudged` does not come in the first version and is not
 * written. A replayed receipt is rebuilt from the log: it says which lists it does not give.
 */
function cancelledLines(r: R): Line[] {
  const c = obj(r["cancelled"]);
  // The lists the budget cut, by their length before the cut (05 §6: each says how many more).
  const lengths = CUT_LENGTHS.get(r) ?? {};
  const more = (k: (typeof CANCELLED_LISTS)[number], text: (n: number) => Line): Line[] => {
    const n = (lengths[k] ?? 0) - arr(c[k]).length;
    return n > 0 ? [text(n)] : [];
  };
  const out: Line[] = [t`Cancelled: what the deletion removed is back.`];
  for (const x of arr(c["rows"])) {
    const row = obj(x);
    out.push(
      row["ver"] !== undefined
        ? t`${targetOf(row["target"])} back (ver=${idOf(row["ver"])})`
        : row["ver_unknown"] === true
          ? t`${targetOf(row["target"])}: the repeated receipt cannot tell its version after the cancellation, or whether it was there: read it again before using it.`
          : t`${targetOf(row["target"])} does not exist after the cancellation`,
    );
    const again = arr(obj(row["came_back"])["fields"]);
    if (row["came_back"] !== undefined)
      out.push(
        t`  comes back: another deletion had taken it, and a field it lacks was made optional since${again.length > 0 ? t`; shows again: ${join(again.map(fieldOf), t`, `)}` : []}`,
      );
  }
  out.push(...more("rows", (n) => t`${num(n)} more rows are not listed in this receipt.`));
  const reverted = arr(c["reverted"]);
  if (reverted.length > 0) {
    out.push(
      t`Pending again (in effect only while the deletion was): ${join(
        reverted.map((w) => t`${op(obj(w)["seq"])} ${targetOf(obj(w)["target"])}`),
        t`; `,
      )}`,
    );
  }
  out.push(
    ...more(
      "reverted",
      (n) => t`${num(n)} more writes pending again are not listed in this receipt.`,
    ),
  );
  const restored = arr(c["restored"]);
  if (restored.length > 0) {
    out.push(
      t`Items put back, undecided: ${join(restored.map(idOf), t`, `)} (pending_list shows them)`,
    );
  }
  out.push(
    ...more("restored", (n) => t`${num(n)} more items put back are not listed in this receipt.`),
  );
  for (const x of arr(c["kept_superseded"])) {
    const k = obj(x);
    out.push(
      t`${idOf(k["item"])} stays superseded by ${op(k["by"])}, written within the grace period`,
    );
  }
  out.push(
    ...more(
      "kept_superseded",
      (n) => t`${num(n)} more items staying superseded are not listed in this receipt.`,
    ),
  );
  for (const x of arr(c["kept_effective"])) {
    const k = obj(x);
    out.push(
      t`${op(k["seq"])} ${targetOf(k["target"])} stays in effect: ${op(k["by"])} was written on it within the grace period`,
    );
  }
  out.push(
    ...more(
      "kept_effective",
      (n) => t`${num(n)} more writes staying in effect are not listed in this receipt.`,
    ),
  );
  for (const x of arr(c["same_key"])) {
    const k = obj(x);
    out.push(
      t`Several records now have the same key in ${tableOf(k["table"])}, ${keyText(k["key"])}: ${join(arr(k["entities"]).map(idOf), t`, `)}. It was written again in the grace period, and all of them count in lists and totals. Ask the user which to keep, read the other (record_read) and revoke it by its ID (record_write, intent revoke, entity).`,
    );
  }
  const left = arr(c["still_pending"]);
  if (left.length > 0) {
    out.push(
      t`Still pending on the same or connected rows: ${deletionsDue(left)}. They may now hold each other up. If the user wants them back too, cancel them in this order, the last confirmed first; one that cannot be cancelled is carried out when it is due. Tell the user.`,
    );
  }
  // The derived values counted as a write's receipt does, when the budget cut them.
  const derivedTotal = lengths["derived"];
  out.push(...derivedLines(derivedTotal === undefined ? c : { ...c, derived_total: derivedTotal }));
  // The rows resting on what the cancellation changed (04-contract-types `cancelled.premise_affected`):
  // their `count` stays whole when their rows are cut, so the line counts those not listed.
  out.push(...premiseAffectedLines(c));
  const omitted = arr(r["omitted"]);
  if (r["replayed"] === true && omitted.length > 0) {
    // `omitted` already holds `lists` on a repeated receipt: whether the budget cut it too is
    // told only by SHORTENED.
    out.push(
      t`A repeated receipt is rebuilt from the log and does not give the writes pending again or the derived values it changed${SHORTENED.has(r) ? t`; it was also shortened to fit` : []}.`,
    );
  } else if (omitted.includes("lists")) {
    out.push(t`The receipt was shortened to fit; the cancellation took effect.`);
  }
  return out;
}

/** The lists of `cancelled` the budget may cut (`shortenCancel`), but `rejudged`, never written. */
const CANCELLED_LISTS = [
  "rows",
  "reverted",
  "restored",
  "kept_superseded",
  "kept_effective",
] as const;

/** The changes a new slot's receipt says by its tables already (05 §6 `slot_create`). */
const SAID_BY_TABLES: ReadonlySet<unknown> = new Set([
  "create_slot",
  "add_table",
  "add_derived_table",
]);

const CHANGE_CODES: ReadonlySet<string> = new Set<string>(SCHEMA_CHANGE_CODES);
const CLASSES: ReadonlySet<string> = new Set<string>(CHANGE_CLASSES);

/** What a change is to (04-contract-types §5.3 `SchemaChange.target`): the slot, a table, a field. */
function changeTarget(x: unknown, from?: unknown): Part[] {
  const g = obj(x);
  // A rename's name before (04-contract-types §5.3 `SchemaChange.from`): "old → new".
  const was = typeof from === "string" ? from : undefined;
  // The slot by its name after the change: renamed, its new name.
  if (g["slot"] === true) {
    if (g["name"] === undefined) return t`the slot`;
    return was !== undefined
      ? t`slot ${tableOf(was)} → ${tableOf(g["name"])}`
      : t`slot ${tableOf(g["name"])}`;
  }
  const table = tableOf(g["table"]);
  if (g["field"] !== undefined)
    return was !== undefined
      ? t`${table}.${fieldOf(was)} → ${fieldOf(g["field"])}`
      : t`${table}.${fieldOf(g["field"])}`;
  if (g["rule"] === true) return t`${table} rule`;
  return was !== undefined ? t`${tableOf(was)} → ${table}` : table;
}

/**
 * A draft's changes, one line each (05 §6 `slot_create`; the same in a `schema_change`
 * item's detail): target, code, class, whether writes in the earlier version are still taken,
 * whether it loses data, and, when the draft waits, which changes wait.
 */
function changeLines(changes: unknown, waiting: boolean, pad: "  " | "    "): Line[] {
  return arr(changes).map((x) => {
    const c = obj(x);
    const old =
      c["compatible_with_old_writes"] === true
        ? t`writes in the earlier version still taken`
        : t`writes in the earlier version refused`;
    const loses = c["destructive"] === true ? t`loses data` : t`loses no data`;
    const waits = waiting && c["auto"] !== true ? t` · waits for confirmation` : [];
    // Compiled as on a table never written (04-contract-types §5.3): a write to it first makes the
    // draft unconfirmable (`draft_outdated`, `table_written`).
    const never =
      c["as_never_written"] === true
        ? t` · taken as on a table never written to: a write to it before confirming outdates the draft`
        : [];
    return t`${padded(pad)}${changeTarget(c["target"], c["from"])}: ${codeIn(c["change"], CHANGE_CODES)} (${codeIn(c["class"], CLASSES)}) · ${old} · ${loses}${waits}${never}`;
  });
}

/** A draft's impact (04-contract-types §5.3 `SchemaImpact`): rows to change, derived values. */
function schemaImpactLine(x: unknown, pad: "" | "  "): Line {
  const impact = obj(x);
  const derived = arr(impact["derived_changed"]).map((y) => {
    const d = obj(y);
    return t`${tableOf(d["table"])} ${rowCount(d["rows"])}`;
  });
  // A migration's pause (08 «Building and switching (one write transaction)»): reads and writes of the tenant wait for it.
  const pause =
    typeof impact["estimated_seconds"] === "number"
      ? t`; confirming pauses SaveSlot for about ${count(impact["estimated_seconds"])} s while the tables are rebuilt (estimated on the data as of the draft)`
      : [];
  return t`${pad === "" ? [] : t`  `}Impact: ${rowCount(impact["rows_affected"])} to change${derived.length > 0 ? t`; derived values change in ${join(derived, t`, `)}` : []}${pause}`;
}

/**
 * What confirming takes from the rows already in the tables it rebuilds or drops (04-contract-types
 * §5.3 `source_deletion_lost`; 07-scope-v1 §7): said before, with what to do first; after it, as what has happened.
 */
function sourceDeletionLost(x: unknown, pad: "" | "  ", done: boolean): Line[] {
  const tables = arr(x);
  if (tables.length === 0) return [];
  const names = join(tables.map(tableOf), t`, `);
  return [
    done
      ? t`A source that recorded something in ${names} until now can no longer be deleted, with anything it recorded in other tables, and neither can one that later changes the records already there; records added from now on can be deleted by their source. Tell the user.`
      : t`${pad === "" ? [] : t`  `}Once confirmed, a source that recorded something in ${names} until then can no longer be deleted, with anything it recorded in other tables, and neither can one that later changes the records there: tell the user before confirming; if something is to go, delete it first and wait until that deletion has run.`,
  ];
}

/** Why a recorded value does not convert (04-contract-types `MigrationStatus` `failure`). */
const failureWhy = (x: unknown): Part[] =>
  x === "out_of_range"
    ? t`out of the new field's range`
    : x === "unit_dimension"
      ? t`in a unit of another dimension`
      : [untrusted(String(x ?? ""))];

/**
 * A migration that failed, as an item's detail gives it: the first recorded value that does not
 * convert, by table, field and row, worked out again as it is read; never the value.
 */
function migrationLines(x: unknown): Line[] {
  const m = obj(x);
  if (m["state"] !== "failed") return [];
  const f = obj(m["failure"]);
  if (f["table"] === undefined)
    return [
      t`  The migration to schema v${count(m["target_sv"])} failed; the slot stays as it is.`,
    ];
  return [
    t`  The migration to schema v${count(m["target_sv"])} failed; the slot stays as it is. ${tableOf(f["table"])}.${fieldOf(f["field"])} in row ${idOf(f["row"])} does not convert: ${failureWhy(f["reason"])} (the first such value as of now).`,
  ];
}

/**
 * What to do about a schema change that waits (05 §4.3, R3 of `instructions`): one the user asked
 * for that loses no data is confirmed by the caller, who tells them after; one that loses data
 * (`destructive`) is confirmed once the user agrees after being told what goes (which table, how
 * many records), whether that was before the draft was submitted or after: they are asked once.
 * A yes before being told, or not to this, is not agreement. A dropped table's records leave
 * current reads; they are not deleted (07-schema-evolution «Who confirms dropping a table»).
 * A receipt shortened to fit leaves its changes out, and with them what says one loses data: then
 * it asks as for one that does, and names where the changes are read.
 */
function schemaAsk(changes: unknown, id: unknown, omitted: readonly unknown[] = []): Line {
  if (omitted.includes("changes"))
    return t`Its changes are left out here: read them with pending_show ${idOf(id)}. Until then, take them as losing data: the user agrees to it only after being told what goes (a dropped table: which, and how many records it has). Tell them in this reply and ask; once they agree: pending_resolve ${idOf(id)} confirm (or reject).`;
  return arr(changes).some((x) => obj(x)["destructive"] === true)
    ? t`A change above loses data: the user agrees to it only after being told what goes (a dropped table: which, and how many records it has). If they already agreed after being told which table and how many records, confirm now, telling them as you do that its records no longer appear in current reads and it cannot be made current again: pending_resolve ${idOf(id)} confirm. Otherwise tell them in this reply and ask; a yes before they were told, or one that does not answer it, is not agreement. Once they agree: pending_resolve ${idOf(id)} confirm (or reject). After it, say the records left current reads, not that they were deleted.`
    : t`If the user asked for these changes, confirm it and tell them after: pending_resolve ${idOf(id)} confirm. Otherwise tell them the changes above in this reply and ask them; once they agree: confirm (or reject).`;
}

/**
 * A `schema_change` item's detail (04-contract-types §4.8 `SchemaChangeDetail`; 05 §4): its
 * draft and the version it compiles to, each change as the draft's receipt writes it, the impact
 * as estimated when the draft was submitted, and how it ended. The draft's receipt says where
 * the document it would make is read (`slot_definition` with `draft`); the detail does not repeat
 * it. The detail gives no version the draft was written on: only the version it goes to.
 */
function schemaChangeItem(r: R, now: Date, who?: RenderFor): Line[] {
  const open = r["status"] === "open";
  const out: Line[] = [
    t`${idOf(r["id"])} ${codeIn(r["type"], ITEM_TYPES)} · ${itemWhere(r)}${itemReason(r)} · ${codeIn(r["status"], ITEM_STATUS)} · opened ${openFor(r["opened_at"], now)} ago (${timeOf(r["opened_at"])}) by ${actorOf(r["opened_by"])}${r["item_ver"] !== undefined ? t` · version ${idOf(r["item_ver"])}` : []}`,
    t`  Draft ${idOf(r["draft"])} → schema v${count(r["target_sv"])}`,
    ...changeLines(r["changes"], open, "    "),
    schemaImpactLine(r["impact"], "  "),
    ...sourceDeletionLost(obj(r["impact"])["source_deletion_lost"], "  ", false),
    ...migrationLines(r["migration"]),
    ...closedLines(r),
  ];
  if (open) {
    out.push(t`  Not in effect; the slot is unchanged.`);
    // Left to the user in person (`user_session_only`), or to a connection with saveslot.schema:
    // said by `choicesOf`, not asked or confirmed here; otherwise what is asked or confirmed by
    // whether the change loses data.
    if (
      arr(r["decisions"]).length > 0 &&
      !arr(r["user_session_only"]).includes("confirm") &&
      !isObj(r["blocked"]) &&
      mayDecide("schema_change", who)
    )
      out.push(t`  ${schemaAsk(r["changes"], r["id"])}`);
    out.push(...choicesOf(r, who));
  }
  return [...out, ...remindersOf(r, now)];
}

/**
 * A draft changing an existing slot (05 §6 `slot_create`, P4): first what came of it,
 * in effect or awaiting confirmation (with its item); then each change with its target, class,
 * whether writes in the earlier version are still taken and whether it loses data; then the
 * impact. This version computes no usage (`consumers`) and runs no trial.
 */
function schemaChange(
  r: R,
  now: Date,
  out: Line[],
  omitted: readonly unknown[],
  who?: RenderFor,
): Line[] {
  const applied = r["outcome"] === "applied";
  // A receipt shortened to fit keeps the version it was written on (budget.ts `shortenDraft`).
  const base = obj(r["document"])["base_version"] ?? r["base_version"];
  const from = int(base) !== undefined ? t`v${count(base)} → ` : [];
  const head = t`slot ${tableOf(r["slot"])} · schema ${from}v${count(r["target_sv"])} · draft ${idOf(r["draft"])}`;
  if (applied) out.push(t`In effect · ${head}`);
  else {
    const item = obj(r["item"]);
    out.push(
      t`Awaiting confirmation · ${head} · item ${idOf(item["id"])} (version ${idOf(item["item_ver"])})`,
    );
  }
  out.push(...viewLine(r));
  out.push(...changeLines(r["changes"], !applied, "  "), schemaImpactLine(r["impact"], ""));
  out.push(...sourceDeletionLost(obj(r["impact"])["source_deletion_lost"], "", false));
  // The unconfirmed draft this one took the place of (04-contract-types §5.3 `superseded_draft`).
  if (typeof r["superseded_draft"] === "string") {
    out.push(
      t`Superseded the unconfirmed draft ${idOf(r["superseded_draft"])}; its item is closed.`,
    );
  }
  if (applied) {
    out.push(t`Its whole schema now: slot_definition. Write with sv ${count(r["sv"])}.`);
  } else if (arr(obj(r["item"])["user_session_only"]).includes("confirm")) {
    // Left to the user in person by the slot's policy (05-surfaces «Items only the user in person
    // can confirm»): the address in server mode, else the command; never the Agent's own confirm.
    const item = obj(r["item"]);
    const way =
      typeof item["confirm_url"] === "string"
        ? t`hand them this address to confirm it in their browser, signed in as themselves (valid 10 minutes, once): ${confirmUrl(item["confirm_url"])}`
        : t`hand them the command: saveslot pending resolve ${idOf(item["id"])} confirm`;
    out.push(
      t`Not in effect; the slot stays as it is until the draft is confirmed. Only the user in person can confirm it: ${whyInPerson("schema_change")}. Tell them the changes above, and ${way}. Do not confirm it yourself, nor with their user session; you can still reject it (pending_resolve ${idOf(item["id"])} reject).`,
    );
  } else {
    out.push(
      t`Not in effect; the slot stays as it is until the draft is confirmed. ${schemaAsk(r["changes"], obj(r["item"])["id"], omitted)}`,
    );
  }
  // Where the document it would make is read, IDs filled in (05 §6 «The receipt of slot_create
  // and slot_change»): the only way to it when the receipt has left the document out.
  if (!applied) {
    out.push(
      t`The document with IDs filled in can be fetched with slot_definition draft=${idOf(r["draft"])}.`,
    );
  }
  out.push(...draftBoards(r, omitted.includes("affected_artifacts"), who?.artifact !== false));
  const shortened =
    omitted.length > 0
      ? [t`The receipt was shortened to fit; the draft was submitted all the same.`]
      : [];
  return [...out, ...remindersOf(r, now), ...shortened];
}

/**
 * A schema draft's receipt (05 §6 `slot_create`). A new slot, in effect at once: what
 * was created, each table with its kind and time type, its entity key, and each field's name, type
 * and unit, so that the model can tell the user what there is now. The descriptions are the
 * caller's own and are not repeated; a change of a kind this version does not make is shown as
 * written, inside the boundary. A draft changing an existing slot: `schemaChange`.
 */
function schemaDraft(r: R, now: Date, who?: RenderFor): Line[] {
  const omitted = arr(r["omitted"]);
  const outcome = r["outcome"];
  // A new slot is version 1; a change to an existing slot compiles to a later one. Not told by its
  // changes: a receipt shortened to fit leaves them out.
  const isChange = (int(r["target_sv"]) ?? 1) > 1;
  need(
    (outcome === "applied" || (isChange && outcome === "pending" && isObj(r["item"]))) &&
      (isObj(r["document"]) || omitted.includes("document")) &&
      typeof r["draft"] === "string",
  );
  const out: Line[] = [];
  if (r["replayed"] === true) {
    out.push(t`This is the receipt of an earlier identical request; nothing new was recorded.`);
  }
  if (isChange) return schemaChange(r, now, out, omitted, who);
  out.push(
    t`Created · slot ${tableOf(r["slot"])} · schema v${count(r["sv"])} · draft ${idOf(r["draft"])}`,
    ...viewLine(r),
  );
  for (const x of arr(obj(r["document"])["tables"])) {
    const tb = obj(x);
    const fields = arr(tb["fields"]).map((f) => {
      const fd = obj(f);
      const unit = fd["unit"] !== undefined ? t` ${untrusted(String(fd["unit"]))}` : [];
      return t`${fieldOf(fd["name"])} ${codeIn(fd["type"], FIELD_TYPES)}${unit}`;
    });
    out.push(t`${tableOf(tb["name"])} (${tableKind(tb)}): ${join(fields, t`, `)}`);
    const key = arr(tb["entity_key"]);
    if (key.length > 0) out.push(t`  entity key: ${join(key.map(fieldOf), t`, `)}`);
  }
  for (const c of arr(r["changes"])) {
    if (!SAID_BY_TABLES.has(obj(c)["change"])) out.push(t`Change: ${stored(JSON.stringify(c))}`);
  }
  if (omitted.includes("document")) {
    out.push(
      t`Its tables and fields are left out of this receipt to fit: slot_describe shows them.`,
    );
  }
  // Its base tables, if it has any: a derived or linked table is not written to.
  const base = arr(obj(r["document"])["tables"]).some((x) => {
    const kind = obj(x)["kind"];
    return kind !== "derived" && kind !== "linked";
  });
  if (base || omitted.includes("document")) {
    out.push(t`Write to its base tables with sv ${count(r["sv"])}.`);
  }
  // Shortened to fit the budget (05 §3): the slot was created all the same.
  const shortened =
    omitted.length > 0 ? [t`The receipt was shortened to fit; the slot was created.`] : [];
  return [...out, ...remindersOf(r, now), ...shortened];
}

/** The names of providers of linked tables the service gives: its own, outside the boundary. */
const PROVIDERS: ReadonlySet<string> = new Set([CHANNELS_PROVIDER]);

/**
 * The official skills (05 §6 `skill_read`): the list, a skill a line, `id: description`, then the
 * fixed line on drafting a slot when none fits; or one file of one skill, under a line naming it,
 * then the skill's other files. Written as saveslot's own, outside the boundary, only when equal
 * to what this version releases; anything else is untrusted.
 */
function skills(r: R): Line[] {
  need(Array.isArray(r["skills"]) || typeof r["text"] === "string");
  const shipped = (x: unknown) => (typeof x === "string" ? releasedSkill(x) : undefined);
  if (Array.isArray(r["skills"])) {
    const list = arr(r["skills"]).map(obj);
    return [
      ...(list.length === 0 ? [t`No skills.`] : []),
      // Each skill whole, a description of several lines too.
      ...list.flatMap((x): Line[] => {
        const k = str(x["id"]) ?? "";
        const d = str(x["description"]) ?? "";
        return shipped(k)?.description === d ? released(`${k}: ${d}`) : [[untrusted(`${k}: ${d}`)]];
      }),
      t`If none fits, draft the slot with slot_create as usual.`,
    ];
  }
  const k = str(r["id"]) ?? "";
  const file = str(r["file"]) ?? "";
  const text = str(r["text"]) ?? "";
  const skill = shipped(k);
  const ours = skill !== undefined && skill.files.get(file) === text;
  const others = arr(r["files"]).filter((f) => f !== file);
  return [
    ours
      ? [...t`Skill `, ...(released(`${k} · ${file}`)[0] ?? [])]
      : t`Skill ${untrusted(k)} · ${untrusted(file)}`,
    ...(ours ? released(text) : [[untrusted(text)]]),
    ...(others.length > 0
      ? [
          ours && others.every((f) => typeof f === "string" && skill.files.has(f))
            ? [...t`Its other files: `, ...(released(others.join(", "))[0] ?? [])]
            : t`Its other files: ${untrusted(others.map(String).join(", "))}`,
        ]
      : []),
  ];
}

/**
 * The channels of linked tables (05 §6 `channel_list`): the list, one channel a line; or a
 * channel's tables, each with its target, time, structure version, its fields, and the linked
 * tables of the user's slots that point to it. Everything the provider gives is untrusted, its
 * names and moments too (they are not the service's), its field types excepted (the contract's
 * codes).
 */
function channels(r: R, _now: Date, who?: RenderFor): Line[] {
  need(Array.isArray(r["channels"]) || Array.isArray(r["tables"]));
  const text = (x: unknown): Part => untrusted(String(x ?? ""));
  if (Array.isArray(r["channels"])) {
    const list = arr(r["channels"]).map(obj);
    if (list.length === 0) return [t`No channels.`];
    return [
      list.length === 1 ? t`1 channel` : t`${num(list.length)} channels`,
      ...list.map((c) => {
        const state =
          c["connected"] === true
            ? t`connected${c["last_sync"] !== undefined ? t` · last sync ${text(c["last_sync"])}` : []}${c["failing"] === true ? t` · its last sync failed` : []}`
            : t`not connected${c["connect_at"] !== undefined ? t` · the user connects it at ${text(c["connect_at"])}` : []}`;
        const tables = arr(c["tables"]);
        return t`${text(c["channel"])} ${text(c["name"])} · ${state}${
          tables.length > 0
            ? t` · tables: ${join(
                tables.map((x) => [text(x)]),
                t`, `,
              )}`
            : []
        }`;
      }),
      ...channelsShortened(r, "channels"),
    ];
  }
  const tables = arr(r["tables"]).map(obj);
  const out: Line[] = [
    t`Channel ${text(r["channel"])} · ${tables.length === 1 ? t`1 table` : t`${num(tables.length)} tables`}`,
  ];
  for (const tb of tables) {
    const time = obj(tb["time"]);
    const when =
      time["type"] === "event" ? t`event table on ${text(time["field"])}` : t`no time field`;
    // The two things a draft's linked table puts in its link (05 §6 `channel_tables`): the
    // provider's name is the deployment's, the target the provider's (inside the boundary). One
    // line and no JSON, so that no boundary tag stands inside quotes to be copied with the target.
    const link = obj(tb["link"] ?? {});
    const where =
      link["provider"] !== undefined
        ? t`link: provider ${codeIn(link["provider"], PROVIDERS)}, target ${text(link["target"] ?? tb["target"])}`
        : t`target ${text(tb["target"])}`;
    out.push(
      t`${text(tb["table"])} · ${where} · ${when} · structure version ${text(tb["structure_version"])}`,
    );
    for (const f of arr(tb["fields"])) {
      const fd = obj(f);
      const unit = fd["unit"] !== undefined ? t` ${text(fd["unit"])}` : [];
      const values = arr(fd["values"]);
      const oneOf =
        values.length > 0
          ? t` · one of ${join(
              values.map((v) => [text(v)]),
              t`, `,
            )}`
          : [];
      // The provider's names of the field for people, inside the boundary (05 §6).
      const aliases = arr(fd["aliases"]);
      const called =
        aliases.length > 0
          ? t` · aliases: ${join(
              aliases.map((v) => [text(v)]),
              t`, `,
            )}`
          : [];
      out.push(
        t`  ${text(fd["name"])}  ${codeIn(fd["type"], FIELD_TYPES)}${unit}  ${stored(String(fd["description"] ?? ""))}${called}${oneOf}`,
      );
    }
    for (const x of arr(tb["registered"])) {
      const g = obj(x);
      out.push(
        g["newer"] === true
          ? // slot_change is named only to a credential that has it (05 §9.1): to another, the
            // step is the user's or another connection's, through a draft.
            who?.schema === true
            ? t`  already linked as ${tableOf(`${String(g["slot"] ?? "")}.${String(g["table"] ?? "")}`)} at structure version ${text(g["structure_version"])}; the channel's is newer: to take it, write "refresh": true in its link and submit the document with slot_change`
            : t`  already linked as ${tableOf(`${String(g["slot"] ?? "")}.${String(g["table"] ?? "")}`)} at structure version ${text(g["structure_version"])}; the channel's is newer: to take it, write "refresh": true in its link in a draft`
          : t`  already linked as ${tableOf(`${String(g["slot"] ?? "")}.${String(g["table"] ?? "")}`)}`,
      );
    }
  }
  return [...out, ...channelsShortened(r, "tables")];
}

/** What a channels result shortened to the result budget left out (budget.ts `shortenChannels`). */
function channelsShortened(r: R, of: "channels" | "tables"): Line[] {
  const omitted = arr(r["omitted"]);
  const cut = obj(r["truncated"] ?? {});
  const out: Line[] = [];
  if (of === "tables" && omitted.length > 0) {
    out.push(
      omitted.includes("fields")
        ? t`Shortened to fit the result limit of ${num(BUDGET)} bytes: the tables' fields are left out; each table's link, time field and structure version are kept. Once a table is linked, slot_describe gives its fields.`
        : t`Shortened to fit the result limit of ${num(BUDGET)} bytes: the fields' descriptions, aliases and values are left out. Once a table is linked, slot_describe gives them.`,
    );
  }
  if (of === "channels" && omitted.includes("tables")) {
    out.push(
      t`Shortened to fit the result limit of ${num(BUDGET)} bytes: each channel's tables are left out; channel_tables gives a channel's.`,
    );
  }
  if (typeof cut["shown"] === "number" && typeof cut["total"] === "number") {
    out.push(
      of === "tables"
        ? t`Showing ${num(cut["shown"])} of ${num(cut["total"])} tables; all of them, in full: over HTTP, GET /v1/channels/{channel}/tables.`
        : t`Showing ${num(cut["shown"])} of ${num(cut["total"])} channels; all of them: over HTTP, GET /v1/channels.`,
    );
  }
  return out;
}
// --- deletion: the preview (`deletion_preview`) and the receipt (deletion_apply) ---

/** How many of a count: `1 source`, `3 sources`. */
const sourceCount = (n: number): Part[] => (n === 1 ? t`1 source` : t`${num(n)} sources`);
const derivedCount = (n: number): Part[] =>
  n === 1 ? t`1 derived value` : t`${num(n)} derived values`;

/** The operations of a list, `#21, #25`. */
const opsOf = (xs: readonly unknown[]): Part[] =>
  join(
    xs.map((x) => op(x)),
    t`, `,
  );

/**
 * What a row of a deletion becomes, and why (05 §6 `deletion_preview`: "for each row the result
 * and the reason for the judgement"; 04-contract-types `DeletionRowResult`).
 */
function deletionRowLines(row: R, withVer: boolean, detailsOmitted = false): Line[] {
  const basis = Object.entries(obj(row["basis"]));
  const ver = !withVer
    ? []
    : row["ver"] !== undefined
      ? t` (ver=${idOf(row["ver"])})`
      : row["ver_unknown"] === true
        ? t` (the repeated receipt cannot tell its version after the deletion, or whether it was there: read it again before using it)`
        : [];
  const head = targetOf(row["target"]);
  const out: Line[] = [];
  const result = row["result"];
  if (result === "deleted") {
    const gone = basis.filter(([, v]) => arr(v).length === 0).map(([f]) => fieldOf(f));
    const why =
      gone.length > 0
        ? t`: ${join(gone, t`, `)} ${one(gone.length, t`comes`, t`come`)} only from what is deleted`
        : [];
    out.push(t`${head} whole row deleted${why}${ver}`);
  } else if (result === undefined) {
    // A row with no result said: its target and new ver, nothing guessed about what became of it.
    out.push(t`${head}${ver}`);
    return out;
  } else if (result === "sources_changed" && row["after"] === undefined && detailsOmitted) {
    // The rows' details left out (a repeated receipt, rebuilt from the event, or one shortened to
    // fit: 04-contract-types `DeleteResult.omitted`): no `after` here says nothing of whether the
    // row exists, so neither "kept" nor "stays revoked" (#1142).
    out.push(t`${head} only its sources change${ver}`);
    return out;
  } else if (result === "sources_changed" && row["after"] === undefined) {
    // No `after`: the row does not exist after the deletion, nor before (else it would be
    // deleted): it stays revoked (04-contract-types `DeletionRowResult.after`). What the deleted
    // sources gave it goes with them; nothing after, nothing it rests on.
    out.push(
      t`${head} stays revoked: what the deleted sources gave it is removed from its history${ver}`,
    );
  } else {
    // There only after the deletion: not kept, as it was not there. Where the rows' details are
    // left out, whether it was there before is not said either.
    const what =
      row["absent_before"] === true
        ? t`comes back: it did not exist before the deletion, and does after it (what revoked it no longer applies, or a field it lacks was made optional since, for example)`
        : result === "fields_reverted" && detailsOmitted
          ? t`some fields go back to an earlier value`
          : (said(ROW_RESULTS, result) ?? t`kept (${untrusted(String(result ?? ""))})`);
    out.push(t`${head} ${what}${ver}`);
    const cleared = arr(row["cleared"]);
    if (cleared.length > 0) out.push(t`  cleared: ${join(cleared.map(fieldOf), t`, `)}`);
    const back = Object.entries(obj(row["reverted_to"])).flatMap(([f, v]) =>
      arr(v).map((e) => [f, obj(e)] as const),
    );
    for (const [f, x] of back) {
      const from = isObj(x["schema_const"])
        ? t`the constant filled in at schema v${count(x["schema_const"]["sv"])}`
        : t`${op(x["from_seq"])}`;
      // The stretch it goes back over, when only part of the row's time (04-contract-types
      // `DeletionRowResult.reverted_to[f].valid`, an `Interval`).
      const period = isObj(x["valid"]) ? t` ${periodOf(x["valid"])}` : [];
      out.push(
        x["reason"] === "revoke_removed"
          ? t`  ${fieldOf(f)}${period} is ${fieldValue(x["value"])} again (from ${from}): the revoke there no longer applies`
          : t`  ${fieldOf(f)}${period} goes back to ${fieldValue(x["value"])} (from ${from})${x["reason"] === "revert_source_removed" ? t`: what an undo had written back there is deleted` : []}`,
      );
    }
    const more = (int(row["reverted_to_total"]) ?? 0) - back.length;
    if (more > 0) {
      out.push(
        t`  and ${num(more)} more periods go back to an earlier value or have one again, not listed`,
      );
    }
    const after = obj(row["after"]);
    if (isObj(after["values"])) out.push(t`  after: ${namedValues(after["values"])}`);
    for (const s of arr(after["spans"])) {
      const sp = obj(s);
      out.push(
        t`  ${periodOf(sp)}: ${sp["values"] === null ? t`no value` : namedValues(sp["values"])}`,
      );
    }
    const kept = basis.filter(([, v]) => arr(v).length > 0);
    if (kept.length > 0) {
      out.push(
        t`  it stays because of: ${join(
          kept.map(([f, v]) => t`${fieldOf(f)} ${opsOf(arr(v))}`),
          t`; `,
        )}`,
      );
    }
  }
  const again = arr(row["gaps_closed"]);
  const hidden = (int(row["gaps_closed_total"]) ?? 0) - again.length;
  if (again.length > 0) {
    out.push(
      t`  The values for this period will reappear: ${join(again.map(periodOf), t`, `)}${hidden > 0 ? t` (${num(hidden)} more not listed)` : []}`,
    );
  }
  for (const g of arr(row["gaps_opened"])) {
    const x = obj(g);
    out.push(
      x["cause"] === "revocation_extended"
        ? t`  ${periodOf(x["valid"])} will have no value: a revoke is extended over it by the deletion, and the writes there do not carry all the required fields`
        : t`  ${periodOf(x["valid"])} will have no value: a required field has no remaining source there`,
    );
  }
  // 04-contract-types `co_evidence`: the write, the fields it gave, its other sources.
  for (const c of arr(row["co_evidence"])) {
    const x = obj(c);
    const fields = arr(x["fields"]);
    out.push(
      t`  The same write also has ${join(arr(x["sources"]).map(idOf), t`, `)} (${op(x["seq"])}${fields.length > 0 ? t`: ${join(fields.map(fieldOf), t`, `)}` : []}); it can be set to corroborate by field before deleting`,
    );
  }
  if (row["external_key_removed"] === true) {
    out.push(
      t`  This row will lose its source key; if a connector later syncs the same record again, another row will be added`,
    );
  }
  if (isObj(row["external_key_frozen"])) {
    const also = arr(row["external_key_frozen"]["also_by"]);
    out.push(
      t`  This row's source key is frozen during the grace period: it cannot be transferred, and syncs by it are all skipped${
        also.length > 0
          ? t`. It is also frozen by ${join(also.map(idOf), t`, `)}; it stays frozen until those are carried out or cancelled`
          : []
      }`,
    );
  }
  return out;
}

const ROW_RESULTS = textsBy({
  kept_fields_cleared: () => t`kept, some fields cleared`,
  fields_reverted: () => t`kept, some fields go back to an earlier value`,
  resegmented: () => t`kept, its periods change`,
  sources_changed: () => t`kept, values unchanged: only its sources change`,
});

/** What no deletion removes (04-contract-types `not_deleted`). */
const NOT_DELETED = textsBy({
  external_file: () => t`the files themselves, outside SaveSlot`,
  schema_text: () => t`the names and descriptions in schemas`,
  retained_metadata: () =>
    t`the metadata a deletion keeps (the operations' headers, which rows existed, who did what)`,
  connection_names: () => t`the names of connections`,
  operation_labels: () =>
    t`the task labels and idempotency keys of operations that have no sources (schema drafts, confirmed deletions)`,
});

function notDeletedLine(r: R, receipt: boolean): Line[] {
  // A receipt lists the metadata kept on a line of its own ("Kept after the deletion"): not said
  // twice (#1142).
  const kept = receipt && arr(r["retained_metadata"]).length > 0;
  const list = arr(r["not_deleted"]).filter(
    (x) => !(kept && obj(x)["kind"] === "retained_metadata"),
  );
  const parts = list.map((x) => {
    const n = obj(x);
    const files = arr(n["sources"]);
    const what = said(NOT_DELETED, n["kind"]) ?? [untrusted(String(n["kind"]))];
    return files.length > 0 ? t`${what} (${join(files.map(idOf), t`, `)})` : what;
  });
  return parts.length > 0 ? [t`Not deleted: ${join(parts, t`; `)}.`] : [];
}

/** A list's total beyond what it shows (each at most 50, with its total). */
function moreOf(r: R, list: string): Part[] {
  const total = int(r[`${list}_total`]);
  const shown = arr(r[list]).length;
  return total !== undefined && total > shown ? t` (and ${num(total - shown)} more)` : [];
}

/** The sections a preview and a receipt both give (05 §6), after the rows. */
function deletionSections(r: R, receipt: boolean): Line[] {
  const out: Line[] = [];
  const effective = arr(r["now_effective"]);
  const effectiveTotal = int(r["now_effective_total"]);
  if (r["replayed"] === true && effective.length === 0 && effectiveTotal !== 0) {
    // Rebuilt from the log, which does not keep the list: not none (04-contract section 14).
    out.push(
      effectiveTotal !== undefined
        ? t`${num(effectiveTotal)} ${one(effectiveTotal, t`write`, t`writes`)} that ${one(effectiveTotal, t`was`, t`were`)} not in effect took effect; a repeated receipt does not list ${one(effectiveTotal, t`it`, t`them`)}.`
        : t`Which writes that were not in effect took effect is not given in this repeated receipt.`,
    );
  }
  if (effective.length > 0) {
    out.push(
      receipt
        ? t`These writes that were not in effect took effect${moreOf(r, "now_effective")}:`
        : t`The following writes that were not in effect will take effect${moreOf(r, "now_effective")}:`,
    );
    for (const e of effective) {
      const x = obj(e);
      const valid = isObj(x["valid"]) ? t` · ${periodOf(x["valid"])}` : [];
      const item =
        x["item_becomes"] === "superseded"
          ? t`its item ${idOf(x["item"])} closes`
          : t`its item ${idOf(x["item"])} stays open`;
      out.push(
        t`  ${op(x["seq"])} ${targetOf(x["target"])}: ${namedValues(x["fields"])}${valid} · ${item}`,
      );
    }
  }
  const awaiting = arr(r["now_awaiting"]);
  if (awaiting.length > 0) {
    out.push(
      receipt
        ? t`These writes became awaiting confirmation${moreOf(r, "now_awaiting")}; tell the user, and resolve each only once they decide:`
        : t`The following writes will become awaiting confirmation${moreOf(r, "now_awaiting")}:`,
    );
    for (const e of awaiting) {
      const x = obj(e);
      if (receipt) {
        const item = obj(x["item"]);
        out.push(
          t`  ${op(x["seq"])} ${targetOf(x["target"])} · item ${idOf(item["id"])} (version ${idOf(item["item_ver"])})`,
        );
      } else {
        const valid = isObj(x["valid"]) ? t` · ${periodOf(x["valid"])}` : [];
        out.push(
          t`  ${op(x["seq"])} ${targetOf(x["target"])}: ${namedValues(x["fields"])}${valid} · now in ${idOf(x["from_item"])}`,
        );
      }
      // What confirming it would change (04-contract-types `now_awaiting[].impact`).
      if (r["replayed"] === true && x["impact"] === undefined) {
        out.push(
          t`    what confirming it would change is not given in this repeated receipt: pending_show with ${idOf(obj(x["item"])["id"])}`,
        );
      } else out.push(...impactLines(x["impact"], "    "));
    }
  }
  out.push(...removesOthersLines(r, receipt));
  out.push(...shorterLines(r, receipt));
  out.push(...overriddenLines(r, receipt));
  out.push(...historyErasedLines(r));
  for (const s of arr(r["superseded"])) {
    const x = obj(s);
    out.push(
      receipt
        ? t`Superseded: ${idOf(x["item"])} ${codeIn(x["type"], ITEM_TYPES)}. Tell the user this proposal no longer applies because of the deletion.`
        : t`Will be superseded by the deletion: ${idOf(x["item"])} ${codeIn(x["type"], ITEM_TYPES)}. Once the deletion is carried out, this proposal no longer applies.`,
    );
  }
  const supMore = moreOf(r, "superseded");
  if (supMore.length > 0) out.push(t`Superseded items not listed${supMore}.`);
  const dangling = arr(r["dangling_refs"]);
  if (dangling.length > 0) {
    out.push(
      t`These rows point to rows deleted whole; they stay as they are, and reads mark the reference${moreOf(r, "dangling_refs")}: ${join(
        dangling.map((d) => {
          const x = obj(d);
          return t`${targetOf(x["target"])} ${fieldOf(x["field"])} → ${targetOf(x["to"])}`;
        }),
        t`; `,
      )}`,
    );
  }
  if (isObj(r["premise_affected"])) {
    const a = r["premise_affected"];
    const n = int(a["count"]) ?? 0;
    const rows = arr(a["rows"]).map((x) => targetOf(obj(x)["target"]));
    if (n > 0) {
      out.push(
        receipt
          ? t`${rowCount(n)} ${one(n, t`rests`, t`rest`)} on values the deletion changed and now ${one(n, t`carries`, t`carry`)} "premise changed"; ${one(n, t`it was`, t`they were`)} not deleted${rows.length > 0 ? t`: ${join(rows, t`, `)}` : []}${n > rows.length && rows.length > 0 ? t` (and ${num(n - rows.length)} more)` : []}`
          : t`The following ${rowCount(n)} ${one(n, t`rests`, t`rest`)} on values that will be changed; after the deletion ${one(n, t`it`, t`they`)} will carry "premise changed", but will not be deleted${rows.length > 0 ? t`: ${join(rows, t`, `)}` : []}${n > rows.length && rows.length > 0 ? t` (and ${num(n - rows.length)} more)` : []}`,
      );
    }
  }
  const orphaned = arr(r["orphaned_sources"]);
  if (orphaned.length > 0) {
    out.push(
      t`The following sources are kept after the deletion but no longer support any data; if their content is to be forgotten too, they can be added to the deletion${moreOf(r, "orphaned_sources")}: ${join(orphaned.map(idOf), t`, `)}`,
    );
  }
  // The free-text group keys the deletion clears with what it removes (05 §6).
  const groupKeys = arr(r["group_keys_cleared"]).map((g) => {
    const x = obj(g);
    return t`${tableOf(x["table"])} ${rowCount(int(x["count"]) ?? 0)}`;
  });
  if (groupKeys.length > 0) {
    out.push(
      receipt
        ? t`Free-text group keys cleared with it: ${join(groupKeys, t`; `)}`
        : t`Free-text group keys that will be cleared with it: ${join(groupKeys, t`; `)}`,
    );
  }
  out.push(...affectedArtifacts(r["affected_artifacts"], AFFECTED_BY_DELETION));
  out.push(...notDeletedLine(r, receipt));
  // The local service's deferred erasure (04-contract-types `local_deferred`).
  if (r["local_deferred"] === true) {
    out.push(
      t`Local service: if SaveSlot is not running when the grace period ends, the physical erasure is carried out at its next start; old copies in system backups such as Time Machine are not managed by SaveSlot.`,
    );
  }
  return out;
}

/**
 * The undos, revokes and resolutions a connection made under `undo_revoke_others: user_confirms`
 * that remove other writers' values only once the deletion is carried out (05 §6
 * `deletion_preview`, `deletion_apply`; 04-contract-types `now_removes_others`): each with its
 * operation (a resolution with its item and decision), its target and the writers whose values go.
 * They take effect as recorded, with no confirmation by the user: listed so that whoever confirms
 * the deletion knows it before confirming.
 */
function removesOthersLines(r: R, receipt: boolean): Line[] {
  const list = arr(r["now_removes_others"]).map(obj);
  if (list.length === 0) return [];
  const out: Line[] = [
    receipt
      ? t`With the deletion, these undos, revokes and resolutions a connection made now remove values other writers gave; they took effect as recorded, without the user's confirmation${moreOf(r, "now_removes_others")}:`
      : t`After the deletion, these undos, revokes and resolutions a connection made will remove values other writers gave; they take effect as recorded, without the user's confirmation, so tell the user before they confirm${moreOf(r, "now_removes_others")}:`,
  ];
  for (const x of list) {
    const by =
      x["item"] !== undefined ? t` (${idOf(x["item"])} ${codeIn(x["decision"], DECISIONS)})` : [];
    out.push(
      t`  ${op(x["seq"])}${by} ${targetOf(x["target"])}: removes what ${join(arr(x["writers"]).map(actorOf), t`, `)} wrote`,
    );
  }
  return out;
}

/** Why values are no longer read on a stretch (04-contract-types `now_shorter[].lost[].reason`). */
const SHORTER_WORDS: ReadonlyMap<string, Part[]> = new Map([
  ["end_recomputed", t`their write gave no end, and now ends earlier`],
  ["no_required_value", t`a field the row needs has no value there any more`],
  ["revoked", t`a revoke now reaches there`],
  ["covered", t`another write now reaches there`],
  ["undone", t`an undo leaves the field without a value there`],
  ["undecided", t`their write waits for a decision again`],
  ["closed_with_item", t`their write conflicts there, and its item is closed already`],
  ["constant_deleted", t`the schema's constant goes with the values it was filled beside`],
  ["judged_again", t`their write no longer applies there`],
]);

/**
 * The values of writes the deletion does not take away that are read on fewer days after it, or on
 * none (05 §6; 04-contract-types `now_shorter`): the values, the days lost and why, the days left.
 */
function shorterLines(r: R, receipt: boolean): Line[] {
  const out: Line[] = [];
  const shorter = arr(r["now_shorter"]);
  if (shorter.length > 0) {
    const total = int(r["now_shorter_total"]) ?? shorter.length;
    const listed = total > shorter.length ? t` (the first ${num(shorter.length)} listed)` : [];
    out.push(
      receipt
        ? t`With the deletion, ${num(total)} ${total === 1 ? t`case` : t`cases`} of values not deleted that are now read on fewer days${listed}:`
        : t`After the deletion, ${num(total)} ${total === 1 ? t`case` : t`cases`} of values not deleted that will be read on fewer days; tell the user before they confirm${listed}:`,
    );
    for (const e of shorter) {
      const x = obj(e);
      const by = isObj(x["schema_const"]) ? t`the schema's constant` : t`${op(x["from_seq"])}`;
      const lost = arr(x["lost"]).map((l) => {
        const reason = SHORTER_WORDS.get(String(obj(l)["reason"] ?? ""));
        return t`${periodOf(obj(l)["valid"])}${reason === undefined ? [] : t` (${reason})`}`;
      });
      const after = arr(x["after"]);
      const left =
        after.length === 0
          ? t`read on no day any more`
          : t`still read ${join(after.map(periodOf), t`, `)}`;
      out.push(
        t`  ${by} ${targetOf(x["target"])}: ${namedValues(x["fields"])} · not read ${join(lost, t`; `)} · ${left}`,
      );
    }
  }
  return out;
}

/**
 * What stands (a value, or none where somebody took it away) and a choice a person made in a
 * conflict covers only after the deletion (05 §6; 04-contract-types `now_overridden`): each stretch with its value before and
 * after, the write it is of and the resolution. All of them, so that whoever confirms sees them.
 */
function overriddenLines(r: R, receipt: boolean): Line[] {
  const list = arr(r["now_overridden"]).map(obj);
  if (list.length === 0) return [];
  const out: Line[] = [
    receipt
      ? t`With the deletion, a choice made in a conflict now covers what stood here:`
      : t`After the deletion, a choice made in a conflict will cover what stands here now; tell the user before they confirm:`,
  ];
  for (const x of list) {
    const field = String(x["field"] ?? "");
    const valid = isObj(x["valid"]) ? t` ${periodOf(x["valid"])}` : [];
    out.push(
      t`  ${op(x["seq"])} ${targetOf(x["target"])}: ${namedValues({ [field]: x["before"] })} → ${namedValues({ [field]: x["after"] })}${valid} · ${op(x["by"])} ${codeIn(x["decision"], DECISIONS)}`,
    );
  }
  return out;
}

/**
 * The rows that lose a stretch of their history when the deletion is carried out (05 §6;
 * 04-contract-types `history_erased`): from which operation, and whether their values stay.
 */
function historyErasedLines(r: R): Line[] {
  const list = arr(r["history_erased"]).map(obj);
  if (list.length === 0) return [];
  const total = int(r["history_erased_total"]) ?? list.length;
  const out: Line[] = [
    t`Once the deletion is carried out, what these rows were from the operation named to the confirmation can no longer be read, fields not deleted included (${num(total)}):`,
  ];
  for (const x of list) {
    const kept = x["values_unchanged"] === true ? t` (its values do not change)` : [];
    out.push(t`  ${targetOf(x["target"])} from ${op(x["from"])}${kept}`);
  }
  if (total > list.length) {
    const tables = arr(r["history_erased_tables"]).map(obj);
    out.push(
      t`  all of them by table: ${join(
        tables.map((x) => t`${targetOf(x)} ${count(x["count"])}`),
        t`, `,
      )}`,
    );
  }
  return out;
}

/** A deletion's places and their states (04-contract-types `DeletionState`). */
const PLACES: ReadonlySet<string> = new Set(["store", "backups", "residue"]);
const PLACE_STATES: ReadonlySet<string> = new Set([
  "logically_deleted",
  "physically_deleted",
  "retained",
  "expired",
]);
const GRANTS: ReadonlySet<string> = new Set([
  "pg_maintain",
  "pg_checkpoint",
  "pg_switch_wal",
  "wal_recycle",
]);

/**
 * Each place's state of a deletion (05 §6 `deletion_apply`; 04-contract-types `DeletionState`):
 * the place, its state and since when, and as present when the next state is due, that it is
 * overdue, deferred to the next start, not managed by SaveSlot, the grants the deployment lacks to
 * clean up in place, and what is left where the tenant's own database is cleaned up. One function for an item's detail and a receipt (#1136 D1). Never
 * says that every backup was erased.
 */
function deletionStates(x: unknown, nested: boolean): Line[] {
  const states = arr(x).map(obj);
  if (states.length === 0) return [];
  const out: Line[] = [nested ? t`  Where it stands:` : t`Where it stands:`];
  for (const st of states) {
    const due = st["due"] !== undefined ? t` · next state due ${timeOf(st["due"])}` : [];
    const overdue = st["overdue"] === true ? t` · overdue` : [];
    const deferred = st["deferred_to_next_start"] === true ? t` · at the next start` : [];
    const managed = st["managed"] === false ? t` · not managed by SaveSlot` : [];
    const missing = arr(st["missing"]);
    const partly = arr(st["left"]).includes("write_ahead_log");
    const left = partly
      ? t` · cleaned up in the tenant's own database files, not yet in the database server's write-ahead log, which the server overwrites itself in time (its log archives, standbys and backups may keep it longer)`
      : [];
    const lacks =
      missing.length > 0
        ? t` · cannot be ${partly ? t`wholly ` : []}cleaned up in place, missing ${join(
            missing.map((g) => [codeIn(g, GRANTS)]),
            t`, `,
          )}`
        : [];
    out.push([
      ...(nested ? t`    ` : t`  `),
      ...t`${codeIn(st["place"], PLACES)}: ${codeIn(st["state"], PLACE_STATES)} since ${timeOf(st["since"])}${due}${overdue}${deferred}${managed}${lacks}${left}`,
    ]);
  }
  return out;
}

/**
 * The Artifacts a deletion or a schema change touches (04-contract-types `affected_artifacts`;
 * 05 §6 "Artifacts in `deletion_preview` and `deletion_apply`"): a paragraph of their own, each
 * with its ID and its title inside the boundary.
 */
function affectedArtifacts(x: unknown, lead: () => Part[]): Line[] {
  const list = arr(x).map(obj);
  if (list.length === 0) return [];
  return [
    t`${lead()}: ${join(
      list.map((a) => {
        const n = a["shared_with"];
        const shared =
          n === undefined
            ? []
            : t`, shared with ${count(n)} ${n === 1 ? t`other account` : t`other accounts`}`;
        return t`${idOf(a["id"])} (${untrusted(String(a["title"] ?? ""))})${shared}${a["public"] === true ? t`, public to anyone with its link` : []}`;
      }),
      t`, `,
    )}`,
  ];
}

/**
 * The boards a schema draft affects (04-lifecycle §5), on its receipt. Shortened to fit (05 §3
 * «Result budget», budget.ts `shortenDraft`): IDs only, then the first that fit with how many
 * are shown of how many, and how to find the rest, which no read lists again.
 */
function draftBoards(r: R, cut: boolean, tools: boolean): Line[] {
  const lead = tools ? AFFECTED_BY_DRAFT : AFFECTED_BY_DRAFT_NO_TOOL;
  if (!cut) return affectedArtifacts(r["affected_artifacts"], lead);
  const ids = arr(r["affected_artifacts"]).map((a) => idOf(obj(a)["id"]));
  const rest = int(r["artifacts_omitted"]) ?? 0;
  const listed = ids.length > 0 ? t`: ${join(ids, t`, `)}` : [];
  if (rest === 0) return [t`${lead()} (IDs only, to fit)${listed}`];
  const total = ids.length + rest;
  return [
    t`${lead()}. Showing ${num(ids.length)} of ${num(total)} boards, IDs only${listed}`,
    tools
      ? t`The other ${num(rest)} are not listed, and no read lists them again: artifact_list lists every board, and artifact_get on each shows whether its queries use the tables or fields this change drops or renames.`
      : t`The other ${num(rest)} are not listed: tell the user ${num(total)} boards may need changing.`,
  ];
}

const AFFECTED_BY_DELETION = () =>
  t`These boards reference this slot; their content will not be deleted, and old revisions keep the original text; removing all revisions can only be done by deleting the board`;
const AFFECTED_BY_DRAFT = () =>
  t`The current revisions of these boards query the tables or fields this change drops or renames; check each with artifact_get (check: true) and change it`;
/** The same, for a credential without the Artifact tools: it names none of them. */
const AFFECTED_BY_DRAFT_NO_TOOL = () =>
  t`The current revisions of these boards query the tables or fields this change drops or renames; tell the user they may need changing`;

/** The preview of a deletion (05 §6 `source_find` `deletion_preview`). */
/** A privacy deletion's way back ends with a write to its rows: what to do instead. */
const CANCEL_BEFORE_WRITING = t`If the user may change their mind, cancel first, then write to those rows.`;

function deletionPreview(r: R, now: Date, who?: RenderFor): Line[] {
  const totals = obj(r["totals"]);
  const sourcesN = int(totals["sources"]) ?? 0;
  const rowsN = int(totals["rows"]) ?? 0;
  const derivedN = int(totals["derived"]) ?? 0;
  const out: Line[] = [
    t`Will delete ${sourceCount(sourcesN)} and ${rowCount(rowsN)} in ${tableOf(r["slot"])}, and recompute ${derivedCount(derivedN)}`,
  ];
  for (const row of arr(r["rows"])) out.push(...deletionRowLines(obj(row), false));
  const total = int(r["total"]);
  const shown = arr(r["rows"]).length;
  if (total !== undefined && total > shown) {
    out.push(t`${num(total - shown)} more rows are not listed.`);
  }
  out.push(...deletionSections(r, false), ...remindersOf(r, now));
  out.push(
    t`If confirmed now, it ${cancelWhen(r, r["grace_until"])}.`,
    ...cancelSooner(r),
    CANCEL_BEFORE_WRITING,
  );
  const dc = t`${as(String(r["confirm"] ?? ""), confirmHandle)} (valid until ${timeOf(r["confirm_expires_at"])})`;
  out.push(
    who?.delete === false
      ? t`Deletion handle: ${dc}.`
      : t`Tell the user the range above and carry it out only after they agree: deletion_apply with confirm ${dc}.`,
  );
  return out;
}

/** What a whole slot's deletion does not delete (04-contract-types `SlotDeletionPreviewResult`). */
const SLOT_NOT_DELETED = textsBy({
  external_file: () => t`files already exported and external files`,
  retained_metadata: () =>
    t`the operations' headers and metadata (that a slot existed, how many operations of which kinds), no names or content`,
  connection_names: () => t`the connections' names`,
});

/**
 * The preview of a whole slot's deletion (05 §6 «The preview of a whole-slot deletion»): what goes,
 * what is closed and kept, when the grace period would end, and that only the user confirms it, in
 * the command line or the deployer's console; no handle offered, and nothing for the Agent to do but tell them.
 */
function slotDeletionPreview(r: R): Line[] {
  const slot = obj(r["slot"]);
  const totals = obj(r["totals"]);
  const out: Line[] = [
    t`Would delete the whole slot ${tableOf(slot["name"])} (${idOf(slot["slot_id"])}) with all its data: ${count(totals["tables"])} tables, ${rowCount(int(totals["rows"]) ?? 0)}, ${sourceCount(int(totals["sources"]) ?? 0)}.`,
  ];
  const items = arr(r["items_closed"]).map(obj);
  const itemsTotal = int(r["items_closed_total"]) ?? items.length;
  out.push(
    items.length === 0
      ? t`Open items closed at confirmation: none.`
      : t`Open items closed at confirmation (${num(itemsTotal)}): ${join(
          items.map((i) => [idOf(i["item"])]),
          t`, `,
        )}${itemsTotal > items.length ? t`, and ${num(itemsTotal - items.length)} more` : []}.`,
  );
  const pending = arr(r["pending_deletions"]).map(obj);
  if (pending.length > 0)
    out.push(
      t`Privacy deletions in this slot still carried out at their own expiry: ${join(
        pending.map((d) => t`${idOf(d["deletion"])} (${timeOf(d["expires_at"])})`),
        t`, `,
      )}.`,
    );
  const scopedN = int(r["scoped_connections_total"]) ?? 0;
  if (scopedN > 0)
    out.push(
      t`${num(scopedN)} ${scopedN === 1 ? t`connection is` : t`connections are`} limited to this slot only: not revoked, they can do nothing afterwards.`,
    );
  out.push(...affectedArtifacts(r["affected_artifacts"], AFFECTED_BY_DELETION));
  const kept = arr(r["not_deleted"]).map((k) => obj(k)["kind"]);
  if (kept.length > 0)
    out.push(
      t`Not deleted: ${join(
        kept.map((k) => said(SLOT_NOT_DELETED, k) ?? [untrusted(String(k))]),
        t`; `,
      )}.`,
    );
  out.push(
    t`If confirmed now, it can be cancelled until ${timeOf(r["grace_until"])}; meanwhile the slot does not exist for any caller.`,
  );
  if (r["local_deferred"] === true)
    out.push(
      t`When the SaveSlot service is not running at the end of the grace period, the deletion is carried out at its next start.`,
    );
  out.push(
    t`Only the user can confirm this, in the command line (saveslot slot delete ${tableOf(slot["name"])}), or in the deployer's console where there is one; you cannot confirm it for them. Tell the user what it would delete, and suggest they export first (saveslot export covers the whole tenant).`,
  );
  return out;
}

/** The receipt of a deletion (05 §6 `deletion_apply`). */
function deleteReceipt(r: R, now: Date): Line[] {
  need(isObj(r["deletion"]));
  const d = obj(r["deletion"]);
  const out: Line[] = [];
  // Sent again once it was cancelled: no place is listed (04-contract-types `DeletionState`).
  const cancelled =
    r["replayed"] === true && Array.isArray(r["states"]) && r["states"].length === 0;
  if (r["replayed"] === true) {
    // Rebuilt as it was at confirmation (04-contract «delete»), but for its states.
    out.push(
      t`This is the receipt of the same deletion confirmed earlier, as it was given then; nothing new was done.${cancelled ? [] : t` It may have been cancelled since: pending_show with ${idOf(d["id"])} shows where it stands.`}`,
    );
  }
  // The way to cancel it, as the receipt gives it (04-contract-types `cancel_with`): a resolve.
  const w = obj(d["cancel_with"]);
  need(w["op"] === "resolve" && w["decision"] === "cancel");
  // Sent again past its grace period: by the state of the store, carried out or overdue.
  const store = arr(r["states"])
    .map(obj)
    .find((x) => x["place"] === "store");
  const done = store?.["state"] === "physically_deleted";
  const over = r["replayed"] === true && (done || store?.["overdue"] === true);
  const no = cancelled || over || isObj(d["uncancellable"]);
  const when = cancelled
    ? t`it was cancelled since, and deletes nothing: what follows is as it was at the confirmation`
    : over
      ? t`its grace period ended ${timeOf(d["expires_at"])}: it can no longer be cancelled; ${done ? t`it was carried out` : t`not carried out yet, and it will be tried again`}`
      : t`it ${cancelWhen(d, d["expires_at"])}`;
  out.push(
    t`Deletion confirmed · ${idOf(d["id"])} (version ${idOf(d["item_ver"])}) · ${op(r["seq"])} · ${when}${no ? [] : t`: pending_resolve ${idOf(w["id"])} cancel`}`,
    ...(cancelled || over ? [] : cancelSooner(d)),
    ...(no ? [] : [CANCEL_BEFORE_WRITING]),
  );
  const totals = obj(r["totals"]);
  const rowsN = int(totals["rows"]) ?? 0;
  out.push(
    t`Deleted ${sourceCount(int(totals["sources"]) ?? 0)}; ${rowCount(rowsN)} affected; ${derivedCount(int(totals["derived"]) ?? 0)} recomputed`,
  );
  const detailsOmitted = arr(r["omitted"]).includes("rows");
  for (const row of arr(r["rows"])) out.push(...deletionRowLines(obj(row), true, detailsOmitted));
  const total = int(r["rows_total"]);
  const shown = arr(r["rows"]).length;
  if (total !== undefined && total > shown) {
    out.push(t`${num(total - shown)} more rows are not listed in this receipt.`);
  }
  out.push(...derivedLines(r), ...deletionSections(r, true), ...deletionStates(r["states"], false));
  const kept = arr(r["retained_metadata"]);
  if (kept.length > 0) {
    out.push(
      t`Kept after the deletion: ${join(
        kept.map((k) => said(RETAINED, k) ?? [untrusted(String(k))]),
        t`; `,
      )}.`,
    );
  }
  if (r["local_deferred"] === true) {
    out.push(
      t`When the SaveSlot service is not running at the end of the grace period, the erasure is carried out at its next start.`,
    );
  }
  out.push(...remindersOf(r, now));
  const omitted = arr(r["omitted"]);
  if (omitted.length > 0) {
    // Shortened by the budget, beyond what a repeated receipt leaves out: not told by `omitted`
    // (the kernel's may hold `lists`) nor by `rows_total` (the kernel lists at most 200 rows).
    const cut = SHORTENED.has(r);
    out.push(
      r["replayed"] === true
        ? t`A repeated receipt is rebuilt from the deletion's record and does not give the rows' details${cut ? t`; it was also shortened to fit` : []}.`
        : t`The receipt was shortened to fit; the deletion took effect.`,
    );
  }
  return out;
}

const RETAINED = textsBy({
  event_headers: () => t`the operations' headers (when, by whom, which operation)`,
  row_existence: () => t`which rows existed`,
  actors_and_intents: () => t`who did what with which intent`,
});

// --- Artifacts (05 §6) --------------------------------------------------------------------------

/** An Artifact's health (04-contract-types `ArtifactSummary.health`). */
const HEALTH: ReadonlySet<string> = new Set(["ok", "broken", "source_removed"]);
/** The shape of data a kind of block takes (04-contract-types `ArtifactCatalogResult`). */
const BLOCK_SHAPES: ReadonlySet<string> = new Set(["scalar", "series", "rows", "none"]);

/** A revision token, `<rev>.<restore count>`, outside the boundary; untrusted when not one. */
function revTokenOf(x: unknown): Part[] {
  const m = /^([1-9][0-9]{0,15})\.(0|[1-9][0-9]{0,8})$/.exec(String(x ?? ""));
  return m !== null ? t`${num(Number(m[1]))}.${num(Number(m[2]))}` : [untrusted(String(x ?? ""))];
}

/**
 * An Artifact's line (05 §6 `artifact_list`): its ID, title (inside the boundary), slot, revision
 * with its token, health and link; with no link in local mode (`open`), `saveslot open
 * /artifacts/{id}` in its place (13-web-viewer/01-origins §2). A summary without text
 * (`ArtifactRef`, a replay's) has only its ID, revision and token.
 */
function artifactLine(
  x: unknown,
  open = false,
  /**
   * What the line leaves out: the revision a line above gave already, the place a deleted one had;
   * and whether it says when and by whom it was last changed (05 §6 `artifact_list`).
   */
  o: { readonly rev?: false; readonly place?: false; readonly changed?: true } = {},
): Line {
  const a = obj(x);
  need(typeof a["id"] === "string");
  const head = t`${idOf(a["id"])}`;
  const rev =
    o.rev === false ? [] : t` · revision ${count(a["rev"])} (token ${revTokenOf(a["rev_token"])})`;
  if (a["title"] === undefined) return t`${head}${rev}`;
  const where =
    o.place === false
      ? []
      : a["link"] !== undefined
        ? t` · ${untrusted(String(a["link"]))}`
        : open
          ? t` · saveslot open /artifacts/${idOf(a["id"])}`
          : [];
  const changed =
    o.changed === true && a["updated_at"] !== undefined
      ? t` · changed ${timeOf(a["updated_at"])} by ${actorOf(a["updated_by"])}`
      : [];
  return t`${head} ${untrusted(String(a["title"]))} · slot ${slotNamed(a)}${rev}${changed} · ${codeIn(a["health"], HEALTH)}${where}`;
}

/** An Artifact's slot (04-contract-types §10.1): its name and ID, only its ID once it is removed. */
const slotNamed = (a: R): Part[] =>
  a["slot_name"] !== undefined
    ? t`${as(String(a["slot_name"]), name)} (${idOf(a["slot"])})`
    : t`${idOf(a["slot"])}`;

/** The Artifacts (05 §6 `artifact_list`): one a line, then the next page. */
function artifactList(r: R, _now: Date, who?: RenderFor): Line[] {
  need(Array.isArray(r["artifacts"]));
  const list = arr(r["artifacts"]);
  if (list.length === 0 && r["next_cursor"] === undefined) return [t`No Artifacts.`];
  return [
    list.length === 1 ? t`1 Artifact` : t`${num(list.length)} Artifacts`,
    ...list.map((a) => artifactLine(a, who?.local === true, { changed: true })),
    // The page's end as every list writes it; only a slot narrows this one.
    ...pageOf(
      r,
      list.length,
      () => ((int(r["total"]) ?? list.length) === 1 ? t`Artifact` : t`Artifacts`),
      "artifact_list",
    ),
  ];
}

/**
 * The block catalog (05 §6 `artifact_blocks`): saveslot's own text, outside the boundary, as long
 * as it is the catalog this service gives; anything else from the result inside it.
 */
function artifactCatalog(r: R): Line[] {
  need(Array.isArray(r["blocks"]));
  const known = blockCatalog();
  need(known !== undefined);
  const all = known as NonNullable<typeof known>;
  const words: ReadonlySet<string> = new Set([
    ...all.blocks.map((b) => b.summary),
    ...all.patterns.map((p) => p.summary),
    ...all.guidance,
  ]);
  const types: ReadonlySet<string> = new Set(all.blocks.map((b) => b.type));
  const patternNames: ReadonlySet<string> = new Set(all.patterns.map((p) => p.name));
  const said = (x: unknown): Part =>
    typeof x === "string" && words.has(x) ? ownWords(x, words) : untrusted(String(x ?? ""));
  // The top level as a Spec writes it (05 §6): an Agent copies the keys, not a number alone (#1049),
  // and does not take `queries` for an array, as `blocks` is one (#1157).
  const out: Line[] = [
    t`Spec: {"spec_version": ${count(r["spec_version"])}, "title": "...", "queries": {"by_day": {"sql": "SELECT ..."}}, "blocks": [{"id": "trend", "type": "chart", "query": "by_day", ...}]}`,
    ...[...SPEC_SHAPES.values()].map((s) => t`- ${s}`),
    t`Blocks:`,
  ];
  for (const b of arr(r["blocks"]).map(obj)) {
    out.push(
      t`${codeIn(b["type"], types)} (${codeIn(b["shape"], BLOCK_SHAPES)}): ${said(b["summary"])}`,
    );
    // One kind's JSON Schema and example: the service's own when they are this service's.
    const own = typeof b["type"] === "string" ? blockCatalog(b["type"])?.blocks[0] : undefined;
    for (const [k, label] of [
      ["schema", () => t`  JSON Schema:`],
      ["example", () => t`  Example:`],
    ] as const) {
      if (b[k] === undefined) continue;
      const text = JSON.stringify(b[k]);
      // Outside the boundary only as the catalog's own text: the allowed set is built from the
      // catalog's constant, not from what the result gives.
      const ownText = own !== undefined ? JSON.stringify(own[k]) : undefined;
      out.push(
        ownText === text
          ? t`${label()} ${ownWords(text, new Set([ownText]))}`
          : [...label(), jsonBlock(b[k])],
      );
    }
  }
  for (const p of arr(r["patterns"]).map(obj)) {
    out.push(
      t`Page pattern ${codeIn(p["name"], patternNames)}: ${said(p["summary"])} Blocks: ${join(
        arr(p["blocks"]).map((x) => [codeIn(x, types)]),
        t`, `,
      )}`,
    );
  }
  const guidance = arr(r["guidance"]);
  if (guidance.length > 0) {
    out.push(t`Writing guidance:`, ...guidance.map((g) => t`- ${said(g)}`));
  }
  return out;
}

/** A query's outcome of an evaluation (04-contract-types `QueryOutcome`), as record_sql gives one. */
function queryOutcome(name: string, x: unknown): Line[] {
  const q = obj(x);
  // The Spec's author named it: inside the boundary.
  const head = t`Query ${untrusted(name)}`;
  // Not reached within the evaluation's time, or its slot gone (04-contract-types §10.4).
  if (q["status"] === "skipped") return [t`${head}: not run: the evaluation's time ran out`];
  if (q["status"] === "source_removed") {
    return [t`${head}: not run: the slot it reads was removed`];
  }
  if (q["status"] === "failed") {
    const e = obj(q["error"]);
    return [
      t`${head}: failed, ${codeIn(e["code"], CODES)}${e["reason"] !== undefined ? t` (${codeIn(e["reason"], REASONS)})` : []}`,
    ];
  }
  need(q["status"] === "ok" && Array.isArray(q["columns"]) && Array.isArray(q["rows"]));
  const columns = arr(q["columns"]).map(obj);
  const rows = arr(q["rows"]);
  need(rows.every((r) => Array.isArray(r) && r.length === columns.length));
  need(columns.every((c) => typeof c["name"] === "string"));
  const cut = obj(q["budget_cut"]);
  const total = int(cut["total"]);
  const shown =
    total !== undefined
      ? t`the first ${num(rows.length)} of ${num(total)} rows (cut at the result limit of ${num(BUDGET)} bytes; add conditions in the query to read fewer rows, or read the evaluation's whole result through the CLI, saveslot artifact get --eval --json, or HTTP, GET /v1/artifacts/{id} with evaluate=true)`
      : q["truncated"] === true
        ? t`the first ${rowCount(rows.length)}; there are more${q["truncated_by"] === "response_size" ? t` (cut at the evaluation's size limit)` : t` (cut at its max_rows)`}`
        : rowCount(rows.length);
  return [
    t`${head}: ${shown}`,
    ...sqlMarksOf(q["marks_summary"]),
    ...arr(q["linked"]).flatMap((x) => linkedOf(x, "sql")),
    [
      tableBlock(
        columns.map((c) => {
          const unit = str(c["unit"]);
          return unit !== undefined ? `${String(c["name"])} (${unit})` : String(c["name"]);
        }),
        rows as readonly (readonly unknown[])[],
      ),
    ],
  ];
}

/**
 * An Artifact read (05 §6 `artifact_get`): the summary, the revisions, the Spec as JSON as
 * written in one boundary; with `check`, its health and problems; with an evaluation, each query
 * as record_sql gives it.
 */
function artifactGet(r: R, _now: Date, who?: RenderFor): Line[] {
  need(isObj(r["artifact"]) && isObj(r["spec"]) && Array.isArray(r["revisions"]));
  const out: Line[] = [
    artifactLine(r["artifact"], who?.local === true),
    t`Revisions, newest first:`,
  ];
  for (const v of arr(r["revisions"]).map(obj)) {
    // Whether its queries are the current revision's (04-contract-types §10.2 `queries_same`): a
    // revision that differs only in display is one a web session may restore.
    const same =
      v["queries_same"] === true && v["rev"] !== obj(r["artifact"])["rev"]
        ? t` · same queries as the current`
        : [];
    out.push(
      t`  revision ${count(v["rev"])} (token ${revTokenOf(v["rev_token"])}) · ${timeOf(v["at"])} · by ${actorOf(v["actor"])}${same}${v["note"] !== undefined ? t` · ${untrusted(String(v["note"]))}` : []}`,
    );
  }
  const next = str(r["next_cursor"]);
  out.push(
    next !== undefined
      ? t`Earlier revisions: cursor=${as(next, cursorHandle)}`
      : t`No earlier revisions on another page.`,
  );
  // Which revision's Spec this is: the one asked for, else the current (no contract field says
  // it: the request does). The token a change carries is the current revision's, whichever.
  const current = obj(r["artifact"])["rev"];
  const asked = who?.args?.["rev"];
  const specRev = typeof asked === "number" ? asked : current;
  out.push(
    t`The Spec of revision ${count(specRev)}${specRev === current ? t` (the current)` : []}, as stored (base_rev for a change: the current revision's token, ${revTokenOf(obj(r["artifact"])["rev_token"])}):`,
    [jsonBlock(r["spec"])],
  );
  // A string shown in part is not to be handed back whole (05 §3 «Writing such a value back»).
  if (shownInPart(r["spec"]).size > 0) {
    out.push(
      t`Some strings of this Spec are shown in part: do not hand it back whole; change it with a JSON Patch that does not touch them (artifact_update refuses them cut).`,
    );
  }
  if (r["health"] !== undefined) {
    // The check is of the current revision, whichever revision's Spec is shown (04-contract §18).
    out.push(t`Health of the current revision: ${codeIn(r["health"], HEALTH)}`);
    for (const p of arr(r["problems"]).map(obj)) {
      const blocks = arr(p["blocks"]);
      out.push(
        // A place in the Spec, which may name the author's queries: inside the boundary.
        t`  ${untrusted(String(p["path"] ?? ""))}: ${codeIn(p["code"], PROBLEM_CODES)}${p["sql_reason"] !== undefined ? t` (${codeIn(p["sql_reason"], SQL_REASON)})` : []}${
          p["reason"] !== undefined ? t` (${codeIn(p["reason"], REASONS)})` : []
        }${p["retry_after"] !== undefined ? t` · for the moment only: check again later, nothing to repair` : []}${
          blocks.length > 0
            ? t` · blocks ${join(
                blocks.map((b) => [untrusted(String(b))]),
                t`, `,
              )}`
            : []
        }`,
      );
    }
  }
  if (isObj(r["evaluation"])) {
    const e = r["evaluation"];
    out.push(
      t`Evaluated at ${timeOf(e["at"])}, revision ${count(e["rev"])}${int(e["sv"]) !== undefined ? t`, on schema version ${count(e["sv"])} of its slot` : []}:`,
    );
    if (isObj(e["params"]) && Object.keys(e["params"]).length > 0) {
      out.push(t`Parameters used:`, [jsonBlock(e["params"])]);
    }
    // When each insight was written, and whether its data moved since (04-contract-types §10.4).
    for (const [block, m] of Object.entries(obj(e["blocks_meta"]))) {
      const x = obj(m);
      out.push(
        t`Insight ${untrusted(block)} written ${timeOf(x["written_at"])}${x["stale"] === true ? t`; its data has changed since, so what it says may be out of date` : []}`,
      );
    }
    for (const [k, q] of Object.entries(obj(e["queries"]))) out.push(...queryOutcome(k, q));
  }
  return out;
}

/** The codes of an Artifact's problems: a validation's details and the contract's errors. */
const PROBLEM_CODES: ReadonlySet<string> = new Set<string>([
  ...VALIDATION_DETAIL_CODES,
  ...Object.keys(ERROR_REASONS),
]);

/**
 * The receipt of artifact_create and artifact_update (05 §6): the result, the revision and its
 * token (the next change's base_rev), and the link; then the warnings.
 */
function artifactWrite(r: R, now: Date, who?: RenderFor): Line[] {
  need(isObj(r["artifact"]));
  const a = obj(r["artifact"]);
  const out: Line[] = [];
  // A replay's receipt is rebuilt from the Artifact as it is now (04-contract §18 «Writes»): the
  // revision the request saved, and the current one with its token, apart, when they differ.
  if (r["replayed"] === true && a["rev"] !== undefined && a["rev"] !== r["rev"]) {
    out.push(
      t`This is the receipt of an earlier identical request, which saved revision ${count(r["rev"])}; nothing new was recorded.`,
      t`It is now at revision ${count(a["rev"])} (revision token ${revTokenOf(a["rev_token"])}; the next change's base_rev)`,
      artifactLine(a, who?.local === true, { rev: false }),
      ...remindersOf(r, now),
    );
    return out;
  }
  if (r["replayed"] === true) {
    out.push(t`This is the receipt of an earlier identical request; nothing new was recorded.`);
  }
  out.push(
    t`Saved, revision ${count(r["rev"])} (revision token ${revTokenOf(a["rev_token"])}; the next change's base_rev)`,
    artifactLine(a, who?.local === true, { rev: false }),
    ...remindersOf(r, now),
  );
  return out;
}

/** The receipt of artifact_delete (05 §6): what went, that the slot's data stayed, no undo. */
function artifactDelete(r: R): Line[] {
  need(isObj(r["artifact"]));
  const out: Line[] = [];
  if (r["replayed"] === true) {
    out.push(t`This is the receipt of an earlier identical request; nothing new was recorded.`);
  }
  const n = int(r["revisions"]);
  out.push(
    // Not its link: there is nothing there any more.
    t`Deleted ${artifactLine(r["artifact"], false, { place: false })} and ${n === 1 ? t`its one revision` : t`its ${count(r["revisions"])} revisions`}. The data in the slot was not touched. This cannot be undone: to make it again, hand its Spec to artifact_create.`,
  );
  return out;
}

/** A table of stored data, inside one boundary between its lead and tail (`renderTable`). */
interface Table {
  readonly table: true;
  readonly lead: Line[];
  readonly header: readonly string[];
  readonly rows: readonly (readonly unknown[])[];
  readonly tail: Line[];
}
type Renderer = (r: R, now: Date, who?: RenderFor, tool?: ToolName) => Line[] | JsonResult | Table;
/** The renderers, by the kind of result: tools that share an operation share its renderer. */
const RENDER: ReadonlyMap<ResultKind, Renderer> = new Map<ResultKind, Renderer>([
  ["catalog", catalog],
  ["query", query],
  ["sql", sql],
  ["lookup", lookup],
  ["history", history],
  ["sources", sources],
  ["pending", pending],
  ["write", write],
  ["resolve", resolve],
  ["schema_draft", schemaDraft],
  ["channels", channels],
  ["skills", skills],
  ["delete", deleteReceipt],
  ["artifact_catalog", artifactCatalog],
  ["artifact_list", artifactList],
  ["artifact_get", artifactGet],
  ["artifact_write", artifactWrite],
  ["artifact_delete", artifactDelete],
]);

/** A value as plain JSON for a fallback, which must not fail: what JSON cannot hold is dropped. */
function asPlain(v: unknown, otherwise: unknown): unknown {
  try {
    return JSON.parse(JSON.stringify(v)) as unknown;
  } catch {
    return otherwise;
  }
}

/** A tool's result as text by its renderer; throws on a shape the renderer does not know. */
export function renderStrict(
  tool: ToolName,
  result: R,
  now: Date = new Date(),
  who?: RenderFor,
): string {
  const f = RENDER.get(RESULT_KIND[tool]);
  if (f === undefined) throw new Error("no renderer");
  const out = f(result, now, who, tool);
  if (Array.isArray(out)) return render(out);
  if ("table" in out) return renderTable(out.lead, out.header, out.rows, out.tail);
  return renderJson(out.lead, out.body ?? result, undefined, out.tail);
}

/** A tool's result as text; JSON as written when its renderer cannot give it. */
export function renderResult(
  tool: ToolName,
  result: R,
  now: Date = new Date(),
  who?: RenderFor,
): string {
  try {
    return renderStrict(tool, result, now, who);
  } catch {
    // A shape the renderer did not expect, or a renderer's fault: the whole of it inside the
    // boundary instead.
    return renderJson([], asPlain(result, { result: "not shown" }));
  }
}

// --- errors -------------------------------------------------------------------------------------

const UTF8 = new TextEncoder();

/** The Spec version this saveslot takes, from its block catalog. */
const SPEC_VERSION: number | undefined = blockCatalog()?.spec_version;

/** Who confirms a whole slot's deletion, where a refusal carries its preview (05 §6). */
const SLOT_DELETION_IN_PERSON = t`Only they can confirm it, in the command line (saveslot slot delete), or in the deployer's console where there is one.`;

/** The next step by error code (05 §7): the contract's codes only, not every one has a step. */
const NEXT: ReadonlyMap<string, () => Part[]> = new Map(
  Object.entries({
    invalid_argument: () => t`Check the parameter named, and send the request again.`,
    unknown_table: () => t`Use slot_list to see the tables.`,
    unknown_field: () => t`Use slot_describe to see the fields.`,
    not_found: () =>
      t`It may have been deleted, or be out of this connection's range; locate it again with record_read.`,
    revoked: () => t`To restore it, use record_undo with undo: the operation that revoked it.`,
    item_closed: () =>
      t`The item is closed: there is nothing left to decide. Tell the user how it ended (above).`,
    handle_expired: () => t`Read again from the first page, without cursor.`,
    derived_readonly: () => t`Derived tables are read-only: write to their source tables.`,
    validation_failed: () => t`Correct the values named, and send the request again.`,
    insufficient_scope: () =>
      t`This connection may not do this; the user can use a connection that may.`,
    not_in_this_version: () => t`This is not in this version of SaveSlot.`,
    too_large: () => t`Ask for less.`,
    artifact_outdated: () =>
      t`It changed after you read it: read it again with artifact_get, and make the change on its current revision.`,
    sql_rejected: () =>
      t`Rewrite the statement where it says (slot_list and slot_describe have the tables and fields), and send it again.`,
    sql_timeout: () =>
      t`The statement took too long: add conditions, a shorter date range, or aggregate, and send it again.`,
    unavailable: () => t`SaveSlot is not ready; try again shortly.`,
    rate_limited: () => t`SaveSlot takes no more of these requests for now; try again shortly.`,
    internal: () =>
      t`An error inside SaveSlot (the incident is logged); whether this call took effect is not known: read the state it concerns before deciding whether to send it again.`,
    read_first: () => t`Read the row first (record_read), then write with the ver you read.`,
    schema_incompatible: () =>
      t`The slot's schema changed since the version this request was written for: read it again with slot_describe, and write with the sv it gives.`,
    draft_outdated: () =>
      t`Get the slot's current document with slot_definition, make the change on it, and submit it again.`,
    field_unmatched: () =>
      t`A table you change lists all its fields: to rename a field, keep it with its id; to drop it, list it in the table's drop_fields.`,
    preview_outdated: () =>
      t`What the deletion would do has changed since the preview (the new preview is above): tell the user the new range, and carry it out with the new dc_ only once they agree.`,
    confirmation_mismatch: () =>
      t`The item changed after you read it (its current content is above). Sending the same call again changes nothing until it carries the new item_ver given above: tell the user what changed, and resolve it with that item_ver only once they decide again.`,
    partially_shown: () =>
      t`Nothing was written. Read it whole on the command line (saveslot record read), or ask the user; only if the user agrees the rest is to go, write again with acknowledge: ["discard_unseen"] and the current ver.`,
  } satisfies Partial<Record<ErrorCode, () => Part[]>>) as [string, () => Part[]][],
);

/** The reasons of the contract's errors this version gives (04-contract-types §9), every code's. */
const REASONS: ReadonlySet<string> = new Set<string>(Object.values(ERROR_REASONS).flat());
/** The contract's error codes: each is a code in the text, whether or not it has a next step. */
const CODES: ReadonlySet<string> = new Set<string>(Object.keys(ERROR_REASONS));

/** Why a rule's SQL was refused (04-contract-types §9 `SqlReason`). */
/** Why a statement was refused, and `timeout` for a query of a Spec that ran out of time (04-contract-types §9). */
const SQL_REASON: ReadonlySet<string> = new Set<string>([...SQL_REASONS, "timeout"]);

/** A query column's type as a binding's detail gives it: a field type, or `unknown`. */
const COLUMN_TYPES: ReadonlySet<string> = new Set<string>([...CONTRACT_FIELD_TYPES, "unknown"]);

/** The codes of a validation's details: the contract's (04-contract-types §9), as the CLI shows them. */
const DETAIL_CODES: ReadonlySet<string> = new Set<string>(VALIDATION_DETAIL_CODES);

/** How to ask for less, by the parameter to change (05 §7 `too_large`, `result_budget`). */
const NARROW: ReadonlyMap<string, () => Part[]> = new Map([
  ["fields", () => t`ask for fewer fields (fields)`],
  ["where", () => t`add conditions (where)`],
  ["valid_from", () => t`a shorter range of business time (valid_from, valid_to)`],
  ["valid_at", () => t`one day or moment of business time (valid_at)`],
  ["limit", () => t`a smaller limit`],
  ["expand_sources", () => t`leave out the evidence text (expand_sources: false)`],
  ["tables", () => t`fewer tables (tables)`],
  ["slot", () => t`one slot at a time (slot)`],
  ["type", () => t`one type of item at a time (type)`],
  ["sql", () => t`select fewer or shorter columns, or aggregate (sql)`],
  ["sources", () => t`preview fewer sources at a time (sources)`],
  ["block_type", () => t`one kind of block at a time (block_type)`],
  ["evaluate", () => t`read it without the evaluation, or add conditions in its queries`],
  ["kind", () => t`one kind of source at a time (kind)`],
  ["from", () => t`a shorter date range (from, to)`],
  ["since", () => t`a shorter span of operations (since, until)`],
]);

/**
 * How to ask for less, each in words; `to` is said with `from`, `until` with `since`. Unknown names
 * inside the boundary.
 */
function narrowParts(names: readonly unknown[]): Part[][] {
  return names
    .filter(
      (n) => !(n === "to" && names.includes("from")) && !(n === "until" && names.includes("since")),
    )
    .map((n) => said(NARROW, n) ?? [untrusted(String(n))]);
}

/**
 * Where in the request a detail is (a JSON pointer's segments, `tables/0/fields/2/unit`): its
 * numbers and names as they are, any other segment (a key the caller wrote) inside the boundary.
 */
function pathOf(x: unknown): Part[] {
  const path = String(x ?? "");
  // An Artifact's paths are JSON pointers (`/spec_version`): the leading slash is no segment.
  const rooted = path.startsWith("/");
  const segments = join(
    (rooted ? path.slice(1) : path)
      .split("/")
      .map((seg) => (/^(0|[1-9][0-9]{0,8})$/.test(seg) ? [num(Number(seg))] : [as(seg, name)])),
    t`/`,
  );
  return rooted ? [...t`/`, ...segments] : segments;
}

/**
 * Allowed values that are the service's own codes (04-contract-types §9 `allowed_values`): field
 * types, a rule's time dependencies, an item's decisions, the kinds of source, the ways a lookup
 * groups, the kinds of block. An enum field's values are the user's, inside the boundary unless
 * they are one of these.
 */
const ALLOWED_CODES: ReadonlySet<string> = new Set<string>([
  ...CONTRACT_FIELD_TYPES,
  ...TIME_DEPENDENCIES,
  ...CONTRACT_DECISIONS,
  ...SOURCE_KINDS,
  ...LOOKUP_GROUP_BY,
  ...ARTIFACT_BLOCK_TYPES,
]);

/** The scopes a connection can have (04-contract-types `Scope`): the service's own codes. */
const SCOPE_CODES: ReadonlySet<string> = new Set<string>(CONTRACT_SCOPES);

/** Allowed values as given: the service's own codes as they are, anything else inside the boundary. */
const allowedOf = (xs: readonly unknown[]): Part[] =>
  join(
    xs.map((v) => [codeIn(v, ALLOWED_CODES)]),
    t`, `,
  );

/** What each rule of a display name says when broken (04-contract-types §9 `reason` of `label_invalid`). */
const LABEL_RULES: ReadonlyMap<string, Part[]> = new Map([
  ["count", t`too many languages in one label (at most 4)`],
  [
    "tag",
    t`the language tag is not of the form language, script, region (as zh, zh-CN, zh-Hant-TW, es-419)`,
  ],
  ["tag_repeat", t`the language tag repeats one before it in the same label, its case aside`],
  ["length", t`the display name is too long (at most 40 characters, counted after NFC)`],
  ["empty", t`the label, or its display name, is empty`],
  ["control", t`the display name holds a line break or a control character`],
  ["surrounding_space", t`the display name starts or ends with white space`],
  [
    "repeat",
    t`the display name is another's of the same scope (the tables of a slot, the fields of a table) for a reader of that language`,
  ],
]);

/** What each rule of an alias says when broken (04-contract-types §9 `reason` of `alias_invalid`). */
const ALIAS_RULES: ReadonlyMap<string, Part[]> = new Map([
  ["count", t`too many aliases on one table or field`],
  ["length", t`the alias is too long (characters counted after NFC)`],
  ["empty", t`the alias is empty`],
  ["control", t`the alias holds a line break or a control character`],
  ["surrounding_space", t`the alias starts or ends with white space`],
  ["repeat", t`the alias repeats one before it on the same table or field`],
  [
    "name",
    t`the alias is a name that still resolves in its scope: a table of this slot or a field of its table, by its current name or an old one of the last 10 versions`,
  ],
]);

/** A path in a schema document: the draft tools name its parts `document/<path>`. */
const withinDocument = (path: unknown): string => String(path ?? "").replace(/^document\//, "");

/**
 * What a schema draft's detail says of how to put it right, beyond its code (04-contract
 * «schema_draft»): the values the service allows, a time field that is not required; and, in our
 * own words, that a derived field's type is usually left out. Nothing of the document is in them.
 */
/** What the members of a Spec's top level take (12-artifacts/01-spec-format «Top level»). */
const SPEC_SHAPES: ReadonlyMap<string, Line> = new Map([
  [
    "queries",
    t`"queries" is an object keyed by query name, not an array: {"by_day": {"sql": "SELECT ...", "args": [...], "max_rows": 100}}; "args" (the values of $1, $2, ... in order: {"param": name}, {"param": name, "part": "from" or "to"}, or a constant) and "max_rows" are optional; 1-8 queries`,
  ],
  [
    "params",
    t`"params" (optional) is an object keyed by parameter name, not an array: {"period": {"kind": "date_range", "label": "...", "default": "last_30_days"}} or {"kind": {"kind": "choice", "label": "...", "value_type": "text", "options": [{"value": "...", "label": "..."}, ...], "default": "..."}}; at most 3`,
  ],
  [
    "blocks",
    t`"blocks" is an array, in the order of the page; each block has its own "id" and "type", and names its query by the key in "queries"; 1-24 blocks`,
  ],
]);

function detailGuide(x: R): Line[] {
  const lines: Line[] = [];
  const allowed = arr(x["allowed_values"]);
  if (allowed.length > 0) lines.push(t`    allowed: ${allowedOf(allowed)}`);
  if (x["reason"] === "not_required") lines.push(t`    the field it names needs required: true`);
  // The rule an alias breaks (07 «Schema document format · Aliases»), in our words: not the alias itself.
  if (x["code"] === "alias_invalid") {
    const rule = ALIAS_RULES.get(String(x["reason"]));
    if (rule !== undefined) lines.push(t`    ${rule}`);
  }
  // The rule a display name breaks (07 «Display names»), in our words: not the name itself.
  if (x["code"] === "label_invalid") {
    const rule = LABEL_RULES.get(String(x["reason"]));
    if (rule !== undefined) lines.push(t`    ${rule}`);
  }
  // A name not of a name's form and a reserved name are one code (03-data-model/10 «Names»).
  if (x["code"] === "reserved_name") {
    lines.push(
      t`    a name is letters, digits and underscores, a letter first, at most 63; a field is not named valid, valid_from, valid_to, row_id or entity_id; a slot is not named like a slot ID (sl_ and 16 letters or digits)`,
    );
  }
  // A ref field's value (03-data-model/04 «Reference fields (ref)»).
  if (x["code"] === "ref_not_found") {
    lines.push(
      t`    the row or entity it names is not there, is revoked, or is out of this connection's range: locate it with record_read`,
    );
  }
  if (x["code"] === "ref_wrong_table") {
    lines.push(t`    it names a row of another table than the one the field refers to`);
  }
  // A file encoded as base64 (a data: URI or a long base64 run) in a text value or in evidence
  // (04-contract §1, §3): what to do with the file, and with a user's words that carried one.
  if (x["code"] === "binary_payload") {
    lines.push(
      String(x["path"] ?? "").includes("/evidence/") ||
        String(x["path"] ?? "").startsWith("evidence/")
        ? t`    a file encoded as base64 is not kept as evidence text: quote only the part of what was said that the record rests on; give the file itself as a file_ref segment only with its real sha256 and size, and otherwise leave it out`
        : t`    a text field holds text people read, not a file encoded as base64: write in the field what is read from the file; give the file itself as a file_ref segment only with its real sha256 and size, and otherwise leave it out`,
    );
  }
  // A provider's name the deployment does not configure (02 «The provider of linked tables»): the
  // names it does, the service's own outside the boundary.
  if (x["code"] === "link_provider_unknown") {
    const names = arr(x["providers"]);
    lines.push(
      t`    no provider of linked tables by this name here; this SaveSlot's: ${join(
        names.map((n) => [codeIn(n, PROVIDERS)]),
        t`, `,
      )}. Copy each table's provider and target as channel_tables gives them, without the tags.`,
    );
  }
  // A target the provider does not know, or not this account's (05 §7): look it up again, and copy
  // it without the boundary's tags, which a target copied with them never matches.
  if (x["code"] === "link_target_not_found") {
    lines.push(
      t`    the table it names does not exist or is not this account's: look it up again with channel_tables, and copy only the text inside the tags as the target`,
    );
  }
  const path = withinDocument(x["path"]);
  if (x["code"] === "key_not_applicable" && /^tables\/[0-9]+\/fields\/[0-9]+\/type$/.test(path)) {
    lines.push(t`    a derived table's fields take their types from the rule: leave type out`);
  }
  return lines;
}

/**
 * What a refused parameter of a schema draft should look like (05 §7), beyond the example and
 * values the service gives: what a rule's SQL is, and that a rule has no other keys. Our own words.
 */
function paramGuide(error: R): Line[] {
  const param = withinDocument(error["param"]);
  if (/^tables\/[0-9]+\/(?:rule|sql|rule\/sql)$/.test(param)) {
    return [
      t`A derived table's rule is {sql, time_dependency}: sql is one SELECT over one base table of the slot, each column named by AS <field name>.`,
    ];
  }
  if (/^tables\/[0-9]+\/rule\/(?!time_dependency$)[^/]+$/.test(param)) {
    return [
      t`A derived table's rule takes only sql and time_dependency; the rows it groups by and the range it covers are in the SQL.`,
    ];
  }
  // Aliases on the slot itself, which takes none (07 «Schema document format · Aliases»).
  if (param === "aliases") {
    return [
      t`A slot takes no aliases: give them on a table or a field, as one list of strings for every language, ["runs", "跑步"].`,
    ];
  }
  // Aliases not a list of strings (07 «Schema document format · Aliases»): the shape, and the rules
  // on its values, which alias_invalid names one by one once the shape is right.
  if (/^tables\/[0-9]+\/(?:fields\/[0-9]+\/)?aliases(?:\/[0-9]+)?$/.test(param)) {
    return [
      t`aliases is one list of strings for every language, as ["runs", "跑步"]: at most 8, each one line of at most 64 characters, none a name of its slot's tables or its table's fields.`,
    ];
  }
  return [];
}

/** The details shown of a refusal; the rest are counted. */
const DETAILS_SHOWN = 20;

/** What to do about an `invalid_argument`, by its reason, where the reason alone does not say. */
const REASON_NEXT: ReadonlyMap<string, () => Part[]> = new Map([
  // 05 §6 `artifact_blocks`: without block_type it lists every kind, with its shape.
  [
    "unknown_block_type",
    () => t`Not a kind of block: artifact_blocks without block_type lists the kinds there are.`,
  ],
  [
    "insert_with_entity_key",
    () =>
      t`This table has an entity key: a new entity is written with intent "update" and its entity_key, which creates it; insert is not used here.`,
  ],
  // 05 §7: a table with a source key is written by it with update, which adds a record not there.
  [
    "insert_with_external_key",
    () =>
      t`This table declares a source key: to write by source key, use record_upsert, which adds a record that is not there yet; insert is not used here.`,
  ],
  [
    "candidate_required",
    () =>
      t`This conflict has several candidates (listed above): ask the user which one, then send take_candidate again with candidate set to its index.`,
  ],
  [
    "ambiguous_table",
    () =>
      t`More than one slot has a table of this name: write it as slot.table, one of the candidates.`,
  ],
  // 04-contract §5: one item has one premise in force on one target.
  [
    "premise_duplicate_target",
    () =>
      t`An op declares one premise on one record. To rest on several of its fields, list them in one premise's fields; to rest on two stretches of business time, give one valid_from and valid_to that cover both, or no range.`,
  ],
  [
    "premise_historical_ver",
    () =>
      t`This ver is a past version, as history_as_of gives it: a premise rests on the current version. Read the record again with record_read, and declare the ver it gives.`,
  ],
]);

function errorLines(error: R, now: Date, takes: Takes): Line[] {
  const c = error["code"];
  // preview_outdated's new preview, where it stands in the lines, to fall back to its totals when
  // the whole refusal is over the budget (05 §3 «Result budget»).
  let outdated: { at: number; count: number; totals: Line } | undefined;
  const lines: Line[] = [
    t`Refused: ${codeIn(c, CODES)}${error["reason"] !== undefined ? t` (${codeIn(error["reason"], REASONS)})` : []}${error["param"] !== undefined ? t` · parameter ${untrusted(String(error["param"]))}` : []}`,
  ];
  if (error["message"] !== undefined) lines.push(t`Message: ${stored(String(error["message"]))}`);
  // Why the tool does not take the parameter (05 §2): the tool's own words, as it says them.
  const withheld = str(error["withheld"]);
  if (withheld !== undefined) {
    lines.push(
      WITHHELD_WHY.has(withheld)
        ? t`Not taken here: ${ownWords(withheld, WITHHELD_WHY)}.`
        : t`Not taken here: ${stored(withheld)}`,
    );
  }
  // A refused key of an evidence segment (05 §7): the keys that kind takes here, or the form of a
  // stated_at, from the tools' own list (not from the error).
  const kind = str(error["segment_kind"]);
  const keys = kind !== undefined ? SEGMENT_KEYS[kind] : undefined;
  if (kind !== undefined && keys !== undefined) {
    lines.push(
      t`A ${codeIn(kind, SEGMENT_KINDS)} segment takes: ${join(
        keys.map((k) => codeIn(k, new Set(keys))),
        t`, `,
      )}.`,
    );
  }
  if (error["stated_at_form"] === true)
    lines.push(t`stated_at is a moment with its seconds and offset, as 2026-12-16T09:00:00+08:00.`);
  if (error["name"] !== undefined) lines.push(t`Not found: ${untrusted(String(error["name"]))}`);
  const nearest = arr(error["nearest"]);
  if (nearest.length > 0) {
    lines.push(
      t`Nearest: ${join(
        nearest.map((n) => tableOf(n)),
        t`, `,
      )}`,
    );
  }
  // `history` on a table dropped since: what still reads it.
  const drop = error["dropped"];
  if (isObj(drop) && typeof drop["seq"] === "number")
    lines.push(
      t`Operation #${num(drop["seq"])} dropped a table of this name: history_as_of reads it, with an as_of earlier than #${num(drop["seq"])}.`,
    );
  // An undo of a write whose changes were all on fields dropped since: which.
  const gone = arr(error["dropped_fields"]);
  if (gone.length > 0)
    lines.push(
      t`Dropped from the schema since, so not written back: ${join(gone.map(fieldOf), t`, `)}`,
    );
  // Going back refused: the required fields it would leave empty.
  const empty = arr(error["empty_fields"]);
  if (empty.length > 0)
    lines.push(t`Would be left without a value: ${join(empty.map(fieldOf), t`, `)}`);
  const candidates = arr(error["candidates"]);
  if (candidates.length > 0) {
    lines.push(
      t`Candidates: ${join(
        candidates.map((n) => tableOf(n)),
        t`, `,
      )}`,
    );
  }
  // candidate_required: each candidate by its index, with its write and its writer (05 §7).
  const choices = arr(error["candidate_choices"]);
  if (choices.length > 0) {
    lines.push(
      t`Candidates: ${join(
        choices.map((ch) => {
          const x = obj(ch);
          return t`${count(x["index"])} (${op(x["seq"])}, ${actorOf(x["actor"])})`;
        }),
        t` / `,
      )}`,
    );
  }
  // premise_duplicate_target: the two premises that name the same record (04-contract-types §9).
  const twice = arr(error["premises"]);
  if (
    c === "invalid_argument" &&
    error["reason"] === "premise_duplicate_target" &&
    twice.length === 2
  ) {
    lines.push(t`Same record: premises ${count(twice[0])} and ${count(twice[1])} of this op`);
  }
  // revoked: the row or entity (04-contract-types §9 `target`).
  if (error["code"] === "revoked" && isObj(error["target"])) {
    const tg = obj(error["target"]);
    const which = tg["entity"] ?? tg["row"];
    lines.push(
      t`Revoked: ${tableOf(tg["table"])}${which !== undefined ? t` ${as(String(which), id)}` : []}`,
    );
  }
  // partially_shown of a Spec (MCP's own): which string, how long, how much was shown (05 §3).
  if (c === "partially_shown" && error["path"] !== undefined) {
    lines.push(
      t`The string at ${untrusted(String(error["path"]))} of the Spec is ${count(error["length"])} characters and you were shown the first ${count(error["shown"])}; handed back cut, the rest would be lost (it was found at ${untrusted(String(error["param"] ?? ""))}).`,
    );
  }
  // partially_shown: the value, how long it is and how much of it was shown (05 §7).
  if (c === "partially_shown" && isObj(error["target"])) {
    const tg = obj(error["target"]);
    const which = tg["entity"] ?? tg["row"];
    lines.push(
      t`${fieldOf(error["field"])} of ${tableOf(tg["table"])}${which !== undefined ? t` ${as(String(which), id)}` : []} is ${count(error["length"])} characters and you were shown the first ${count(error["shown"])}; writing it from what you saw would drop the rest.`,
    );
  }
  // sql_rejected: where in the statement (04-contract-types §9 `line`, `node`) and the service's
  // hint. The hint is the kernel's own text today, but nothing here tells it from a stored string,
  // so inside the boundary like a detail's `suggestion`; a node may be a name the caller wrote.
  if (c === "sql_rejected") {
    const at = [
      ...(int(error["line"]) !== undefined ? [t`line ${count(error["line"])}`] : []),
      ...(error["node"] !== undefined ? [t`at ${untrusted(String(error["node"]))}`] : []),
    ];
    if (at.length > 0) lines.push(t`Where: ${join(at, t`, `)}`);
    if (error["suggestion"] !== undefined) {
      lines.push(t`Suggestion: ${stored(String(error["suggestion"]))}`);
    }
  }
  if (c === "sql_timeout" && int(error["elapsed_ms"]) !== undefined) {
    lines.push(t`Stopped after ${count(error["elapsed_ms"])} ms`);
  }
  // item_closed: how it ended, as the item's details give it (04-contract-types §9).
  if (error["code"] === "item_closed") lines.push(...closedLines(error));
  // A complete correct example the service gives (04-contract-types §9): it may hold the
  // caller's names, so inside the boundary.
  let example: number | undefined;
  if (isObj(error["example"])) {
    example = lines.length;
    lines.push(t`Example: ${stored(JSON.stringify(error["example"]))}`);
  }
  // The values a parameter of a few takes in this version (04-contract-types §9).
  const allowed = arr(error["allowed_values"]);
  if (allowed.length > 0) lines.push(t`Allowed: ${allowedOf(allowed)}`);
  // preview_outdated: the preview worked out now, with its new handle (05 §7).
  const wholeSlot = isObj(error["preview"]) && error["preview"]["kind"] === "slot";
  if (c === "preview_outdated" && isObj(error["preview"]) && typeof error["confirm"] === "string") {
    const again = {
      ...obj(error["preview"]),
      confirm: error["confirm"],
      confirm_expires_at: error["confirm_expires_at"],
    };
    // A whole slot's is the user's alone to confirm: no handle in it, and no next step with one.
    const preview = wholeSlot ? slotDeletionPreview(again) : deletionPreview(again, now);
    lines.push(t`The deletion now:`);
    outdated = { at: lines.length, count: preview.length, totals: t`  ${preview[0] ?? []}` };
    lines.push(...preview.map((l) => t`  ${l}`));
  }
  // confirmation_mismatch: the item as it is now, with its new item_ver (05 §7).
  if (isObj(error["current"])) {
    lines.push(t`The item now:`, ...pending(error["current"], now).map((l) => t`  ${l}`));
  }
  // schema_incompatible: what changed, a field's name or "*" for the whole table (04-contract-types §9).
  const changed = arr(error["changed_fields"]);
  if (c === "schema_incompatible" && changed.length > 0) {
    lines.push(
      t`Changed: ${join(
        changed.map((x) => {
          const ch = obj(x);
          return ch["field"] === "*"
            ? t`the whole table: ${codeIn(ch["change"], CHANGE_CODES)}`
            : t`${fieldOf(ch["field"])}: ${codeIn(ch["change"], CHANGE_CODES)}`;
        }),
        t`; `,
      )}`,
    );
  }
  // field_unmatched: the current version's fields the draft neither lists nor drops.
  const unmatched = arr(error["fields"]);
  if (c === "field_unmatched" && unmatched.length > 0) {
    lines.push(
      t`Not in the draft: ${join(
        unmatched.map((x) => {
          const u = obj(x);
          return t`${tableOf(u["table"])}.${fieldOf(u["name"])} (${as(String(u["id"] ?? ""), name)})`;
        }),
        t`, `,
      )}`,
    );
  }
  const details = arr(error["details"]);
  // Which op a detail is of: a record of record_upsert's by its index in `records` (05 §7).
  const unit = byRecord(takes) ? RECORD : OP;
  for (const d of details.slice(0, DETAILS_SHOWN)) {
    const x = obj(d);
    // What the detail says of how to put it right (04-contract-types §9 ValidationDetail): the
    // bounds, the units meant, a rule's line, why its SQL was refused, and a fix. A bound may be
    // the caller's own (a max under the min given: the min), so inside the boundary.
    const units = arr(x["allowed_units"]);
    const how = [
      ...(x["max"] !== undefined ? [t`at most ${untrusted(String(x["max"]))}`] : []),
      ...(x["min"] !== undefined ? [t`at least ${untrusted(String(x["min"]))}`] : []),
      ...(units.length > 0
        ? [
            t`units meant: ${join(
              units.map((u) => [untrusted(String(u))]),
              t`, `,
            )}`,
          ]
        : []),
      ...(x["line"] !== undefined ? [t`line ${count(x["line"])}`] : []),
      ...(x["sql_reason"] !== undefined ? [t`${codeIn(x["sql_reason"], SQL_REASON)}`] : []),
      // What `sql` says of an Artifact's query: it can quote the SQL's names, so inside the boundary.
      ...(x["sql_message"] !== undefined ? [t`${untrusted(String(x["sql_message"]))}`] : []),
      // A binding's query as it is (04-contract-types §9 `columns`): what the block can bind to.
      ...(arr(x["columns"]).length > 0
        ? [
            t`the query gives ${join(
              arr(x["columns"]).map((c) => {
                const col = obj(c);
                return t`${untrusted(String(col["name"] ?? ""))} ${codeIn(col["type"], COLUMN_TYPES)}${col["unit"] !== undefined ? t` (${untrusted(String(col["unit"]))})` : []}`;
              }),
              t`, `,
            )}`,
          ]
        : []),
    ];
    lines.push(
      // Whatever the detail gives of where (04-contract-types §9 ValidationDetail): the op, the
      // table, the field, the stretch.
      t`  ${x["op"] !== undefined ? t`${unit.one} ${count(x["op"])} ` : []}${x["path"] !== undefined ? t`${pathOf(x["path"])}: ` : []}${x["table"] !== undefined ? t`${tableOf(x["table"])} ` : []}${x["field"] !== undefined ? t`${fieldOf(x["field"])}: ` : []}${codeIn(x["code"], DETAIL_CODES)}${x["valid"] !== undefined ? t`, ${periodOf(x["valid"])}` : []}${how.length > 0 ? t` (${join(how, t`; `)})` : []}`,
    );
    // A fix the service worked out from what the caller wrote: inside the boundary.
    if (x["suggestion"] !== undefined) {
      lines.push(t`    suggestion: ${stored(String(x["suggestion"]))}`);
    }
    // A provider's reason for refusing a linked table's target: outside text, inside the boundary.
    if (x["provider_reason"] !== undefined) {
      lines.push(
        t`    the provider says: ${stored(String(x["provider_reason"]))}${x["provider_reason_truncated"] === true ? t` (cut short)` : []}`,
      );
    }
    lines.push(...detailGuide(x));
    // A Spec's version missing or not this version's: the value to give (05 §7, #1049).
    if (
      error["reason"] === "artifact" &&
      x["path"] === "/spec_version" &&
      SPEC_VERSION !== undefined
    ) {
      lines.push(t`    give "spec_version": ${num(SPEC_VERSION)} at the top of the Spec`);
    }
    // A member of the top level, one query or one parameter of another JSON type (05 §7, #1157).
    if (error["reason"] === "artifact" && x["code"] === "malformed") {
      const member = /^\/(queries|params|blocks)(?:$|\/)/.exec(String(x["path"] ?? ""))?.[1];
      const deep = String(x["path"] ?? "").split("/").length - 1;
      const shape = SPEC_SHAPES.get(member ?? "");
      if (shape !== undefined && deep <= (member === "blocks" ? 1 : 2)) {
        lines.push(t`    ${shape}`);
      }
    }
  }
  if (details.length > DETAILS_SHOWN) {
    lines.push(t`  and ${num(details.length - DETAILS_SHOWN)} more`);
  }
  // Tags left in a description or an alias, as a schema document read back holds them (05 §5).
  if (details.some((d) => obj(d)["code"] === "untrusted_marker")) {
    lines.push(
      error["reason"] === "artifact"
        ? t`The Spec still holds the tags a result puts around stored data: remove them and send it again.`
        : t`The document still holds the tags a result puts around stored data (in a description or an alias): remove them and submit the document again.`,
    );
  }
  // artifact_outdated: the revision it is at now (04-contract-types §10.3), for the next base_rev.
  if (c === "artifact_outdated" && error["current_rev"] !== undefined) {
    lines.push(
      t`Its current revision is ${count(error["current_rev"])} (revision token ${revTokenOf(error["current_rev_token"])}).`,
    );
  }
  if (error["required_scope"] === "all_slots") {
    lines.push(
      t`This needs a connection whose range is every slot; this connection reaches only some of them.`,
    );
  } else if (error["required_scope"] !== undefined) {
    lines.push(t`Needs: ${codeIn(error["required_scope"], SCOPE_CODES)}`);
  }
  const narrow = arr(error["narrow_by"]);
  if (narrow.length > 0) {
    lines.push(t`To read less: ${join(narrowParts(narrow), t`; or `)}.`);
  }
  if (error["incident"] !== undefined) {
    lines.push(t`Incident ${untrusted(String(error["incident"]))}`);
  }
  lines.push(...paramGuide(error));
  // A write tool given a slot and no table (05 §2 «Forms written without the schema in view»): the
  // slot's tables, each as the table is given.
  const slotTables = arr(error["slot_tables"]);
  if (slotTables.length > 0) {
    lines.push(
      t`The slot's tables: ${join(slotTables.map(tableOf), t`, `)}. Give table as one of them.`,
    );
  }
  // A slot's document over the budget, for a credential that can submit a draft: the document
  // without its tables, on which a table is added (05 §3 «Result budget»).
  if (c === "too_large" && error["read_whole"] === "slot" && isObj(error["whole_head"])) {
    lines.push(t`The slot's document without its tables, as JSON:`, [
      jsonBlock(error["whole_head"]),
    ]);
  }
  const why = c === "invalid_argument" ? said(REASON_NEXT, error["reason"]) : undefined;
  if (why !== undefined) lines.push(why);
  // One next step: a reason's own line is it, and the code's general one would contradict it
  // ("ask the user which one", then "send the request again").
  const next =
    why !== undefined
      ? undefined
      : c === "read_first"
        ? readFirstNext(error, takes)
        : (ownNext(error, takes) ?? said(NEXT, c));
  if (next !== undefined) lines.push(next);
  // The refusal is measured as the text sent, the new preview in it included (05 §3 «Result budget»):
  // over the budget, as a preview over it is refused, the new preview's totals only, and no
  // handle, so that nothing is carried out on a range not shown.
  if (outdated !== undefined && UTF8.encode(render(lines)).length > BUDGET) {
    lines.splice(outdated.at, outdated.count, outdated.totals);
    lines.splice(
      next !== undefined ? lines.length - 1 : lines.length,
      next !== undefined ? 1 : 0,
      wholeSlot
        ? t`What the deletion would do has changed since the preview, and the new preview is too large to show here (its totals are above): tell the user the range changed. ${SLOT_DELETION_IN_PERSON}`
        : t`What the deletion would do has changed since the preview, and the new preview is too large to show here (its totals are above): tell the user the range changed, and preview fewer sources at a time with deletion_preview.`,
    );
    return lines;
  }
  return withinBudget(lines, next !== undefined, example);
}

/**
 * A refusal within the result budget (05 §3 «Result budget»), as the text sent: over it, the
 * example the service gave is left out first; then the lines after the first are kept while they
 * fit, a line saying the rest is left out, and the next step last.
 */
function withinBudget(lines: Line[], next: boolean, example: number | undefined): Line[] {
  const fits = (ls: readonly Line[]) => UTF8.encode(render(ls)).length <= BUDGET;
  if (fits(lines)) return lines;
  const out = example !== undefined ? lines.filter((_, i) => i !== example) : lines;
  if (fits(out)) return out;
  const tail = next ? out.slice(-1) : [];
  const body = next ? out.slice(0, -1) : out;
  const rest = t`The rest of this refusal is too large to show here.`;
  // The most lines that fit, the first always kept: by halves, each try rendered whole.
  let lo = 1;
  let hi = body.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits([...body.slice(0, mid), rest, ...tail])) lo = mid;
    else hi = mid - 1;
  }
  return [...body.slice(0, lo), rest, ...tail];
}

/**
 * A refused value's parameter and the contract's values for it (04-contract-types §9: a value is
 * given only when it is one of them): such a value is a code; any other stays inside the boundary.
 */
const NOT_TAKEN_VALUES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["mode", new Set<string>(HISTORY_MODES)],
]);

/**
 * The next step where the error's own fields say it (05 §7): the operation that revoked a row,
 * a derived table's base tables, the bound a request passed, a slot not found, why a page handle
 * no longer holds. Numbers as the service gives them; names as names, or inside the boundary.
 */
function ownNext(error: R, takes: Takes): Part[] | undefined {
  const c = error["code"];
  const reason = error["reason"];
  // A Spec string handed back as MCP showed it in part (05 §3 «Writing such a value back»).
  if (c === "partially_shown" && error["path"] !== undefined) {
    return t`Nothing was saved. Change the Spec with a JSON Patch that does not touch that string, or read it whole on the command line (saveslot artifact get --json) and change it there with saveslot artifact update, or over HTTP.`;
  }
  // A record of record_upsert (named back as `records/<i>/…`): it takes no ver (05 §2).
  if (c === "partially_shown" && /^records\//.test(String(error["param"] ?? ""))) {
    return t`Nothing was written. Read it whole on the command line (saveslot record read), or ask the user; only if the user agrees the rest is to go, write the record again with acknowledge: ["discard_unseen"].`;
  }
  // An Artifact too large to show over MCP, with nothing to leave out (05 §3).
  if (c === "too_large" && error["read_whole"] === "artifact") {
    return t`Read it whole on the command line (saveslot artifact get --json) or over HTTP.`;
  }
  // A slot's document, one item's detail, one source: nothing narrows them; where to read them
  // whole, the CLI or HTTP (05 §3).
  const of = error["whole_of"];
  // A history read one entry of which is past the budget: the same read, by its action (05 §3).
  if (c === "too_large" && error["read_whole"] === "history") {
    const action = of === "as-of" ? t`as-of` : of === "show" ? t`show` : t`changes`;
    return t`One entry alone is larger than a result may be over MCP: make the same read on the command line (saveslot history ${action} … --json) or over HTTP.`;
  }
  if (c === "too_large" && typeof of === "string") {
    const w = error["read_whole"] === "slot" ? name(of) : id(of);
    if (error["read_whole"] === "slot" && isObj(error["whole_head"]))
      return t`It takes no parameter that asks for less. To add tables, no whole document is needed: write tables on the document above, listing only the tables to create, and give it to slot_change without the tags; the tables not listed stay as they are. To change an existing table, read the whole document on the command line (saveslot slot definition ${w}) or over HTTP (GET /v1/slots/${w}/schema).`;
    if (error["read_whole"] === "slot")
      return t`It takes no parameter that asks for less: read it whole on the command line (saveslot slot definition ${w}) or over HTTP (GET /v1/slots/${w}/schema).`;
    if (error["read_whole"] === "draft" && typeof error["whole_slot"] === "string")
      return t`It takes no parameter that asks for less: read the draft's whole document over HTTP (GET /v1/drafts/${w}?slot=${name(error["whole_slot"])}); no command reads a draft's document.`;
    if (error["read_whole"] === "item")
      return t`It takes no parameter that asks for less: read it whole on the command line (saveslot pending show ${w} --json) or over HTTP (GET /v1/pending/${w}).`;
    if (error["read_whole"] === "source")
      return t`It takes no parameter that asks for less: read it whole on the command line (saveslot source get ${w} --json) or over HTTP (GET /v1/sources/${w}).`;
  }
  if (c === "insufficient_scope" && isObj(error["in_person"]))
    return inPersonNext(error["in_person"]);
  // What only a user session may do: no other connection may either (05 §7).
  if (c === "insufficient_scope" && error["required_scope"] === "user_session")
    return t`This operation can only be done by the user in person on the command line (deleting a whole slot: saveslot slot delete with the slot's name). Tell them, and do not send it again.`;
  // Refused with no new preview (its slot is not there for the caller now): none is above.
  if (c === "preview_outdated" && !isObj(error["preview"]))
    return t`What the deletion would do has changed since the preview: tell the user. Preview it again with deletion_preview before anything is confirmed.`;
  // A whole slot's deletion previewed anew: the user confirms it, not this connection (05 §6).
  if (c === "preview_outdated" && isObj(error["preview"]) && error["preview"]["kind"] === "slot")
    return t`What the deletion would do has changed since the preview (the new preview is above): tell the user the new range. ${SLOT_DELETION_IN_PERSON}`;
  // A decision whose values would leave a required field out where the entity has no value: not a
  // value of the request to correct (05 §7 `required_in_gap`).
  if (
    c === "validation_failed" &&
    (error["decision"] === "take_candidate" || error["decision"] === "confirm")
  ) {
    // Offered where it opens every stretch: the others would still refuse the decision.
    const by = arr(error["details"]).map((d) => int(obj(d)["revoked_by"]));
    const revokes = by.includes(undefined) ? [] : [...new Set(by)];
    const keep = error["decision"] === "confirm" ? t`reject` : t`keep_effective`;
    const others = t`keep the value in effect (${keep}), or write it anew with the fields named`;
    return revokes.length > 0
      ? t`Nothing was written, and the item is still open. Undo the revoke that left it without a value (record_undo, undo: ${join(
          revokes.map((r) => [count(r)]),
          t`, undo: `,
        )}) and decide again, ${others}.`
      : t`Nothing was written, and the item is still open: ${others}.`;
  }
  // A schema document refused: how one is written is the built-in guide, read on demand (05 §9).
  if (c === "validation_failed" && reason === "schema") {
    // A new slot named as one there already (`duplicate_name` at `slot`): another name, or its
    // tables added to that slot.
    const taken = arr(error["details"]).some(
      (d) => obj(d)["code"] === "duplicate_name" && obj(d)["path"] === "slot",
    );
    if (taken)
      return t`A slot of that name is there already: pick another name, or add the tables to that slot with slot_change (its document: slot_definition).`;
    return t`Correct the values named (how a document is written: skill_read slot-document), and send it again.`;
  }
  // An internal error of a call that certainly changed nothing (05 §7, `internal`): nothing to read
  // back; whether sending it again helps depends on what went wrong, which the incident logs.
  if (c === "internal" && reason === "not_applied") {
    return t`An error inside SaveSlot (the incident is logged); this call changed nothing. Sending it again may meet the same error: if it does, tell the user, with the incident.`;
  }
  // A write whose version seen is before deletions that changed its row (04-contract-types
  // `not_in_this_version` `deletions`): which, as HTTP names them, and how to go on.
  if (c === "not_in_this_version" && reason === "not_implemented") {
    // A deletion refused over an undo with more to put back: what to delete with it.
    if (error["kind"] === "item_numbered_anew" && int(error["undone"]) !== undefined) {
      return t`Nothing was deleted. Tell the user: what was to be deleted lies over an undo of ${op(error["undone"])}. Deleting every source of ${op(error["undone"])} together with it may go through (history_show gives them); that removes what they said for good: do it only if the user asks.`;
    }
    const ids = arr(error["deletions"]);
    // A cancellation refused, with the row's later pending deletions to cancel before it.
    if (
      ids.length > 0 &&
      ["cancellation_opens_item", "item_numbered_anew"].includes(error["kind"] as string)
    ) {
      return t`Nothing was cancelled. Tell the user: later deletions touch the same records and are still in their grace period. Cancelling ${ids.length === 1 ? t`it` : t`them`} first (${join(
        ids.map((x) => t`pending_resolve ${idOf(x)} cancel`),
        t`, then `,
      )}) and then this one again may go through. It brings back what ${ids.length === 1 ? t`that one` : t`those`} removed, to be deleted again if it should still go: do it only if the user asks.`;
    }
    if (ids.length > 0) {
      const one = ids.length === 1;
      const which = join(ids.map(idOf), t`, `);
      return t`${one ? t`A deletion` : t`Deletions`} (${which}) changed this row after the version this write saw: read the row again with record_read and write with the ver you read. While a deletion is in its grace period, cancelling ${one ? t`it` : t`one`} (${join(
        ids.map((x) => t`pending_resolve ${idOf(x)} cancel`),
        t`, `,
      )}, which ${one ? t`needs` : t`need`} saveslot.delete) brings back what it removed: do it only if the user asks.`;
    }
  }
  if (c === "sql_rejected" && error["use"] === "history") {
    // `at` is the evaluation's moment, not a business time (04-contract §4): a business
    // time is FOR VALID_TIME AS OF (05 §9 `record_sql`).
    return t`record_sql reads the record as it is now; a state table at a business time is read with FOR VALID_TIME AS OF …; for what was recorded before, use history_as_of.`;
  }
  // An official skill, or a file of one, that is not there (05 §7 `not_found`): the list has them.
  if (c === "not_found" && (reason === "skill" || reason === "skill_file")) {
    return reason === "skill"
      ? t`See the skills there are with skill_read, without id.`
      : t`The guide names its files; skill_read with its id gives them.`;
  }
  if (c === "revoked" && int(error["revoked_by"]) !== undefined) {
    return t`It was revoked at ${op(error["revoked_by"])}; to restore it, use record_undo, undo: ${count(error["revoked_by"])}.`;
  }
  if (c === "derived_readonly" && error["table"] !== undefined) {
    const bases = arr(error["base_tables"]);
    return bases.length > 0
      ? t`${tableOf(error["table"])} is a derived table, read-only: write to its base tables (${join(
          bases.map((b) => tableOf(b)),
          t`, `,
        )}) instead.`
      : t`${tableOf(error["table"])} is a derived table, read-only: write to its base tables instead.`;
  }
  if (c === "rate_limited" && int(error["retry_after"]) !== undefined) {
    return t`SaveSlot takes no more of these requests for now; try again in ${count(error["retry_after"])} s.`;
  }
  // unavailable: what is going on by its reason, with the wait when it gives one (05 §7).
  if (c === "unavailable") {
    const when =
      int(error["retry_after"]) !== undefined
        ? t`try again in ${count(error["retry_after"])} s`
        : t`try again shortly`;
    switch (reason) {
      case "busy":
        return t`SaveSlot is busy; ${when}.`;
      case "stopping":
        return t`SaveSlot is stopping; ${when}.`;
      case "outdated":
        return t`This SaveSlot server is older than the data's storage format and is being replaced; ${when}.`;
      case "starting":
        return t`SaveSlot is starting; ${when}.`;
      case "reconciling":
        return t`A consistency check is running and writes wait for it; ${when}.`;
      case "restoring":
        return t`The data is being restored and cannot be reached for now; try again later.`;
      case "importing":
        return t`The data is being imported and cannot be reached for now; try again later.`;
      // The provider of linked tables (02 «The provider of linked tables»): the one needed not
      // configured (none at all, or a registered table's gone) and too old are the deployment's to
      // fix, not retried; not reached may be. A draft naming a provider by a wrong name is
      // link_provider_unknown, a detail of validation_failed.
      case "linked_not_configured":
        return t`The provider of linked tables this needs is not configured on this SaveSlot, so the linked table cannot be added or read here. Trying again does not help: tell the user it is for whoever runs this SaveSlot to set it up.`;
      case "linked_unsupported":
        return t`The provider of linked tables does not support this call. Trying again does not help: tell the user it is for whoever runs this SaveSlot to update.`;
      case "linked_unreachable":
        return t`The provider of linked tables cannot be reached now; ${when}.`;
      default:
        return t`SaveSlot is not ready; ${when}.`;
    }
  }
  if (c === "too_large" && reason === "ops" && int(error["limit"]) !== undefined) {
    return t`At most ${count(error["limit"])} ${byRecord(takes) ? RECORD.many : OP.many} in one write (this one has ${count(error["actual"])}): split it into several writes.`;
  }
  if (
    c === "too_large" &&
    (reason === "evidence_segment" || reason === "request") &&
    int(error["limit_bytes"]) !== undefined
  ) {
    const what = reason === "evidence_segment" ? t`one evidence segment` : t`a request's evidence`;
    return t`At most ${count(error["limit_bytes"])} bytes in ${what} (this has ${count(error["actual_bytes"])}): give a long text as a file_ref with the part that matters as its excerpt.`;
  }
  // 05 §7 too_large (schema_document): the document the draft would make would not fit slot_definition's
  // result, where the slot's now does: what it would measure, the most, and how to make it smaller.
  if (
    c === "too_large" &&
    reason === "schema_document" &&
    int(error["limit_bytes"]) !== undefined
  ) {
    return t`The schema document this draft would make measures ${count(error["actual_bytes"])} bytes; slot_definition gives at most ${count(error["limit_bytes"])}, whole: shorten descriptions, drop aliases or display names you do not need, or keep some tables in another slot, then submit again.`;
  }
  // 05 §7 too_large (linked): over a linked table's limits; read less of it by business time. A
  // derived table computed from one asks its provider for all of it in this version: the way out is
  // the linked table itself, read with a time range.
  if (c === "too_large" && reason === "linked") {
    const linked = error["table"] !== undefined ? tableOf(error["table"]) : t`its linked tables`;
    const limits = t`${count(error["limit_rows"])} rows and ${count(error["limit_bytes"])} bytes`;
    return error["derived"] !== undefined
      ? t`${tableOf(error["derived"])} is computed from ${linked}, all of it (a derived rule asks its provider for no time range in this version), which is over ${limits}: read ${linked} itself with a time range instead (record_read with valid_from and valid_to, or record_sql with FOR VALID_TIME FROM … TO …).`
      : t`What the provider gives for ${linked} is over ${limits} for one read: read a narrower time range (valid_from and valid_to, or FOR VALID_TIME FROM … TO … in record_sql).`;
  }
  // 05 §7 too_large: the bound and the count, and what to do.
  if (c === "too_large" && reason === "evidence_segments" && int(error["limit"]) !== undefined) {
    return t`At most ${count(error["limit"])} evidence segments in one request (this one has ${count(error["actual"])}): split it into several writes, or merge the segments that cite the same source.`;
  }
  if (c === "too_large" && reason === "premise_entries" && int(error["limit"]) !== undefined) {
    return t`At most ${count(error["limit"])} premises on one op (this one has ${count(error["actual"])}): list only the records the op really rests on.`;
  }
  if (c === "too_large" && reason === "premise_fan_in" && isObj(error["target"])) {
    return t`${targetOf(error["target"])} already has ${count(error["count"])} premises resting on it: no more can be declared on it; leave it out of this op's premises.`;
  }
  // 05 §7 schema_incompatible, draft_outdated: the version to go on from.
  if (c === "schema_incompatible" && int(error["current_sv"]) !== undefined) {
    return t`The slot's schema is at v${count(error["current_sv"])} now: read it again with slot_describe, and write with sv ${count(error["current_sv"])}.`;
  }
  if (
    c === "draft_outdated" &&
    reason === "base_version" &&
    int(error["current_sv"]) !== undefined
  ) {
    return t`The slot is at schema v${count(error["current_sv"])} now: get its current document with slot_definition, make the change on it, and submit it again.`;
  }
  if (c === "draft_outdated" && reason === "table_written") {
    return t`A table this draft changes has been written since the draft was submitted, so its change, made for a table never written, cannot be confirmed: reject the draft, or submit a new one.`;
  }
  // 05 §7 invalid_argument by source key and of premises: what they ask is not a retry as it is.
  if (c === "invalid_argument") {
    const ops = arr(error["ops"]);
    if (reason === "duplicate_external_key" && ops.length === 2) {
      return t`${byRecord(takes) ? t`Records` : t`Ops`} ${count(ops[0])} and ${count(ops[1])} have the same source key: remove one of them, and send the request again.`;
    }
    if (reason === "external_key_in_use") {
      const deletions = arr(error["deletions"]);
      if (deletions.length > 0) {
        return t`This source key has a deletion that can still be cancelled (${join(deletions.map(idOf), t`, `)}): it cannot move to another row until that deletion is settled.`;
      }
      if (error["holder"] !== undefined) {
        return t`This source key is held by ${idOf(error["holder"])}: to move it to this row, first revoke ${idOf(error["holder"])}.`;
      }
    }
    if (reason === "external_key_not_transferable" && error["holder"] !== undefined) {
      return t`This source key came to ${idOf(error["holder"])} when its key was added: it cannot move again.`;
    }
    if (reason === "entity_key_shared" && arr(error["entities"]).length > 0) {
      return t`Several records hold this key, each with a value: ${join(arr(error["entities"]).map(idOf), t`, `)}. To go on with one, name it by its ID (entity) instead of the key. To have one again, ask the user which to keep, read the other (record_read) and revoke it by its ID (record_write, intent revoke, entity).`;
    }
    if (reason === "external_key_transferred" && error["holder"] !== undefined) {
      return t`This row's source key has moved to ${idOf(error["holder"])}: this row cannot be restored with it.`;
    }
    if (reason === "pending_deletion_target" && arr(error["deletions"]).length > 0) {
      // A draft's confirmation: no target, the decision is what is refused.
      if (error["param"] === "decision") {
        return t`This draft cannot be confirmed for now: ${switchBlockedBy(error["deletions"], error["expires_at"])}`;
      }
      return blockedBy(t`The target`, error["deletions"], error["expires_at"]);
    }
    // A confirmation, not an `undo` asked for.
    if (reason === "undo_target" && error["param"] === "decision")
      return t`This decision cannot be taken now: it would undo the write that creates the row or entity, or leave the row or entity without a value it must have. Nothing was done and the item is still open: read it again with pending_show, which says why and what can be chosen.`;
    if (reason === "premise_self") {
      return t`A premise cannot rest on the op's own record: rest it on another record, or leave it out.`;
    }
    // A premise's, named back as record_write takes it (`premises/k/table`), or in an op.
    if (reason === "cross_slot" && /(^|\/)premises\//.test(String(error["param"] ?? ""))) {
      return t`A premise can only rest on a table of the op's own slot: leave this one out.`;
    }
    if (
      reason === "premises_with_external_key" ||
      reason === "premises_with_revert" ||
      reason === "premises_with_revoke"
    ) {
      return t`This kind of op (${reason === "premises_with_external_key" ? t`one by source key` : reason === "premises_with_revert" ? t`a revert` : t`a revoke`}) cannot carry premises: send it without them.`;
    }
  }
  if (c === "not_in_this_version" && reason === "value" && error["value"] !== undefined) {
    const known = NOT_TAKEN_VALUES.get(String(error["param"] ?? ""));
    const value =
      known !== undefined ? codeIn(error["value"], known) : untrusted(String(error["value"]));
    // The parameter as the header gives it: inside the boundary.
    return t`This version of SaveSlot does not take ${untrusted(String(error["param"] ?? ""))}: ${value}.`;
  }
  if (c === "not_found" && reason === "slot") {
    return t`No slot of that name in this connection's range; slot_list lists the slots.`;
  }
  // Not found, by what was not (05 §7 `not_found`): where to find it again. A row or an entity
  // keeps the general next step, record_read.
  if (c === "not_found") {
    switch (reason) {
      case "item":
        return t`It may have been resolved or deleted, or be out of this connection's range; pending_list lists the open items.`;
      case "source":
        return t`It may have been deleted, or be out of this connection's range; find it again with source_find.`;
      case "draft":
        return t`The draft may have been confirmed or replaced: get the slot's current document with slot_definition.`;
      case "read":
        return t`No read of yours has that ID: give as_of as #n, a moment, or a read ID one of your reads returned.`;
      case "channel":
        return t`No such channel on this connection; channel_list lists them.`;
      case "artifact":
        return t`It may have been deleted, or be out of this connection's range; artifact_list lists the Artifacts.`;
      case "revision":
        return t`That revision is not kept; artifact_get gives the revisions there are.`;
    }
  }
  // A deletion's confirmation handle (`dc_`, 05 §7 `handle_expired`): got again from the preview,
  // not from a first page; one confirmed already, with its deletion.
  if (c === "handle_expired" && error["param"] === "confirm") {
    if (reason === "executed" && error["deletion"] !== undefined) {
      return t`This deletion was confirmed already, as ${idOf(error["deletion"])}: pending_show with it shows where it stands. Nothing was done again.`;
    }
    if (reason === "restored") {
      return t`The data was restored since the preview, so its confirmation no longer holds: preview the deletion again with deletion_preview, tell the user the range, and confirm with the new confirm once they agree.`;
    }
    return t`The confirmation has expired (a preview's holds for 10 minutes): preview the deletion again with deletion_preview, tell the user the range, and confirm with the new confirm once they agree.`;
  }
  if (c === "handle_expired" && reason === "deletion_changed") {
    return t`A deletion was confirmed or cancelled since the first page: read again from the first page, without cursor.`;
  }
  if (c === "handle_expired" && reason === "format_changed") {
    return t`The cursor is of an older format than this version of SaveSlot reads: read again from the first page, without cursor.`;
  }
  if (c === "handle_expired" && reason === "scope_changed") {
    return t`This connection's slot range changed since the first page: read again from the first page, without cursor.`;
  }
  if (c === "handle_expired" && reason === "derived_changed") {
    return t`The derived table was refreshed since the first page: read again from the first page, without cursor.`;
  }
  if (c === "handle_expired" && reason === "expired") {
    return t`The cursor has expired: run the query again from the first page, without cursor.`;
  }
  // A deletion's cancel past its grace period (05 §7 `item_closed`): due, or carried out already.
  if (c === "item_closed" && reason === "expired") {
    return error["expires_at"] !== undefined
      ? t`This deletion's grace period ended ${timeOf(error["expires_at"])}: it can no longer be cancelled. Tell the user.`
      : t`This deletion has been carried out: it can no longer be cancelled. Tell the user.`;
  }
  return undefined;
}

/**
 * The next step of a `read_first` (05 §7): by what is to be read and why the fallback found
 * nothing. A task name is the caller's own text: inside the boundary.
 */
function readFirstNext(error: R, takes: Takes): Part[] {
  const target = error["target"];
  if (error["reason"] === "task_mismatch") {
    const taskOf = (x: unknown): Part[] =>
      typeof x === "string" ? t`task ${untrusted(x)}` : t`no task`;
    if (target === "table") {
      return t`It was read under ${taskOf(error["read_task"])}; this call has ${taskOf(error["task"])}. A "my_last_read" counts only a read under the same task: use the same task, or give since an operation number or a moment.`;
    }
    const was = t`It was read under ${taskOf(error["read_task"])}; this call has ${taskOf(error["task"])}.`;
    // A tool that does not take it is not asked to pass it (05 §7: record_undo takes no sv).
    if (!takesNamed(error, target, takes))
      return t`${was} ${readAgain(target)}, or use the same task.`;
    const pass = target === "slot" ? t`sv` : target === "item" ? t`item_ver` : t`ver`;
    return t`${was} A left-out ${pass} is taken only from a read under the same task: pass ${pass}, or use the same task.`;
  }
  if (target === "slot" && !takesNamed(error, target, takes)) {
    return t`Read the slot once first with slot_describe or record_read.`;
  }
  if (target === "slot") {
    return t`Pass sv (the slot's schema version, from slot_describe), or read the slot once with slot_describe or record_read.`;
  }
  if (target === "item") {
    return t`Look at the item first with pending_show, then send it again with the item_ver you read.`;
  }
  if (target === "table") return t`Read the table first with record_read.`;
  return t`Read the row first (record_read), then write with the ver you read.`;
}

/** Whether the tool called takes a parameter: every one, when the tool is not known. */
export type Takes = (param: string) => boolean;

/**
 * Whether the tool refused takes `records`, not `ops` (`record_upsert`): its ops are called
 * "record n" (05 §6 «Writing by source key», §7).
 */
const byRecord = (takes: Takes): boolean => takes("records") && !takes("ops");

/**
 * Whether the tool takes the parameter a `read_first` names: by its first segment, the tool's own
 * parameter (`ops/0/ver` is `record_write`'s `ops`); by the target when the error names none.
 */
const takesNamed = (error: R, target: unknown, takes: Takes): boolean => {
  const param = str(error["param"]);
  const own =
    param !== undefined && param !== ""
      ? (param.split("/")[0] as string)
      : target === "slot"
        ? "sv"
        : target === "item"
          ? "item_ver"
          : "ver";
  return takes(own);
};

/** Reading the target again under this call's task, for a tool that takes no `ver` or `sv`. */
const readAgain = (target: unknown): Part[] =>
  target === "slot"
    ? t`Read the slot once under this task with slot_describe or record_read`
    : target === "item"
      ? t`Look at the item under this task with pending_show`
      : t`Read the row under this task with record_read`;

/** A contract error as text (05 §7): what was refused, and the next step; never no text. */
export function renderError(error: R, now: Date = new Date(), takes: Takes = () => true): string {
  try {
    return render(errorLines(error, now, takes));
  } catch {
    return renderJson([], asPlain({ error }, { error: { code: "internal" } }));
  }
}
