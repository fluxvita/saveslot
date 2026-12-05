// Which recorded value a table rebuild cannot convert (08 «失败与崩溃»): the check the
// migration's build fails on, and the same check worked out again, read only, for an item whose
// migration failed (04-contract-types `MigrationStatus`). Nothing of it is in the log of events:
// read again, it goes by the log as it is then, so a value deleted since is no longer the one named.

import type {
  CompiledSchema,
  FieldId,
  FieldValue,
  MigrationFailureCause,
  RowId,
  Seq,
} from "@fluxvita/saveslot-contract-core";
import { tableMapOf, tightenedOf } from "../apply/convert.ts";
import {
  contentThrough,
  mapsBetween,
  type SlotVersion,
  slotVersions,
  versionAt,
} from "../apply/shapes.ts";
import type { ReadTx } from "../store/ports.ts";
import { READABLE_CONTENT } from "../store/readable-content.ts";

/** A version's compiled definition and its draft's changes (metadata). */
export async function versionOf(
  tx: ReadTx,
  slot: string,
  sv: number,
): Promise<{
  compiled: CompiledSchema;
  changes: { change: string; target: Record<string, unknown>; as_never_written?: true }[];
}> {
  const r = await tx.query<{ compiled: string; changes: string | null }>(
    `SELECT c.body AS compiled, ch.body AS changes FROM schema_versions v
     JOIN content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     LEFT JOIN content ch ON ch.seq = v.compiled_seq AND ch.path = 'changes'
     WHERE v.slot_id = $1 AND v.sv = $2`,
    [slot, sv],
  );
  const x = r.rows[0];
  if (x === undefined) throw new Error(`no version ${sv} of slot ${slot}`);
  return {
    compiled: JSON.parse(x.compiled) as CompiledSchema,
    changes: x.changes === null ? [] : JSON.parse(x.changes),
  };
}

/**
 * Of `tables`, those with a `write.base` in the log: written, in the sense of 07 «从未被写入的表上改结构»
 * (a write revoked, deleted, left a candidate or awaiting confirmation still counts; a read does
 * not). It is never undone: a table written stays written.
 */
export async function writtenTables(tx: ReadTx, tables: readonly string[]): Promise<Set<string>> {
  if (tables.length === 0) return new Set();
  const r = await tx.query<{ t: string }>(
    "SELECT DISTINCT target_table AS t FROM events WHERE type = 'write.base' AND target_table = ANY($1)",
    [[...tables]] as never,
  );
  return new Set(r.rows.map((x) => x.t));
}

/**
 * The tables a switch from `current` to `next` builds from the log (`rebuilt_tables`, 09 §5.5): those
 * kept with a new physical table that were written. A table never written gets its new physical
 * table empty, in the switch itself (08 «物理做法»), and needs no migration.
 */
export function tablesToBuild(
  current: CompiledSchema,
  next: CompiledSchema,
  written: ReadonlySet<string>,
): string[] {
  return next.tables
    .filter((t) => {
      const was = current.tables.find((x) => x.id === t.id);
      return was !== undefined && was.physical.table !== t.physical.table && written.has(t.id);
    })
    .map((t) => t.id);
}

/** A recorded value that does not convert: where it is, never what it is. */
export interface Unconverted {
  readonly table: string;
  readonly field: FieldId;
  readonly row: RowId;
  readonly why: "out_of_range" | "unit_dimension";
  /** The `write.base` event that wrote it, its operation, and the path of the value's block. */
  readonly seq: number;
  readonly op: number;
  readonly path: string;
}

/**
 * The first value a `write.base` event wrote on one of `tables` that does not convert to version
 * `to`: through the switches since it was written to version `from`, then from `from` to `to`.
 * Candidates, awaiting and rejected values included, which are in no cell. In the order of the
 * tables, then of the log; undefined when every one converts. With `events`, only those written by
 * the events after `after` and up to `upTo`: what one batch of an online build checks.
 */
export async function firstUnconverted(
  tx: ReadTx,
  slot: string,
  from: { readonly sv: number; readonly compiled: CompiledSchema },
  to: { readonly compiled: CompiledSchema; readonly changes: SlotVersion["changes"] },
  tables: readonly string[],
  events?: { readonly after: number; readonly upTo: number },
): Promise<Unconverted | undefined> {
  let versions: SlotVersion[] | undefined;
  for (const t of tables) {
    const was = from.compiled.tables.find((x) => x.id === t);
    const next = to.compiled.tables.find((x) => x.id === t);
    if (was?.kind !== "base" || next?.kind !== "base") continue;
    const map = tableMapOf(was, next, tightenedOf(to.changes, t));
    // Only the fields this switch converts: the pass goes with them, not with the whole table.
    const converted = [...map.fields].flatMap(([f, m]) => (m.op === "convert" ? [f] : []));
    if (converted.length === 0) continue;
    versions ??= await slotVersions(tx, slot);
    const r = await tx.query<{
      seq: unknown;
      op: unknown;
      row: string;
      path: string;
      body: string;
    }>(
      `SELECT e.seq, e.op, e.target_row AS row, c.path, c.body
       FROM events e JOIN ${READABLE_CONTENT} c ON c.seq = e.seq
       WHERE e.type = 'write.base' AND e.target_table = $1 AND c.path LIKE 'fields/%'
         AND split_part(c.path, '/', 2) = ANY($2) AND c.body IS NOT NULL
         AND e.seq > $3 AND e.seq <= $4
       ORDER BY e.seq, c.path`,
      [t, converted as never, events?.after ?? 0, events?.upTo ?? Number.MAX_SAFE_INTEGER],
    );
    for (const x of r.rows) {
      const field = x.path.split("/")[1] as FieldId;
      const item = JSON.parse(x.body) as { value?: FieldValue };
      if (item.value === undefined) continue;
      const sv = versionAt(versions, Number(x.seq) as Seq);
      const maps = [...mapsBetween(versions, t, sv, from.sv), map];
      const c = contentThrough(maps, field, { kind: "value", value: item.value });
      if (!c.ok) {
        return {
          table: t,
          field,
          row: x.row as RowId,
          why: c.why,
          seq: Number(x.seq),
          op: Number(x.op),
          path: x.path,
        };
      }
    }
  }
  return undefined;
}

/**
 * For the failed migration of draft `draft`, the first recorded value that does not convert, worked
 * out again on the log as it is now; undefined when the migration did not fail, or failed on
 * something else (a check, a table written since, a constraint broken), or the value is gone.
 */
export async function migrationFailure(
  tx: ReadTx,
  draft: string,
): Promise<Unconverted | undefined> {
  const m = (
    await tx.query<{ slot_id: string; from_sv: number; target_sv: number; state: string }>(
      "SELECT slot_id, from_sv, target_sv, state FROM migrations WHERE draft_id = $1",
      [draft],
    )
  ).rows[0];
  if (m === undefined || m.state !== "failed") return undefined;
  const from = await versionOf(tx, m.slot_id, Number(m.from_sv));
  const to = await versionOf(tx, m.slot_id, Number(m.target_sv));
  const written = await writtenTables(
    tx,
    from.compiled.tables.map((t) => t.id),
  );
  return firstUnconverted(
    tx,
    m.slot_id,
    { sv: Number(m.from_sv), compiled: from.compiled },
    to,
    tablesToBuild(from.compiled, to.compiled, written),
  );
}

/**
 * The `schema_change` item a migration's draft waited on (04-contract-types `MigrationStatus.item`):
 * the item created by the operation that submitted the draft. None for a draft that took effect
 * by the policy, whose build started without one.
 */
export async function migrationItem(
  tx: ReadTx,
  draft: string,
): Promise<`pi_${string}` | undefined> {
  const r = await tx.query<{ item: `pi_${string}` | null }>(
    `SELECT (ci.body::jsonb ->> 'item') AS item FROM events s
     JOIN ${READABLE_CONTENT} cs ON cs.seq = s.seq AND cs.path = 'target'
     JOIN events i ON i.op = s.op AND i.type = 'item.created'
     JOIN ${READABLE_CONTENT} ci ON ci.seq = i.seq AND ci.path = 'target'
     WHERE s.type = 'schema.draft_submitted' AND (cs.body::jsonb ->> 'draft_id') = $1`,
    [draft],
  );
  return r.rows[0]?.item ?? undefined;
}

/**
 * The cause a failed migration's event recorded (09 §5.5 `schema.migration_failed`, v = 2), by the
 * migration's draft; none for one that failed without it.
 */
export async function migrationCause(
  tx: ReadTx,
  draft: string,
): Promise<MigrationFailureCause | undefined> {
  const r = await tx.query<{ cause: string | null }>(
    `SELECT (c.body::jsonb ->> 'cause') AS cause FROM migrations m
     JOIN events e ON e.type = 'schema.migration_failed'
     JOIN ${READABLE_CONTENT} c ON c.seq = e.seq AND c.path = 'target' AND (c.body::jsonb ->> 'migration_id') = m.id
     WHERE m.draft_id = $1`,
    [draft],
  );
  const cause = r.rows[0]?.cause;
  return cause == null ? undefined : (cause as MigrationFailureCause);
}

/** A slot's migration as callers are told of it (04-contract-types `MigrationStatus`, no `failure`). */
export interface SlotMigration {
  readonly target_sv: number;
  readonly state: "building" | "failed";
  /** The `schema_change` item; none for a build the policy started. */
  readonly item?: `pi_${string}`;
  readonly cause?: MigrationFailureCause;
  /** A failed one: its `schema.migration_failed` event's recorded instant. */
  readonly failedAt?: string;
}

/**
 * A slot's migration in progress, or its last one failed with no draft compiled since (04-contract-types
 * `CatalogList.slots[].migration`); none otherwise. The slot's latest migration by target version:
 * a later version (a draft compiled, a switch) leaves a failed one untold.
 */
export async function slotMigration(tx: ReadTx, slot: string): Promise<SlotMigration | undefined> {
  const m = (
    await tx.query<{ id: string; draft_id: string; target_sv: unknown; state: string }>(
      `SELECT m.id, m.draft_id, m.target_sv, m.state FROM migrations m WHERE m.slot_id = $1
       ORDER BY m.target_sv DESC LIMIT 1`,
      [slot],
    )
  ).rows[0];
  if (m === undefined || m.state === "switched") return undefined;
  const target = Number(m.target_sv);
  const item = await migrationItem(tx, m.draft_id);
  const of = item !== undefined ? { item } : {};
  if (m.state !== "failed") return { target_sv: target, state: "building", ...of };
  const later = await tx.query(
    "SELECT 1 FROM schema_versions WHERE slot_id = $1 AND sv > $2 LIMIT 1",
    [slot, target],
  );
  if (later.rows.length > 0) return undefined;
  const f = (
    await tx.query<{ cause: string | null; at: string }>(
      `SELECT (c.body::jsonb ->> 'cause') AS cause, e.at FROM events e
       JOIN ${READABLE_CONTENT} c ON c.seq = e.seq AND c.path = 'target'
         AND (c.body::jsonb ->> 'migration_id') = $1
       WHERE e.type = 'schema.migration_failed'`,
      [m.id],
    )
  ).rows[0];
  return {
    target_sv: target,
    state: "failed",
    ...of,
    ...(f?.cause != null ? { cause: f.cause as MigrationFailureCause } : {}),
    ...(f !== undefined ? { failedAt: f.at } : {}),
  };
}
