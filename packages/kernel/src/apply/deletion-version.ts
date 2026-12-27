// The `v` of a deletion by source and of its cancellation (09-event-format §5.9 «The `v` of a
// per-source deletion»): higher where replaying the event takes the rules of a later release. Worked
// out alike for the event appended and for the one applied, from metadata and the schema at it, so
// that it is the same once everything the deletion lists has been cleared.

import type { JsonValue, Seq } from "@fluxvita/saveslot-contract-core";
import { CONTRIBUTION } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { slotVersions } from "./shapes.ts";

type Blocks = Readonly<Record<string, JsonValue>>;
const RESULT_TARGET = /^results\/\d+\/target$/;

/** The metadata of the deletion confirmed at `seq` that says which rows it touched. */
export async function deletionMetadata(tx: ReadTx, seq: Seq): Promise<Blocks> {
  const r = await tx.query<{ path: string; body: string }>(
    `SELECT path, body FROM log_content WHERE seq = $1 AND body IS NOT NULL
     AND (path = 'positions' OR path LIKE 'results/%/target')`,
    [seq],
  );
  return Object.fromEntries(r.rows.map((x) => [x.path, JSON.parse(x.body)]));
}

/**
 * The `v` of a deletion or a cancellation of `slot` before it is applied. `events`: its blocks, and
 * for a cancellation those of the deletion it cancels.
 */
export async function deletionVersion(
  tx: ReadTx,
  type: "deletion.confirmed" | "deletion.cancelled",
  slot: string,
  events: readonly Blocks[],
): Promise<number> {
  const tables = new Set<string>();
  const seqs = new Set<Seq>();
  for (const blocks of events) {
    for (const x of (blocks["positions"] ?? []) as unknown as readonly { seq: Seq; path: string }[])
      if (CONTRIBUTION.test(x.path)) seqs.add(x.seq);
    for (const [path, t] of Object.entries(blocks))
      if (RESULT_TARGET.test(path)) tables.add((t as unknown as { table: string }).table);
  }
  if (seqs.size > 0) {
    const r = await tx.query<{ target_table: string }>(
      `SELECT DISTINCT target_table FROM log_events WHERE type = 'write.base' AND seq = ANY($1)`,
      [[...seqs]] as never,
    );
    for (const x of r.rows) tables.add(x.target_table);
  }
  const current = (await slotVersions(tx, slot)).at(-1)?.compiled.tables ?? [];
  const base = new Set<string>(current.filter((t) => t.kind === "base").map((t) => t.id));
  const later = [...tables].some((t) => !base.has(t));
  return type === "deletion.confirmed" ? (later ? 3 : 1) : later ? 2 : 1;
}
