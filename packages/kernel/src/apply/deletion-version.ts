// The `v` of a deletion by source and of its cancellation (09-event-format §5.9 «The `v` of a
// per-source deletion»): higher where replaying the event takes the rules of a later release. Worked
// out alike for the event appended and for the one applied, from metadata and the schema at it, so
// that it is the same once everything the deletion lists has been cleared. And the rows a deletion
// touched, by the same metadata.

import type { JsonValue, Seq } from "@fluxvita/saveslot-contract-core";
import { CONTRIBUTION } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { rebuildsOf, type SlotVersion, slotVersions } from "./shapes.ts";

type Blocks = Readonly<Record<string, JsonValue>>;
const RESULT_TARGET = /^results\/\d+\/target$/;
/** The path of a premise declaration's business time (09 §5.7). */
export const PREMISE_TIME = /^ops\/(\d+)\/premise_valid\/(\d+)$/;

/** Whether a deletion's metadata lists a premise declaration's business time. */
const listsPremiseTime = (blocks: Blocks): boolean =>
  ((blocks["positions"] ?? []) as unknown as readonly { path: string }[]).some((x) =>
    PREMISE_TIME.test(x.path),
  );

/**
 * The metadata of the deletion or cancellation at `seq` that says which rows it touched, and its
 * `target`.
 */
export async function deletionMetadata(tx: ReadTx, seq: Seq): Promise<Blocks> {
  const r = await tx.query<{ path: string; body: string }>(
    `SELECT path, body FROM log_content WHERE seq = $1 AND body IS NOT NULL
     AND (path IN ('positions', 'target') OR path LIKE 'results/%/target')`,
    [seq],
  );
  return Object.fromEntries(r.rows.map((x) => [x.path, JSON.parse(x.body)]));
}

/**
 * The rows and entities the deletions of `events` touched, by ID, each with its table: those with a
 * contribution in `positions`, and those of `results/<k>/target`.
 */
export async function rowsTouched(
  tx: ReadTx,
  events: readonly Blocks[],
): Promise<ReadonlyMap<string, string>> {
  const rows = new Map<string, string>();
  const seqs = new Set<Seq>();
  for (const blocks of events) {
    for (const x of (blocks["positions"] ?? []) as unknown as readonly { seq: Seq; path: string }[])
      if (CONTRIBUTION.test(x.path)) seqs.add(x.seq);
    for (const [path, t] of Object.entries(blocks))
      if (RESULT_TARGET.test(path)) {
        const x = t as unknown as { table: string; row?: string; entity?: string };
        rows.set((x.row ?? x.entity) as string, x.table);
      }
  }
  if (seqs.size > 0) {
    const r = await tx.query<{ target_table: string; target_row: string }>(
      `SELECT DISTINCT target_table, target_row FROM log_events WHERE type = 'write.base' AND seq = ANY($1)`,
      [[...seqs]] as never,
    );
    for (const x of r.rows) rows.set(x.target_row, x.target_table);
  }
  return rows;
}

/** The deletions by source pending at this point of the log that touched each row, by its ID. */
export async function pendingByRow(tx: ReadTx): Promise<ReadonlyMap<string, readonly string[]>> {
  const pending = await tx.query<{ id: string; confirmed_seq: unknown }>(
    `SELECT id, confirmed_seq FROM deletions
     WHERE state = 'pending' AND kind = 'privacy' ORDER BY confirmed_seq`,
  );
  const by = new Map<string, string[]>();
  for (const d of pending.rows)
    for (const row of (
      await rowsTouched(tx, [await deletionMetadata(tx, Number(d.confirmed_seq) as Seq)])
    ).keys())
      by.set(row, [...(by.get(row) ?? []), d.id]);
  return by;
}

/**
 * The `v` of a deletion or a cancellation of `slot` before it is applied. `events`: its blocks, and
 * for a cancellation those of the deletion it cancels. `rebuilt`: higher only because a row touched
 * was written before a switch that rebuilt its table (the second case), which an earlier version
 * wrote at `v` = 1; one listing a premise declaration's business time (the third) none ever wrote.
 */
export async function deletionVersion(
  tx: ReadTx,
  type: "deletion.confirmed" | "deletion.cancelled",
  slot: string,
  events: readonly Blocks[],
): Promise<{ readonly v: number; readonly rebuilt: boolean }> {
  const rows = await rowsTouched(tx, events);
  const tables = new Set(rows.values());
  const versions = await slotVersions(tx, slot);
  const current = versions.at(-1)?.compiled.tables ?? [];
  const base = new Set<string>(current.filter((t) => t.kind === "base").map((t) => t.id));
  const dropped = [...tables].some((t) => !base.has(t));
  const rebuilt = !dropped && (await writtenBeforeRebuild(tx, versions, tables, rows));
  const higher = type === "deletion.confirmed" ? 3 : 2;
  const premise = events.some(listsPremiseTime);
  return { v: dropped || rebuilt || premise ? higher : 1, rebuilt: rebuilt && !premise };
}

/**
 * Whether one of `rows` has a `write.base` before the last switch that rebuilt its table: by the
 * log, not the source table, which a deletion still pending may have emptied of all of them.
 */
async function writtenBeforeRebuild(
  tx: ReadTx,
  versions: readonly SlotVersion[],
  tables: ReadonlySet<string>,
  rows: ReadonlyMap<string, string>,
): Promise<boolean> {
  for (const table of tables) {
    const last = rebuildsOf(versions, table).at(-1)?.at.switchedSeq;
    const ids = [...rows].filter(([, t]) => t === table).map(([id]) => id);
    if (last === undefined || ids.length === 0) continue;
    const r = await tx.query(
      `SELECT 1 FROM log_events WHERE type = 'write.base' AND target_table = $1
         AND target_row = ANY($2) AND seq < $3 LIMIT 1`,
      [table, ids, last] as never,
    );
    if (r.rows.length > 0) return true;
  }
  return false;
}
