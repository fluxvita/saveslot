// The base rows a cancelled deletion of an earlier release left with a value in the shape of before
// a schema switch (04-contract §17 `log.verify`, `values`; #1790): the switch rebuilt the table
// while the deletion was pending, and the cancellation, of a release that did not convert, put the
// row back as its blocks had it (5 kg read as 5 g).
//
// Only the rows such a deletion touched are looked at. Each is settled from its items in effect,
// every one converted to the current version, and compared with the rows of the business table and
// with the open cells of the version table, both: a later write of another field puts the first
// right and leaves the second. What a cancellation of such a release itself gave an item is in the
// version of the item's own event, as a write judges it, not of the cancellation's (`givenBefore`);
// those items are what a `values.resettled` restates (09-event-format §5.14). Reads only.
//
// A required field made optional settles no row (05-time «Intervals without a value»): what a row
// would show by that definition alone, once it is settled again, is not wrong before.

import {
  type CompiledBaseField,
  type CompiledBaseTable,
  type CompiledSchema,
  canonicalize,
  type FieldId,
  type FieldValue,
  type JsonValue,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import { tablesRebuilt } from "../apply/cut-off.ts";
import {
  askingOtherwise,
  definitionsBefore,
  definitionsSettling,
  gainedOf,
  type Listings,
  listingsBefore,
  type SaidCell,
} from "../apply/loosened.ts";
import { decodeStored } from "../apply/rebuild.ts";
import { constsOf, givenBefore, type RowItem, rowItems } from "../apply/row-items.ts";
import type { Cell, Settled, SettleItem } from "../apply/settle.ts";
import { itemsInShape, rebuildsOf, type SlotVersion, slotVersions } from "../apply/shapes.ts";
import { cellKey, settleRowChanges } from "../apply/write-base.ts";
import { readPendingTargets } from "../pending/pending-targets.ts";
import { CONTRIBUTION } from "../store/erased.ts";
import { physical, selectOf } from "../store/layout.ts";
import type { ReadTx } from "../store/ports.ts";
import { type IntervalSet, interval, meet, minus, unionOf, WHOLE } from "../time/index.ts";

/** A value of the row on a stretch (state tables; elsewhere the row's one), before and after. */
export interface WrongValue {
  readonly field: FieldId;
  readonly from: string | null;
  readonly to: string | null;
  readonly before: FieldValue;
  readonly after: FieldValue;
}

export interface WrongRow {
  readonly slot: string;
  readonly table: string;
  readonly id: string;
  /** Those with a wrong value, now or as of earlier. */
  readonly fields: readonly FieldId[];
  /**
   * What the event lists: `fields`, and those with a contribution in effect whose value converts to
   * another, though the row reads right (1.34 corrected to 1.3, then one decimal: 1.3 both). Once the
   * contribution over it is deleted, a replay from empty meets the row with the 1.34 (09 §5.14).
   */
  readonly settles: readonly FieldId[];
  /**
   * Not put right: a pending deletion touches the row, or an item of it does not convert (then
   * `fields` is that item's, and there are no values).
   */
  readonly blocked?: "pending_deletion" | "not_convertible";
  /** What the business table's row changes from and to; none where only a version cell is wrong. */
  readonly values: readonly WrongValue[];
  /**
   * The items whose value the event has to give, in the current version: those that settle to
   * another value as the log last gave them. Their fields are among `fields`.
   */
  readonly restate: readonly SettleItem[];
}

/** The rows of `slot` that can be wrong, by table: touched by a deletion a switch fell inside. */
async function suspects(
  tx: ReadTx,
  slot: string,
  versions: readonly SlotVersion[],
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  const rebuilt = versions.slice(1).map((v, i) => ({
    at: v.switchedSeq as number,
    tables: tablesRebuilt((versions[i] as SlotVersion).compiled, v.compiled),
  }));
  if (rebuilt.every((x) => x.tables.length === 0)) return out;
  const cancelled = await tx.query<{ seq: unknown; confirmed: unknown }>(
    `SELECT e.seq, d.confirmed_seq AS confirmed FROM log_events e
       JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
       JOIN deletions d ON d.id = t.body::jsonb ->> 'deletion'
     WHERE e.type = 'deletion.cancelled' AND e.slot = $1 AND d.kind <> 'slot' ORDER BY e.seq`,
    [slot],
  );
  for (const c of cancelled.rows) {
    const [from, to] = [Number(c.confirmed), Number(c.seq)];
    const tables = new Set(
      rebuilt.filter((x) => from < x.at && x.at < to).flatMap((x) => x.tables),
    );
    if (tables.size === 0) continue;
    const blocks = await tx.query<{ path: string; body: string }>(
      `SELECT path, body FROM log_content WHERE body IS NOT NULL AND
         ((seq = $1 AND path = 'positions') OR (seq = $2 AND path LIKE 'results/%/target'))`,
      [from, to],
    );
    const add = (table: string, id: string) => {
      if (!tables.has(table)) return;
      out.set(table, (out.get(table) ?? new Set()).add(id));
    };
    const seqs = new Set<number>();
    for (const b of blocks.rows) {
      if (b.path === "positions") {
        for (const p of JSON.parse(b.body) as { seq: number; path: string }[])
          if (CONTRIBUTION.test(p.path)) seqs.add(p.seq);
      } else {
        const t = JSON.parse(b.body) as { table: string; row?: string; entity?: string };
        add(t.table, (t.row ?? t.entity) as string);
      }
    }
    const written = await tx.query<{ target_table: string; target_row: string }>(
      `SELECT DISTINCT target_table, target_row FROM log_events
       WHERE type = 'write.base' AND seq = ANY($1)`,
      [[...seqs]] as never,
    );
    for (const x of written.rows) add(x.target_table, x.target_row);
  }
  return out;
}

const same = (a: FieldValue, b: FieldValue) =>
  canonicalize((a ?? null) as JsonValue) === canonicalize((b ?? null) as JsonValue);

/** Whether `item` settles, as the log last gave it, to something else than `now` holds. */
function differsAsGiven(
  versions: readonly SlotVersion[],
  table: string,
  sv: number,
  item: RowItem,
  now: SettleItem,
): boolean {
  const asGiven = itemsInShape(versions, table, sv, [item]);
  return (
    !asGiven.ok ||
    canonicalize(asGiven.items[0]?.content as unknown as JsonValue) !==
      canonicalize(now.content as unknown as JsonValue)
  );
}

export interface StoredRow {
  readonly from: string | null;
  readonly to: string | null;
  readonly values: ReadonlyMap<FieldId, FieldValue>;
}

/**
 * What each field reads as before and after, where that differs. The two may be cut at other
 * points: two stretches whose values are one once converted settle to one. So the time line is cut
 * at the ends of both, and the pieces of one change that meet are joined again.
 */
export function valuesChanged(
  fields: readonly FieldId[],
  before: readonly StoredRow[],
  after: readonly StoredRow[],
): WrongValue[] {
  const all = [...before, ...after];
  const cuts = [...new Set(all.flatMap((r) => [r.from, r.to]))].filter((x) => x !== null).sort();
  // `null` at either end: open there (and both ends of a row with no business time).
  const points: (string | null)[] = [null, ...cuts, null];
  const on = (rows: readonly StoredRow[], from: string | null, to: string | null) =>
    rows.find(
      (r) =>
        (r.from === null || (from !== null && r.from <= from)) &&
        (r.to === null || (to !== null && to <= r.to)),
    );
  const out: WrongValue[] = [];
  for (const field of fields) {
    let last: WrongValue | undefined;
    for (let i = 0; i + 1 < points.length; i++) {
      const [from, to] = [points[i] ?? null, points[i + 1] ?? null];
      const was = on(before, from, to)?.values.get(field) ?? null;
      const is = on(after, from, to)?.values.get(field) ?? null;
      if (same(was, is)) {
        last = undefined;
      } else if (last !== undefined && same(last.before, was) && same(last.after, is)) {
        last = { ...last, to };
        out[out.length - 1] = last;
      } else {
        last = { field, from, to, before: was, after: is };
        out.push(last);
      }
    }
  }
  return out;
}

/** The row as its tables have it. `cells`: the open ones of the table's fields, by `cellKey`. */
interface Stored {
  readonly rows: StoredRow[];
  readonly open: SaidCell[];
  readonly cells: Map<string, { readonly cell: SaidCell; readonly value: FieldValue }>;
}

async function storedOf(tx: ReadTx, t: CompiledBaseTable, id: string): Promise<Stored> {
  const state = t.time.type === "state";
  const instant = t.time.type === "state" && t.time.granularity === "instant";
  const day = (c: string) =>
    instant ? `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')` : `${c}::text`;
  const bounds = state
    ? `${day("valid_from")} AS valid_from, ${day("valid_to")} AS valid_to`
    : "NULL AS valid_from, NULL AS valid_to";
  const selects = t.fields.flatMap((f) => selectOf(f).map((s, i) => `, ${s} AS "v_${f.id}_${i}"`));
  const value = (f: CompiledBaseField, x: Record<string, unknown>) =>
    decodeStored(
      f,
      selectOf(f).map((_, i) => x[`v_${f.id}_${i}`]),
    );
  const at = (x: Record<string, unknown>) => ({
    from: x["valid_from"] as string | null,
    to: x["valid_to"] as string | null,
  });
  const p = physical(t);
  const business = await tx.query<Record<string, unknown>>(
    `SELECT ${bounds} ${selects.join("")} FROM ${p.business} WHERE ${state ? "entity_id" : "row_id"} = $1`,
    [id],
  );
  const open = await tx.query<Record<string, unknown>>(
    `SELECT field_id, ${bounds}, src_event, src_field, src_k, revoked, no_value ${selects.join("")}
     FROM ${p.versions} WHERE row_id = $1 AND rec_to IS NULL`,
    [id],
  );
  const said: SaidCell[] = [];
  const cells: Stored["cells"] = new Map();
  for (const x of open.rows) {
    const field = x["field_id"] as string;
    const f = t.fields.find((y) => y.id === field);
    const cell: SaidCell = {
      field,
      valid_from: x["valid_from"] as string | null,
      valid_to: x["valid_to"] as string | null,
      src:
        x["src_event"] === null
          ? null
          : {
              event: Number(x["src_event"]) as Seq,
              target: x["src_field"] as never,
              k: Number(x["src_k"]),
            },
      revoked: x["revoked"] === true,
      no_value: x["no_value"] === true,
    };
    said.push(cell);
    if (f !== undefined) cells.set(cellKey(cell), { cell, value: value(f, x) });
  }
  return {
    rows: business.rows.map((x) => ({
      ...at(x),
      values: new Map(t.fields.map((f) => [f.id, value(f, x)])),
    })),
    open: said,
    cells,
  };
}

/** After every event of the log. */
const END = Number.MAX_SAFE_INTEGER as Seq;

/** The listings of table `table` up to the end of the log: read once, for all of its rows. */
export const listingsNow = (tx: ReadTx, table: string): Listings => listingsBefore(tx, table, END);

/**
 * By field, where the row comes to show something by the definition of now alone, once something
 * settles it (../apply/loosened.ts). `listings`: of the table (`listingsNow`).
 */
async function shownLater(
  tx: ReadTx,
  versions: readonly SlotVersion[],
  t: CompiledBaseTable,
  sv: number,
  id: string,
  items: readonly SettleItem[],
  settled: Settled,
  open: readonly SaidCell[],
  listings: Listings,
): Promise<(field: string) => IntervalSet> {
  const { table } = t.physical;
  if (askingOtherwise(definitionsBefore(versions, t.id, table, sv), t).length === 0)
    return () => [];
  const before = await definitionsSettling(tx, versions, t, table, sv, id, END, listings);
  return gainedOf(before, t, items, settled, open);
}

/** Whether the value is only to show later: nothing is there now, and all of it is where the field does. */
const onlyLater = (v: WrongValue, later: (field: string) => IntervalSet): boolean =>
  v.before === null && minus(interval(v.from as never, v.to as never), later(v.field)).length === 0;

/**
 * The open cells against those the row settles to, by what each says (the item giving it, or that it
 * is empty) and where: not cell by cell, as what shows later moves the ends of those beside it.
 */
interface CellsCompared {
  /** The fields with a cell whose value is another, outside what shows later. */
  readonly valued: ReadonlySet<FieldId>;
  /** The fields that say something else somewhere, outside what shows later. */
  readonly said: ReadonlySet<FieldId>;
  /** The fields with a cell opened or closed, also by what shows later alone. */
  readonly moved: ReadonlySet<FieldId>;
}

function cellsCompared(
  stored: Stored["cells"],
  settled: readonly Cell[],
  later: (field: string) => IntervalSet,
): CellsCompared {
  interface Said {
    readonly field: FieldId;
    /** Of a field added after the row was written: no item gives it, and it need have no cell. */
    readonly blank: boolean;
    readonly was: { readonly on: IntervalSet; readonly value: FieldValue }[];
    readonly is: { readonly on: IntervalSet; readonly value: FieldValue }[];
  }
  const all = new Map<string, Said>();
  const of = (key: string, field: string, blank: boolean): Said => {
    const found = all.get(key) ?? { field: field as FieldId, blank, was: [], is: [] };
    all.set(key, found);
    return found;
  };
  const moved = new Set<FieldId>();
  const keys = new Set<string>();
  for (const c of settled) {
    if (c.field === "existence") continue;
    const blank = c.by === null && c.noValue !== true;
    const { valid, ...says } = c;
    of(cellKey(says), c.field, blank).is.push({
      on: valid === undefined ? [WHOLE] : [valid],
      value: c.value,
    });
    keys.add(cellKey(c));
    if (!blank && !stored.has(cellKey(c))) moved.add(c.field);
  }
  for (const [key, { cell, value }] of stored) {
    of(
      cellKey({ ...cell, valid_from: null, valid_to: null }),
      cell.field,
      cell.src === null && !cell.no_value,
    ).was.push({ on: interval(cell.valid_from as never, cell.valid_to as never), value });
    if (!keys.has(key)) moved.add(cell.field as FieldId);
  }
  const valued = new Set<FieldId>();
  const said = new Set<FieldId>();
  for (const { field, blank, was, is } of all.values()) {
    const outside = (x: IntervalSet) => minus(x, later(field)).length > 0;
    if (was.some((a) => is.some((b) => !same(a.value, b.value) && outside(meet(a.on, b.on)))))
      valued.add(field);
    const [before, after] = [was, is].map((xs) => unionOf(...xs.map((x) => x.on))) as [
      IntervalSet,
      IntervalSet,
    ];
    if (outside(minus(before, after)) || (!blank && outside(minus(after, before)))) said.add(field);
  }
  // With nothing to show later, a cell cut otherwise is as the event lists it.
  for (const f of moved) if (later(f).length === 0) said.add(f);
  return { valued, said, moved };
}

/**
 * The fields of a row the business table has with another value than the row settles to now, as a
 * cancellation of an earlier release left them: a deletion that lists the row puts them right, and
 * says so. None on a table no switch rebuilt, nor where an item does not convert. `versions`: the
 * slot's (`slotVersions`), and `listings` the table's (`listingsNow`), each read once by the caller.
 */
export async function misreadFields(
  tx: ReadTx,
  slot: string,
  versions: readonly SlotVersion[],
  t: CompiledBaseTable,
  id: string,
  listings: Listings,
): Promise<ReadonlySet<FieldId>> {
  const now = versions.at(-1);
  if (
    now === undefined ||
    rebuildsOf(versions, t.id).length === 0 ||
    !now.compiled.tables.some((x) => x.id === t.id)
  )
    return new Set();
  const items = await givenBefore(tx, await rowItems(tx, t.id, id, constsOf(tx, slot)));
  const shaped = itemsInShape(versions, t.id, now.sv, items);
  if (items.length === 0 || !shaped.ok) return new Set();
  const { settled } = settleRowChanges(t, id, shaped.items, [], 0, 0 as Seq, "");
  const { rows, open } = await storedOf(tx, t, id);
  const values = valuesChanged(
    t.fields.map((f) => f.id),
    rows,
    settledRows(t, settled),
  );
  if (values.length === 0) return new Set();
  const { items: given } = shaped;
  const later = await shownLater(tx, versions, t, now.sv, id, given, settled, open, listings);
  return new Set(values.filter((v) => !onlyLater(v, later)).map((v) => v.field));
}

/**
 * Whether the row or entity is there as its table has it. Not what its items say by the definition
 * of now: one a deletion took stays gone when a required field is made optional, until a later
 * deletion settles it anew (03-deletion «Definition of the result of a deletion»). Undefined for a
 * table the slot no longer has.
 */
export async function storedThere(
  tx: ReadTx,
  versions: readonly SlotVersion[],
  t: CompiledBaseTable,
  id: string,
): Promise<boolean | undefined> {
  if (versions.at(-1)?.compiled.tables.some((x) => x.id === t.id) !== true) return undefined;
  const state = t.time.type === "state";
  const { rows } = await tx.query(
    `SELECT 1 FROM ${physical(t).business} WHERE ${state ? "entity_id" : "row_id"} = $1 LIMIT 1`,
    [id],
  );
  return rows.length > 0;
}

const settledRows = (
  t: CompiledBaseTable,
  settled: ReturnType<typeof settleRowChanges>["settled"],
): StoredRow[] =>
  settled.rows.map((r) => ({
    from: r.valid?.from ?? null,
    to: r.valid?.to ?? null,
    values: new Map(t.fields.map((f) => [f.id, r.values[f.id] ?? null])),
  }));

/** The wrong rows of `slot`, by table, then row. */
export async function wrongRows(tx: ReadTx, slot: string): Promise<WrongRow[]> {
  const versions = await slotVersions(tx, slot);
  const now = versions.at(-1);
  if (now === undefined) return [];
  const found = await suspects(tx, slot, versions);
  if (found.size === 0) return [];
  const pending = await readPendingTargets(tx);
  const out: WrongRow[] = [];
  for (const [table, ids] of [...found].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const t = (now.compiled as CompiledSchema).tables.find((x) => x.id === table);
    if (t?.kind !== "base") continue;
    const listings = listingsNow(tx, table);
    for (const id of [...ids].sort()) {
      const read = await rowItems(tx, table, id, constsOf(tx, slot));
      if (read.length === 0) continue;
      const items = await givenBefore(tx, read);
      const held = pending.on(table, id) !== undefined;
      const shaped = itemsInShape(versions, table, now.sv, items);
      if (!shaped.ok) {
        const f = shaped.item.target;
        out.push({
          slot,
          table,
          id,
          fields: f === "existence" ? [] : [f],
          settles: [],
          blocked: held ? "pending_deletion" : "not_convertible",
          values: [],
          restate: [],
        });
        continue;
      }
      const { settled } = settleRowChanges(t, id, shaped.items, [], 0, 0 as Seq, "");
      const stored = await storedOf(tx, t, id);
      const wrong = new Set<FieldId>();
      const values = valuesChanged(
        t.fields.map((f) => f.id),
        stored.rows,
        settledRows(t, settled),
      );
      const { items: given } = shaped;
      const later = await shownLater(
        tx,
        versions,
        t,
        now.sv,
        id,
        given,
        settled,
        stored.open,
        listings,
      );
      for (const v of values) if (!onlyLater(v, later)) wrong.add(v.field);
      const cells = cellsCompared(stored.cells, settled.cells, later);
      for (const f of cells.valued) wrong.add(f);
      if (wrong.size === 0) continue;
      const restate = shaped.items.filter(
        (x, i) =>
          x.content.kind === "value" &&
          (read[i] as RowItem).shapeSeq !== (items[i] as RowItem).shapeSeq &&
          differsAsGiven(versions, table, now.sv, read[i] as RowItem, x),
      );
      for (const x of restate) wrong.add(x.target as FieldId);
      // The row settles with every field's cells, and `apply` stops where one not listed changes: a
      // cell opened or closed is listed with those whose value is wrong (09 §5.14).
      // One that is so by the definition of now alone is listed, and is not wrong.
      for (const f of cells.said) wrong.add(f);
      const settles = new Set([...wrong, ...cells.moved]);
      shaped.items.forEach((x, i) => {
        const given = (items[i] as RowItem).content as unknown as JsonValue;
        if (canonicalize(given) !== canonicalize(x.content as unknown as JsonValue))
          settles.add(x.target as FieldId);
      });
      out.push({
        slot,
        table,
        id,
        fields: t.fields.flatMap((f) => (wrong.has(f.id) ? [f.id] : [])),
        settles: held ? [] : t.fields.flatMap((f) => (settles.has(f.id) ? [f.id] : [])),
        ...(held ? { blocked: "pending_deletion" as const, values: [] } : { values }),
        restate: held ? [] : restate,
      });
    }
  }
  return out;
}
