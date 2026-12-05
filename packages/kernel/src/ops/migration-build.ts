// A migration's build in batches and its switch (03-data-model/08-schema-migration.md «状态机»,
// «物理做法»: «分批构建», «追平», «切换事务», «构建状态», «失败与崩溃»; 09-event-format §5.5
// `schema.switched`, `schema.migration_failed`; the decision record
// `rebuild-a-table-online-in-batches.md`). The internal operation `migrationStep` (02-architecture
// §4 «契约操作与内部操作») takes one step of one migration, named by its ID, each a short write
// transaction under the tenant's write lock that reads the migration and its build state again
// first (./migration-build-state.ts):
// 1. the build started: the new version's tables of each rebuilt table made empty, the build state
//    recorded;
// 2. the values written on the rebuilt tables checked, a batch of events at a time (a value that does
//    not convert fails the build);
// 3. the rows converted, table by table, a segment of rows at a time in ID order, by the function a
//    replay from empty runs at the switch (apply/rebuild.ts, by row), with a placeholder in place of
//    the switch's event and operation; each row's constant backfill positions and broken tightened
//    constraints kept in the build state; the progress committed with them;
// 4. the rows changed since they were converted (marked by `apply`'s writing layer) converted
//    again, a batch at a time, until few are left or the rounds are run;
// 5. the switch: what is left converted, the checks, the switch appended and applied (`apply`
//    takes the built tables over, the placeholder rewritten), the build state cleared.
//
// A step that fails is not recorded in its own transaction: a statement that fails marks the
// transaction failed for good, and it rolls back whole. The failure is written in a write
// transaction of its own, with the new tables and the build state dropped (`schema.migration_failed`;
// the earlier version stays current). Which errors are retried: a SQLSTATE of the connection (08),
// resources (53), the operator or the server (57) or a conflict (40), and the store's own connection
// gone, commit unknown, newer storage format or service stopping; those propagate and the
// migration stays started. Every other error is the build failing (`build_failed`), among them a
// value that does not convert or a rebuilt table that does not match its check (`RebuildFailed`), a
// table the draft changed as never written that was written since, and a constraint tightened
// without a `backfill` that writes since break. Each step is marked before it begins, in a small
// transaction of its own, the mark cleared as it commits; a mark left uncleared counts as a step
// without progress (the store's own errors give it back), and at 3 in a row (3 switches for the
// switch) the migration fails.

import { randomUUID } from "node:crypto";
import {
  type CompiledBaseTable,
  type CompiledSchema,
  canonicalize,
  type JsonValue,
  type MigrationFailureCause,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import {
  applyEvents,
  backfillOf,
  baseTableDdl,
  convertRebuilt,
  createRebuilt,
  dropRebuilt,
  eventsOf,
} from "../apply/apply.ts";
import { tableMapOf, tightenedOf } from "../apply/convert.ts";
import { RebuildFailed, SWITCH_PLACEHOLDER } from "../apply/model.ts";
import {
  BATCH_CELLS,
  cellsOf,
  RebuildError,
  rebuildSegment,
  tableChecksum,
} from "../apply/rebuild.ts";
import type { SlotVersion } from "../apply/shapes.ts";
import { appendOperation, type NewEvent, readTail } from "../log/index.ts";
import { type TightenedCheck, tightenedWithout } from "../schema/index.ts";
import { firstUnconverted, versionOf } from "../schema/migration-failure.ts";
import { physical } from "../store/layout.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import { READABLE_CONTENT } from "../store/readable-content.ts";
import {
  advanceBuild,
  type BuildState,
  beginMark,
  brokenTotal,
  buildStates,
  buildVersionVerdict,
  CONVERSION_SEMANTICS,
  countMark,
  dropBuildState,
  type MarkKind,
  type MarkOwner,
  markVerdict,
  NO_PROGRESS_LIMIT,
  noteMark,
  pendingRows,
  readBuildState,
  rowConverted,
  rowFills,
  SWITCH_FAILURE_LIMIT,
  startBuildState,
  withdrawMark,
} from "./migration-build-state.ts";
import { BACKFILL_ROWS_PER_BLOCK, backfillBlocks } from "./migration-positions.ts";
import { brokenBy } from "./schema-change.ts";
import { brokenRows, tightenViolations } from "./schema-checks.ts";
import { FillFailed, switchFill, tablesToBuild, writtenTables } from "./schema-common.ts";
import { itemsSuperseded, premisesDropped } from "./schema-resolve.ts";

/**
 * Throws `build_failed` for the first value a `write.base` event wrote on one of `tables` that does
 * not convert to version `to` (`firstUnconverted`), among those of `events` when given. The
 * message names the table, field and row, and the kind of failure.
 */
async function valuesConvert(
  tx: Tx,
  slot: string,
  from: { readonly sv: number; readonly compiled: CompiledSchema },
  to: { readonly compiled: CompiledSchema; readonly changes: SlotVersion["changes"] },
  tables: readonly string[],
  events?: { readonly after: number; readonly upTo: number },
): Promise<void> {
  const x = await firstUnconverted(tx, slot, from, to, tables, events);
  if (x === undefined) return;
  const sources = await sourcesOf(tx, x.seq, `sources/${x.path.slice("fields/".length)}`);
  throw new MigrationFailed(
    "conversion",
    `table ${x.table}, row ${x.row}: field ${x.field} written in operation ${x.op} (event ${x.seq}, sources ${sources.length > 0 ? sources.join(" ") : "none"}) does not convert (${x.why})`,
  );
}

/**
 * The source IDs block `path` of event `seq` names (`sources/<f>/<k>`): what the user deletes to
 * take the value away. A value carried from another contribution or a constant names none.
 */
async function sourcesOf(tx: ReadTx, seq: number, path: string): Promise<string[]> {
  const r = await tx.query<{ body: string | null }>(
    `SELECT c.body FROM ${READABLE_CONTENT} c WHERE c.seq = $1 AND c.path = $2`,
    [seq, path],
  );
  const body = r.rows[0]?.body;
  if (body == null) return [];
  const seqs = (JSON.parse(body) as { kind?: string; source?: unknown }[]).flatMap((x) =>
    x.kind === "value" && typeof x.source === "number" ? [x.source] : [],
  );
  if (seqs.length === 0) return [];
  const ids = await tx.query<{ source_id: string }>(
    "SELECT source_id FROM sources WHERE seq = ANY($1) ORDER BY seq",
    [seqs as never],
  );
  return ids.rows.map((x) => x.source_id);
}

/**
 * How a migration stands after a step: still `building` (`waiting` when the step found another
 * process's step to wait on and did nothing), over (switched or failed), or not there to build.
 */
export type MigrationStepResult =
  | { readonly outcome: "none"; readonly migration: string }
  | { readonly outcome: "building"; readonly migration: string; readonly waiting?: true }
  /**
   * A scheduled step only: an error that is not the build failing (its SQLSTATE), or the build made
   * with a newer conversion semantics or time zone database than this process's (`newer`: left to
   * a newer process, which this one does not stand in the way of); the migration stays started.
   */
  | {
      readonly outcome: "deferred";
      readonly migration: string;
      readonly sqlState?: string;
      readonly newer?: true;
    }
  | {
      readonly outcome: "switched";
      readonly migration: string;
      readonly to: number;
    }
  | {
      readonly outcome: "failed";
      readonly migration: string;
      readonly to: number;
      readonly reason: "build_failed" | "verify_failed";
      /** The rough cause of a build failure (08 «失败与崩溃» `cause`); none for a verification failure. */
      readonly cause?: MigrationFailureCause;
      /**
       * What failed, for the host's log (08 «失败与崩溃»: the detail is in the service log): IDs and
       * the kind of failure, never a value. Not in the log of events; a failure read back has none.
       */
      readonly detail?: string;
    };

type FailReason = "build_failed" | "verify_failed";

/** The build failing, for a reason the migration records (see the top of this file). */
class MigrationFailed extends Error {
  override readonly name = "MigrationFailed";
  readonly reason: FailReason;
  readonly failureCause: MigrationFailureCause;
  constructor(cause: MigrationFailureCause, message: string) {
    super(message);
    this.reason = "build_failed";
    this.failureCause = cause;
  }
}

/**
 * Errors of the store that are not the build failing: the migration is gone on with later. A write
 * refused because an import seals the tenant (`tenant_sealed`, 02-architecture §7 «锁与格式核对»)
 * says nothing of the data either.
 */
const NOT_THE_BUILD = new Set([
  "connection_failed",
  "connection_lost",
  "commit_unknown",
  "format_too_new",
  "stopping",
  "tenant_sealed",
]);
/**
 * SQLSTATE classes of the database that are not the build failing: the connection (08), resources
 * (53), the operator or the server (57, a statement timeout included) and transaction conflicts
 * (40). Any other class, the data (22) and integrity (23) ones above all, comes back on the same
 * data every time: the build failed.
 */
const RETRIED_CLASSES = new Set(["08", "53", "57", "40"]);

/** The SQLSTATE an error of either store carries, if any. */
export function sqlStateOf(e: unknown): string | undefined {
  const x = (e as { sqlState?: unknown } | null)?.sqlState;
  return typeof x === "string" && /^[0-9A-Z]{5}$/.test(x) ? x : undefined;
}

/**
 * What an error out of a migration's build is (08-schema-migration «失败与崩溃»): the build failing,
 * recorded with this reason; or `retry`, which propagates and leaves the migration started. Pure.
 */
/**
 * The rough cause a build failure is recorded with (08 «失败与崩溃» `cause`): the path that failed it,
 * `other` for an error none of them names. None for a verification failure.
 */
export function migrationFailureCause(e: unknown): MigrationFailureCause | undefined {
  if (e instanceof MigrationFailed) return e.failureCause;
  if (e instanceof RebuildFailed) return e.failure === "verify" ? undefined : "conversion";
  if (e instanceof RebuildError) return "conversion";
  return "other";
}

export function migrationErrorClass(e: unknown): FailReason | "retry" {
  if (e instanceof MigrationFailed) return e.reason;
  if (e instanceof RebuildFailed) return e.failure === "verify" ? "verify_failed" : "build_failed";
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === "string" && NOT_THE_BUILD.has(code)) return "retry";
  const state = sqlStateOf(e);
  if (state !== undefined && RETRIED_CLASSES.has(state.slice(0, 2))) return "retry";
  return "build_failed";
}

interface Migration {
  readonly id: string;
  readonly slot: string;
  readonly draft: string;
  readonly from: number;
  readonly to: number;
  readonly state: string;
}

/** Migration `id`, if recorded. */
async function migrationOf(tx: ReadTx, id: string): Promise<Migration | undefined> {
  const r = await tx.query<{
    id: string;
    slot_id: string;
    draft_id: string;
    from_sv: number;
    target_sv: number;
    state: string;
  }>("SELECT id, slot_id, draft_id, from_sv, target_sv, state FROM migrations WHERE id = $1", [id]);
  const x = r.rows[0];
  return x === undefined
    ? undefined
    : {
        id: x.id,
        slot: x.slot_id,
        draft: x.draft_id,
        from: x.from_sv,
        to: x.target_sv,
        state: x.state,
      };
}

/** How migration `id` stands, as its row has it. */
async function standing(tx: ReadTx, id: string): Promise<MigrationStepResult> {
  const m = await migrationOf(tx, id);
  if (m === undefined) return { outcome: "none", migration: id };
  if (m.state === "started") return { outcome: "building", migration: id };
  if (m.state === "switched") return { outcome: "switched", migration: id, to: m.to };
  // The reason it failed for, from its event.
  const r = await tx.query<{ body: string | null }>(
    `SELECT c.body FROM events e JOIN content c ON c.seq = e.seq AND c.path = 'target'
     WHERE e.type = 'schema.migration_failed' AND c.body::jsonb ->> 'migration_id' = $1`,
    [id],
  );
  const t = JSON.parse(r.rows[0]?.body ?? "{}") as {
    reason?: FailReason;
    cause?: MigrationFailureCause;
  };
  return {
    outcome: "failed",
    migration: id,
    to: m.to,
    reason: t.reason ?? "build_failed",
    ...(t.cause !== undefined ? { cause: t.cause } : {}),
  };
}

/** The tenant's migrations started and not over, by ID (one at a time per slot). */
export async function startedMigrations(tx: ReadTx): Promise<string[]> {
  const r = await tx.query<{ id: string }>(
    "SELECT id FROM migrations WHERE state = 'started' ORDER BY id",
  );
  return r.rows.map((x) => x.id);
}

/**
 * The tenant directory's migrations building set by the log (02-architecture §5 `tenants` «对上»):
 * the migrations started and neither switched nor failed, read in a write transaction, so under the
 * tenant's write lock, and handed to `record` before that transaction ends. A confirmation that
 * recorded its migration and has not committed is then over: one recorded and not in the log is
 * not one still to come. The migrations handed over.
 */
export function reconcileBuilding(
  store: TenantStore,
  record: (migrations: readonly string[]) => Promise<void>,
): Promise<string[]> {
  return store.write(async (tx) => {
    const started = await startedMigrations(tx);
    await record(started);
    return started;
  });
}

/**
 * The marks `owner` began on migration `id`'s build withdrawn, under the tenant's write lock: the
 * step they began was cut by the control database's break, which is not counted (02-architecture
 * §7 «推进中的构建»; 08 «重试的上限计的是没有进展的次数»). Done once reconnected, whoever holds the
 * build's lock by then; a mark someone else began is left. How many were withdrawn.
 */
export function withdrawCutMarks(
  store: TenantStore,
  id: string,
  owner: MarkOwner,
): Promise<number> {
  return store.write(async (tx) => {
    let n = 0;
    for (const kind of ["batch", "switch"] as const)
      if (await withdrawMark(tx, id, kind, owner)) n++;
    return n;
  });
}

/**
 * Whether migration `id`'s build state was made with a newer conversion semantics or time zone
 * database than this process's: a process that cannot go on with it does not take its lock when
 * the tenant is open already (02-architecture §7 «推进不了的进程不持这把锁»). A read, no lock.
 */
export function builtByNewer(store: TenantStore, id: string): Promise<boolean> {
  return store.read(async (tx) => {
    const s = await readBuildState(tx, id);
    return (
      s !== undefined &&
      buildVersionVerdict(s, { semantics: CONVERSION_SEMANTICS, tzdb: thisTzdb() }) === "newer"
    );
  });
}

/** A point of a step where a test injects a failure or waits. */
export type MigrationStepPoint = "versions" | "positions" | "build" | "switch";

/** For tests only: what the switch's checks are turned into before it is appended. */
export interface MigrationStepTesting {
  readonly checks?: (checks: Record<string, JsonValue>) => Record<string, JsonValue>;
  /**
   * Runs `sql` in the step's transaction at that point (an injected failure): `versions` as the
   * build state is started, `positions` and `build` before and after a batch converts its rows,
   * `switch` once the switch is appended.
   */
  readonly at?: (point: MigrationStepPoint) => string | undefined;
  /** Waits at that point, inside the step's transaction (a request queued behind it). */
  readonly pause?: (point: MigrationStepPoint) => Promise<void>;
}

/** How many events' written values one batch checks (08 «值核对也分批»). */
export const VALUE_CHECK_EVENTS = 2_000;
/**
 * The rows to convert again the switch takes on itself, in cells of the version switched from: at
 * most this many, or the catch-up has run its rounds (08 «追平»).
 */
export const SWITCH_PENDING_CELLS = BATCH_CELLS;
/**
 * How many catch-up batches run before the switch is tried whatever is left (08 «追平»: a round is
 * one batch here). Each failed switch allows one more, so a round of catch-up comes before it is
 * tried again (08 «切换另记、另计»).
 */
export const CATCH_UP_ROUNDS = 10;

/** This process, as it signs the marks it begins (08 «重试的上限计的是没有进展的次数»). Local mode: no connection. */
const THIS_PROCESS: MarkOwner = { process: randomUUID() };

/** The time zone database this process converts with (08 «不经 `apply` 的物理改动»). */
const thisTzdb = (): string => process.versions["tz"] ?? "";

/** A rebuilt table, as a batch converts it. */
interface Rebuilt {
  readonly id: string;
  readonly was: CompiledBaseTable;
  readonly next: CompiledBaseTable;
  readonly map: ReturnType<typeof tableMapOf>;
  /** The constraints tightened without a backfill on it, counted per row. */
  readonly checks: readonly TightenedCheck[];
}

/** What every step of migration `m` works with. */
interface Plan {
  readonly m: Migration;
  readonly from: Awaited<ReturnType<typeof versionOf>>;
  readonly to: Awaited<ReturnType<typeof versionOf>>;
}

async function planOf(tx: ReadTx, m: Migration): Promise<Plan> {
  return { m, from: await versionOf(tx, m.slot, m.from), to: await versionOf(tx, m.slot, m.to) };
}

/** Table `t` of the plan as a batch converts it; none when it is not a base table on both sides. */
function rebuiltOf(p: Plan, t: string): Rebuilt | undefined {
  const was = p.from.compiled.tables.find((x) => x.id === t);
  const next = p.to.compiled.tables.find((x) => x.id === t);
  if (was?.kind !== "base" || next?.kind !== "base") return undefined;
  return {
    id: t,
    was,
    next,
    map: tableMapOf(was, next, tightenedOf(p.to.changes, t)),
    checks: tightenedWithout(p.from.compiled, p.to.compiled).filter((k) => k.table === t),
  };
}

/** The rebuilt tables the build state has, in the new version's order. */
function builtTables(p: Plan, s: BuildState): Rebuilt[] {
  return p.to.compiled.tables.flatMap((t) => {
    if (!(t.id in s.progress)) return [];
    const r = rebuiltOf(p, t.id);
    return r === undefined ? [] : [r];
  });
}

/** The tables the draft changed as never written (07 «从未被写入的表上改结构»). */
const asNeverWritten = (p: Plan): Set<string> =>
  new Set(
    p.to.changes.flatMap((c) =>
      c.as_never_written === true && typeof c.target["table"] === "string"
        ? [c.target["table"] as string]
        : [],
    ),
  );

/** Fails the build when a table changed as never written was written since (08 step 2). */
/** The tables of the old version the log wrote. */
const writtenOf = (tx: ReadTx, p: Plan): Promise<Set<string>> =>
  writtenTables(
    tx,
    p.from.compiled.tables.map((t) => t.id),
  );

/** The tables compiled as never written are still not written: else the build fails. */
function neverWrittenHolds(p: Plan, written: ReadonlySet<string>): void {
  for (const t of asNeverWritten(p))
    if (written.has(t))
      throw new MigrationFailed(
        "table_written",
        `table ${t}, changed as never written, was written`,
      );
}

/** The position of the log's last event (0: none). */
const tailOf = async (tx: ReadTx): Promise<number> => (await readTail(tx))?.seq ?? 0;

/**
 * A row's constant backfill positions, as the build state keeps them (JCS): on an event or timeless
 * table the fields filled, on a state table each field's stretches with their `deps`. Split out of
 * the blocks `backfillBlocks` gives for a batch's rows; put together again at the switch.
 */
interface RowFills {
  readonly fields?: Record<string, true>;
  readonly stretches?: Record<string, JsonValue[]>;
}

function rowFillsOf(blocks: Record<string, JsonValue>): Map<string, RowFills> {
  const out = new Map<
    string,
    { fields?: Record<string, true>; stretches?: Record<string, JsonValue[]> }
  >();
  const of = (id: string) => {
    let x = out.get(id);
    if (x === undefined) {
      x = {};
      out.set(id, x);
    }
    return x;
  };
  for (const [path, body] of Object.entries(blocks).sort(([a], [b]) => blockOrder(a, b))) {
    const m = /^(backfill_rows|backfill)\/[^/]+\/([^/]+)\/[0-9]+$/.exec(path);
    if (m === null) continue;
    const field = m[2] as string;
    if (m[1] === "backfill_rows")
      for (const id of body as string[]) {
        const x = of(id);
        x.fields = { ...x.fields, [field]: true };
      }
    else {
      const b = body as { entity: string };
      const x = of(b.entity);
      x.stretches = { ...x.stretches, [field]: [...(x.stretches?.[field] ?? []), body] };
    }
  }
  return out;
}

/** Blocks by field, then by number. */
function blockOrder(a: string, b: string): number {
  const pa = a.split("/");
  const pb = b.split("/");
  return (
    (pa[2] ?? "").localeCompare(pb[2] ?? "") ||
    Number(pa[3] ?? 0) - Number(pb[3] ?? 0) ||
    a.localeCompare(b)
  );
}

/**
 * The switch's `backfill_rows/*` and `backfill/*` blocks put together from the rows' positions (by
 * table, then row ID): the same blocks `backfillBlocks` gives for the whole table.
 */
function fillBlocks(
  tables: readonly Rebuilt[],
  rows: readonly { readonly table: string; readonly target: string; readonly fills: string }[],
): Record<string, JsonValue> {
  const out: Record<string, JsonValue> = {};
  for (const t of tables) {
    const mine = rows
      .filter((x) => x.table === t.id)
      .map((x) => ({ id: x.target, f: JSON.parse(x.fills) as RowFills }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const f of t.next.fields) {
      if (t.next.time.type !== "state") {
        const ids = mine.filter((x) => x.f.fields?.[f.id] === true).map((x) => x.id);
        for (let n = 0; n * BACKFILL_ROWS_PER_BLOCK < ids.length; n++)
          out[`backfill_rows/${t.id}/${f.id}/${n}`] = ids.slice(
            n * BACKFILL_ROWS_PER_BLOCK,
            (n + 1) * BACKFILL_ROWS_PER_BLOCK,
          );
        continue;
      }
      let n = 0;
      for (const x of mine)
        for (const s of x.f.stretches?.[f.id] ?? []) out[`backfill/${t.id}/${f.id}/${n++}`] = s;
    }
  }
  return out;
}

/**
 * Rows (entities on a state table) `ids` of table `t` converted into the new version's tables, what
 * the build state keeps of each recorded with it: its constant backfill positions, worked out on the
 * version switched from as it is now, and how many constraints tightened without a backfill it
 * breaks. What they had in the new tables is dropped first, so converting a row again is the same
 * as converting it once (08 «追平»).
 */
async function convertRows(
  tx: Tx,
  p: Plan,
  t: Rebuilt,
  ids: readonly string[],
  inject: (point: MigrationStepPoint) => Promise<void>,
): Promise<void> {
  if (ids.length === 0) return;
  await inject("positions");
  const blocks = await backfillBlocks(tx, t.was, t.next, t.map, ids);
  await dropRebuilt(tx, t.next, ids);
  await convertRebuilt(
    tx,
    {
      slot: p.m.slot,
      from: t.was,
      to: t.next,
      map: t.map,
      version: { sv: p.m.to, compiled: p.to.compiled, changes: p.to.changes },
      ddl: baseTableDdl(t.next),
      backfill: backfillOf(SWITCH_PLACEHOLDER as Seq, blocks, t.next, t.map),
    },
    ids,
  );
  await inject("build");
  const fills = rowFillsOf(blocks);
  const broken = await brokenRows(tx, t.was, t.checks, ids);
  for (const id of ids) {
    const f = fills.get(id);
    await rowConverted(tx, p.m.id, t.id, id, {
      ...(f !== undefined ? { fills: canonicalize(f as unknown as JsonValue) } : {}),
      broken: broken.get(id) ?? 0,
    });
  }
}

/** The cells of the rows still to convert again, in the version switched from, all tables. */
async function pendingCells(tx: ReadTx, id: string, tables: readonly Rebuilt[]): Promise<number> {
  let n = 0;
  for (const t of tables) {
    const { versions } = physical(t.was);
    const r = await tx.query<{ n: string | number }>(
      `SELECT count(*) AS n FROM ${versions} v JOIN migration_build_rows b
         ON b.target = v.row_id AND b.migration_id = $1 AND b.table_id = $2 AND b.pending`,
      [id, t.id],
    );
    n += Number(r.rows[0]?.n ?? 0);
  }
  return n;
}

/** What the next step of a build does. */
type Unit = "start" | "restart" | "check" | "rows" | "catch_up" | "switch";

/**
 * The next step of a build with state `s` (08 «分批构建», «追平», «切换事务»): the values written
 * checked while more than a batch of events is left; then the rows not converted yet, table by
 * table; then the rows changed since they were converted, while more than the switch takes on is
 * left and rounds are left; then the switch.
 */
async function nextUnit(tx: ReadTx, p: Plan, s: BuildState): Promise<Unit> {
  if ((await tailOf(tx)) - s.checkedSeq > VALUE_CHECK_EVENTS) return "check";
  const tables = builtTables(p, s);
  for (const t of tables)
    if ((await rebuildSegment(tx, t.was, s.progress[t.id] ?? null, 1)).length > 0) return "rows";
  if (
    s.catchUpRounds < CATCH_UP_ROUNDS + s.switchFailures &&
    (await pendingCells(tx, p.m.id, tables)) > SWITCH_PENDING_CELLS
  )
    return "catch_up";
  return "switch";
}

/**
 * The build state a migration no longer started still has, with its new tables, dropped: what a
 * crash before the transaction recording its failure would leave (08 «失败与崩溃»). Done on
 * opening, under the tenant's lock. The migrations whose builds went.
 */
export function clearEndedBuilds(store: TenantStore): Promise<string[]> {
  return store.write(async (tx) => {
    const gone: string[] = [];
    for (const id of await buildStates(tx)) {
      const m = await migrationOf(tx, id);
      if (m !== undefined && m.state === "started") continue;
      if (m === undefined) await dropBuildState(tx, id);
      else await dropBuild(tx, await planOf(tx, m));
      gone.push(id);
    }
    return gone;
  });
}

/**
 * Every build state and its new tables dropped (02-architecture §8 restore: what a restore brings
 * back of a build is not kept; a migration still started is built again from the start). Idempotent.
 * The migrations whose builds went.
 */
export async function discardBuilds(tx: Tx): Promise<string[]> {
  const ids = await buildStates(tx);
  for (const id of ids) {
    const m = await migrationOf(tx, id);
    if (m === undefined) await dropBuildState(tx, id);
    else await dropBuild(tx, await planOf(tx, m));
  }
  return ids;
}

/** The build's new tables and its state dropped (a failure, or a build started again). */
async function dropBuild(tx: Tx, p: Plan): Promise<void> {
  for (const t of p.to.compiled.tables) {
    const was = p.from.compiled.tables.find((x) => x.id === t.id);
    if (t.kind !== "base" || was === undefined || was.physical.table === t.physical.table) continue;
    const { business, versions } = physical(t);
    await tx.exec(`DROP TABLE IF EXISTS ${versions}; DROP TABLE IF EXISTS ${business};`);
  }
  await dropBuildState(tx, p.m.id);
}

/**
 * The build state started: the checks that hold from the start, the new version's tables of every
 * written table kept with a new physical table made empty, nothing converted, the values checked up
 * to nothing.
 */
async function startBuild(
  tx: Tx,
  p: Plan,
  inject: (point: MigrationStepPoint) => Promise<void>,
): Promise<void> {
  const written = await writtenOf(tx, p);
  neverWrittenHolds(p, written);
  const rebuilt = tablesToBuild(p.from.compiled, p.to.compiled, written).flatMap((t) => {
    const r = rebuiltOf(p, t);
    return r === undefined ? [] : [r];
  });
  await inject("versions");
  for (const t of rebuilt) await createRebuilt(tx, { ddl: baseTableDdl(t.next) });
  await startBuildState(tx, {
    migration: p.m.id,
    slot: p.m.slot,
    tables: rebuilt.map((t) => t.id),
    checkedSeq: 0,
    tzdb: thisTzdb(),
  });
}

/**
 * The switch (08 «切换事务»), in `tx`: the values written since the last check checked, the rows
 * not converted yet and those to convert again converted, a table written since the build started
 * built whole; the checks (a table changed as never written still not written, no constraint
 * tightened without a backfill broken); then the switch appended and applied, `apply` taking the
 * built tables over, and the build state cleared.
 */
async function switchBuild(
  tx: Tx,
  p: Plan,
  s: BuildState,
  now: string,
  testing: MigrationStepTesting | undefined,
  inject: (point: MigrationStepPoint) => Promise<void>,
): Promise<MigrationStepResult> {
  const { m } = p;
  await valuesConvert(
    tx,
    m.slot,
    { sv: m.from, compiled: p.from.compiled },
    p.to,
    Object.keys(s.progress),
    {
      after: s.checkedSeq,
      upTo: await tailOf(tx),
    },
  );
  const written = await writtenOf(tx, p);
  const rebuiltIds = tablesToBuild(p.from.compiled, p.to.compiled, written);
  const rebuilt = rebuiltIds.flatMap((t) => {
    const r = rebuiltOf(p, t);
    return r === undefined ? [] : [r];
  });
  for (const t of rebuilt) {
    const started = t.id in s.progress;
    if (!started) {
      // Written since the build started: built whole here, its values checked whole.
      await valuesConvert(tx, m.slot, { sv: m.from, compiled: p.from.compiled }, p.to, [t.id]);
      await createRebuilt(tx, { ddl: baseTableDdl(t.next) });
    }
    const rest = await rebuildSegment(
      tx,
      t.was,
      started ? (s.progress[t.id] ?? null) : null,
      Number.MAX_SAFE_INTEGER,
    );
    const again = started ? await pendingRows(tx, m.id, t.id, Number.MAX_SAFE_INTEGER) : [];
    await convertRows(tx, p, t, [...again, ...rest], inject);
  }
  // In the spec's order: the rows left converted, then the tables never written, then the
  // constraints tightened.
  neverWrittenHolds(p, written);
  // A constraint tightened without a backfill: the rows' counts on the rebuilt tables, and on any
  // other table (kept on its physical table) the positions counted now.
  const broken =
    (await brokenTotal(tx, m.id)) +
    (
      await brokenBy(
        tx,
        p.from.compiled,
        m.slot,
        tightenedWithout(p.from.compiled, p.to.compiled).filter(
          (k) => !rebuiltIds.includes(k.table),
        ),
      )
    ).reduce((a, x) => a + x.rows, 0);
  if (broken > 0)
    throw new MigrationFailed(
      "constraint",
      `${broken} position(s) breaking a constraint tightened without a backfill${(await firstBroken(tx, p)) ?? ""}`,
    );
  const fills = fillBlocks(rebuilt, await rowFills(tx, m.id));

  // The switch's operation, worked out once.
  const switchedSeq = (await tailOf(tx)) + 1;
  const followers: NewEvent[] = [];
  for (const item of await itemsSuperseded(tx, p.from.compiled, p.to.compiled, p.to.changes))
    followers.push({
      type: "item.superseded",
      slot: m.slot,
      blocks: { target: { item, reason: "schema_switched", by_event: switchedSeq } },
    } as never);
  const premises = await premisesDropped(tx, p.from.compiled, p.to.compiled, switchedSeq);
  if (premises !== undefined)
    followers.push({ type: "premise.changed", slot: m.slot, blocks: premises as never } as never);
  let checks: Record<string, JsonValue> = {};
  for (const t of rebuilt) checks[`tables/${t.id}`] = await tableChecksum(tx, t.next);
  let fill: Awaited<ReturnType<typeof switchFill>>;
  try {
    fill = await switchFill(tx, p.from.compiled, p.to.compiled, switchedSeq);
  } catch (e) {
    if (!(e instanceof FillFailed)) throw e;
    throw new MigrationFailed(
      "rule_eval_failed",
      `derived table ${e.table.id}: its rule fails on the rebuilt data`,
    );
  }
  if (testing?.checks !== undefined) checks = testing.checks(checks);
  const op = await appendOperation(tx, {
    actor: "system" as never,
    now: now as never,
    events: [
      {
        type: "schema.switched",
        slot: m.slot,
        trigger: "migration",
        blocks: {
          target: {
            draft_id: m.draft,
            from_version: m.from,
            to_version: m.to,
            migration_id: m.id,
            rebuilt_tables: rebuiltIds,
          },
          ...checks,
          ...fills,
        },
      } as never,
      ...fill.events,
      ...followers,
    ],
  });
  await inject("switch");
  await applyEvents(tx, eventsOf(op), {
    recomputed: fill.recomputed,
    built: new Set(rebuilt.map((t) => t.next.physical.table)),
  });
  await dropBuildState(tx, m.id);
  return { outcome: "switched", migration: m.id, to: m.to };
}

/**
 * Where a constraint tightened without a backfill first does not hold, for the service log (08
 * «迁移中的写入»): the table, the field and the row (or entity) by ID, and the operation that put
 * the cell's value there, as `: table t1 field f2 row r_… by operation 7`; never the value. Read on
 * the version switched from, current until the switch. Empty when none is found.
 */
async function firstBroken(tx: ReadTx, p: Plan): Promise<string | undefined> {
  const checks = tightenedWithout(p.from.compiled, p.to.compiled);
  for (const t of p.from.compiled.tables) {
    if (t.kind !== "base") continue;
    for (const k of checks.filter((x) => x.table === t.id)) {
      const [v] = await tightenViolations(tx, t, t.id, [k]);
      const at = v?.samples[0];
      if (at === undefined) continue;
      const row = "row" in at ? at.row : at.entity;
      const r = await tx.query<{ op: unknown }>(
        `SELECT e.op FROM ${physical(t).versions} v JOIN events e ON e.seq = v.rec_from
         WHERE v.row_id = $1 AND v.field_id = $2 AND v.rec_to IS NULL
         ORDER BY v.rec_from DESC LIMIT 1`,
        [row, k.field.id],
      );
      const op = r.rows[0]?.op;
      return `: table ${t.id} field ${k.field.id} row ${row}${op !== undefined ? ` by operation ${Number(op)}` : ""}`;
    }
  }
  return undefined;
}

/** Whether mark `k` of the build state is `me`'s (the step it began is this one). */
const ownMark = (s: BuildState, k: MarkKind, me: MarkOwner) => {
  const x = k === "batch" ? s.batchMark : s.switchMark;
  return x !== undefined && x.process === me.process && x.connection === me.connection;
};

/**
 * One step of migration `id`'s build, in `tx`, under the tenant's write lock: the migration and its
 * build state read again first, and nothing done unless they are as the step expects (08 «由谁推进»).
 */
async function runUnit(
  tx: Tx,
  id: string,
  unit: Unit,
  me: MarkOwner,
  now: string,
  testing: MigrationStepTesting | undefined,
): Promise<MigrationStepResult> {
  const m = await migrationOf(tx, id);
  if (m === undefined || m.state !== "started") return standing(tx, id);
  const p = await planOf(tx, m);
  const inject = async (point: MigrationStepPoint) => {
    await testing?.pause?.(point);
    const sql = testing?.at?.(point);
    if (sql !== undefined) await tx.query(sql);
  };
  const s = await readBuildState(tx, id);
  const building: MigrationStepResult = { outcome: "building", migration: id };
  if (unit === "start" || unit === "restart") {
    if (s !== undefined) {
      if (unit === "start") return building;
      await dropBuild(tx, p);
    }
    await startBuild(tx, p, inject);
    return building;
  }
  // Another process took the step over, or the state went: nothing done, nothing to go on with now.
  if (s === undefined || !ownMark(s, unit === "switch" ? "switch" : "batch", me))
    return { ...building, waiting: true };
  switch (unit) {
    case "check": {
      const upTo = Math.min(await tailOf(tx), s.checkedSeq + VALUE_CHECK_EVENTS);
      await valuesConvert(
        tx,
        m.slot,
        { sv: m.from, compiled: p.from.compiled },
        p.to,
        Object.keys(s.progress),
        { after: s.checkedSeq, upTo },
      );
      await advanceBuild(tx, id, { checkedSeq: upTo });
      return building;
    }
    case "rows": {
      for (const t of builtTables(p, s)) {
        const ids = await rebuildSegment(tx, t.was, s.progress[t.id] ?? null, BATCH_CELLS);
        if (ids.length === 0) continue;
        await convertRows(tx, p, t, ids, inject);
        await advanceBuild(tx, id, { table: t.id, target: ids.at(-1) as string });
        return building;
      }
      await advanceBuild(tx, id, {});
      return building;
    }
    case "catch_up": {
      let cells = 0;
      for (const t of builtTables(p, s)) {
        if (cells >= BATCH_CELLS) break;
        const ids: string[] = [];
        for (const x of await pendingRows(tx, id, t.id, BATCH_CELLS)) {
          const n = await cellsOf(tx, t.was, [x]);
          if (ids.length > 0 && cells + n > BATCH_CELLS) break;
          ids.push(x);
          cells += n;
        }
        await convertRows(tx, p, t, ids, inject);
      }
      await advanceBuild(tx, id, { catchUpRound: true });
      return building;
    }
    case "switch":
      return switchBuild(tx, p, s, now, testing, inject);
  }
}

/**
 * What a step does before its batch, in a small write transaction of its own (08 «重试的上限计的是没有进展的次数»,
 * «按转换的语义重来，不按程序版本»): the migration and its build state read; no state, the build is started; one
 * built with a newer conversion semantics or time zone database left to a newer process, one built
 * with an older one started again; the marks a step left uncleared dealt with (counted, noted, or
 * waited on); then the next step's mark begun. Over: how it stands, and nothing more to do now.
 */
async function prepare(
  tx: Tx,
  id: string,
  me: MarkOwner,
  now: string,
): Promise<{ readonly unit: Unit } | { readonly over: MigrationStepResult }> {
  const m = await migrationOf(tx, id);
  if (m === undefined || m.state !== "started") return { over: await standing(tx, id) };
  const s = await readBuildState(tx, id);
  if (s === undefined) return { unit: "start" };
  const verdict = buildVersionVerdict(s, { semantics: CONVERSION_SEMANTICS, tzdb: thisTzdb() });
  if (verdict === "newer") return { over: { outcome: "deferred", migration: id, newer: true } };
  if (verdict === "older") return { unit: "restart" };
  for (const k of ["batch", "switch"] as const) {
    const v = markVerdict(k === "batch" ? s.batchMark : s.switchMark, me, now);
    if (v === "note") await noteMark(tx, id, k, now);
    if (v === "note" || v === "wait")
      return { over: { outcome: "building", migration: id, waiting: true } };
    if (v === "count") {
      const n = await countMark(tx, id, k);
      if (n >= (k === "batch" ? NO_PROGRESS_LIMIT : SWITCH_FAILURE_LIMIT))
        return {
          over: await recordFailure(
            tx,
            id,
            "build_failed",
            k === "batch" ? "no_progress" : "switch_failed",
            now,
          ),
        };
    }
  }
  const unit = await nextUnit(
    tx,
    await planOf(tx, m),
    (await readBuildState(tx, id)) as BuildState,
  );
  await beginMark(tx, id, unit === "switch" ? "switch" : "batch", me, now);
  return { unit };
}

/**
 * Records migration `id`'s failure in `tx`, if it is still started, its new tables and build state
 * dropped with it (08 «失败与崩溃»); how it stands either way.
 */
async function recordFailure(
  tx: Tx,
  id: string,
  reason: FailReason,
  cause: MigrationFailureCause | undefined,
  now: string,
): Promise<MigrationStepResult> {
  const m = await migrationOf(tx, id);
  if (m === undefined || m.state !== "started") return standing(tx, id);
  await dropBuild(tx, await planOf(tx, m));
  const op = await appendOperation(tx, {
    actor: "system" as never,
    now: now as never,
    events: [
      {
        type: "schema.migration_failed",
        // 2 with a cause (09 §5.5), which only a build failure has.
        v: cause !== undefined && reason === "build_failed" ? 2 : 1,
        slot: m.slot,
        trigger: "migration",
        blocks: {
          target: {
            migration_id: id,
            reason,
            ...(cause !== undefined && reason === "build_failed" ? { cause } : {}),
          },
        },
      } as never,
    ],
  });
  await applyEvents(tx, eventsOf(op));
  return {
    outcome: "failed",
    migration: id,
    to: m.to,
    reason,
    ...(cause !== undefined && reason === "build_failed" ? { cause } : {}),
  };
}

/**
 * The store's own errors after which a step's mark is given back, not counted: the connection, a
 * newer storage format, or the tenant sealed by an import. The service stopping counts: local mode
 * has no statement timeout, so a step that looks hung is stopped by the user, and not counting that
 * would never reach the limit (08 «重试的上限计的是没有进展的次数»).
 */
const GIVEN_BACK = new Set([
  "connection_failed",
  "connection_lost",
  "commit_unknown",
  "format_too_new",
  "tenant_sealed",
]);

/**
 * `migrationStep`: one step of migration `id`'s build in batches (08 «分批构建»): the build started,
 * a batch of values checked or of rows converted or converted again, or the switch; or, as the
 * build fails, the failure recorded in a write transaction of its own. Each step is a short write
 * transaction, its mark begun in a smaller one before it. How the migration stands after it:
 * `building` while it is still to be gone on with. An error that is not the build failing
 * propagates, its mark counted or given back (see the top of this file).
 */
export async function migrationStep(
  store: TenantStore,
  o: {
    readonly id: string;
    readonly now: string;
    readonly owner?: MarkOwner;
    readonly testing?: MigrationStepTesting;
  },
): Promise<MigrationStepResult> {
  const me = o.owner ?? THIS_PROCESS;
  const fail = async (reason: FailReason, e: unknown) => {
    const r = await store.write((tx) =>
      recordFailure(tx, o.id, reason, migrationFailureCause(e), o.now),
    );
    return r.outcome === "failed" && e instanceof Error ? { ...r, detail: e.message } : r;
  };
  let prepared: Awaited<ReturnType<typeof prepare>>;
  try {
    prepared = await store.write((tx) => prepare(tx, o.id, me, o.now));
  } catch (e) {
    const reason = migrationErrorClass(e);
    if (reason === "retry") throw e;
    return fail(reason, e);
  }
  if ("over" in prepared) return prepared.over;
  const { unit } = prepared;
  try {
    return await store.write((tx) => runUnit(tx, o.id, unit, me, o.now, o.testing));
  } catch (e) {
    const reason = migrationErrorClass(e);
    if (reason !== "retry") return fail(reason, e);
    if (unit === "start" || unit === "restart") throw e;
    const kind: MarkKind = unit === "switch" ? "switch" : "batch";
    // The store's own errors in `GIVEN_BACK` give the mark back: they are not the data failing
    // again. They may carry the server's SQLSTATE (a connection the server ends as it shuts down
    // keeps 57P01), so they are judged by their code first. A mark that cannot be given back stays,
    // and the next step counts it, as a crash's.
    const code = (e as { code?: unknown } | null)?.code;
    if (typeof code === "string" && GIVEN_BACK.has(code)) {
      await store.write((tx) => withdrawMark(tx, o.id, kind, me)).catch(() => {});
      throw e;
    }
    // A retried SQLSTATE may come back every time for the same data: counted, and at the limit the
    // failure.
    const n = await store
      .write(async (tx) => {
        const s = await readBuildState(tx, o.id);
        return s !== undefined && ownMark(s, kind, me) ? countMark(tx, o.id, kind) : 0;
      })
      .catch(() => 0);
    if (n >= (kind === "batch" ? NO_PROGRESS_LIMIT : SWITCH_FAILURE_LIMIT))
      return store.write((tx) =>
        recordFailure(
          tx,
          o.id,
          "build_failed",
          kind === "batch" ? "no_progress" : "switch_failed",
          o.now,
        ),
      );
    throw e;
  }
}

/**
 * Migration `id` built to its end, step after step, in this call: switched, failed, or left
 * `building` when a step waits on another's mark. What tests drive a build with when they do not go
 * turn by turn; the hosts' schedulers take one step at a time (`advanceMigrations`,
 * `advanceMigration`).
 */
export async function runMigration(
  store: TenantStore,
  o: {
    readonly id: string;
    readonly now: string;
    readonly owner?: MarkOwner;
    readonly testing?: MigrationStepTesting;
  },
): Promise<MigrationStepResult> {
  for (;;) {
    const r = await migrationStep(store, o);
    if (r.outcome !== "building" || r.waiting === true) return r;
  }
}

/** How migration `id` stands now, as its row has it. */
export function migrationStanding(store: TenantStore, id: string): Promise<MigrationStepResult> {
  return store.read((tx) => standing(tx, id));
}

type Scheduled = {
  readonly now: string;
  readonly owner?: MarkOwner;
  readonly testing?: MigrationStepTesting;
};

/**
 * Each migration started and neither switched nor failed gone on with by `go` (one step, or to its
 * end), an error that is not the build failing turned into `deferred` (the host logs it, with no
 * error text): the tenant serves on its earlier version and the migration stays started.
 */
/**
 * Migration `id` gone on with by `go` (one step, or to its end), an error that is not the build
 * failing turned into `deferred` with its SQLSTATE: the migration stays started, for a later turn.
 */
async function scheduled(
  store: TenantStore,
  id: string,
  o: Scheduled,
  go: typeof migrationStep,
): Promise<MigrationStepResult> {
  try {
    return await go(store, {
      id,
      now: o.now,
      ...(o.owner !== undefined ? { owner: o.owner } : {}),
      ...(o.testing !== undefined ? { testing: o.testing } : {}),
    });
  } catch (e) {
    if (migrationErrorClass(e) !== "retry") throw e;
    const state = sqlStateOf(e);
    return {
      outcome: "deferred",
      migration: id,
      ...(state !== undefined ? { sqlState: state } : {}),
    };
  }
}

async function eachStarted(
  store: TenantStore,
  o: Scheduled,
  go: typeof migrationStep,
): Promise<MigrationStepResult[]> {
  const out: MigrationStepResult[] = [];
  for (const id of await store.read((tx) => startedMigrations(tx))) {
    const r = await scheduled(store, id, o, go);
    if (r.outcome !== "none") out.push(r);
  }
  return out;
}

/**
 * The server mode's scheduler's turn on one migration it found in the tenant directory (02-architecture
 * §7 «推进迁移»): one step (`migrationStep`), an error that is not the build failing `deferred`.
 * `none` when the log has no such migration building: the directory is then set by the log
 * (`reconcileBuilding`).
 */
export function advanceMigration(
  store: TenantStore,
  id: string,
  o: Scheduled,
): Promise<MigrationStepResult> {
  return scheduled(store, id, o, migrationStep);
}

/**
 * The scheduler's turn on an open tenant (02-architecture §7 «推进迁移»; 08 «由谁推进»): one step
 * (`migrationStep`) of each migration started and neither switched nor failed. A result still
 * `building` and not `waiting` is to be gone on with soon; the host lets the reads and writes
 * queued meanwhile go first. An error that is not the build failing is `deferred`, the migration
 * left for a later turn.
 */
export function advanceMigrations(
  store: TenantStore,
  o: Scheduled,
): Promise<MigrationStepResult[]> {
  return eachStarted(store, o, migrationStep);
}

/**
 * Every migration started built to its end in this call, or its failure recorded (`runMigration`
 * for each): what tests drive a build with when they do not go turn by turn. Neither mode's opening
 * builds: it serves at once, and the host's scheduler goes on with the build.
 */
export function resumeMigrations(store: TenantStore, o: Scheduled): Promise<MigrationStepResult[]> {
  return eachStarted(store, o, runMigration);
}

/** The migration a `schema_change` item's confirmation started, by the item's draft; or none. */
export async function migrationOfItem(tx: ReadTx, item: string): Promise<string | undefined> {
  const r = await tx.query<{ id: string }>(
    `SELECT m.id FROM migrations m
     JOIN events e ON e.type = 'item.created'
     JOIN content c ON c.seq = e.seq AND c.path = 'target'
     WHERE c.body IS NOT NULL AND c.body::jsonb ->> 'item' = $1
       AND m.draft_id = c.body::jsonb ->> 'draft'`,
    [item],
  );
  return r.rows[0]?.id;
}
