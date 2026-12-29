// A tombstone's stretch of a row's record time, erased from its version cells (03-deletion
// «The version table when a deletion is executed», "applying it"): for a row or entity the deletion touched, the
// cells recorded in [o, c) go, o being the operation of the earliest write of the row whose blocks
// the deletion clears, c the deletion's confirmation. What is before o stays as it was; what was in
// effect at c is counted from c, intent `deletion`. Pure: the caller reads the row's cells of one
// version table and writes the result back.
//
// Which rows are touched and where o is: ../store/erased.ts `touchedByDeletion`. The tombstone's
// apply runs `eraseStretchIn`, the same rule as set-based SQL on one version table, so that no
// value leaves the database (a value read out and written back could come back other than it was:
// an instant's precision, a numeric's text); `eraseStretch` is its oracle in the tests.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import type { Tx } from "../store/ports.ts";
import type { PhysicalTable } from "./model.ts";

/** A version cell as far as erasure is concerned: its record time and intent, the rest opaque. */
export interface EraseCell {
  readonly recFrom: Seq;
  readonly recTo: Seq | null;
  readonly intent: string;
}

/** What becomes of a row's cells: those kept as they are, changed, removed and added. */
export interface Erased<C extends EraseCell> {
  /** Every cell after, in the order of the cells given (new ones after the cell they split). */
  readonly cells: readonly C[];
  /** The cells given that are gone (born in the stretch and not alive at c). */
  readonly removed: readonly C[];
}

/** Whether a cell is alive after operation `at`: not closed, or closed after it. */
const aliveAfter = (x: EraseCell, at: Seq) => x.recTo === null || x.recTo > at;

/**
 * The stretch [o, c) erased from one row's cells of one version table (step 3). For each cell:
 * - closed at or before o: as it was;
 * - across o (opened before o, alive after o): closed at o; if it was alive after c, a new cell
 *   from c on, its other columns as they were, intent `deletion`;
 * - opened in [o, c): removed when not alive after c; else opened at c instead, intent `deletion`;
 * - opened at or after c: as it was.
 * `o < c`, or nothing is done.
 */
export function eraseStretch<C extends EraseCell>(cells: readonly C[], o: Seq, c: Seq): Erased<C> {
  if (!(o < c)) return { cells: [...cells], removed: [] };
  const out: C[] = [];
  const removed: C[] = [];
  for (const x of cells) {
    if (x.recTo !== null && x.recTo <= o) {
      out.push(x);
    } else if (x.recFrom < o) {
      out.push({ ...x, recTo: o });
      if (aliveAfter(x, c)) out.push({ ...x, recFrom: c, intent: "deletion" });
    } else if (x.recFrom < c) {
      if (aliveAfter(x, c)) out.push({ ...x, recFrom: c, intent: "deletion" });
      else removed.push(x);
    } else {
      out.push(x);
    }
  }
  return { cells: out, removed };
}

/**
 * `eraseStretch` on version table `versions` (a physical table's `…__ver`, by name, unquoted) for
 * row or entity `row`: the same four cases, as statements on the cells of the row. `o < c`, or
 * nothing is done. A cell opened at c is never there already for the same field and business
 * interval: one alive after c holds that place at c.
 */
export async function eraseStretchIn(
  tx: Tx,
  versions: string,
  row: string,
  o: Seq,
  c: Seq,
): Promise<void> {
  if (!(o < c)) return;
  if (!/^t_t[1-9][0-9]{0,8}_v[1-9][0-9]{0,8}__ver$/.test(versions)) {
    throw new Error(`not a version table: ${JSON.stringify(versions)}`);
  }
  const t = `"${versions}"`;
  const alive = (at: string) => `(rec_to IS NULL OR rec_to > ${at})`;
  // The catalog read with this statement's snapshot, not `to_regclass` (the connection's cache).
  const cols = await tx.query<{ attname: string }>(
    `SELECT a.attname FROM pg_catalog.pg_attribute a
     JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
     JOIN pg_catalog.pg_namespace s ON s.oid = c.relnamespace
     WHERE s.nspname = 'public' AND c.relname = $1 AND a.attnum > 0 AND NOT a.attisdropped
     ORDER BY a.attnum`,
    [versions],
  );
  const names = cols.rows.map((x) => x.attname);
  if (!names.includes("rec_from") || !names.includes("intent")) {
    throw new Error(`no version table ${versions}`);
  }
  // The empty cell a switch leaves open under its constant (./rebuild.ts, `withoutEmpty`) says
  // nothing beside it, and at c the two would hold one place: it ends there.
  if (["src_event", "no_value", "revoked"].every((n) => names.includes(n))) {
    const empty = (x: string) =>
      `(${x}.src_event IS NULL AND ${x}.no_value IS NOT TRUE AND ${x}.revoked IS NOT TRUE)`;
    const meets = names.includes("valid_from")
      ? `AND (y.valid_to IS NULL OR x.valid_from IS NULL OR y.valid_to > x.valid_from)
         AND (x.valid_to IS NULL OR y.valid_from IS NULL OR x.valid_to > y.valid_from)`
      : "";
    await tx.query(
      `UPDATE ${t} x SET rec_to = $2 WHERE x.row_id = $1 AND x.rec_from < $2
         AND (x.rec_to IS NULL OR x.rec_to > $2) AND ${empty("x")}
         AND EXISTS (SELECT 1 FROM ${t} y WHERE y.row_id = x.row_id AND y.field_id = x.field_id
           AND y.rec_from < $2 AND (y.rec_to IS NULL OR y.rec_to > $2) AND NOT ${empty("y")} ${meets})`,
      [row, c],
    );
  }
  // Opened in [o, c) and not alive after c: removed.
  await tx.query(
    `DELETE FROM ${t} WHERE row_id = $1 AND rec_from >= $2 AND rec_from < $3 AND NOT ${alive("$3")}`,
    [row, o, c],
  );
  // Opened in [o, c) and alive after c: opened at c instead, intent `deletion`.
  await tx.query(
    `UPDATE ${t} SET rec_from = $3, intent = 'deletion'
     WHERE row_id = $1 AND rec_from >= $2 AND rec_from < $3 AND ${alive("$3")}`,
    [row, o, c],
  );
  // Across o and alive after c: a copy from c on, intent `deletion` (before closing them at o).
  const list = names.map((n) => `"${n}"`).join(", ");
  const picked = names
    .map((n) => (n === "rec_from" ? "$3::bigint" : n === "intent" ? "'deletion'" : `"${n}"`))
    .join(", ");
  await tx.query(
    `INSERT INTO ${t} (${list}) SELECT ${picked} FROM ${t}
     WHERE row_id = $1 AND rec_from < $2 AND ${alive("$3")}`,
    [row, o, c],
  );
  // Across o: closed at o.
  await tx.query(
    `UPDATE ${t} SET rec_to = $2 WHERE row_id = $1 AND rec_from < $2 AND ${alive("$2")}`,
    [row, o],
  );
}

/**
 * The same on a table retired before c: it is written to no more, so an open cell in it holds until
 * the switch and none lives past c. No cell is opened at c, where it would give what was deleted
 * again; and the business table, which holds the row as it was at the switch, loses it. What was
 * recorded before o stays, for a read as of then.
 */
export async function eraseRetiredIn(tx: Tx, t: PhysicalTable, row: string, o: Seq): Promise<void> {
  if (!/^t_t[1-9][0-9]{0,8}_v[1-9][0-9]{0,8}$/.test(t.name)) {
    throw new Error(`not a physical table: ${JSON.stringify(t.name)}`);
  }
  const versions = `"${t.name}__ver"`;
  await tx.query(`DELETE FROM ${versions} WHERE row_id = $1 AND rec_from >= $2`, [row, o]);
  await tx.query(
    `UPDATE ${versions} SET rec_to = $2 WHERE row_id = $1 AND (rec_to IS NULL OR rec_to > $2)`,
    [row, o],
  );
  await tx.query(`DELETE FROM "${t.name}" WHERE ${t.state ? "entity_id" : "row_id"} = $1`, [row]);
}
