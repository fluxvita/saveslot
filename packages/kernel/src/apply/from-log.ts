// Rows of the business tables put back to what the log gives, with no event (03-deletion
// «Cancelling a deletion and the grace period»): for a cancellation that stopped where a row's open
// version cells are not what the log gives, lost or changed by something other than an operation.
//
// A row is read as a cancellation of no deletion reads it: every item's judgement and content from
// its events' blocks and the restatements in force, those a pending deletion lists left out. The
// source table and the version table are what may be damaged, and say nothing here. What the row
// settles to is what a replay of the log holds: it is settled by the definition in effect when an
// event settled it last, not by the one of now, and a field made optional since is left for the next
// event to settle, as in a replay (./loosened.ts).
//
// Which rows are damaged is told by the open cells alone. One whose cells are what the log gives is
// left as it is: then something else stopped the cancellation, a result not listed by a defect of
// this kernel, say, which must not be passed over, as a replay of the log would stop there too.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { readTail } from "../log/log.ts";
import { CONTRIBUTION } from "../store/erased.ts";
import { physical } from "../store/layout.ts";
import type { ReadTx, Tx } from "../store/ports.ts";
import { readDeletion, write } from "./apply.ts";
import { type DeletionRow, planRowFromLog } from "./deletion.ts";
import { keyedTable } from "./key-fields.ts";
import { listingsBefore } from "./loosened.ts";
import type { Change } from "./model.ts";
import { type SlotVersion, slotVersions, versionAt } from "./shapes.ts";

/** A row or entity of a base table. */
export interface RowOf {
  readonly table: string;
  readonly id: string;
}

/** A row as the log gives it, and what makes its tables that. */
export interface RowFromLog extends RowOf {
  /** Its open cells are not what the log gives. */
  readonly damaged: boolean;
  readonly seq: Seq;
  readonly row: DeletionRow;
  /** The operation that settled the row last: the cells put back are its. */
  readonly op: Seq;
  readonly changes: readonly Change[];
}

/** Each of `rows` that was written to. Reads only. */
export async function rowsFromLog(
  tx: ReadTx,
  slot: string,
  rows: readonly RowOf[],
): Promise<RowFromLog[]> {
  const seq = (((await readTail(tx))?.seq ?? 0) + 1) as Seq;
  const present = Object.fromEntries(
    rows.map((r, i) => [`results/${i}/target`, { table: r.table, row: r.id }]),
  );
  const read = await readDeletion(
    tx,
    { seq, header: { slot }, blocks: new Map() },
    { type: "deletion.cancelled", present, paths: [] },
    { seq: 0 as Seq, positions: [], fromLog: true },
  );
  const versions = await slotVersions(tx, slot);
  const out: RowFromLog[] = [];
  for (const row of read.rows) {
    if (row.events.length === 0) continue;
    const last = await settledLast(tx, slot, versions, row, seq);
    const plan = planRowFromLog(seq, row, read.listed ?? new Set(), last);
    out.push({ table: row.table.id, id: row.rowId, seq, row, op: last.op, ...plan });
  }
  return out;
}

/**
 * The event that settled a row last: a write to it, a deletion or a cancellation that touched it, a
 * `values.resettled` that lists it, or the switch that built the table it is in; and the definition
 * in effect then.
 */
async function settledLast(
  tx: ReadTx,
  slot: string,
  versions: readonly SlotVersion[],
  row: DeletionRow,
  before: Seq,
) {
  const of = (v: SlotVersion | undefined) => {
    const t = v?.compiled.tables.find((x) => x.id === row.table.id);
    return t?.kind === "base" && t.physical.table === row.table.physical.table ? t : undefined;
  };
  const touched = await tx.query<{ seq: unknown }>(
    `SELECT max(e.seq) AS seq FROM log_events e
     WHERE e.slot = $1 AND e.type IN ('deletion.confirmed', 'deletion.cancelled') AND EXISTS (
       SELECT 1 FROM log_content q, jsonb_array_elements(q.body::jsonb) AS pos
       WHERE q.path = 'positions' AND q.body IS NOT NULL
         AND q.seq = CASE WHEN e.type = 'deletion.confirmed' THEN e.seq ELSE
           (SELECT d.confirmed_seq FROM log_content t JOIN deletions d
              ON d.id = (t.body::jsonb ->> 'deletion')
            WHERE t.seq = e.seq AND t.path = 'target') END
         AND (pos ->> 'seq')::bigint = ANY($2) AND (pos ->> 'path') ~ $3)`,
    [slot, row.events.map((e) => e.seq), CONTRIBUTION.source] as never,
  );
  const seq = Math.max(
    row.events.at(-1)?.seq ?? 0,
    Number(touched.rows[0]?.seq ?? 0),
    (await listingsBefore(tx, row.table.id, before)()).get(row.rowId) ?? 0,
    versions.find((v) => of(v) !== undefined)?.switchedSeq ?? 0,
  ) as Seq;
  const e = await tx.query<{ type: string; op: unknown }>(
    "SELECT type, op FROM log_events WHERE seq = $1",
    [seq],
  );
  const type = e.rows[0]?.type;
  const target = row.events.find((x) => x.seq === seq)?.blocks["target"] as
    | { readonly intent?: string }
    | undefined;
  return {
    by: of(versions.find((v) => v.sv === versionAt(versions, seq))) ?? row.table,
    op: Number(e.rows[0]?.op ?? seq) as Seq,
    intent:
      target?.intent ??
      (type === "deletion.confirmed"
        ? "deletion"
        : type === "deletion.cancelled"
          ? "deletion_cancelled"
          : type === "values.resettled"
            ? "values_repair"
            : "schema_switch"),
  };
}

/** Puts the damaged rows of `rows` back to what the log gives; how many there were. `all`: tests only. */
export async function settleFromLog(
  tx: Tx,
  slot: string,
  rows: readonly RowOf[],
  all = false,
): Promise<number> {
  const damaged = (await rowsFromLog(tx, slot, rows)).filter((d) => all || d.damaged);
  for (const d of damaged) {
    // A cell opened after the operation that settled the row last is none the log gives.
    await tx.query(
      `DELETE FROM ${physical(d.row.table).versions} WHERE row_id = $1 AND rec_to IS NULL AND rec_from > $2`,
      [d.id, d.op],
    );
    const changes = d.changes.map((c) =>
      c.kind === "cells" ? { ...c, close: c.close.filter((x) => x.rec_from <= d.op) } : c,
    );
    for (const c of changes) await write(tx, d.seq, c);
    if (d.row.origin === null) await putOriginBack(tx, slot, d);
  }
  return damaged.length;
}

/** The register's first creation of a row it has lost, as the log's events left it, in order. */
async function putOriginBack(tx: Tx, slot: string, d: RowFromLog): Promise<void> {
  const own = d.row.events.map((e) => e.seq);
  const again = await tx.query<{ seq: unknown; body: string }>(
    `SELECT e.seq, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.slot = $1 AND e.type IN ('deletion.confirmed', 'deletion.cancelled')
       AND c.path LIKE 'recreated/%' AND c.body IS NOT NULL
       AND (c.body::jsonb ->> 'event')::bigint = ANY($2)
     ORDER BY e.seq`,
    [slot, own] as never,
  );
  const said = [
    ...d.row.events.flatMap((e) =>
      (e.blocks["target"] as { created?: boolean } | undefined)?.created === true
        ? [{ at: e.seq as number, event: e.seq, created: true }]
        : [],
    ),
    ...again.rows.map((x) => {
      const b = JSON.parse(x.body) as { event: Seq; created: boolean };
      return { at: Number(x.seq), event: b.event, created: b.created };
    }),
  ].sort((a, b) => a.at - b.at);
  let origin: Seq | undefined;
  // One event may take the mark from one write and give it to another, in either order of blocks.
  for (const at of new Set(said.map((x) => x.at))) {
    const here = said.filter((x) => x.at === at);
    if (here.some((x) => !x.created && x.event === origin)) origin = undefined;
    origin = here.find((x) => x.created)?.event ?? origin;
  }
  if (origin === undefined) return;
  await write(tx, d.seq, {
    kind: "row_origin",
    row_id: d.id,
    table_id: d.table,
    seq: origin,
  });
  if (keyedTable(d.row.table))
    await write(tx, d.seq, { kind: "entity_key", table: d.row.table, entity: d.id });
}
