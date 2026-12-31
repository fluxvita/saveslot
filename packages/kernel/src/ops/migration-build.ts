// A migration's build and switch, in one write transaction (03-data-model/08-schema-migration.md
// «State machine», «The physical approach»: «Building and switching (one write transaction)», «Failure and crash»; 09-event-format §5.5
// `schema.switched`, `schema.migration_failed`; the decision record
// `schema-migration-one-transaction.md`). The internal operation `migrationStep`
// (02-architecture §4 «Contract operations and internal operations») runs it for one migration, named by its ID: right after
// the confirmation that started it, and again on opening a tenant left with it started.
//
// The build and switch, in a write transaction of their own:
// 1. the fill positions of the constant `backfill`, worked out on the version switched from
//    (./migration-positions.ts);
// 2. a trial switch under a savepoint: the operation appended with the `tables/<t>` blocks cleared
//    (a block not there is not checked), applied, each rebuilt table's rows counted and checksummed
//    (09 §5.13), and the derived tables the switch fills computed on the rebuilt tables
//    (06-derived «How they are filled at a schema switch»; a rule failing on the data fails the build), then rolled
//    back to the savepoint;
// 3. the switch: the same operation with the counts and checksums, and the fill's `write.derived`
//    right after `schema.switched`, appended and applied; `apply` rebuilds by the same code
//    (apply/rebuild.ts, by row) and checks them, so building and replaying from empty are one piece
//    of code. It takes the partitions the trial computed: the rebuilt tables they were computed on
//    are the ones it builds, by the same code and checked against the same counts.
//
// A build that fails is not recorded in its own transaction: a statement that fails marks the
// transaction failed for good, and it rolls back whole. It is thrown out, and the failure is
// written in a write transaction of its own, once the migration is found still started
// (`schema.migration_failed`; the earlier version stays current). Which errors are retried: a
// SQLSTATE of the connection (08), resources (53), the operator or the server (57) or a conflict (40),
// and the store's own connection gone, commit unknown, newer storage format or service stopping;
// those propagate, the migration stays started, and the next opening (or the confirmation sent
// again) takes it up. Every other error is the build failing (`build_failed`), among them a value
// that does not convert or a rebuilt table that does not match its check (`RebuildFailed`), a table
// the draft changed as never written that was written since, and a constraint tightened without a
// `backfill` that writes since break. Each build is counted before it starts, in a transaction of
// its own, so a crash counts; the store's own errors give the count back; at 3 the migration fails
// (the third retried SQLSTATE, or an opening that finds the count there). The count is cleared as the
// migration switches or fails.
//
// The two passes are the shape a batched build keeps: only how the rows are gone through changes.

import type { CompiledSchema, JsonValue } from "@fluxvita/saveslot-contract-core";
import { type ApplyEvent, applyEvents, eventsOf } from "../apply/apply.ts";
import { tableMapOf, tightenedOf } from "../apply/convert.ts";
import { RebuildFailed } from "../apply/model.ts";
import { tableChecksum } from "../apply/rebuild.ts";
import type { SlotVersion } from "../apply/shapes.ts";
import { appendOperation, type NewEvent, readTail } from "../log/index.ts";
import { switchBlock } from "../pending/index.ts";
import { pinPendingTargets } from "../pending/pending-targets.ts";
import { firstUnconverted, versionOf } from "../schema/migration-failure.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import { READABLE_CONTENT } from "../store/readable-content.ts";
import { backfillBlocks } from "./migration-positions.ts";
import { brokenBy } from "./schema-change.ts";
import { tightenedWithout } from "./schema-checks.ts";
import {
  FillFailed,
  heldMappings,
  switchFill,
  switchFollow,
  tablesToBuild,
  writtenTables,
} from "./schema-common.ts";
import { itemsSuperseded, premisesDropped } from "./schema-resolve.ts";

/**
 * Throws `build_failed` for the first value a `write.base` event wrote on one of `tables` that does
 * not convert to version `to` (`firstUnconverted`). The message names the table, field and row, and
 * the kind of failure.
 */
async function valuesConvert(
  tx: Tx,
  slot: string,
  from: { readonly sv: number; readonly compiled: CompiledSchema },
  to: { readonly compiled: CompiledSchema; readonly changes: SlotVersion["changes"] },
  tables: readonly string[],
): Promise<void> {
  const x = await firstUnconverted(tx, slot, from, to, tables);
  if (x === undefined) return;
  const sources = await sourcesOf(tx, x.seq, `sources/${x.path.slice("fields/".length)}`);
  throw new MigrationFailed(
    "build_failed",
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

/** How a migration stands after a step: over (switched or failed), or not there to build. */
export type MigrationStepResult =
  | { readonly outcome: "none"; readonly migration: string }
  /** Opening only: an error that is not the build failing; the migration stays started. */
  | { readonly outcome: "deferred"; readonly migration: string; readonly sqlState?: string }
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
      /**
       * What failed, for the host's log (08 «Failure and crash»: the detail is in the service log): IDs and
       * the kind of failure, never a value. Not in the log of events; a failure read back has none.
       */
      readonly detail?: string;
    };

type FailReason = "build_failed" | "verify_failed";

/** The build failing, for a reason the migration records (see the top of this file). */
class MigrationFailed extends Error {
  override readonly name = "MigrationFailed";
  readonly reason: FailReason;
  constructor(reason: FailReason, message: string) {
    super(message);
    this.reason = reason;
  }
}

/**
 * Errors of the store that are not the build failing: the next opening takes it up again. A write
 * refused because an import seals the tenant (`tenant_sealed`, 02-architecture §7 «Lock and format check»)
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
 * What an error out of a migration's build is (08-schema-migration «Failure and crash»): the build failing,
 * recorded with this reason; or `retry`, which propagates and leaves the migration started for the
 * next opening. Pure.
 */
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

/**
 * Migration `id` if it is to be built or ended here: started, its slot not frozen by a whole slot's
 * deletion. No path leaves a frozen slot with one (a confirmation is refused while it is in
 * progress, and a restore ends it before it makes a confirmation up); were there one, nothing is
 * written in the slot, whose blocks past the confirmation's `upto` no tombstone clears.
 */
async function openMigration(tx: ReadTx, id: string): Promise<Migration | undefined> {
  const m = await migrationOf(tx, id);
  if (m === undefined || m.state !== "started") return undefined;
  const r = await tx.query("SELECT 1 FROM slots WHERE id = $1 AND frozen_by IS NOT NULL", [m.slot]);
  return r.rows.length > 0 ? undefined : m;
}

/** How migration `id` stands, as its row has it. */
async function standing(tx: ReadTx, id: string): Promise<MigrationStepResult> {
  const m = await migrationOf(tx, id);
  if (m === undefined || m.state === "started") return { outcome: "none", migration: id };
  if (m.state === "switched") return { outcome: "switched", migration: id, to: m.to };
  // The reason it failed for, from its event.
  const r = await tx.query<{ body: string | null }>(
    `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
     WHERE e.type = 'schema.migration_failed' AND c.body::jsonb ->> 'migration_id' = $1`,
    [id],
  );
  const reason = (JSON.parse(r.rows[0]?.body ?? "{}") as { reason?: FailReason }).reason;
  return { outcome: "failed", migration: id, to: m.to, reason: reason ?? "build_failed" };
}

/** The tenant's migrations started and not over, by ID (one at a time per slot). */
export async function startedMigrations(tx: ReadTx): Promise<string[]> {
  const r = await tx.query<{ id: string }>(
    "SELECT id FROM migrations WHERE state = 'started' ORDER BY id",
  );
  return r.rows.map((x) => x.id);
}

/** A placeholder of a `tables/<t>` block for the trial switch, which clears it before applying. */
const TRIAL_CHECK = { rows: 0, checksum: "0".repeat(64) };

/** For tests only: what the switch's checks are turned into before it is appended. */
export interface MigrationStepTesting {
  readonly checks?: (checks: Record<string, JsonValue>) => Record<string, JsonValue>;
  /** Runs `sql` in the build's transaction at that point (an injected failure). */
  readonly at?: (point: "versions" | "positions" | "trial" | "switch") => string | undefined;
  /** Waits at that point, inside the build's transaction (a request queued behind it). */
  readonly pause?: (point: "versions" | "positions" | "trial" | "switch") => Promise<void>;
}

/**
 * Builds and switches migration `id` in `tx`, or throws as its build fails. A migration not
 * started (switched, failed, or not recorded) is left as it is.
 */
async function buildAndSwitch(
  tx: Tx,
  id: string,
  now: string,
  testing: MigrationStepTesting | undefined,
): Promise<MigrationStepResult> {
  const m = await openMigration(tx, id);
  if (m === undefined) return standing(tx, id);
  const from = await versionOf(tx, m.slot, m.from);
  const to = await versionOf(tx, m.slot, m.to);
  const written = await writtenTables(
    tx,
    from.compiled.tables.map((t) => t.id),
  );
  // A table the draft changed as never written that was written since the confirmation: what was
  // compiled for it no longer holds (07 «Restructuring a table that was never written»).
  const asNeverWritten = new Set(
    to.changes.flatMap((c) =>
      c.as_never_written === true && typeof c.target["table"] === "string"
        ? [c.target["table"] as string]
        : [],
    ),
  );
  for (const t of asNeverWritten)
    if (written.has(t))
      throw new MigrationFailed(
        "build_failed",
        `table ${t}, changed as never written, was written`,
      );
  // A deletion confirmed since the draft was, in between its confirmation and this build: the switch
  // would take its cancellation away. The deletion stands, the earlier version stays, and the change
  // is submitted again later (07 «Judged again at confirmation»). Read once for the build: the
  // rebuild reads each row by the same (./migration-positions.ts).
  pinPendingTargets(tx);
  const blocked = await switchBlock(tx, from.compiled, to.compiled);
  if (blocked !== undefined)
    throw new MigrationFailed(
      "build_failed",
      `deletion(s) ${blocked.deletions.join(", ")}, confirmed since and pending, affect a table it rebuilds`,
    );
  // A constraint tightened without a `backfill`: the confirmation counted the positions breaking it
  // (07 «Judged again at confirmation»), and the earlier version took writes after it too. Counted again, on the
  // version switched from, by the same criterion (08 «Failure and crash»).
  const broken = await brokenBy(
    tx,
    from.compiled,
    m.slot,
    tightenedWithout(from.compiled, to.compiled),
  );
  if (broken.length > 0)
    throw new MigrationFailed(
      "build_failed",
      `${broken.length} constraint(s) tightened without a backfill broken by writes since`,
    );
  const rebuilt = tablesToBuild(from.compiled, to.compiled, written);
  // Every value written on a rebuilt table converts to the new version: candidates, awaiting and
  // rejected values included, which are in no cell (08 «Failure and crash»). Reading a row's records later
  // converts them all (write/switched.ts `recordsInShape`), and takes one that does not as the log
  // at odds with itself; so it fails the build here, by the same criterion as the cells.
  await valuesConvert(tx, m.slot, { sv: m.from, compiled: from.compiled }, to, rebuilt);
  const inject = async (point: "versions" | "positions" | "trial" | "switch") => {
    await testing?.pause?.(point);
    const sql = testing?.at?.(point);
    if (sql !== undefined) await tx.query(sql);
  };
  await inject("versions");

  // 1. Where the constants go, on the version switched from.
  await inject("positions");
  const fills: Record<string, JsonValue> = {};
  for (const t of rebuilt) {
    const was = from.compiled.tables.find((x) => x.id === t);
    const next = to.compiled.tables.find((x) => x.id === t);
    if (was?.kind !== "base" || next?.kind !== "base") continue;
    Object.assign(
      fills,
      await backfillBlocks(
        tx,
        was,
        next,
        tableMapOf(was, next, tightenedOf(to.changes, t)),
        m.from,
      ),
    );
  }

  // The switch's operation, worked out once: the two passes differ in its `tables/<t>` blocks only.
  const switchedSeq = (((await readTail(tx))?.seq ?? 0) + 1) as number;
  const followers: NewEvent[] = [];
  for (const item of await itemsSuperseded(tx, from.compiled, to.compiled, to.changes))
    followers.push({
      type: "item.superseded",
      slot: m.slot,
      blocks: { target: { item, reason: "schema_switched", by_event: switchedSeq } },
    } as never);
  const premises = await premisesDropped(tx, from.compiled, to.compiled, switchedSeq);
  if (premises !== undefined)
    followers.push({ type: "premise.changed", slot: m.slot, blocks: premises as never } as never);
  const events = (
    checks: Record<string, JsonValue>,
    fill: readonly NewEvent[] = [],
  ): NewEvent[] => [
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
          rebuilt_tables: rebuilt,
        },
        ...checks,
        ...fills,
      },
    } as never,
    ...fill,
    ...followers,
  ];

  // The mappings the derived tables it fills held, read before the trial applies the switch, which
  // no longer holds them (09 §5.5): a group of the same key keeps its partition ID.
  const held = await heldMappings(tx, from.compiled, to.compiled);
  // 2. The trial: applied with its checks cleared, counted, rolled back. A failure in it throws out
  // of the transaction (a failed statement leaves it failed).
  await tx.query("SAVEPOINT migration_trial");
  const trial = await appendOperation(tx, {
    actor: "system" as never,
    now: now as never,
    events: events(Object.fromEntries(rebuilt.map((t) => [`tables/${t}`, TRIAL_CHECK]))),
  });
  await applyEvents(
    tx,
    eventsOf(trial).map(
      (ev): ApplyEvent =>
        ev.header["type"] !== "schema.switched"
          ? ev
          : {
              ...ev,
              blocks: new Map(
                [...ev.blocks].map(([path, b]) => [
                  path,
                  path.startsWith("tables/") ? { state: "removed", by: ev.seq } : b,
                ]),
              ),
            },
    ),
  );
  await inject("trial");
  let checks: Record<string, JsonValue> = {};
  for (const t of rebuilt) {
    const next = to.compiled.tables.find((x) => x.id === t);
    if (next?.kind === "base") checks[`tables/${t}`] = await tableChecksum(tx, next);
  }
  let fill: Awaited<ReturnType<typeof switchFill>>;
  try {
    fill = await switchFill(tx, from.compiled, to.compiled, switchedSeq, held);
    fill.events.push(
      ...(await switchFollow(
        tx,
        from.compiled,
        to.compiled,
        filledIn(Object.keys(fills)),
        switchedSeq,
        fill.recomputed,
      )),
    );
  } catch (e) {
    if (!(e instanceof FillFailed)) throw e;
    throw new MigrationFailed(
      "build_failed",
      `derived table ${e.table.id}: its rule fails on the rebuilt data`,
    );
  }
  await tx.query("ROLLBACK TO SAVEPOINT migration_trial");
  await tx.query("RELEASE SAVEPOINT migration_trial");
  if (testing?.checks !== undefined) checks = testing.checks(checks);

  // 3. The switch, checked by `apply` against the counts.
  const op = await appendOperation(tx, {
    actor: "system" as never,
    now: now as never,
    events: events(checks, fill.events),
  });
  await inject("switch");
  await applyEvents(tx, eventsOf(op), { recomputed: fill.recomputed });
  await clearCount(tx, m.id);
  return { outcome: "switched", migration: m.id, to: m.to };
}

/** By table, the fields the switch gave a constant somewhere: from the paths of its blocks. */
function filledIn(paths: readonly string[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const p of paths) {
    const [, table, field] = p.split("/") as [string, string, string];
    out.set(table, (out.get(table) ?? new Set()).add(field));
  }
  return out;
}

/**
 * Records migration `id`'s failure in `tx`, if it is still started and its slot not frozen; how it
 * stands either way.
 */
async function recordFailure(
  tx: Tx,
  id: string,
  reason: FailReason,
  now: string,
): Promise<MigrationStepResult> {
  const m = await openMigration(tx, id);
  if (m === undefined) return standing(tx, id);
  const op = await appendOperation(tx, {
    actor: "system" as never,
    now: now as never,
    events: [
      {
        type: "schema.migration_failed",
        slot: m.slot,
        trigger: "migration",
        blocks: { target: { migration_id: id, reason } },
      } as never,
    ],
  });
  await applyEvents(tx, eventsOf(op));
  await clearCount(tx, id);
  return { outcome: "failed", migration: id, to: m.to, reason };
}

/**
 * Ends every migration of `slot` still started as failed (`build_failed`), in `tx`: a restore's,
 * before it makes a whole slot's confirmation up (./restore-deletions.ts).
 */
export async function failMigrationsOf(tx: Tx, slot: string, now: string): Promise<void> {
  const r = await tx.query<{ id: string }>(
    "SELECT id FROM migrations WHERE slot_id = $1 AND state = 'started' ORDER BY id",
    [slot],
  );
  for (const x of r.rows) await recordFailure(tx, x.id, "build_failed", now);
}

/**
 * `migrationStep`: builds and switches migration `id`, or, as its build fails, records the failure
 * in a write transaction of its own. How the migration stands after it; a migration not started is
 * left as it is. An error that is not the build failing propagates (see the top of this file).
 */
export async function migrationStep(
  store: TenantStore,
  o: { readonly id: string; readonly now: string; readonly testing?: MigrationStepTesting },
): Promise<MigrationStepResult> {
  // The build is counted before it starts, in a transaction of its own (08 «Failure and crash»), so that a
  // build the process does not come back from counts too. At the limit, no build: the failure.
  const count = await store.write((tx) => countBuild(tx, o.id));
  if (count === "limit") return store.write((tx) => recordFailure(tx, o.id, "build_failed", o.now));
  try {
    return await store.write((tx) => buildAndSwitch(tx, o.id, o.now, o.testing));
  } catch (e) {
    const reason = migrationErrorClass(e);
    if (reason !== "retry") {
      const r = await store.write((tx) => recordFailure(tx, o.id, reason, o.now));
      return r.outcome === "failed" && e instanceof Error ? { ...r, detail: e.message } : r;
    }
    // The store's own errors in `GIVEN_BACK` (the connection gone, a newer format, the tenant
    // sealed) give the count back: they are not the data failing again. They may carry the
    // server's SQLSTATE (a connection the server ends as it shuts down or fails over keeps 57P01),
    // so they are judged by their code first. A count that cannot be given back stays, as a
    // crash's does.
    const code = (e as { code?: unknown } | null)?.code;
    if (typeof code === "string" && GIVEN_BACK.has(code)) {
      await store.write((tx) => uncountBuild(tx, o.id)).catch(() => {});
      throw e;
    }
    // A retried SQLSTATE may come back every time for the same data: the third time, the failure.
    if (count !== "none" && count >= RETRY_LIMIT)
      return store.write((tx) => recordFailure(tx, o.id, "build_failed", o.now));
    throw e;
  }
}

/**
 * The store's own errors that give a build's count back: the connection, a newer storage format, or
 * the tenant sealed by an import (which replaces its database anyway). The service stopping keeps it: local mode has no statement timeout, so a build that looks hung is
 * stopped by the user, and not counting that would never reach the limit (08 «Failure and crash»).
 */
const GIVEN_BACK = new Set([
  "connection_failed",
  "connection_lost",
  "commit_unknown",
  "format_too_new",
  "tenant_sealed",
]);

/** How many builds of one migration may be counted before it fails (08 «Failure and crash»). */
export const RETRY_LIMIT = 3;

const countKey = (id: string) => `migration_retry:${id}`;

/**
 * One more build of migration `id`, counted before it starts: the count with it; `limit` when the
 * count had reached the limit already (no build then); `none` for a migration not started, or in a
 * frozen slot. Local runtime state (`task_cursors`, 02-architecture §8), not in the log; lost, it
 * starts again from zero.
 */
async function countBuild(tx: Tx, id: string): Promise<number | "limit" | "none"> {
  if ((await openMigration(tx, id)) === undefined) return "none";
  const was = await tx.query<{ cursor: string }>(
    "SELECT cursor FROM task_cursors WHERE task = $1",
    [countKey(id)],
  );
  if (Number(was.rows[0]?.cursor ?? 0) >= RETRY_LIMIT) return "limit";
  const r = await tx.query<{ cursor: string }>(
    `INSERT INTO task_cursors (task, cursor) VALUES ($1, '1')
     ON CONFLICT (task) DO UPDATE SET cursor = (task_cursors.cursor::integer + 1)::text
     RETURNING cursor`,
    [countKey(id)],
  );
  return Number(r.rows[0]?.cursor ?? 0);
}

/** The build just counted given back: it ended with the store's own error. */
async function uncountBuild(tx: Tx, id: string): Promise<void> {
  await tx.query("UPDATE task_cursors SET cursor = (cursor::integer - 1)::text WHERE task = $1", [
    countKey(id),
  ]);
  await tx.query("DELETE FROM task_cursors WHERE task = $1 AND cursor::integer <= 0", [
    countKey(id),
  ]);
}

/** The count of migration `id` cleared, as it switches or its failure is recorded. */
async function clearCount(tx: Tx, id: string): Promise<void> {
  await tx.query("DELETE FROM task_cursors WHERE task = $1", [countKey(id)]);
}

/** How migration `id` stands now, as its row has it (none: still started, or not recorded). */
export function migrationStanding(store: TenantStore, id: string): Promise<MigrationStepResult> {
  return store.read((tx) => standing(tx, id));
}

/**
 * `openTenant`'s step for migrations (02-architecture §4 `openTenant`; 08-schema-migration «失败与
 * 崩溃»): every migration a confirmation started and a crash left neither switched nor failed is
 * built and switched now, or its failure recorded. The host calls it when the tenant is to serve,
 * before any call reaches it. Each write transaction takes the tenant's write lock (02-architecture
 * §7 «Lock and format check»), so two processes opening the same tenant do not build twice: the second finds
 * the migration over and leaves it. An error that is not the build failing does not keep the tenant
 * from serving: the migration is `deferred` (the host logs it, with no error text) and stays started.
 */
export async function resumeMigrations(
  store: TenantStore,
  o: { readonly now: string; readonly testing?: MigrationStepTesting },
): Promise<MigrationStepResult[]> {
  const out: MigrationStepResult[] = [];
  for (const id of await store.read((tx) => startedMigrations(tx))) {
    try {
      const r = await migrationStep(store, {
        id,
        now: o.now,
        ...(o.testing !== undefined ? { testing: o.testing } : {}),
      });
      if (r.outcome !== "none") out.push(r);
    } catch (e) {
      // Not the build failing (a lost connection, a timeout): the tenant serves on its earlier
      // version, and the next opening takes the migration up again.
      if (migrationErrorClass(e) !== "retry") throw e;
      const state = sqlStateOf(e);
      out.push({
        outcome: "deferred",
        migration: id,
        ...(state !== undefined ? { sqlState: state } : {}),
      });
    }
  }
  return out;
}

/** The migration a `schema_change` item's confirmation started, by the item's draft; or none. */
export async function migrationOfItem(tx: ReadTx, item: string): Promise<string | undefined> {
  const r = await tx.query<{ id: string }>(
    `SELECT m.id FROM migrations m
     JOIN log_events e ON e.type = 'item.created'
     JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
     WHERE c.body IS NOT NULL AND c.body::jsonb ->> 'item' = $1
       AND m.draft_id = c.body::jsonb ->> 'draft'`,
    [item],
  );
  return r.rows[0]?.id;
}
