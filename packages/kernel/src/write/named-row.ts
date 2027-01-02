// A row or entity another write names: as a premise's target (02-integrity-and-records «What it can
// point to»), or as the value of a ref field (04-write-and-read «Reference fields (`ref`)»). One whose
// first write a deletion took is named like any other, as long as the writes left give it.

import type {
  CompiledBaseTable,
  CompiledTable,
  EntityId,
  RowId,
  Seq,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { versionsOfTable } from "../apply/entity-keys.ts";
import { askingOtherwise, definitionsSettling, listingsBefore } from "../apply/loosened.ts";
import { type RowState, stateFromRecord } from "../judge/index.ts";
import { physical } from "../store/layout.ts";
import type { ReadTx } from "../store/ports.ts";
import { restoreHistory } from "../store/restore-point.ts";
import { existsWithRevokesAside } from "./gone-row.ts";
import { tableShape } from "./plan.ts";
import { rowEvents, rowTable } from "./reads.ts";
import { readRowRecords } from "./row-as-given.ts";
import { recordsInShape } from "./switched.ts";

/** A row's records as a write judges them (./row-as-given.ts), in the shape of `t`. */
async function namedRecords(tx: ReadTx, t: CompiledBaseTable, id: string) {
  const ctx = {
    table: t.id,
    target: t.time.type === "state" ? { entity: id as EntityId } : { row: id as RowId },
    shape: tableShape(t),
    granularity: t.time.type === "state" ? t.time.granularity : "date",
    restores: await restoreHistory(tx),
  } as const;
  const { records } = await readRowRecords(tx, ctx, id, await rowEvents(tx, t.id, id));
  return recordsInShape(tx, t.id, id, records);
}

/**
 * A row or entity of `t` as a write judges it: on the state pending deletions leave, or as the log
 * last gave it.
 */
export async function namedState(tx: ReadTx, t: CompiledBaseTable, id: string): Promise<RowState> {
  return stateFromRecord(tableShape(t), await namedRecords(tx, t, id));
}

/** Whether the table has the row, not revoked, or the entity with a value over some stretch. */
async function reads(tx: ReadTx, t: CompiledBaseTable, id: string): Promise<boolean> {
  const where = t.time.type === "state" ? "entity_id = $1" : "row_id = $1 AND NOT revoked";
  const r = await tx.query(`SELECT 1 FROM ${physical(t).business} WHERE ${where} LIMIT 1`, [id]);
  return r.rows.length > 0;
}

/**
 * Whether a row no write creates any longer, and which does not read, is there but for the revokes
 * in effect. By the definition it was last recomputed under as well as by the one of now: one that
 * asks for less does not bring back a row a deletion took away (03-deletion «Replay rules», the
 * existence of a row or entity).
 */
async function onlyRevoked(
  tx: ReadTx,
  t: CompiledBaseTable,
  id: string,
): Promise<RowState | undefined> {
  const records = await namedRecords(tx, t, id);
  const shape = tableShape(t);
  const state = stateFromRecord(shape, records);
  if (!existsWithRevokesAside(state)) return undefined;
  const versions = await versionsOfTable(tx, t.id);
  const end = Number.MAX_SAFE_INTEGER as Seq;
  const since = await definitionsSettling(
    tx,
    versions,
    t,
    t.physical.table,
    versions.at(-1)?.sv ?? 0,
    id,
    end,
    listingsBefore(tx, t.id, end),
  );
  const held = askingOtherwise(since, t).every((x) =>
    existsWithRevokesAside(stateFromRecord({ ...shape, valued: tableShape(x).valued }, records)),
  );
  return held ? state : undefined;
}

/**
 * The table row or entity `id` is in, and its state where that was read to tell; none when there is
 * no such row. The register of first writes names it (`rowTable`), but for a row no write creates
 * any longer: that one is looked for in `among`, by its writes, and is there when it reads, or when
 * only a revoke keeps it from it, as a registered row revoked is there.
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
  if (await reads(tx, t, id)) return { table: t.id };
  const state = await onlyRevoked(tx, t, id);
  return state === undefined ? undefined : { table: t.id, state };
}
