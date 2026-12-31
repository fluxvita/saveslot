// Where the values a caller saw are read, once a schema switch has filled a constant `backfill` in.
//
// A switch is no change of a row and gives it no `ver` (01-objects «The version mark `ver`»), so the
// version seen can be older than the constant: at its own operation the field is still without a
// value. The row as seen is the one at that version with every switch since taken in, up to the
// row's next change of its own. A read made before the switch and one made after it carry the same
// `ver` and are compared the same. Used wherever a version seen is compared with the row now: the
// reads a correction affects, their flags, and premises.

import type { CompiledBaseTable } from "@fluxvita/saveslot-contract-core";
import type { ErasedStretch } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { deletionChanges } from "./reads.ts";

/**
 * The position at which to read row `row` of table `t` as seen at position `at`: that of the last
 * switch that filled a constant into the row after `at` and before the row's next change of its own
 * or erased stretch; `at` itself when there is none. `at` is not inside a stretch: the caller asks first.
 */
export async function seenThroughSwitches(
  tx: ReadTx,
  t: CompiledBaseTable,
  row: string,
  at: number,
  stretches: readonly ErasedStretch[],
): Promise<number> {
  const verTable = `${t.physical.table}__ver`;
  const r = await tx.query<{ op: unknown }>(
    `SELECT DISTINCT rec_from AS op FROM "${verTable}"
     WHERE row_id = $1 AND rec_from > $2 AND intent = 'schema_switch'`,
    [row, at],
  );
  if (r.rows.length === 0) return at;
  const next = Math.min(
    ...[...(await ownChanges(tx, t, row, at)), ...stretches.map((x) => x.from)].filter(
      (v) => v > at,
    ),
  );
  return Math.max(at, ...r.rows.map((x) => Number(x.op)).filter((op) => op < next));
}

/**
 * The operations after `at` that changed row `row` itself: every one but a switch that opened or
 * closed a cell of it, and the deletions that changed it. Wider than its versions (`rowVersions`):
 * a decision that leaves a stretch without a value can close cells and open none, which gives no
 * `ver`, yet what was seen there is gone. A deletion that lists the row only as `sources_changed`
 * may cut its cells too, and is no change of it (01-objects «The version mark `ver`»).
 */
export async function ownChanges(
  tx: ReadTx,
  t: CompiledBaseTable,
  row: string,
  at: number,
): Promise<number[]> {
  const verTable = `${t.physical.table}__ver`;
  const r = await tx.query<{ op: unknown; type: string | null }>(
    `SELECT o.op, (SELECT e.type FROM log_events e WHERE e.op = o.op
         AND e.type IN ('schema.switched', 'deletion.confirmed', 'deletion.cancelled') LIMIT 1) AS type
     FROM (SELECT rec_from AS op FROM "${verTable}" WHERE row_id = $1 AND rec_from > $2
           UNION SELECT rec_to FROM "${verTable}" WHERE row_id = $1 AND rec_to > $2) o`,
    [row, at],
  );
  const own = r.rows.filter((x) => x.type === null).map((x) => Number(x.op));
  const deletions = await deletionChanges(tx, row, at, Number.MAX_SAFE_INTEGER);
  return [...own, ...deletions.map((d) => d.op)];
}
