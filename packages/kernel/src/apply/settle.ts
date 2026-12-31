// What a row or entity is, from every item registered on it (docs/zh-CN/spec/09-event-format.md
// §5.7 `write.base` apply; 03-data-model/03-deletion.md «Replay rules»; 05-time «Intervals without a value»).
//
// `settle` takes the row's items in effect (applied or corroborated, with their content, current
// interval and "reverted" registrations) and gives the business table rows and the version table
// cells of its current state. It is computed from all the items each time, not by changing the
// previous state step by step: what an `uncovered` write-back exposes, what a registration
// uncovers, several ops of one operation, all follow from the one rule below. Deletion replay
// needs the same "a row from all its items" function.
//
// The rule (the value of a field on a piece of the timeline): the last applied item covering the
// piece among the field's value and no-value items (and on a state table the revokes), not
// registered as reverted on the piece. A state table's entity has a value where every required
// field has one (any field when none is required). An event or timeless table's row is revoked
// when its last existence item in effect is a revoke, and otherwise exists when every required
// field has a value item in effect and some field a non-empty one.
//
// This is the third implementation of "which item is in effect at a point" (judge's row state and
// the reference evaluator are the others); `apply` does not depend on `judge`, so the repetition
// is deliberate, and property tests hold the three together.

import type { BizPoint, FieldId, FieldValue, Seq } from "@fluxvita/saveslot-contract-core";
import {
  canonical,
  cut,
  cutPoints,
  type Interval,
  type IntervalSet,
  meet,
  minus,
  WHOLE,
  within,
} from "../time/index.ts";

export type SettleContent =
  | { readonly kind: "value"; readonly value: FieldValue }
  | { readonly kind: "no_value" }
  | { readonly kind: "uncovered" }
  | { readonly kind: "revoke" }
  | { readonly kind: "restore" };

/** "Reverted by operation `op` on `valid`" (09 §5.7 `revert`). */
export interface Registration {
  readonly op: Seq;
  readonly valid: IntervalSet;
}

/** An item in effect on the row, as the source table and its block give it. */
export interface SettleItem {
  /** The `write.base` event; items are ordered by it (the log order: operation, then op). */
  readonly event: Seq;
  readonly target: FieldId | "existence";
  readonly k: number;
  readonly status: "applied" | "corroborated";
  /** The current interval; `WHOLE` on event and timeless tables, and for a whole revoke. */
  readonly valid: IntervalSet;
  readonly content: SettleContent;
  readonly reverted: readonly Registration[];
  /**
   * A schema switch's constant `backfill`: on an event or timeless table it does not by itself make
   * a row exist (03-deletion «Existence of a row or entity»: some field with a value that is not a constant's).
   */
  readonly constant?: true;
  /** A write-back: its value is a schema switch's constant, or that of the item it carries. */
  readonly from?: "schema_const" | ItemKey;
}

export interface ItemKey {
  readonly event: Seq;
  readonly target: FieldId | "existence";
  readonly k: number;
}

/** `SettleItem.from` by an item's `sources/<field>/<k>` (09 §5.7). */
export function valueFrom(
  sources: readonly Readonly<Record<string, unknown>>[] | undefined,
): Pick<SettleItem, "from"> {
  const s = sources?.[0];
  if (s?.["kind"] === "schema_const") return { from: "schema_const" };
  const c = s?.["carried"] as { event: Seq; field: FieldId; k: number } | undefined;
  return c === undefined ? {} : { from: { event: c.event, target: c.field, k: c.k } };
}

/** Whether the value of `x`, one of `items`, is a schema switch's constant, written back or not. */
function isConstant(items: readonly SettleItem[], x: SettleItem): boolean {
  let y: SettleItem | undefined = x;
  while (y !== undefined) {
    if (y.constant === true || y.from === "schema_const") return true;
    const c: ItemKey | undefined = y.from;
    const before: Seq = y.event;
    // What it carries was written before it.
    if (c === undefined || c.event >= before) return false;
    y = items.find((z) => z.event === c.event && z.target === c.target && z.k === c.k);
  }
  return false;
}

/** What `settle` needs of the table's definition. */
export interface SettleTable {
  readonly kind: "state" | "event" | "timeless";
  readonly fields: readonly FieldId[];
  readonly required: readonly FieldId[];
  /**
   * Fields a schema switch dropped: their items still count where the rule asks whether some field
   * has a value (a switch does not recompute existence: 09 §5.5, 07 «How deterministic conversions are replayed»), and give
   * no value and no cell.
   */
  readonly gone?: readonly FieldId[];
}

/** A row of the business table: a segment of a state table's entity, or the row. */
export interface BusinessRow {
  /** State tables only. */
  readonly valid?: Interval;
  readonly revoked: boolean;
  readonly values: Readonly<Record<FieldId, FieldValue>>;
}

/** A cell of the version table, as of now: a field (or existence) on a business interval. */
export interface Cell {
  readonly field: FieldId | "existence";
  /** State tables only. */
  readonly valid?: Interval;
  readonly value: FieldValue;
  /** Existence cells: the row is revoked. */
  readonly revoked?: true;
  /**
   * State tables' field cells where the entity has no value: the no-value item that left the field
   * so. A field empty where the entity has a value (cleared, or never written) is not one.
   */
  readonly noValue?: true;
  /** The item giving it; none for an empty field the entity has no item on. */
  readonly by: ItemKey | null;
}

export interface Settled {
  readonly rows: readonly BusinessRow[];
  readonly cells: readonly Cell[];
}

const keyOf = (x: SettleItem): ItemKey => ({ event: x.event, target: x.target, k: x.k });
const registeredOn = (x: SettleItem, piece: Interval) =>
  x.reverted.some((r) => within(piece, r.valid));
const valueKey = (v: FieldValue) => JSON.stringify(v);

/**
 * Whether a field may take its state from the item: a value or a no-value item, or on a state
 * table a revoke (on event and timeless tables a revoke changes only existence, 04-write-and-read:
 * the values stay on the row). It takes it from the latest that lies there, not registered as
 * reverted there.
 */
function givesState(x: SettleItem, f: FieldId, isState: boolean): boolean {
  return (
    x.status === "applied" &&
    ((x.target === f && (x.content.kind === "value" || x.content.kind === "no_value")) ||
      (isState && x.content.kind === "revoke"))
  );
}

/** The item a field of an event or timeless table's row takes its state from. */
function fieldItem(items: readonly SettleItem[], f: FieldId): SettleItem | undefined {
  let best: SettleItem | undefined;
  for (const x of items) {
    if (!givesState(x, f, false) || !within(WHOLE, x.valid) || registeredOn(x, WHOLE)) continue;
    if (best === undefined || x.event > best.event) best = x;
  }
  return best;
}

export function settle(table: SettleTable, items: readonly SettleItem[]): Settled {
  return table.kind === "state" ? settleState(table, items) : settleRow(table, items);
}

/**
 * The pieces a state table's items cut the timeline into, and what holds on each, by its index.
 * Every interval of an item or a registration starts and ends where a piece does, so it covers a
 * run of pieces: what is asked of each piece is found run by run, not item by item for each piece.
 */
class Pieces {
  readonly all: readonly Interval[];
  private readonly items: readonly SettleItem[];
  /** By a cut point: the index of the piece that starts at it. */
  private readonly startAt: ReadonlyMap<BizPoint, number>;
  /** The latest event first, the items of one in the order given. */
  private readonly latestFirst: readonly SettleItem[];

  constructor(items: readonly SettleItem[]) {
    this.items = items;
    const points = cutPoints(items.flatMap((x) => [x.valid, ...x.reverted.map((r) => r.valid)]));
    this.all = cut(points);
    this.startAt = new Map(points.map((p, i) => [p, i + 1]));
    this.latestFirst = [...items].sort((a, b) => b.event - a.event);
  }

  /** The runs of pieces `v` covers: the first of each, and the one after its last. */
  private runs(v: IntervalSet): [number, number][] {
    return v.map((x) => [
      x.from === null ? 0 : (this.startAt.get(x.from) as number),
      x.to === null ? this.all.length : (this.startAt.get(x.to) as number),
    ]);
  }

  /** The item the field takes its state from on each piece (`givesState`). */
  governing(f: FieldId): readonly (SettleItem | undefined)[] {
    const out: (SettleItem | undefined)[] = this.all.map(() => undefined);
    // By piece: itself where no item is found for it yet, else one after it to look on from.
    const next = Array.from({ length: this.all.length + 1 }, (_, i) => i);
    const free = (i: number): number => {
      let at = i;
      while (next[at] !== at) {
        next[at] = next[next[at] as number] as number;
        at = next[at] as number;
      }
      return at;
    };
    for (const x of this.latestFirst) {
      if (!givesState(x, f, true)) continue;
      const on =
        x.reverted.length === 0
          ? x.valid
          : minus(x.valid, canonical(x.reverted.flatMap((r) => r.valid)));
      for (const [from, to] of this.runs(on)) {
        for (let i = free(from); i < to; i = free(i)) {
          out[i] = x;
          next[i] = i + 1;
        }
      }
    }
    return out;
  }

  /** Whether an item on a field lies over each piece, whatever its status. */
  underField(): readonly boolean[] {
    const fields = this.items.filter((x) => x.target !== "existence");
    const out = this.all.map(() => false);
    for (const [from, to] of this.runs(canonical(fields.flatMap((x) => x.valid)))) {
      out.fill(true, from, to);
    }
    return out;
  }
}

/** A state table's cells: one touching the field's last and the same runs it on. */
class Cells {
  readonly all: Cell[] = [];
  /** By field, where its last cell is. */
  private readonly lastOf = new Map<string, number>();

  push(c: Cell & { valid: Interval }): void {
    const i = this.lastOf.get(c.field);
    const last = i === undefined ? undefined : this.all[i];
    if (
      i !== undefined &&
      last?.valid !== undefined &&
      last.valid.to === c.valid.from &&
      valueKey(last.value) === valueKey(c.value) &&
      last.revoked === c.revoked &&
      last.noValue === c.noValue &&
      JSON.stringify(last.by) === JSON.stringify(c.by)
    ) {
      this.all[i] = { ...last, valid: { from: last.valid.from, to: c.valid.to } };
    } else {
      this.lastOf.set(c.field, this.all.length);
      this.all.push(c);
    }
  }
}

/**
 * A state table's entity. Where it has a value, a business row and a cell per field (a field
 * without a value: null, from the no-value item or revoke that empties it, or from nothing).
 * Where it has none, cells say why: a revoke emptying a field that decides it (a required field,
 * or any field when none is required) gives an `existence` cell marked revoked, where some field
 * item lies under it; a no-value item
 * emptying such a field gives that field a null cell. Other fields have no cells there (the
 * entity has no value there).
 */
function settleState(table: SettleTable, items: readonly SettleItem[]): Settled {
  const pieces = new Pieces(items);
  const governingOf = new Map(table.fields.map((f) => [f, pieces.governing(f)]));
  // Asked only where no field is required.
  const gone = table.required.length > 0 ? [] : (table.gone ?? []).map((f) => pieces.governing(f));
  const underField = pieces.underField();
  const rows: BusinessRow[] = [];
  const cells = new Cells();
  for (const [i, piece] of pieces.all.entries()) {
    const governing = new Map(table.fields.map((f) => [f, governingOf.get(f)?.[i]]));
    const valued = (f: FieldId) => governing.get(f)?.content.kind === "value";
    // A schema switch's constant is settled as its event records it, whether or not the entity
    // exists there (09 §5.5: the stretch is built with that field only).
    const filled = table.fields.some((f) => valued(f) && governing.get(f)?.constant === true);
    const has =
      filled ||
      (table.required.length > 0
        ? table.required.every(valued)
        : table.fields.some(valued) || gone.some((of) => of[i]?.content.kind === "value"));
    if (!has) {
      let revoke: SettleItem | undefined;
      for (const f of table.required.length > 0 ? table.required : table.fields) {
        const x = governing.get(f);
        if (x?.content.kind === "no_value")
          cells.push({ field: f, valid: piece, value: null, noValue: true, by: keyOf(x) });
        if (x?.content.kind === "revoke" && (revoke === undefined || x.event > revoke.event))
          revoke = x;
      }
      // Only over a field item: a revoke reaching beyond everything the entity ever had leaves
      // nothing to say there (and a version cell needs a start).
      if (revoke !== undefined && underField[i] === true) {
        cells.push({
          field: "existence",
          valid: piece,
          value: null,
          revoked: true,
          by: keyOf(revoke),
        });
      }
      continue;
    }
    const values: Record<FieldId, FieldValue> = {};
    for (const f of table.fields) {
      const x = governing.get(f);
      const value = x?.content.kind === "value" ? x.content.value : null;
      values[f] = value;
      const by = x !== undefined && x.content.kind !== "revoke" ? keyOf(x) : null;
      cells.push({ field: f, valid: piece, value, by });
    }
    // A business row runs on while every field's value stays the same.
    const last = rows.at(-1);
    if (
      last?.valid !== undefined &&
      last.valid.to === piece.from &&
      table.fields.every((f) => valueKey(last.values[f] ?? null) === valueKey(values[f] ?? null))
    ) {
      rows[rows.length - 1] = { ...last, valid: { from: last.valid.from, to: piece.to } };
    } else rows.push({ valid: piece, revoked: false, values });
  }
  return { rows, cells: cells.all };
}

/**
 * An event or timeless table's row. Existence is the last existence item in effect not registered
 * as reverted (a revoke, or a restore taking one back): it gives an `existence` cell, marked
 * revoked for a revoke. A revoke changes only existence (04-write-and-read «已撤销的行仍占着它的
 * 键»; §5.7: the revoked mark of the business table): the field values and their cells stay as
 * they would be without it.
 */
function settleRow(table: SettleTable, items: readonly SettleItem[]): Settled {
  let existence: SettleItem | undefined;
  for (const x of items) {
    if (x.status !== "applied" || x.target !== "existence" || registeredOn(x, WHOLE)) continue;
    if (existence === undefined || x.event > existence.event) existence = x;
  }
  const revoked = existence?.content.kind === "revoke";
  const contributes = (f: FieldId, nonEmpty: boolean) =>
    items.some(
      (x) =>
        x.target === f &&
        x.content.kind === "value" &&
        (!nonEmpty || (x.content.value !== null && !isConstant(items, x))),
    );
  const exists =
    table.required.every((f) => contributes(f, false)) &&
    [...table.fields, ...(table.gone ?? [])].some((f) => contributes(f, true));
  if (!exists && !revoked) return { rows: [], cells: [] };
  const values: Record<FieldId, FieldValue> = {};
  const cells: Cell[] = [];
  for (const f of table.fields) {
    const x = fieldItem(items, f);
    values[f] = x?.content.kind === "value" ? x.content.value : null;
    cells.push({ field: f, value: values[f] ?? null, by: x === undefined ? null : keyOf(x) });
  }
  if (existence !== undefined) {
    cells.push({
      field: "existence",
      value: null,
      ...(revoked ? { revoked: true as const } : {}),
      by: keyOf(existence),
    });
  }
  return { rows: [{ revoked, values }], cells };
}

// --- "reverted" registrations (09 §5.7 `revert`; 03-deletion «The authoritative definition of reverting» steps 2, 3, 5) --------

/** Step 3, "x supersedes r": by the kinds of content only. */
export function supersedes(x: SettleItem, r: SettleItem): boolean {
  const xFillsValue = x.target !== "existence" && x.content.kind === "value";
  if (r.content.kind === "revoke") return x.content.kind === "restore" || xFillsValue;
  if (r.content.kind === "restore") return x.content.kind === "revoke";
  return (x.target === r.target && x.content.kind !== "uncovered") || x.content.kind === "revoke";
}

const etKey = (event: Seq, target: string) => `${event}/${target}`;

/**
 * The registrations a revert in effect makes, read from its blocks only: each item in effect of an
 * entry, on its interval ∩ the union of this event's write-backs on its target; an item of an
 * entry marked `later` only within D(x), the intervals of the undone operation's items in effect
 * (entries not marked `later`) it supersedes. Empty registrations are left out.
 */
export function registrations(
  items: readonly SettleItem[],
  entries: readonly { event: Seq; target: string; later?: true }[],
  writeBacks: readonly SettleItem[],
): { item: ItemKey; valid: IntervalSet }[] {
  const byKey = new Map(entries.map((e) => [etKey(e.event, e.target), e]));
  const inEffect = items.filter((x) => byKey.has(etKey(x.event, x.target)));
  const isLater = (x: SettleItem) => byKey.get(etKey(x.event, x.target))?.later === true;
  const out: { item: ItemKey; valid: IntervalSet }[] = [];
  for (const x of inEffect) {
    const t = canonical(writeBacks.filter((w) => w.target === x.target).flatMap((w) => w.valid));
    const domain = isLater(x)
      ? canonical(inEffect.filter((y) => !isLater(y) && supersedes(x, y)).flatMap((y) => y.valid))
      : [WHOLE];
    const valid = meet(meet(x.valid, t), domain);
    if (valid.length > 0) out.push({ item: keyOf(x), valid });
  }
  return out;
}
