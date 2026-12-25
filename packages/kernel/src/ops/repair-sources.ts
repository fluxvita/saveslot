// Repairing, on opening a tenant, the source table rows a cancellation of an earlier release left
// (03-deletion «Cancelling a deletion and the grace period»): a revoke another deletion took away
// stayed in `base_sources`, and once that deletion was carried out every write to the row was refused.
//
// Looked for at every opening, by a plain read: the rows a cancellation worked out again (those the
// cancelled deletion's list is on, and those its results name), and of those the ones with an item whose own interval block a deletion lists or cleared. Such an item is a
// leftover only where the log does not give it any more, so each of those rows is read from the log
// as a write reads it. Only where one has a leftover is the write lock taken, and everything looked
// for again under it. What is written is rebuilt from the log alone (apply/drop-items.ts); no event,
// so the log's end, the high water mark and every `ver` stay. A row that cannot be put right is left
// as it is and reported: the tenant opens.

import type {
  CompiledBaseTable,
  CompiledSchema,
  EntityId,
  RowId,
} from "@fluxvita/saveslot-contract-core";
import { dropItems } from "../apply/drop-items.ts";
import { slotVersions } from "../apply/shapes.ts";
import { type ItemRef, stateFromRecord } from "../judge/index.ts";
import type { ReadTx, TenantStore } from "../store/ports.ts";
import { restoreHistory } from "../store/restore-point.ts";
import { sourceAndLog } from "../write/pipeline.ts";
import { tableShape } from "../write/plan.ts";
import { rowEvents } from "../write/reads.ts";
import type { RowContext } from "../write/record.ts";
import { readRowRecords } from "../write/row-as-given.ts";
import { recordsInShape } from "../write/switched.ts";

interface Suspect {
  readonly slot: string;
  readonly table: string;
  readonly id: string;
}

interface Leftover extends Suspect {
  readonly sv: number;
  readonly compiled: CompiledBaseTable;
  readonly drop: readonly ItemRef[];
}

/** What an opening repaired. */
export interface SourcesRepaired {
  /** The rows and entities put right, by ID. */
  readonly repaired: readonly string[];
  /** Those whose source table differs from the log in a way this does not put right, by ID. */
  readonly failed: readonly { readonly id: string; readonly error?: unknown }[];
}

/**
 * The rows that can have a leftover. The lateral subquery is kept apart (`OFFSET 0`) so that
 * `base_sources` is read by row for the rows named, never whole, without statistics too.
 */
async function suspects(tx: ReadTx): Promise<Suspect[]> {
  const r = await tx.query<{ slot: string; table_id: string; id: string }>(
    `WITH named AS MATERIALIZED (
       SELECT DISTINCT e.slot, c.body::jsonb ->> 'table' AS table_id,
         COALESCE(c.body::jsonb ->> 'entity', c.body::jsonb ->> 'row') AS id
       FROM (
         SELECT x.seq, c.path FROM log_events x JOIN log_content c ON c.seq = x.seq
           AND c.path LIKE 'results/%/target' WHERE x.type = 'deletion.cancelled'
         UNION
         SELECT DISTINCT (q.value ->> 'seq')::bigint, 'target' FROM deletions d
           JOIN log_content l ON l.seq = d.confirmed_seq AND l.path = 'positions'
           CROSS JOIN LATERAL jsonb_array_elements(l.body::jsonb) q
         WHERE d.state = 'cancelled' AND d.kind <> 'slot' AND l.body IS NOT NULL
       ) a JOIN log_events e ON e.seq = a.seq
         JOIN log_content c ON c.seq = a.seq AND c.path = a.path AND c.body IS NOT NULL
       WHERE COALESCE(c.body::jsonb ->> 'entity', c.body::jsonb ->> 'row') IS NOT NULL)
     SELECT DISTINCT n.slot, n.table_id, n.id FROM named n
     CROSS JOIN LATERAL (SELECT * FROM base_sources b WHERE b.row_id = n.id OFFSET 0) b
     WHERE b.given_seq IS NULL AND b.source_kind <> 'schema_const'
       AND (EXISTS (SELECT 1 FROM pending_blocks p
              WHERE p.seq = b.event_seq AND p.path = 'span/' || b.field_id || '/' || b.k)
         OR EXISTS (SELECT 1 FROM log_content l WHERE l.seq = b.event_seq
              AND l.path = 'span/' || b.field_id || '/' || b.k AND l.removed_by IS NOT NULL))
     ORDER BY n.id`,
  );
  return r.rows.map((x) => ({ slot: x.slot, table: x.table_id, id: x.id }));
}

/** The leftovers of the suspect rows; a row that cannot be read or differs otherwise is `failed`. */
async function leftovers(
  tx: ReadTx,
): Promise<{ left: Leftover[]; failed: SourcesRepaired["failed"][number][] }> {
  const left: Leftover[] = [];
  const failed: SourcesRepaired["failed"][number][] = [];
  const rows = await suspects(tx);
  if (rows.length === 0) return { left, failed };
  const restores = await restoreHistory(tx);
  const current = new Map<string, { sv: number; compiled: CompiledSchema } | undefined>();
  for (const s of rows) {
    if (!current.has(s.slot)) current.set(s.slot, (await slotVersions(tx, s.slot)).at(-1));
    const v = current.get(s.slot);
    const compiled = v?.compiled.tables.find((t) => t.id === s.table);
    // The slot or the table is gone: no write reaches the row.
    if (v === undefined || compiled?.kind !== "base") continue;
    const state = compiled.time.type === "state";
    const ctx: RowContext = {
      table: compiled.id,
      target: state ? { entity: s.id as EntityId } : { row: s.id as RowId },
      shape: tableShape(compiled),
      granularity: compiled.time.type === "state" ? compiled.time.granularity : "date",
      restores,
    };
    try {
      const events = await rowEvents(tx, compiled.id, s.id, { ownOpsOnly: true });
      const { records } = await readRowRecords(tx, ctx, s.id, events);
      const read = await sourceAndLog(
        tx,
        ctx,
        s.id,
        s.slot,
        stateFromRecord(ctx.shape, await recordsInShape(tx, compiled.id, s.id, records)),
      );
      const over = [...read.stored].filter(([k]) => !read.read.has(k)).map(([, x]) => x);
      // Only what is there too much is a leftover; an item missing or with another interval is not.
      const refs = new Set([...read.read.values()].map((x) => `${x.event}/${x.target}/${x.k}`));
      if (
        [...read.read.keys()].some((k) => !read.stored.has(k)) ||
        over.some((x) => refs.has(`${x.event}/${x.target}/${x.k}`))
      )
        failed.push({ id: s.id });
      else if (over.length > 0) left.push({ ...s, sv: v.sv, compiled, drop: over });
    } catch (error) {
      failed.push({ id: s.id, error });
    }
  }
  return { left, failed };
}

/**
 * `openTenant`, after the deletion registry is reconciled and before the deletions that fell due are
 * carried out. Not for a frozen tenant. Two processes opening the tenant at once: the second waits
 * for the lock, finds nothing left and writes nothing.
 */
export async function repairSources(store: TenantStore): Promise<SourcesRepaired> {
  const first = await store.read(leftovers);
  if (first.left.length === 0) return { repaired: [], failed: first.failed };
  return store.write(async (tx) => {
    const { left, failed } = await leftovers(tx);
    const repaired: string[] = [];
    for (const x of left) {
      const o = { slot: x.slot, sv: x.sv, table: x.compiled, rowId: x.id, drop: x.drop };
      if (await dropItems(tx, o)) repaired.push(x.id);
      else failed.push({ id: x.id });
    }
    return { repaired, failed };
  });
}
