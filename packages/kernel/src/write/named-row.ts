// A row or entity another write names: as a premise's target (02-integrity-and-records «What it can
// point to»), or as the value of a ref field (04-write-and-read «Reference fields (`ref`)»). One whose
// first write a deletion took is named like any other, as long as the writes left give it.

import type {
  CompiledBaseTable,
  CompiledTable,
  EntityId,
  RowId,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { type RowState, stateFromRecord } from "../judge/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { restoreHistory } from "../store/restore-point.ts";
import { existsWithRevokesAside } from "./gone-row.ts";
import { tableShape } from "./plan.ts";
import { rowEvents, rowTable } from "./reads.ts";
import { readRowRecords } from "./row-as-given.ts";
import { recordsInShape } from "./switched.ts";

/**
 * A row or entity of `t` as a write judges it (./row-as-given.ts): on the state pending deletions
 * leave, or as the log last gave it.
 */
export async function namedState(tx: ReadTx, t: CompiledBaseTable, id: string): Promise<RowState> {
  const shape = tableShape(t);
  const ctx = {
    table: t.id,
    target: t.time.type === "state" ? { entity: id as EntityId } : { row: id as RowId },
    shape,
    granularity: t.time.type === "state" ? t.time.granularity : "date",
    restores: await restoreHistory(tx),
  } as const;
  const { records } = await readRowRecords(tx, ctx, id, await rowEvents(tx, t.id, id));
  return stateFromRecord(shape, await recordsInShape(tx, t.id, id, records));
}

/**
 * The table row or entity `id` is in, and its state where that was read to tell; none when there is
 * no such row. The register of first writes names it (`rowTable`), but for a row no write creates
 * any longer: that one is looked for in `among`, by its writes, and is there when it reads with the
 * revokes in effect set aside, as a registered row revoked is.
 */
export async function namedRow(
  tx: ReadTx,
  id: string,
  among: readonly CompiledTable[],
): Promise<{ readonly table: TableId; readonly state?: RowState } | undefined> {
  const registered = await rowTable(tx, id);
  if (registered !== undefined) return { table: registered as TableId };
  const base = among.filter((t): t is CompiledBaseTable => t.kind === "base");
  const r = await tx.query<{ t: string }>(
    `SELECT target_table AS t FROM log_events
     WHERE target_table = ANY($1) AND target_row = $2 AND type = 'write.base' LIMIT 1`,
    [base.map((t) => t.id), id] as never,
  );
  const t = base.find((x) => x.id === r.rows[0]?.t);
  if (t === undefined) return undefined;
  const state = await namedState(tx, t, id);
  return existsWithRevokesAside(state) ? { table: t.id, state } : undefined;
}
