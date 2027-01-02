// apply of `values.resettled` (docs/zh-CN/spec/09-event-format.md §5.14): rows an older version left
// with values that are not what their contributions give, settled again from those contributions.
//
// Each row listed is settled from its items in effect up to this event, each in the current
// version's shape, as a write settles a row. An item this event restates (`restated/<k>`) takes the
// content given here, written in the version current at this event; its status, interval, sources
// and registrations stay as the source table has them.
//
// Every version cell of the fields listed is closed and opened again at this operation, whether or
// not its value changes. What those cells held is not looked at: a value an older version got wrong
// is not in the log, and a replay may never have had it, so comparing would leave a replay with
// other cells than the store the log is of (K12). A field not listed is compared, and must settle
// to what its open cells hold: the business row takes every field's value anew, and its cell would
// keep the old one. But where only a definition later than its cells has the row exist, or says why it
// does not (./loosened.ts), a field not listed may come to show, or such an empty cell go: in a
// replay a write that gave a field required before can be cleared already, on a row that existed in
// the store all along.
//
// No row a deletion still pending touched is listed. What the row holds then is what that deletion
// leaves of it, and an item can have been given by a block a later deletion clears while the copy
// here stays: a replay from empty would come to this event without the item. A deletion is pending by
// its events before this one, never by the clock, so a replay finds the same. Nor does the slot of
// the event have its own deletion pending: that clears what was written up to its confirmation, and
// a value copied here after it would stay.

import {
  type CompiledBaseTable,
  type CompiledSchema,
  canonicalize,
  type FieldValue,
  type JsonValue,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import { physical, selectOf } from "../store/layout.ts";
import type { ReadTx } from "../store/ports.ts";
import { canonical, type IntervalSet, interval, meet, minus, WHOLE } from "../time/index.ts";
import { movedOutside } from "./deletion.ts";
import { pendingByRow } from "./deletion-version.ts";
import { definitionsSettling, gainedOf, type Listings, listingsBefore } from "./loosened.ts";
import { ApplyError, type Change } from "./model.ts";
import { asText, decodeStored } from "./rebuild.ts";
import { constsOf, type RestatedHere, type RowItem, rowItems } from "./row-items.ts";
import type { Settled } from "./settle.ts";
import { itemsInShape, type SlotVersion, slotVersions } from "./shapes.ts";
import { cellKey, type OpenCell, settleRowChanges, storedValid } from "./write-base.ts";

type Obj = Readonly<Record<string, JsonValue>>;

/** The intent of the version cells it opens. */
export const RESETTLED_INTENT = "values_repair";

/** A row listed, read by the caller: its items as this event leaves them, in the current shape. */
export interface ResettledRow {
  readonly table: CompiledBaseTable;
  readonly rowId: string;
  readonly fields: ReadonlySet<string>;
  readonly items: Parameters<typeof settleRowChanges>[2];
  readonly openCells: readonly OpenCell[];
  readonly count: number;
  /** The definitions its open cells may be settled by, before the current one. */
  readonly before: readonly CompiledBaseTable[];
  /** The value of each open cell, by its identity (`cellKey`). */
  readonly openValues: ReadonlyMap<string, FieldValue>;
  /** The items of the row this event gives a content, by their block's path. */
  readonly given: readonly { readonly path: string; readonly item: RowItem }[];
}

const inconsistent = (seq: Seq, message: string) => new ApplyError("inconsistent", seq, message);

/** Reads the rows a `values.resettled` lists. `cells`: a row's open cells and row count. */
export async function readResettled(
  tx: ReadTx,
  seq: Seq,
  slot: string,
  present: Obj,
  cells: (
    tx: ReadTx,
    table: CompiledBaseTable,
    rowId: string,
  ) => Promise<{ openCells: OpenCell[]; count: number }>,
): Promise<ResettledRow[]> {
  const whole = await tx.query<{ id: string }>(
    "SELECT id FROM deletions WHERE state = 'pending' AND kind = 'slot' AND slot_id = $1",
    [slot],
  );
  if (whole.rows.length > 0)
    throw inconsistent(
      seq,
      `slot ${slot} is to be deleted whole (${whole.rows.map((d) => d.id).join(", ")})`,
    );
  const versions = await slotVersions(tx, slot);
  const now = versions.at(-1) as SlotVersion | undefined;
  const compiled: CompiledSchema | undefined = now?.compiled;
  const restated = new Map<string, RestatedHere & { readonly path: string }>();
  for (const [path, v] of Object.entries(present)) {
    if (!/^restated\/\d+$/.test(path)) continue;
    const b = v as Obj;
    restated.set(`${String(b["event"])}/${String(b["field"])}/${String(b["k"])}`, {
      path,
      seq,
      block: b,
    });
  }
  const placed = new Set<string>();
  /** By table, read once for its rows. */
  const listings = new Map<string, Listings>();
  const listingsOf = (table: string): Listings => {
    const known = listings.get(table) ?? listingsBefore(tx, table, seq);
    listings.set(table, known);
    return known;
  };
  const rows: ResettledRow[] = [];
  const listed = Object.entries(present).flatMap(([path, v]) => {
    const m = /^rows\/(\d+)$/.exec(path);
    return m === null ? [] : [{ n: Number(m[1]), v: v as Obj }];
  });
  const pending = listed.length === 0 ? undefined : await pendingByRow(tx);
  for (const { n, v } of listed.sort((a, b) => a.n - b.n)) {
    const rowId = (v["row"] ?? v["entity"]) as string;
    const table = compiled?.tables.find((t) => t.id === v["table"]);
    if (now === undefined || table?.kind !== "base")
      throw inconsistent(seq, `rows/${n}: no base table ${String(v["table"])} in the slot`);
    if ((table.time.type === "state") !== "entity" in v)
      throw inconsistent(seq, `rows/${n}: ${rowId} is not what a row of ${table.id} is named by`);
    const own = new Set<string>(table.fields.map((f) => f.id));
    const fields = v["fields"] as readonly string[];
    for (const f of fields)
      if (!own.has(f)) throw inconsistent(seq, `rows/${n}: ${table.id} has no field ${f}`);
    // By the log's metadata, which no deletion clears: `row_origins` may be without a row whose
    // creation a deletion took, and a replay would then stop where the store did not.
    const written = await tx.query(
      `SELECT 1 FROM log_events
       WHERE type = 'write.base' AND target_row = $1 AND target_table = $2 AND seq < $3 LIMIT 1`,
      [rowId, table.id, seq],
    );
    if (written.rows.length === 0)
      throw inconsistent(
        seq,
        `rows/${n}: no write before this event is on ${rowId} of ${table.id}`,
      );
    const blocked = pending?.get(rowId);
    if (blocked !== undefined)
      throw inconsistent(
        seq,
        `rows/${n}: ${rowId} is touched by a pending deletion (${blocked.join(", ")})`,
      );
    const items = await rowItems(tx, table.id, rowId, constsOf(tx, slot), seq, restated);
    const earlier = restated.size === 0 ? undefined : await givenEarlier(tx, rowId);
    const given = items.flatMap((item) => {
      const key = `${item.event}/${item.target}/${item.k}`;
      const r = restated.get(key);
      if (r === undefined) return [];
      placed.add(r.path);
      // The row would take the value and the field's open cell keep the one it has.
      if (!fields.includes(item.target))
        throw inconsistent(seq, `${r.path}: ${item.target} is not in the fields of rows/${n}`);
      const was = earlier?.get(key);
      if (was === undefined || !("value" in was))
        throw inconsistent(seq, `${r.path}: no earlier event gave the item a value`);
      for (const part of ["sources", "deps"])
        if (canonicalize(was[part] ?? null) !== canonicalize(r.block[part] ?? null))
          throw inconsistent(seq, `${r.path}: not the ${part} of the block that gave the item`);
      const iv = (r.block["valid"] ?? {}) as { from?: string; to?: string };
      const valid = storedValid(iv.from ?? null, iv.to ?? null);
      if (
        item.status !== r.block["status"] ||
        JSON.stringify(canonical(item.valid)) !== JSON.stringify(canonical(valid))
      )
        throw inconsistent(seq, `${r.path}: not the judgement the item has`);
      return [{ path: r.path, item }];
    });
    const shaped = itemsInShape(versions, table.id, now.sv, items);
    if (!shaped.ok)
      throw inconsistent(
        seq,
        `item ${shaped.item.event}/${shaped.item.target}/${shaped.item.k} of ${rowId} does not convert to version ${now.sv} (${shaped.why})`,
      );
    rows.push({
      table,
      rowId,
      fields: new Set(fields),
      items: shaped.items,
      given,
      before: await definitionsSettling(
        tx,
        versions,
        table,
        table.physical.table,
        now.sv,
        rowId,
        seq,
        listingsOf(table.id),
      ),
      ...(await withValues(tx, table, rowId, await cells(tx, table, rowId))),
    });
  }
  if (listed.length === 0) {
    const derived = await tx.query(
      "SELECT 1 FROM log_events WHERE op = $1 AND type = 'write.derived' LIMIT 1",
      [seq],
    );
    if (derived.rows.length === 0)
      throw inconsistent(
        seq,
        "it lists no row, and no derived write follows it: it settles nothing",
      );
  }
  for (const r of restated.values())
    if (!placed.has(r.path))
      throw inconsistent(seq, `${r.path}: not an item in effect of a row the event lists`);
  return rows;
}

/** A row's open cells, with the value each holds. */
export async function withValues<T extends { readonly openCells: readonly OpenCell[] }>(
  tx: ReadTx,
  t: CompiledBaseTable,
  rowId: string,
  read: T,
): Promise<T & { openValues: Map<string, FieldValue> }> {
  const instant = t.time.type === "state" && t.time.granularity === "instant";
  const selects = t.fields.flatMap((f) => selectOf(f).map((s, i) => `${s} AS "v_${f.id}_${i}"`));
  const r = await tx.query<Record<string, unknown>>(
    `SELECT ${["field_id", `${t.time.type === "state" ? asText("valid_from", instant) : "NULL"} AS valid_from`, "rec_from", ...selects].join(", ")}
     FROM ${physical(t).versions} WHERE row_id = $1 AND rec_to IS NULL`,
    [rowId],
  );
  // By all that names a cell, the version table's key: an empty cell and the constant a switch filled
  // over it are open at one start, and the database gives them in any order.
  const at = (field: unknown, from: unknown, rec: unknown) =>
    JSON.stringify([field, from ?? null, Number(rec)]);
  const stored = new Map(r.rows.map((c) => [at(c["field_id"], c["valid_from"], c["rec_from"]), c]));
  const openValues = new Map<string, FieldValue>();
  for (const c of read.openCells) {
    const f = t.fields.find((x) => x.id === c.field);
    const own = stored.get(at(c.field, c.valid_from, c.rec_from));
    openValues.set(
      cellKey(c),
      f === undefined || own === undefined
        ? null
        : decodeStored(
            f,
            selectOf(f).map((_, i) => own[`v_${f.id}_${i}`]),
          ),
    );
  }
  return { ...read, openValues };
}

/** The blocks earlier events gave the row's items by (`given_seq`, `given_path`), by item. */
async function givenEarlier(tx: ReadTx, rowId: string): Promise<Map<string, Obj>> {
  const r = await tx.query<{ item: string; body: string }>(
    `SELECT b.event_seq || '/' || b.field_id || '/' || b.k AS item, g.body
     FROM base_sources b JOIN log_content g ON g.seq = b.given_seq AND g.path = b.given_path
     WHERE b.row_id = $1 AND b.n = 0 AND g.body IS NOT NULL`,
    [rowId],
  );
  return new Map(r.rows.map((x) => [x.item, JSON.parse(x.body) as Obj]));
}

/** The changes of a `values.resettled`. Pure. */
export function planResettled(seq: Seq, rows: readonly ResettledRow[]): Change[] {
  return rows.flatMap((row, n) => {
    const { settled, changes } = settleRowChanges(
      row.table,
      row.rowId,
      row.items,
      row.openCells,
      row.count,
      seq,
      RESETTLED_INTENT,
      new Set(),
      row.fields,
    );
    const gained = gainedOf(row.before, row.table, row.items, settled, row.openCells);
    const shows = [...row.table.fields.map((f) => f.id), "existence"].some(
      (f) => gained(f).length > 0,
    );
    const kept = changes.map((c) =>
      c.kind === "cells" ? withoutBlanks(c, row.fields, shows ? [] : row.openCells) : c,
    );
    holdUnlisted(seq, n, row, settled, kept, shows ? gained : undefined);
    return [
      ...row.given.map(
        ({ path, item }): Change => ({
          kind: "base_sources_given",
          row_id: row.rowId,
          event: item.event,
          field: item.target,
          k: item.k,
          given_seq: seq,
          given_path: path,
        }),
      ),
      ...kept,
    ];
  });
}

/**
 * Stops where what the event does not list would change: a cell of another field (or of the row's
 * existence) closed or opened, or one kept that holds another value than the business row now takes;
 * outside the stretches the change of definition alone gives the row.
 */
function holdUnlisted(
  seq: Seq,
  n: number,
  row: ResettledRow,
  settled: Settled,
  changes: readonly Change[],
  /** What the change of definition alone gives a field, where it gives the row anything. */
  gained: ((field: string) => IntervalSet) | undefined,
): void {
  const stop = (field: string) =>
    inconsistent(seq, `rows/${n}: ${field} changes and is not in its fields`);
  if (gained !== undefined) {
    const moved = movedOutside(
      row,
      settled,
      (f) => (row.fields.has(f) ? [WHOLE] : gained(f)),
      true,
    );
    if (moved !== undefined)
      throw inconsistent(seq, `rows/${n}: ${moved} and is not in its fields`);
    for (const c of settled.cells) {
      if (row.fields.has(c.field)) continue;
      const at = minus([c.valid ?? WHOLE], gained(c.field));
      for (const o of row.openCells)
        if (
          o.field === c.field &&
          // An empty cell no item gives says nothing.
          (o.src !== null || o.no_value) &&
          meet(at, interval(o.valid_from as never, o.valid_to as never)).length > 0 &&
          canonicalize((row.openValues.get(cellKey(o)) ?? null) as JsonValue) !==
            canonicalize((c.value ?? null) as JsonValue)
        )
          throw stop(c.field);
    }
    return;
  }
  for (const c of changes) {
    if (c.kind !== "cells") continue;
    const field = c.columns.indexOf("field_id");
    for (const f of [...c.close.map((x) => x.field), ...c.rows.map((r) => r[field] as string)])
      if (!row.fields.has(f)) throw stop(f);
  }
  for (const c of settled.cells) {
    const held = row.openValues.get(cellKey(c));
    if (row.fields.has(c.field) || held === undefined) continue;
    if (canonicalize(held as JsonValue) !== canonicalize((c.value ?? null) as JsonValue))
      throw stop(c.field);
  }
}

/**
 * Without the empty cells of fields not listed that no item gives, which this event does not speak
 * of. It opens none: a field added to the table after the row was written has none. And it closes
 * none of `open`: a constant a switch filled in leaves the empty cell it lies over open as it is
 * (`planRebuildRow`), and where such a cell starts and ends moves with what is filled beside it, in a
 * replay with what a later deletion cleared, too.
 */
function withoutBlanks(
  c: Extract<Change, { kind: "cells" }>,
  listed: ReadonlySet<string>,
  open: readonly OpenCell[],
): Change {
  const at = (name: string) => c.columns.indexOf(name);
  const [field, src, revoked, noValue] = [
    at("field_id"),
    at("src_event"),
    at("revoked"),
    at("no_value"),
  ];
  const blank = new Set(
    open
      .filter((x) => !listed.has(x.field) && x.src === null && !x.no_value && !x.revoked)
      .map((x) => `${x.field} ${x.valid_from} ${x.rec_from}`),
  );
  return {
    ...c,
    close: c.close.filter((x) => !blank.has(`${x.field} ${x.valid_from} ${x.rec_from}`)),
    rows: c.rows.filter(
      (r) =>
        listed.has(r[field] as string) ||
        r[src] !== null ||
        r[revoked] !== null ||
        r[noValue] !== null,
    ),
  };
}
