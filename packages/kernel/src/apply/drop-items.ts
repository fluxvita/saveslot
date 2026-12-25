// Items taken out of a row's source table that the log no longer has on it, with no event: the
// repair of what a cancellation of an earlier release left (ops/repair-sources.ts). Tables rebuilt
// from the log only: `base_sources`, and in the version table which item an open cell names as its
// giver and where the open cells of a stretch the row does not exist on are cut. The values a
// reader sees stay as they are, or nothing is written.

import type { CompiledBaseTable, Seq } from "@fluxvita/saveslot-contract-core";
import type { SqlValue, Tx } from "../store/ports.ts";
import { canonical, type Interval } from "../time/index.ts";
import { cellsOf } from "./apply.ts";
import { constsOf, rowItems } from "./row-items.ts";
import { type Cell, type ItemKey, type Settled, settle } from "./settle.ts";
import { itemsInShape, slotVersions } from "./shapes.ts";
import { settleTable } from "./write-base.ts";

const itemKey = (x: ItemKey) => `${x.event}/${x.target}/${x.k}`;
const cellAt = (field: string, from: string | null, to: string | null) =>
  JSON.stringify([field, from, to]);
const placeOf = (c: Cell) => cellAt(c.field, c.valid?.from ?? null, c.valid?.to ?? null);

/**
 * What a reader sees of a settled row: its rows, and what each field is over which stretch; neither
 * which item gives a cell, nor where one cell stops and another saying the same begins.
 */
const seen = (s: Settled) => {
  const by = new Map<string, Interval[]>();
  for (const c of s.cells) {
    const k = JSON.stringify([c.field, c.value, c.revoked === true, c.noValue === true]);
    by.set(k, [...(by.get(k) ?? []), c.valid ?? { from: null, to: null }]);
  }
  return JSON.stringify([
    s.rows,
    [...by].map(([k, v]) => JSON.stringify([k, canonical(v)])).sort(),
  ]);
};

/**
 * Drops the items `drop` of row `rowId`. False, and nothing written, where the row would then
 * settle to other values than it has, or its open cells are not what its items give.
 */
export async function dropItems(
  tx: Tx,
  o: {
    readonly slot: string;
    readonly sv: number;
    readonly table: CompiledBaseTable;
    readonly rowId: string;
    readonly drop: readonly ItemKey[];
  },
): Promise<boolean> {
  const shaped = itemsInShape(
    await slotVersions(tx, o.slot),
    o.table.id,
    o.sv,
    await rowItems(tx, o.table.id, o.rowId, constsOf(tx, o.slot)),
  );
  if (!shaped.ok) return false;
  const gone = new Set(o.drop.map(itemKey));
  const own = new Set<string>(o.table.fields.map((f) => f.id));
  const fields = shaped.items.flatMap((x) =>
    x.target === "existence" || own.has(x.target) ? [] : [x.target],
  );
  const shape = { ...settleTable(o.table), gone: [...new Set(fields)] };
  const before = settle(shape, shaped.items);
  const after = settle(
    shape,
    shaped.items.filter((x) => !gone.has(itemKey(x))),
  );
  if (seen(before) !== seen(after)) return false;

  const { openCells } = await cellsOf(tx, o.table, o.rowId);
  const open = new Map(openCells.map((c) => [cellAt(c.field, c.valid_from, c.valid_to), c]));
  if (open.size !== before.cells.length || before.cells.some((c) => !open.has(placeOf(c))))
    return false;
  // Cells cut elsewhere: only on stretches the row does not exist on (they hold no value), and all
  // opened by one operation, which opens the ones the log gives in their place.
  const kept = new Set(after.cells.map(placeOf));
  const cut = openCells.filter((c) => !kept.has(cellAt(c.field, c.valid_from, c.valid_to)));
  const missing = after.cells.filter((c) => !open.has(placeOf(c)));
  const op = cut[0]?.rec_from;
  if (
    [...cut, ...missing].some((c) => c.field !== "existence") ||
    cut.some((c) => c.rec_from !== op) ||
    (missing.length > 0 && op === undefined)
  )
    return false;

  for (const x of o.drop)
    await tx.query(
      "DELETE FROM base_sources WHERE row_id = $1 AND event_seq = $2 AND field_id = $3 AND k = $4",
      [o.rowId, x.event as Seq, x.target, x.k],
    );

  const state = o.table.time.type === "state";
  const ver = `"${o.table.physical.table}__ver"`;
  /** The row's cells of a field on a stretch, `$1` to `$4`; the stretch null on a table without. */
  const on = (c: string) =>
    `${c}.row_id = $1 AND ${c}.field_id = $2 AND ${
      state
        ? `${c}.valid_from IS NOT DISTINCT FROM $3 AND ${c}.valid_to IS NOT DISTINCT FROM $4`
        : "$3::text IS NULL AND $4::text IS NULL"
    }`;
  const giver = (c: Cell): SqlValue[] => [
    c.by?.event ?? null,
    c.by?.target ?? null,
    c.by?.k ?? null,
  ];
  let intent: SqlValue = null;
  for (const c of cut)
    intent = (
      await tx.query<{ intent: string }>(
        `DELETE FROM ${ver} v WHERE ${on("v")} AND v.rec_to IS NULL RETURNING v.intent`,
        [o.rowId, c.field, c.valid_from, c.valid_to],
      )
    ).rows[0]?.intent as string;
  for (const c of after.cells) {
    const at: SqlValue[] = [o.rowId, c.field, c.valid?.from ?? null, c.valid?.to ?? null];
    const was = open.get(placeOf(c));
    if (was === undefined)
      await tx.query(
        `INSERT INTO ${ver} (row_id, field_id, valid_from, valid_to, rec_from, intent,
           src_event, src_field, src_k, revoked)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [...at, op as number, intent, ...giver(c), c.revoked === true ? true : null],
      );
    else if ((was.src && itemKey(was.src)) === (c.by && itemKey(c.by))) continue;
    else
      await tx.query(
        `UPDATE ${ver} v SET src_event = $5, src_field = $6, src_k = $7
         WHERE ${on("v")} AND v.rec_to IS NULL`,
        [...at, ...giver(c)],
      );
    // Opened only for the item dropped, where the same operation closed this very cell: one cell,
    // which stays open.
    const rest = (x: string) => `to_jsonb(${x}) - 'rec_from' - 'rec_to' - 'intent'`;
    const closed = await tx.query<{ op: unknown }>(
      `DELETE FROM ${ver} v WHERE ${on("v")} AND v.rec_to IS NULL
         AND EXISTS (SELECT 1 FROM ${ver} a WHERE a.row_id = v.row_id AND a.field_id = v.field_id
           AND a.rec_to = v.rec_from AND ${rest("a")} = ${rest("v")})
       RETURNING v.rec_from AS op`,
      at,
    );
    if (closed.rows[0] !== undefined)
      await tx.query(`UPDATE ${ver} v SET rec_to = NULL WHERE ${on("v")} AND v.rec_to = $5`, [
        ...at,
        Number(closed.rows[0].op),
      ]);
  }
  return true;
}
