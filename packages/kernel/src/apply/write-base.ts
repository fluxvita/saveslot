// apply of `write.base` (docs/zh-CN/spec/09-event-format.md §5.7, the `apply` table; §5.12):
// the source table, the "reverted" registrations, the first creation, then the row or entity
// settled from all its items: the business table's current version, the version table's cells,
// the row count.
//
// The plan is pure. The recording side reads what it needs (`WriteBaseInput`): the table's
// compiled definition, the row's items already in the source table with their content (read from
// their blocks, not from the version table: an item covered within its own operation never had a
// cell, a later revert can expose it, and a deletion clears blocks), the row's open version cells
// and its row count.
//
// Only the items a write puts into effect (applied, corroborated) enter the source table and the
// settling; candidates and awaiting items change neither the business nor the version table. A
// revert registers only when its write takes effect (not while awaiting confirmation).

import {
  type BizPoint,
  type CompiledBaseTable,
  canonicalize,
  type FieldId,
  type FieldValue,
  type JsonValue,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import type { SqlValue } from "../store/ports.ts";
import { givenEnds } from "../time/given-ends.ts";
import {
  bounds,
  type Interval,
  type IntervalSet,
  interval,
  type ValidParam,
  WHOLE,
} from "../time/index.ts";
import { keyedTable } from "./key-fields.ts";
import { ApplyError, type Change } from "./model.ts";
import {
  type Cell,
  type ItemKey,
  type Registration,
  registrations,
  type SettleContent,
  type Settled,
  type SettleItem,
  type SettleTable,
  settle,
} from "./settle.ts";

type Obj = Readonly<Record<string, JsonValue>>;

/** An open cell of the row's version table (`rec_to` empty), as stored. */
export interface OpenCell {
  readonly field: string;
  readonly valid_from: string | null;
  readonly valid_to: string | null;
  readonly src: ItemKey | null;
  readonly revoked: boolean;
  /** The cell says the entity has no value there (a state table's field cell). */
  readonly no_value: boolean;
  readonly rec_from: Seq;
}

/** What the plan of a `write.base` reads, read by the caller. */
export interface WriteBaseInput {
  readonly table: CompiledBaseTable;
  /** The row's items in the source table, with their content, in log order. */
  readonly items: readonly SettleItem[];
  readonly openCells: readonly OpenCell[];
  /** The row's logical rows counted now (not revoked; a state table's segments). */
  readonly count: number;
  /** The slot's current schema version, the one `table` is of. */
  readonly sv: number;
  /** The slot's versions in effect so far: the current one and the retired ones. */
  readonly knownSv: ReadonlySet<number>;
  /** The table the row or entity was created in (`row_origins`), if it was. */
  readonly rowTable: string | null;
  /**
   * A caller's write or revoke on a state table: its interval as written (the head's
   * `ops/<i>/valid`, absent when not given) and "now" (the head's `ctx`, `today` or `now` by the
   * table's granularity), for its corroborations' ends. Absent for any other write: a decision's,
   * a revert's write-backs have no explicit ends.
   */
  readonly written?: { readonly valid: ValidParam | undefined; readonly now: BizPoint };
  /**
   * The row the key this op gives came from (the head's `ops/<i>/target.key_from`, 09 §5.7), when
   * the op gave a row its key by transfer.
   */
  readonly keyFrom?: string;
  /**
   * The row's ID was allocated by the write that appends this event, and this is the row's first
   * event: its items, cells, count and origin were not read, none being there (`FreshRows`).
   */
  readonly fresh?: true;
}

/** What settle needs of a compiled base table. */
export function settleTable(t: CompiledBaseTable): SettleTable {
  return {
    kind: t.time.type === "state" ? "state" : t.time.type === "event" ? "event" : "timeless",
    fields: t.fields.map((f) => f.id),
    // A field given a constant `backfill` (added required, optional made required) is not a
    // required one for existence (03-deletion «Existence of a row or entity»).
    required: t.fields
      .filter((f) => f.required === true && !(f.backfill !== undefined && "const" in f.backfill))
      .map((f) => f.id),
  };
}

const spanOf = (v: JsonValue): IntervalSet => {
  const s = v as Obj;
  const x = (s["valid"] ?? s["seen_valid"]) as Obj | undefined;
  if (x === undefined) return [WHOLE];
  // A missing end is open, the start too (09 §5.7: a write-back taking back a whole revoke).
  return interval((x["from"] as never) ?? null, (x["to"] as never) ?? null);
};

/** Stops apply: the event does not fit the state it is applied to. */
const inconsistent = (seq: Seq, message: string) => new ApplyError("inconsistent", seq, message);

/**
 * The items this event puts into effect, from its blocks. Checks what is cheap to check here
 * (each stops apply as inconsistent): a field the table does not have; on a state table, an item
 * without its interval block; on an event or timeless table, an interval block or an interval
 * revoke. An item is removed, and absent here (09 §3.2), when its value block is cleared, or on a
 * state table its interval block (`removed`: the paths of the event's blocks a tombstone cleared):
 * in a replay from empty storage a tombstone later in the log has cleared it; it is an item again
 * only where a later deletion confirmation or cancellation restates it.
 */
export function itemsOf(
  seq: Seq,
  present: Obj,
  shape: SettleTable,
  removed: ReadonlySet<string> = new Set(),
): SettleItem[] {
  const isState = shape.kind === "state";
  const items: SettleItem[] = [];
  const fields = new Set<string>(shape.fields);
  for (const path of Object.keys(present).sort()) {
    const sp = /^span\/(f\d+|existence)\/(\d+)$/.exec(path);
    if (sp !== null && !isState) throw inconsistent(seq, `${path} on a table without time`);
    const f = /^fields\/(f\d+)\/(\d+)$/.exec(path);
    const e = /^existence\/(\d+)$/.exec(path);
    if (f === null && e === null) continue;
    if (f !== null && !fields.has(f[1] as string)) {
      throw inconsistent(seq, `${path}: the table has no field ${f[1]}`);
    }
    const b = present[path] as Obj;
    if (e !== null && b["scope"] === "interval" && !isState) {
      throw inconsistent(seq, `${path}: an interval revoke on a table without time`);
    }
    const status = b["status"] as string;
    if (status !== "applied" && status !== "corroborated") continue;
    const span = (target: string, k: string): IntervalSet | null => {
      if (!isState) return [WHOLE];
      const v = present[`span/${target}/${k}`];
      if (v === undefined && removed.has(`span/${target}/${k}`)) return null;
      if (v === undefined) throw inconsistent(seq, `${path} has no span/${target}/${k}`);
      return spanOf(v);
    };
    if (f !== null) {
      const valid = span(f[1] as string, f[2] as string);
      if (valid === null) continue;
      const content: SettleContent =
        "value" in b
          ? { kind: "value", value: b["value"] as FieldValue }
          : "no_value" in b
            ? { kind: "no_value" }
            : { kind: "uncovered" };
      items.push({
        event: seq,
        target: f[1] as FieldId,
        k: Number(f[2]),
        status,
        valid,
        content,
        reverted: [],
      });
    } else if (e !== null) {
      const valid = b["scope"] === "interval" ? span("existence", e[1] as string) : [WHOLE];
      if (valid === null) continue;
      items.push({
        event: seq,
        target: "existence",
        k: Number(e[1]),
        status: "applied",
        valid,
        content: b["restored"] === true ? { kind: "restore" } : { kind: "revoke" },
        reverted: [],
      });
    }
  }
  return items;
}

/**
 * A corroboration's explicit endpoints (05-time «Corroboration endpoint»): the start of its operation's interval,
 * given or "now", and its end only when given, those of them that bound the item's interval; a
 * default end never. A function of the item's interval, the interval as written and "now" alone,
 * so that a deletion restating the item can work it out again from the restated item.
 */
export function corroborationEnds(
  valid: IntervalSet,
  written: ValidParam | undefined,
  now: BizPoint,
): BizPoint[] {
  return givenEnds(written, now).filter((p) => bounds(valid, p));
}

/**
 * The `corroboration_ends` of a source table row (02-architecture §8 `base_sources`): written once
 * for a corroboration on a state table (an empty list where its write gave no explicit end), and
 * left as it is by later events (whether an end still counts is judged when an interval is
 * resolved). Null for any other item.
 */
export function corroborationEndsOf(
  x: SettleItem,
  isState: boolean,
  written: WriteBaseInput["written"],
): string | null {
  if (!isState || x.status !== "corroborated") return null;
  const ends = written === undefined ? [] : corroborationEnds(x.valid, written.valid, written.now);
  return canonicalize(ends as JsonValue);
}

const sameKey = (a: ItemKey, b: ItemKey) =>
  a.event === b.event && a.target === b.target && a.k === b.k;

const ends = (v: IntervalSet): { from: string | null; to: string | null } => {
  const x = v[0] ?? WHOLE;
  return { from: x.from, to: x.to };
};

export const regsJson = (rs: readonly Registration[]) =>
  canonicalize(
    rs.map((r) => ({
      op: r.op,
      valid: r.valid.map((x) => ({ from: x.from, to: x.to })),
    })) as JsonValue,
  );

/**
 * The source table rows of an item: one per source; one without a source otherwise. `over`, for
 * an item a deletion restates: the value sources it now has (instead of the event's
 * `sources/<t>/<k>`), its "reverted" registrations, and the block that gives it last.
 */
export function sourceRows(
  seq: Seq,
  rowId: string,
  x: SettleItem,
  present: Obj,
  corroborationEnds: string | null,
  over: {
    readonly sources?: readonly Obj[];
    readonly reverted?: string;
    readonly given?: { readonly seq: Seq; readonly path: string };
  } = {},
): SqlValue[][] {
  const status = x.status;
  const { from, to } = ends(x.valid);
  const common = (
    n: number,
    kind: string,
    src: SqlValue,
    carried: SqlValue[],
    sv: SqlValue,
  ): SqlValue[] => [
    seq,
    rowId,
    x.target,
    x.k,
    n,
    kind,
    src,
    ...carried,
    sv,
    status,
    from,
    to,
    status === "corroborated",
    corroborationEnds,
    over.reverted ?? "[]",
    over.given?.seq ?? null,
    over.given?.path ?? null,
  ];
  const sources = (
    x.target === "existence" ? undefined : (over.sources ?? present[`sources/${x.target}/${x.k}`])
  ) as readonly Obj[] | undefined;
  const ops = (present["op_sources"] as Seq[] | undefined) ?? [];
  const intervals = (present["valid_sources"] as Seq[] | undefined) ?? [];
  // The value sources first (or, for an item with no value, the operation's sources standing for
  // them, as before: the row with n = 0 is the item's first), then the operation's sources beside
  // value sources, then the interval's sources (`valid_sources`, 09 §5.7): a deletion's replay
  // finds every kind of source here (02-architecture §8 `base_sources`).
  const first: SqlValue[][] =
    sources === undefined
      ? ops.length === 0
        ? [common(0, "operation", null, [null, null, null], null)]
        : ops.map((s, n) => common(n, "operation", s, [null, null, null], null))
      : sources.map((s, n) => {
          if (s["kind"] === "schema_const")
            return common(n, "schema_const", null, [null, null, null], s["sv"] as number);
          const c = s["carried"] as Obj | undefined;
          if (c !== undefined)
            return common(
              n,
              "value",
              null,
              [c["event"] as Seq, c["field"] as string, c["k"] as number],
              null,
            );
          return common(n, "value", s["source"] as Seq, [null, null, null], null);
        });
  const more: [string, Seq][] = [
    ...(sources === undefined ? [] : ops.map((s): [string, Seq] => ["operation", s])),
    ...intervals.map((s): [string, Seq] => ["interval", s]),
  ];
  return [
    ...first,
    ...more.map(([kind, s], i) => common(first.length + i, kind, s, [null, null, null], null)),
  ];
}

export const BASE_SOURCE_COLUMNS = [
  "event_seq",
  "row_id",
  "field_id",
  "k",
  "n",
  "source_kind",
  "source_seq",
  "carried_event",
  "carried_field",
  "carried_k",
  "schema_const_sv",
  "status",
  "valid_from",
  "valid_to",
  "corroborated",
  "corroboration_ends",
  "reverted",
  "given_seq",
  "given_path",
];

/** A field value as the columns of its field take it (02-architecture §8 «business table»). */
export function columnValues(t: CompiledBaseTable, f: FieldId, v: FieldValue): SqlValue[] {
  const def = t.fields.find((x) => x.id === f);
  const zoned = def?.type === "zoned_datetime";
  if (v === null) return zoned ? [null, null] : [null];
  if (typeof v === "object" && "instant" in v) return [v.instant, v.zone];
  if (typeof v === "object" && "value" in v) return [v.value];
  return [v as string | boolean];
}

function fieldColumns(t: CompiledBaseTable): string[] {
  return t.fields.flatMap((f) =>
    f.type === "zoned_datetime" ? [`f_${f.id}`, `f_${f.id}__zone`] : [`f_${f.id}`],
  );
}

/**
 * A row or entity settled from all its items in effect (./settle.ts), as changes: the business
 * table's rows, the version cells (an open cell no longer current closed at `op`, or dropped when
 * `op` opened it; a current cell not open yet opened at `op` with `intent`), and the row count.
 * Shared by `write.base` and the deletion events (which settle the row from the source table as
 * the deletion leaves it, then hold it to their results).
 */
export function settleRowChanges(
  t: CompiledBaseTable,
  rowId: string,
  items: readonly SettleItem[],
  openCells: readonly OpenCell[],
  count: number,
  op: Seq,
  intent: string,
  /**
   * Items whose content changed since their cells opened (a deletion restating a carried item's
   * value, or making it a `no_value` write-back): their open cells close and open anew, the cell's
   * identity being what it covers and who gives it, not the value.
   */
  renewed: ReadonlySet<string> = new Set(),
): { settled: Settled; changes: Change[] } {
  // Items on fields the table no longer has (a schema switch dropped them): they still decide
  // whether the row or entity exists, on every path that settles it (`SettleTable.gone`).
  const own = new Set<string>(t.fields.map((f) => f.id));
  const gone = [
    ...new Set(
      items.flatMap((x) => (x.target === "existence" || own.has(x.target) ? [] : [x.target])),
    ),
  ];
  const shape: SettleTable = { ...settleTable(t), gone };
  const isState = shape.kind === "state";
  const changes: Change[] = [];
  const settled = settle(shape, items);
  const physical = t.physical.table;
  const key = isState ? "entity_id" : "row_id";
  const cols = fieldColumns(t);
  changes.push({
    kind: "rows_replace",
    table: physical,
    key,
    id: rowId,
    columns: isState
      ? ["entity_id", "valid_from", "valid_to", ...cols]
      : ["row_id", "revoked", ...cols],
    rows: settled.rows.map((r) => [
      rowId,
      ...(isState ? [r.valid?.from ?? null, r.valid?.to ?? null] : [r.revoked]),
      ...shape.fields.flatMap((f) => columnValues(t, f, r.values[f] ?? null)),
    ]),
  });

  // Version cells (02-architecture §8 «version table»): an open cell no longer current is closed at this
  // operation, or dropped when this operation opened it (a later op of one operation overwrites);
  // a current cell not open yet is opened at this operation.
  const now = new Map(settled.cells.map((c) => [cellKey(c), c]));
  const open = new Map(openCells.map((c) => [cellKey(c), c]));
  const renew = (src: ItemKey | null) =>
    src !== null && renewed.has(`${src.event}/${src.target}/${src.k}`);
  const close = [...open].filter(([k, c]) => !now.has(k) || renew(c.src)).map(([, c]) => c);
  const added = [...now].filter(([k, c]) => !open.has(k) || renew(c.by)).map(([, c]) => c);
  changes.push({
    kind: "cells",
    table: `${physical}__ver`,
    row_id: rowId,
    state: isState,
    op,
    close: close.map((c) => ({ field: c.field, valid_from: c.valid_from, rec_from: c.rec_from })),
    columns: [
      "row_id",
      "field_id",
      ...(isState ? ["valid_from", "valid_to"] : []),
      "rec_from",
      "intent",
      "src_event",
      "src_field",
      "src_k",
      "revoked",
      "no_value",
      ...cols,
    ],
    rows: added.map((c: Cell) => [
      rowId,
      c.field,
      ...(isState ? [c.valid?.from ?? null, c.valid?.to ?? null] : []),
      op,
      intent,
      c.by?.event ?? null,
      c.by?.target ?? null,
      c.by?.k ?? null,
      c.revoked === true ? true : null,
      c.noValue === true ? true : null,
      ...shape.fields.flatMap((f) =>
        f === c.field ? columnValues(t, f, c.value) : columnValues(t, f, null),
      ),
    ]),
  });

  if (t.time.type === "none") changes.push({ kind: "last_ver", table: physical, row_id: rowId });
  // An entity's latest write, as `existing_keys` orders by it: set again by its definition, not
  // raised, for the same reason as `last_ver`.
  if (keyedTable(t))
    changes.push({ kind: "entity_key_last", table_id: t.id, table: physical, entity: rowId });

  const counted = isState ? settled.rows.length : settled.rows.filter((r) => !r.revoked).length;
  if (counted !== count)
    changes.push({ kind: "counts_add", table_id: t.id, delta: counted - count });

  return { settled, changes };
}

/** Deletion replay can turn a restore into a revoke or back without changing the source item. */
export function cellKey(cell: Cell | Omit<OpenCell, "rec_from">): string {
  const stored = "src" in cell;
  const src = stored ? cell.src : cell.by;
  return JSON.stringify([
    cell.field,
    stored ? cell.valid_from : (cell.valid?.from ?? null),
    stored ? cell.valid_to : (cell.valid?.to ?? null),
    src === null ? null : [src.event, src.target, src.k],
    stored ? cell.no_value : cell.noValue === true,
    cell.revoked === true,
  ]);
}

export function planWriteBase(
  seq: Seq,
  op: Seq,
  present: Obj,
  input: WriteBaseInput,
  removed: ReadonlySet<string> = new Set(),
): Change[] {
  const target = present["target"] as Obj;
  const t = input.table;
  const shape = settleTable(t);
  const isState = shape.kind === "state";
  // The target must be this table's row or entity (cheap checks; each stops apply).
  // `sv` is the version the request's fields were read in (09 §5.7): the current one, or an earlier
  // one whose writes are still taken (04-contract §2), checked when the write was made. So, as the
  // write path takes it, a version of the slot in effect by now: never a later one, nor a number
  // a draft took and never switched to.
  const sv = target["sv"];
  if (typeof sv !== "number" || sv > input.sv) {
    throw inconsistent(seq, `target.sv ${String(sv)} is after the current version ${input.sv}`);
  }
  if (!input.knownSv.has(sv)) {
    throw inconsistent(seq, `target.sv ${sv} is no version the slot has been in`);
  }
  if (
    isState ? "row" in target || !("entity" in target) : "entity" in target || !("row" in target)
  ) {
    throw inconsistent(seq, `a ${shape.kind} table's target is ${isState ? "an entity" : "a row"}`);
  }
  const rowId = (target["row"] ?? target["entity"]) as string;
  if (input.rowTable !== null && input.rowTable !== t.id) {
    throw inconsistent(seq, `${rowId} is a row of ${input.rowTable}, not of ${t.id}`);
  }
  const mine = itemsOf(seq, present, shape, removed);
  const changes: Change[] = [];

  // The registrations of a revert in effect (09 §5.7 `revert`): only read from its blocks.
  let items = [...input.items];
  const revert = present["revert"] as Obj | undefined;
  // Only a revert in effect registers: one awaiting confirmation has its write-backs awaiting,
  // none of them in effect, so the union of the write-backs is empty and nothing is registered.
  if (revert !== undefined) {
    const entries = revert["items"] as {
      event: Seq;
      field?: string;
      existence?: true;
      later?: true;
    }[];
    const regs = registrations(
      items,
      entries.map((e) => ({
        event: e.event,
        target: e.field ?? "existence",
        ...(e.later ? { later: true as const } : {}),
      })),
      mine,
    );
    items = items.map((x) => {
      const r = regs.find((y) => sameKey(y.item, x));
      return r === undefined ? x : { ...x, reverted: [...x.reverted, { op, valid: r.valid }] };
    });
    for (const r of regs) {
      const x = items.find((y) => sameKey(y, r.item)) as SettleItem;
      changes.push({
        kind: "base_sources_reverted",
        row_id: rowId,
        event: x.event,
        field: x.target,
        k: x.k,
        reverted: regsJson(x.reverted),
      });
    }
  }

  // The source table: this event's items in effect.
  if (mine.length > 0) {
    changes.push({
      kind: "rows_insert",
      table: "base_sources",
      columns: BASE_SOURCE_COLUMNS,
      rows: mine.flatMap((x) =>
        sourceRows(seq, rowId, x, present, corroborationEndsOf(x, isState, input.written)),
      ),
    });
  }
  // The first creation (09 §5.7 `target.created`): the latest one given wins.
  if (target["created"] === true) {
    changes.push({
      kind: "row_origin",
      row_id: rowId,
      table_id: t.id,
      seq,
      ...(input.fresh === true ? { fresh: true as const } : {}),
    });
    // Its key from this write's key field blocks (02-architecture §8 «Storage format v1»).
    if (keyedTable(t)) changes.push({ kind: "entity_key", table: t, entity: rowId });
  }

  // The row settled from all its items.
  const intent = target["intent"] as string;
  const { settled, changes: settledChanges } = settleRowChanges(
    t,
    rowId,
    [...items, ...mine],
    input.openCells,
    input.count,
    op,
    intent,
  );
  // A row this write allocated, at its first event: no business row of it to delete first.
  changes.push(
    ...(input.fresh === true
      ? settledChanges.map((c) => (c.kind === "rows_replace" ? { ...c, fresh: true as const } : c))
      : settledChanges),
  );

  // The key index (§5.7 the `apply` table: a key field's item in effect gives the row its entry,
  // by the new values; a revoke leaves it). A key is given whole and once, never `null`: a key
  // field's item in effect with a key field still without a value is not a log the write path
  // makes. A candidate or awaiting key field item is not in `mine`, and changes nothing here.
  // An entry is only ever added: freezing it on `deletion.confirmed`, unfreezing it on
  // `deletion.cancelled` and recomputing its holder on `deletion.executed` (09 §5.9) belong to the
  // request that applies those events, which must do the recomputing with it.
  // Only an `applied` item: a key field is never corroborated (04-write-and-read «Three-way comparison», key
  // fields), and one that were would find the entry its applied item gave, the same row.
  const keyFields = t.time.type !== "state" ? t.external_key : undefined;
  if (
    keyFields !== undefined &&
    mine.some((x) => x.status === "applied" && (keyFields as readonly string[]).includes(x.target))
  ) {
    const values = settled.rows[0]?.values ?? {};
    const key = keyFields.map((f) => values[f]);
    if (key.some((v) => v === undefined || v === null))
      throw inconsistent(seq, `${rowId} has a key field's item in effect, not its whole key`);
    // A transfer (09 §5.7 `key_from`) when the key field's item of this op is in effect here: the
    // entry moves from the revoked row. Its item removed (a tombstone, replayed from empty), there
    // is no item in `mine` and no transfer (04-write-and-read «How the holder is decided»).
    const key_values = canonicalize(key as JsonValue[]);
    changes.push(
      input.keyFrom !== undefined
        ? {
            kind: "external_key_transfer",
            table_id: t.id,
            key_values,
            holder_row: rowId,
            yielded_row: input.keyFrom,
          }
        : { kind: "external_key_add", table_id: t.id, key_values, holder_row: rowId },
    );
  }
  return changes;
}

/** The interval columns of a stored item, read back. */
export const storedValid = (from: string | null, to: string | null): IntervalSet =>
  from === null && to === null ? [WHOLE] : [{ from, to } as Interval];
