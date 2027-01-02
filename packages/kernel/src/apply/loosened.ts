// A field made optional changes what "has a value" asks of the row or entity (05-time «Intervals
// without a value», 03-deletion «Existence of a row or entity») and settles no row: the version
// only changes metadata (07-schema-evolution «Kinds of change and means of migration»), so the cells stay
// as the definition before settled them until something settles the row again. Where the field that
// was required has no value, the entity then has one by the definition of now, though no cell says
// so. That is no defect of the cells, and no change of whatever settles the row next.

import type { CompiledBaseTable, Seq } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import {
  canonical,
  type IntervalSet,
  interval,
  meet,
  minus,
  unionOf,
  WHOLE,
} from "../time/index.ts";
import { type Settled, type SettleItem, settle } from "./settle.ts";
import type { SlotVersion } from "./shapes.ts";
import { type OpenCell, settleTable } from "./write-base.ts";

/**
 * The definitions of base table `table` before version `sv` in effect after event `since` (all of
 * them without it); with `physical`, those with that physical table only.
 */
export function definitionsBefore(
  versions: readonly SlotVersion[],
  table: string,
  physical: string | undefined,
  sv: number,
  since = 0,
): CompiledBaseTable[] {
  return versions.flatMap((v, i) => {
    if (v.sv >= sv || (versions[i + 1]?.switchedSeq ?? Number.POSITIVE_INFINITY) <= since)
      return [];
    const t = v.compiled.tables.find((x) => x.id === table);
    return t?.kind === "base" && (physical === undefined || t.physical.table === physical)
      ? [t]
      : [];
  });
}

/** An open cell, as far as what it says and where goes. */
export type SaidCell = Omit<OpenCell, "rec_from">;

/** The last event that listed a row or entity among those it settled, by its ID. */
export type Listings = () => Promise<ReadonlyMap<string, Seq>>;

/**
 * The {@link Listings} of table `table` before event `at`: of the deletions and cancellations, whose
 * `results/<k>/target` name each row they changed, one of which only the sources changed included;
 * and of the `values.resettled`, whose `rows/<k>` do. Metadata, read once and when first asked for.
 */
export function listingsBefore(tx: ReadTx, table: string, at: Seq): Listings {
  let read: Promise<ReadonlyMap<string, Seq>> | undefined;
  const all = async () => {
    const r = await tx.query<{ id: string; seq: unknown }>(
      // The events first, then the blocks of each by its key: the planner cannot tell how few these
      // are, and would read every block of the log.
      `WITH e AS MATERIALIZED (
         SELECT seq, type FROM log_events
         WHERE type IN ('deletion.confirmed', 'deletion.cancelled', 'values.resettled') AND seq < $2)
       SELECT coalesce(x.b ->> 'row', x.b ->> 'entity') AS id, max(e.seq) AS seq
       FROM e CROSS JOIN LATERAL (
         SELECT c.body::jsonb AS b FROM log_content c
         WHERE c.seq = e.seq AND c.body IS NOT NULL
           AND c.path LIKE CASE e.type WHEN 'values.resettled' THEN 'rows/%' ELSE 'results/%/target' END
         OFFSET 0) x
       WHERE x.b ->> 'table' = $1
       GROUP BY 1`,
      [table, at],
    );
    return new Map(r.rows.map((x) => [x.id, Number(x.seq) as Seq]));
  };
  return () => (read ??= all());
}

/**
 * The definitions before version `sv` the open cells of row or entity `rowId` may be settled by at
 * event `at`: those with the physical table `physical`, as a switch to another settles every row,
 * and in effect since the row was last settled whole: by a write to it, or by an event that lists it
 * (`listings`). A deletion that touched it and does not list it is not looked for: releases before
 * 0.7.0 left the cells of such a row as they were, and nothing recorded says which one did.
 */
export async function definitionsSettling(
  tx: ReadTx,
  versions: readonly SlotVersion[],
  now: CompiledBaseTable,
  physical: string,
  sv: number,
  rowId: string,
  at: Seq,
  listings: Listings,
): Promise<CompiledBaseTable[]> {
  const before = definitionsBefore(versions, now.id, physical, sv);
  if (askingOtherwise(before, now).length === 0) return before;
  const r = await tx.query<{ seq: unknown }>(
    `SELECT max(seq) AS seq FROM log_events
     WHERE target_table = $1 AND target_row = $2 AND type = 'write.base' AND seq < $3`,
    [now.id, rowId, at],
  );
  const listed = (await listings()).get(rowId) ?? 0;
  return definitionsBefore(
    versions,
    now.id,
    physical,
    sv,
    Math.max(Number(r.rows[0]?.seq ?? 0), listed),
  );
}

/** Those of `before` that required other fields than `now` does. */
export function askingOtherwise(
  before: readonly CompiledBaseTable[],
  now: CompiledBaseTable,
): CompiledBaseTable[] {
  const asked = (t: CompiledBaseTable) => settleTable(t).required.toSorted().join();
  return before.filter((t) => asked(t) !== asked(now));
}

/**
 * Where a row or entity settled as `settled` from `items` by definition `now` exists, no open cell
 * says that it did, and by one of the definitions `before`, which asked for other fields, it did
 * not: the stretches the change of definition gave it. An event or timeless row: all or nothing.
 */
export function gainedByDefinition(
  before: readonly CompiledBaseTable[],
  now: CompiledBaseTable,
  items: readonly SettleItem[],
  settled: Settled,
  openCells: readonly SaidCell[],
): IntervalSet {
  const others = askingOtherwise(before, now);
  if (others.length === 0) return [];
  const where = (s: Settled): IntervalSet =>
    unionOf(...s.rows.map((r) => (r.valid === undefined ? [WHOLE] : [r.valid])));
  const shown = unionOf(
    ...openCells
      .filter((c) => c.field !== "existence" && !c.no_value)
      .map((c) =>
        now.time.type === "state" ? interval(c.valid_from as never, c.valid_to as never) : [WHOLE],
      ),
  );
  const unsaid = minus(where(settled), shown);
  if (unsaid.length === 0) return [];
  return unionOf(...others.map((t) => minus(unsaid, where(settledBy(t, items)))));
}

/** `items` settled by an earlier definition of the table: a field it did not have is as one dropped. */
function settledBy(t: CompiledBaseTable, items: readonly SettleItem[]): Settled {
  const shape = settleTable(t);
  const own = new Set<string>(shape.fields);
  const gone = items.flatMap((x) =>
    x.target === "existence" || own.has(x.target) ? [] : [x.target],
  );
  return settle({ ...shape, gone: [...new Set(gone)] }, items);
}

/** Where the cells of `field` say why the entity has no value. */
const saying = (s: Settled, field: string): IntervalSet =>
  unionOf(
    ...s.cells
      .filter((c) => c.field === field && (c.noValue === true || c.revoked === true))
      .map((c) => (c.valid === undefined ? [WHOLE] : [c.valid])),
  );

/**
 * The same for the cells that say why an entity has no value (./settle.ts `settleState`: a
 * no-value item's on a field that decides it, a revoke's), by field: the fields that decide it are
 * the required ones, or every field when none is, so a field made optional has them on fields that
 * had none. Where one settles that no open cell of its field says and an earlier definition did not
 * give.
 */
export function gainedEmpties(
  before: readonly CompiledBaseTable[],
  now: CompiledBaseTable,
  items: readonly SettleItem[],
  settled: Settled,
  openCells: readonly SaidCell[],
): (field: string) => IntervalSet {
  if (now.time.type !== "state" || !settled.cells.some((c) => c.noValue || c.revoked))
    return () => [];
  const others = askingOtherwise(before, now).map((t) => settledBy(t, items));
  return (field) => {
    const open = openCells
      .filter((c) => c.field === field && (c.no_value || c.revoked))
      .map((c) => interval(c.valid_from as never, c.valid_to as never));
    const unsaid = minus(saying(settled, field), unionOf(...open));
    return unionOf(...others.map((s) => minus(unsaid, saying(s, field))));
  };
}

/**
 * The other way round, by field: where an open cell says why the entity has no value, an earlier
 * definition gives such a cell and `now` none. One of several required fields made optional decides
 * it no more, so its cells go, and those of the others stay.
 */
export function lostEmpties(
  before: readonly CompiledBaseTable[],
  now: CompiledBaseTable,
  items: readonly SettleItem[],
  settled: Settled,
  openCells: readonly SaidCell[],
): (field: string) => IntervalSet {
  if (now.time.type !== "state" || !openCells.some((c) => c.no_value || c.revoked)) return () => [];
  const others = askingOtherwise(before, now).map((t) => settledBy(t, items));
  return (field) => {
    const open = openCells
      .filter((c) => c.field === field && (c.no_value || c.revoked))
      .map((c) => interval(c.valid_from as never, c.valid_to as never));
    const gone = minus(unionOf(...open), saying(settled, field));
    return unionOf(...others.map((s) => meet(gone, saying(s, field))));
  };
}

/**
 * All three, by field: where the row, its cells settled by `before`, comes to show a value or to say
 * otherwise why it has none by definition `now` alone, once something settles it.
 */
export function gainedOf(
  before: readonly CompiledBaseTable[],
  now: CompiledBaseTable,
  items: readonly SettleItem[],
  settled: Settled,
  openCells: readonly SaidCell[],
): (field: string) => IntervalSet {
  const values = gainedByDefinition(before, now, items, settled, openCells);
  const empties = gainedEmpties(before, now, items, settled, openCells);
  const lost = lostEmpties(before, now, items, settled, openCells);
  /** Where the field has a value: a definition gives no empty cell in its place. */
  const held = (field: string): IntervalSet =>
    unionOf(
      ...openCells
        .filter((c) => c.field === field && c.src !== null && !c.no_value && !c.revoked)
        .map((c) => interval(c.valid_from as never, c.valid_to as never)),
    );
  return (field) => canonical([...values, ...minus(empties(field), held(field)), ...lost(field)]);
}
