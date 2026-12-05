// A migration's build state (03-data-model/08-schema-migration «构建状态», «追平», «失败与崩溃»:
// «重试的上限计的是没有进展的次数», «切换另记、另计»; 02-architecture §8 `migration_builds`,
// `migration_build_rows`). Local (c) state, with the new version's tables it builds: committed with
// every batch, lost, the build starts again from the migration started in the log.
//
// What is here: reading and writing that state in a transaction the caller holds under the tenant's
// write lock, and the pure judgements on it (a recorded conversion semantics or time zone database
// against this process's; a begin mark left uncleared, counted, given back or waited on). When to
// call which is the batches' and the switch's (./migration-build.ts).

import { canonicalize, type JsonValue } from "@fluxvita/saveslot-contract-core";
import type { ReadTx, Tx } from "../store/ports.ts";

/**
 * The version of the conversion by row (apply/rebuild.ts). Incremented only when a defect that made
 * a converted row wrong is fixed: a build recorded with an older one is thrown away and started
 * again, one recorded with a newer one is left to a newer process (08 «按转换的语义重来，不按程序
 * 版本»).
 */
export const CONVERSION_SEMANTICS = 1;

/** How long a mark begun under another connection may stay before it counts (08: 30 s + detection). */
export const MARK_COUNT_AFTER_MS = 120_000;

/** Batches without progress, or switches, in a row before the migration fails (08). */
export const NO_PROGRESS_LIMIT = 3;
export const SWITCH_FAILURE_LIMIT = 3;

/** Who began a batch or a switch: the process instance, and in server mode its control connection. */
export interface MarkOwner {
  readonly process: string;
  /** The control database connection's number in that process; none in local mode. */
  readonly connection?: number;
}

/** A batch or switch begun and not committed (yet). */
export interface BuildMark extends MarkOwner {
  /** When it was begun. */
  readonly at: string;
  /** When a process other than its owner's connection first saw it still there. */
  readonly seen?: string;
}

export type MarkKind = "batch" | "switch";

export interface BuildState {
  readonly migration: string;
  readonly slot: string;
  /** Per rebuilt table ID, the last row (entity on a state table) ID converted; null: none yet. */
  readonly progress: Readonly<Record<string, string | null>>;
  /** The values written on the rebuilt tables checked up to this event. */
  readonly checkedSeq: number;
  readonly batchMark?: BuildMark;
  readonly batchFailures: number;
  readonly switchMark?: BuildMark;
  readonly switchFailures: number;
  readonly catchUpRounds: number;
  readonly semantics: number;
  readonly tzdb: string;
}

interface BuildRow {
  migration_id: string;
  slot_id: string;
  progress: string;
  checked_seq: string | number;
  batch_mark: string | null;
  batch_failures: number;
  switch_mark: string | null;
  switch_failures: number;
  catch_up_rounds: number;
  semantics: number;
  tzdb_version: string;
}

const markOf = (x: string | null): BuildMark | undefined =>
  x === null ? undefined : (JSON.parse(x) as BuildMark);

/** JCS of a flat object, its undefined members left out, as the other JCS columns of the store. */
const jcs = (o: Readonly<Record<string, string | number | null | undefined>>): string =>
  canonicalize(
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as JsonValue,
  );

/** The build state of migration `id`, if any. */
export async function readBuildState(tx: ReadTx, id: string): Promise<BuildState | undefined> {
  const r = await tx.query<BuildRow>("SELECT * FROM migration_builds WHERE migration_id = $1", [
    id,
  ]);
  const x = r.rows[0];
  if (x === undefined) return undefined;
  const batchMark = markOf(x.batch_mark);
  const switchMark = markOf(x.switch_mark);
  return {
    migration: x.migration_id,
    slot: x.slot_id,
    progress: JSON.parse(x.progress) as Record<string, string | null>,
    checkedSeq: Number(x.checked_seq),
    ...(batchMark !== undefined ? { batchMark } : {}),
    batchFailures: x.batch_failures,
    ...(switchMark !== undefined ? { switchMark } : {}),
    switchFailures: x.switch_failures,
    catchUpRounds: x.catch_up_rounds,
    semantics: x.semantics,
    tzdb: x.tzdb_version,
  };
}

/** The migrations with a build state, by ID. */
export async function buildStates(tx: ReadTx): Promise<string[]> {
  const r = await tx.query<{ migration_id: string }>(
    "SELECT migration_id FROM migration_builds ORDER BY migration_id",
  );
  return r.rows.map((x) => x.migration_id);
}

/**
 * A new build state for migration `id` on `slot`: no row of `tables` converted yet, the values
 * checked up to `checkedSeq`, built with this process's conversion semantics and time zone database.
 */
export async function startBuildState(
  tx: Tx,
  o: {
    readonly migration: string;
    readonly slot: string;
    readonly tables: readonly string[];
    readonly checkedSeq: number;
    readonly tzdb: string;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO migration_builds (migration_id, slot_id, progress, checked_seq, semantics, tzdb_version)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      o.migration,
      o.slot,
      jcs(Object.fromEntries(o.tables.map((t) => [t, null]))),
      o.checkedSeq,
      CONVERSION_SEMANTICS,
      o.tzdb,
    ],
  );
}

/** Migration `id`'s build state gone, rows and all (its tables are the caller's to drop). */
export async function dropBuildState(tx: Tx, id: string): Promise<void> {
  await tx.query("DELETE FROM migration_build_rows WHERE migration_id = $1", [id]);
  await tx.query("DELETE FROM migration_builds WHERE migration_id = $1", [id]);
}

/**
 * How a recorded build stands against this process (08 «按转换的语义重来，不按程序版本»): `same`, carried on;
 * `older`, thrown away and built again; `newer`, left as it is for a newer process. A newer
 * semantics or time zone database on either side wins over an older one on the other: this process
 * cannot build what a newer one would.
 */
export function buildVersionVerdict(
  recorded: { readonly semantics: number; readonly tzdb: string },
  mine: { readonly semantics: number; readonly tzdb: string },
): "same" | "older" | "newer" {
  const cmp = (a: number | string, b: number | string) => (a < b ? -1 : a > b ? 1 : 0);
  const s = cmp(recorded.semantics, mine.semantics);
  const z = cmp(recorded.tzdb, mine.tzdb);
  if (s > 0 || z > 0) return "newer";
  if (s < 0 || z < 0) return "older";
  return "same";
}

/**
 * A batch committed: `table`'s progress to `target` and/or the values checked to `checkedSeq`, its
 * begin mark cleared and the batches without progress back to zero. In the batch's transaction.
 */
export async function advanceBuild(
  tx: Tx,
  id: string,
  o: {
    readonly table?: string;
    readonly target?: string;
    readonly checkedSeq?: number;
    readonly catchUpRound?: boolean;
  },
): Promise<void> {
  const s = await readBuildState(tx, id);
  if (s === undefined) throw new Error(`no build state for migration ${id}`);
  const progress =
    o.table === undefined || o.target === undefined
      ? s.progress
      : { ...s.progress, [o.table]: o.target };
  await tx.query(
    `UPDATE migration_builds SET progress = $2, checked_seq = $3, batch_mark = NULL,
       batch_failures = 0, catch_up_rounds = catch_up_rounds + $4
     WHERE migration_id = $1`,
    [id, jcs(progress), o.checkedSeq ?? s.checkedSeq, o.catchUpRound === true ? 1 : 0],
  );
}

/**
 * Rows of `table` changed since they were converted, marked to be converted again (08 «追平»):
 * those at or before the table's progress only; a row after it is converted as it is when its turn
 * comes. Returns the number marked. `apply`'s writing layer calls it for a slot with a build state.
 */
export async function markPending(
  tx: Tx,
  id: string,
  table: string,
  targets: readonly string[],
): Promise<number> {
  const s = await readBuildState(tx, id);
  const upTo = s?.progress[table];
  if (upTo == null) return 0;
  const before = [...new Set(targets)].filter((t) => t <= upTo);
  if (before.length === 0) return 0;
  await tx.query(
    `INSERT INTO migration_build_rows (migration_id, table_id, target, pending)
     SELECT $1, $2, t, TRUE FROM unnest($3::text[]) AS t
     ON CONFLICT (migration_id, table_id, target) DO UPDATE SET pending = TRUE`,
    [id, table, before as never],
  );
  return before.length;
}

/**
 * A tombstone's physical deletion reached a converted row (08 «迁移进行中确认的删除»): what the
 * build state holds of it (its backfill positions, its broken count) dropped, and it marked to be
 * converted again. The row's content in the new tables is the caller's to delete.
 */
export async function forgetRow(tx: Tx, id: string, table: string, target: string): Promise<void> {
  await tx.query(
    `INSERT INTO migration_build_rows (migration_id, table_id, target, pending)
     VALUES ($1, $2, $3, TRUE)
     ON CONFLICT (migration_id, table_id, target) DO UPDATE SET pending = TRUE, fills = NULL, broken = 0`,
    [id, table, target],
  );
}

/** Up to `limit` rows of `table` to convert again, in ID order. */
export async function pendingRows(
  tx: ReadTx,
  id: string,
  table: string,
  limit: number,
): Promise<string[]> {
  const r = await tx.query<{ target: string }>(
    `SELECT target FROM migration_build_rows WHERE migration_id = $1 AND table_id = $2 AND pending
     ORDER BY target COLLATE "C" LIMIT $3`,
    [id, table, limit],
  );
  return r.rows.map((x) => x.target);
}

/** How many rows of the migration are still to convert again, all tables. */
export async function pendingCount(tx: ReadTx, id: string): Promise<number> {
  const r = await tx.query<{ n: string | number }>(
    "SELECT count(*) AS n FROM migration_build_rows WHERE migration_id = $1 AND pending",
    [id],
  );
  return Number(r.rows[0]?.n ?? 0);
}

/**
 * A row converted (again): no longer pending, with its constant backfill's positions (JCS, or none)
 * and how many constraints tightened without a backfill it breaks. A row with neither and not
 * pending keeps no entry.
 */
export async function rowConverted(
  tx: Tx,
  id: string,
  table: string,
  target: string,
  o: { readonly fills?: string; readonly broken: number },
): Promise<void> {
  if (o.fills === undefined && o.broken === 0) {
    await tx.query(
      "DELETE FROM migration_build_rows WHERE migration_id = $1 AND table_id = $2 AND target = $3",
      [id, table, target],
    );
    return;
  }
  await tx.query(
    `INSERT INTO migration_build_rows (migration_id, table_id, target, pending, fills, broken)
     VALUES ($1, $2, $3, FALSE, $4, $5)
     ON CONFLICT (migration_id, table_id, target)
     DO UPDATE SET pending = FALSE, fills = EXCLUDED.fills, broken = EXCLUDED.broken`,
    [id, table, target, o.fills ?? null, o.broken],
  );
}

/** The rows' counts of broken tightened constraints, summed (the switch's check, 08 step 2). */
export async function brokenTotal(tx: ReadTx, id: string): Promise<number> {
  const r = await tx.query<{ n: string | number | null }>(
    "SELECT sum(broken) AS n FROM migration_build_rows WHERE migration_id = $1",
    [id],
  );
  return Number(r.rows[0]?.n ?? 0);
}

/** The constant backfill positions of the migration's rows, by table and row. */
export async function rowFills(
  tx: ReadTx,
  id: string,
): Promise<{ readonly table: string; readonly target: string; readonly fills: string }[]> {
  const r = await tx.query<{ table_id: string; target: string; fills: string }>(
    `SELECT table_id, target, fills FROM migration_build_rows
     WHERE migration_id = $1 AND fills IS NOT NULL ORDER BY table_id, target COLLATE "C"`,
    [id],
  );
  return r.rows.map((x) => ({ table: x.table_id, target: x.target, fills: x.fills }));
}

const markColumn = (k: MarkKind) => (k === "batch" ? "batch_mark" : "switch_mark");
const failuresColumn = (k: MarkKind) => (k === "batch" ? "batch_failures" : "switch_failures");

/** A batch or the switch about to begin, marked in a small transaction of its own (08). */
export async function beginMark(
  tx: Tx,
  id: string,
  kind: MarkKind,
  owner: MarkOwner,
  now: string,
): Promise<void> {
  await tx.query(`UPDATE migration_builds SET ${markColumn(kind)} = $2 WHERE migration_id = $1`, [
    id,
    jcs({ process: owner.process, connection: owner.connection, at: now }),
  ]);
}

/**
 * What to do with a mark found uncleared (08 «重试的上限计的是没有进展的次数»), pure:
 * - under this process's current connection, it knows how its batch ended (`ended`): `count` it, or
 *   `withdraw` it (the store's own errors, the connection cut);
 * - under another connection: `note` when first seen, `wait` while seen less than
 *   `MARK_COUNT_AFTER_MS` ago, `count` after.
 * `none` when there is no mark.
 */
export function markVerdict(
  mark: BuildMark | undefined,
  me: MarkOwner,
  now: string,
  ended?: "counted" | "given_back",
): "none" | "count" | "withdraw" | "note" | "wait" {
  if (mark === undefined) return "none";
  if (mark.process === me.process && mark.connection === me.connection)
    return ended === "given_back" ? "withdraw" : "count";
  if (mark.seen === undefined) return "note";
  return Date.parse(now) - Date.parse(mark.seen) >= MARK_COUNT_AFTER_MS ? "count" : "wait";
}

/** The mark seen, still there, by a process that cannot tell how it ended. */
export async function noteMark(tx: Tx, id: string, kind: MarkKind, now: string): Promise<void> {
  const s = await readBuildState(tx, id);
  const m = kind === "batch" ? s?.batchMark : s?.switchMark;
  if (m === undefined || m.seen !== undefined) return;
  await tx.query(`UPDATE migration_builds SET ${markColumn(kind)} = $2 WHERE migration_id = $1`, [
    id,
    jcs({ process: m.process, connection: m.connection, at: m.at, seen: now }),
  ]);
}

/**
 * The mark counted as a failure and cleared: the count after it. At the limit (`NO_PROGRESS_LIMIT`,
 * `SWITCH_FAILURE_LIMIT`) the migration fails, the caller records it.
 */
export async function countMark(tx: Tx, id: string, kind: MarkKind): Promise<number> {
  const c = failuresColumn(kind);
  const r = await tx.query<{ n: number }>(
    `UPDATE migration_builds SET ${markColumn(kind)} = NULL, ${c} = ${c} + 1
     WHERE migration_id = $1 RETURNING ${c} AS n`,
    [id],
  );
  return r.rows[0]?.n ?? 0;
}

/** The owner's own mark given back, if it is still its own and not counted (08 «不计，撤回»). */
export async function withdrawMark(
  tx: Tx,
  id: string,
  kind: MarkKind,
  owner: MarkOwner,
): Promise<boolean> {
  const s = await readBuildState(tx, id);
  const m = kind === "batch" ? s?.batchMark : s?.switchMark;
  if (m === undefined || m.process !== owner.process || m.connection !== owner.connection)
    return false;
  await tx.query(`UPDATE migration_builds SET ${markColumn(kind)} = NULL WHERE migration_id = $1`, [
    id,
  ]);
  return true;
}
