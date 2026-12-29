// The internal operation `purgeResidue` (docs/zh-CN/spec/02-architecture.md §4 «Contract operations and internal operations»,
// §7 «Physical erasure on time», «How residue is cleaned up»): after tombstones are committed, has the storage backend
// clean up the plaintext residue of what they cleared, then moves the residue progress
// (`residue_progress`, a (c) state) to the last of them. The progress moves only when the backend
// says the clean-up is done; otherwise every tombstone after it is done again next time, which the
// backend's statements allow (each is idempotent).
//
// Not done (the check failed, or another session held a snapshot past the wait) is no failure: it
// is kept here, in memory, for the reminder of `saveslot status` and `saveslot doctor`, with when
// to try again (back-off: 1 minute, doubling, at most 1 hour). The scheduler outside the kernel
// reads it; opening the storage again starts afresh (a new store object), and the open runs the
// clean-up again. A full disk is the exception: tried again a day later, not before, which the
// scheduler carries over an opening (`before`).
//
// Where only the instance's steps cannot be done (PostgreSQL: `residueLacks` names a grant other than
// `pg_maintain`), the steps on the tenant's own database are done and the clean-up is not done all
// the same, for want of a grant: the progress does not move, so that the whole clean-up runs once
// the grants are there. How far the steps on the database got is kept apart (`residueDatabaseOf`),
// so that the next opening does not rewrite the tables again. Refused before any step, the clean-up
// is not asked again on such a store; with the steps on the database done, only for tombstones since.
//
// Shutdown: given a signal, the backend finishes the statement running when it is aborted and runs
// no more; the progress does not move.
//
// Which tables: every table a tombstone transaction rewrites that can hold deleted content, as
// 03-deletion «Plaintext residue list» lists them under materialized state. The kernel's are classified one by
// one below (`RESIDUE_KERNEL_TABLES`); each slot a tombstone touches adds every physical table of
// its tables, every version of them (retired ones too), their version tables and derived tables.
// A superset of what one tombstone rewrote: rewriting a table it left alone only costs time. A whole
// slot's tombstone has no positions and drops the slot's tables: it adds the fixed set
// `SLOT_TOMBSTONE_RESIDUE_TABLES` instead (02-architecture «Physical erasure on time»).

import type { Instant } from "@fluxvita/saveslot-contract-core";
import {
  type PurgeHolder,
  PurgePermissionError,
  PurgeRunningError,
  type ReadTx,
  type ResidueGrant,
  type ResidueMode,
  type TenantStore,
  type Tx,
} from "../store/ports.ts";
import type { OpsContext } from "./context.ts";
import { OpsError } from "./errors.ts";
import { nextRetryDelay } from "./retry.ts";

/**
 * Each kernel table of the storage format, for the residue clean-up: `purge` when a tombstone
 * transaction rewrites rows of it that can hold deleted content (03-deletion «Plaintext residue list»,
 * materialized state), or the reason it is left out. A table added to the format must be put here;
 * a test holds that every one is, and that a table whose DDL marks a column "content" is `purge`.
 */
export const RESIDUE_KERNEL_TABLES: Readonly<Record<string, "purge" | { readonly kept: string }>> =
  {
    // (a) facts
    log_events: { kept: "headers hold no deleted content; a tombstone only appends" },
    log_content: "purge",
    // (b) materialized state
    principals: { kept: "connection names are not cleared by a privacy deletion" },
    // A whole slot's tombstone deletes the slot's rows of these kept tables: `slots`,
    // `schema_versions`, `migrations`, `block_deps`, `pending_blocks`, `row_origins`, `sources`,
    // `derived_reads`, `pending_items`, `pending_entries`, `premise_edges`, `erased_stretches` and
    // `deletion_versions` (and of the local read records and `field_name_usage` below); it upserts `deletions` and inserts
    // `deleted_slot_ids`. A slot's name and the `task` its operations report are deleted content of
    // such a deletion (event format §9.7): its tombstone hands these tables to the clean-up too
    // (`SLOT_TOMBSTONE_RESIDUE_TABLES`), a privacy deletion's does not.
    slots: {
      kept: "the schema document is not in a deletion's cascade by source",
    },
    schema_versions: { kept: "positions and states" },
    migrations: { kept: "IDs and states" },
    catalog: "purge",
    base_sources: "purge",
    block_deps: { kept: "addresses of blocks" },
    pending_blocks: { kept: "addresses of blocks" },
    row_origins: { kept: "IDs and positions" },
    sources: { kept: "IDs, kinds and states" },
    partitions: "purge",
    derived_reads: { kept: "IDs and positions" },
    counts: "purge",
    table_activity: "purge",
    pending_items: { kept: "IDs and states" },
    pending_entries: { kept: "addresses of blocks" },
    flags: "purge",
    request_keys: "purge",
    deletions: { kept: "IDs, states and due times" },
    deleted_slot_ids: { kept: "slot IDs and numbering floors" },
    external_keys: "purge",
    entity_keys: "purge",
    premise_decls: "purge",
    premise_edges: { kept: "IDs and positions" },
    erased_stretches: { kept: "IDs and positions" },
    deletion_versions: { kept: "IDs and positions" },
    // (c) local runtime state: written by no tombstone but a whole slot's, which deletes the slot's
    // rows of the read records and of field_name_usage; their rows never leave in an export.
    meta: { kept: "local; not written by a tombstone" },
    read_log: { kept: "local; never exported; a whole slot's tombstone deletes its rows" },
    read_log_rows: { kept: "local; never exported; a whole slot's tombstone deletes its rows" },
    last_read: { kept: "local; never exported; a whole slot's tombstone deletes its rows" },
    // Business time points that may come from what a tombstone deletes (their stretches): every
    // tombstone drops the stretches of the marks on what it touches.
    affected_marks: "purge",
    field_name_usage: { kept: "local; never exported; a whole slot's tombstone deletes its rows" },
    task_cursors: { kept: "local; not written by a tombstone" },
    activity_last_seen: { kept: "local; principals and instants only, not written by a tombstone" },
    residue_progress: { kept: "local; not written by a tombstone" },
  };

/** The kernel tables the clean-up rewrites, in name order. */
export const RESIDUE_PURGED_KERNEL_TABLES: readonly string[] = Object.entries(RESIDUE_KERNEL_TABLES)
  .filter(([, c]) => c === "purge")
  .map(([n]) => n)
  .sort();

/**
 * The kernel tables a whole slot's tombstone deletes or changes the slot's rows of, `log_content`
 * among them (09-event-format «Deleting a whole slot», `apply`'s list; 02-architecture «Physical
 * erasure on time»): handed to the clean-up for every such tombstone, as it has no positions to
 * work tables out from. Not `log_events` (headers are not changed), `deleted_slot_ids` (a row of IDs
 * and numbers is added) or `principals` (a connection's range keeps the slot ID). The dropped
 * physical tables are not there to hand over.
 */
export const SLOT_TOMBSTONE_RESIDUE_TABLES: readonly string[] = [
  "affected_marks",
  "base_sources",
  "block_deps",
  "catalog",
  "counts",
  "deletion_versions",
  "deletions",
  "derived_reads",
  "entity_keys",
  "erased_stretches",
  "external_keys",
  "field_name_usage",
  "flags",
  "last_read",
  "log_content",
  "migrations",
  "partitions",
  "pending_blocks",
  "pending_entries",
  "pending_items",
  "premise_decls",
  "premise_edges",
  "read_log",
  "read_log_rows",
  "request_keys",
  "row_origins",
  "schema_versions",
  "slots",
  "sources",
  "table_activity",
];

/** A physical table of a slot's table: `t_<id>_v<n>`, its `__ver`, or `d_<id>_v<n>`; the ID. */
const PHYSICAL = /^[td]_(.+)_v[0-9]+(?:__ver)?$/;

/**
 * Why the last clean-up was not done: something could still see the deleted rows past a wait
 * (`snapshot_timeout`, with `holders`); a view the wait reads could not be read
 * (`horizon_unreadable`, with `view` and `sqlState`); a statement that did not get its locks within
 * its bound (`lock_timeout`, with `step`); a step refused or skipped for want of a grant
 * (`purge_permission`, with `step`), not tried again in place; no room on the disk for a
 * statement's writes (`disk_full`, with `step`), or the connection gone while tables were rewritten
 * (`rewrite_cut_off`, with `step`), both tried again a day later, and until then nothing rewritten
 * for another tenant of that server (`server_paused`); too much to rewrite at once
 * (`rewrite_too_large`, `checkpoint_awaited`, `checkpoint_unreadable`, with `bytes` and
 * `limitBytes`), of which only the second goes away by itself.
 */
export type ResidueWhy =
  | "snapshot_timeout"
  | "horizon_unreadable"
  | "lock_timeout"
  | "disk_full"
  | "rewrite_cut_off"
  | "server_paused"
  | "rewrite_too_large"
  | "checkpoint_awaited"
  | "checkpoint_unreadable"
  | "purge_permission";

/**
 * A place not cleaned up where the tenant's own database is: its tables, indexes and statistics
 * hold no residue of the tombstones it is said of, the server's write-ahead log may.
 */
export type ResidueLeft = "write_ahead_log";
const LOG_LEFT: readonly ResidueLeft[] = ["write_ahead_log"];

/** The wait after a full disk: each try writes every table over again, so it is not one of minutes. */
export const DISK_FULL_RETRY_MS = 24 * 3_600_000;
/** The reasons with a wait of their own, kept to whatever is opened or executed meanwhile. */
const OWN_WAIT: ReadonlySet<ResidueWhy> = new Set([
  "disk_full",
  "rewrite_cut_off",
  "server_paused",
]);
/** The reasons that do not go away by trying again: no time is given. */
const NO_RETRY: ReadonlySet<ResidueWhy> = new Set([
  "purge_permission",
  "rewrite_too_large",
  "checkpoint_unreadable",
]);

/** A clean-up not done, as kept for the reminder and the back-off. */
export interface ResidueNotDone {
  /** The first tombstone whose residue is not cleaned up. */
  readonly fromSeq: number;
  /** The last tombstone the run was for: it is about `fromSeq` to `upTo`. */
  readonly upTo: number;
  readonly why: ResidueWhy;
  /** `snapshot_timeout`: what still held the wait when it ran out, for the operator to find. */
  readonly holders?: readonly PurgeHolder[];
  /** `horizon_unreadable`: the view, and the SQLSTATE it was refused with. */
  readonly view?: string;
  readonly sqlState?: string;
  /**
   * `lock_timeout`, `disk_full`, `rewrite_cut_off`: the step whose statement did not get its locks
   * or its room, or lost its connection;
   * `purge_permission`: the step refused or skipped (`grants`: what was known to be missing).
   */
  readonly step?: string;
  /**
   * What is missing, when the backend knows: every grant or `wal_recycle` known before the steps;
   * at a step, the one it needs. Given with any `why`.
   */
  readonly missing?: readonly ResidueGrant[];
  /** What is left where the steps on the tenant's own database are done for `fromSeq` to `upTo`. */
  readonly left?: readonly ResidueLeft[];
  /** What was to be rewritten, and the bound on it (`rewrite_too_large`, `checkpoint_…`). */
  readonly bytes?: number;
  readonly limitBytes?: number;
  /** When it was found not done (the context's `now`). */
  readonly at: Instant;
  /** When to try again; null where trying again changes nothing (`NO_RETRY`). */
  readonly nextAt: Instant | null;
  /** The wait that gave `nextAt`; null with it. */
  readonly delayMs: number | null;
}

export type PurgeResidueResult =
  /** No tombstone after the progress. */
  | { readonly outcome: "nothing" }
  /** Cleaned up; the progress is at `upTo`. */
  | { readonly outcome: "done"; readonly upTo: number; readonly tables: readonly string[] }
  | ({ readonly outcome: "not_done" } & ResidueNotDone)
  /** Stopped by the signal; the progress did not move. */
  | { readonly outcome: "stopped" }
  /** Another tenant's tables are being rewritten in this process: nothing rewritten, try later. */
  | { readonly outcome: "in_line" }
  /** One is running on this store already; nothing done. */
  | { readonly outcome: "running" };

interface ResidueState {
  running: boolean;
  notDone: ResidueNotDone | undefined;
}

const states = new WeakMap<TenantStore, ResidueState>();
const stateOf = (store: TenantStore): ResidueState => {
  let s = states.get(store);
  if (s === undefined) {
    s = { running: false, notDone: undefined };
    states.set(store, s);
  }
  return s;
};

/**
 * The clean-up on this store found not done last, if it was (for `saveslot status`, `saveslot
 * doctor` and the service's log); undefined when the last was done, or none has run on it.
 */
export function residueStatus(store: TenantStore): ResidueNotDone | undefined {
  return states.get(store)?.notDone;
}

const later = (now: Instant, ms: number): Instant =>
  new Date(Date.parse(now) + ms).toISOString() as Instant;

/**
 * The internal operation `purgeResidue`: the clean-up of the tombstones after the progress, the
 * progress moved to the last of them when it is done. For the host's scheduler, after the
 * physical deletion on expiry commits (not waited for by it) and at an open; `signal` aborted (the
 * host going down), the statement running finishes and the progress does not move. `before`: the
 * tenant's last clean-up not done in this process, on this store object or one before it: after a
 * full disk nothing is tried before its time, an opening or a new tombstone since or not.
 */
export async function runResidueCleanUp(
  store: TenantStore,
  ctx: OpsContext,
  opts: { readonly signal?: AbortSignal; readonly before?: ResidueNotDone } = {},
): Promise<PurgeResidueResult> {
  if (
    ctx.trigger !== "purgeResidue" &&
    ctx.trigger !== "expireDeletions" &&
    ctx.trigger !== "openTenant"
  ) {
    throw new OpsError(
      "internal",
      "purgeResidue runs as a background task, after expireDeletions or at an open",
    );
  }
  const state = stateOf(store);
  if (state.running) return { outcome: "running" };
  const last = state.notDone ?? opts.before;
  const failedHere = state.notDone;
  // Refused before any step for want of a grant on this store: not asked again until it is opened
  // again (02-architecture §7: the sequence is not retried).
  if (state.notDone?.why === "purge_permission" && state.notDone.left === undefined)
    return { outcome: "not_done", ...state.notDone };
  state.running = true;
  try {
    if (opts.signal?.aborted === true) return { outcome: "stopped" };
    const { plan, onDatabase } = await store.read(async (tx) => ({
      plan: await planOf(tx),
      onDatabase: await residueDatabaseOf(tx),
    }));
    if (plan === undefined) {
      state.notDone = undefined;
      return { outcome: "nothing" };
    }
    const notYet = (x: ResidueNotDone): PurgeResidueResult => {
      state.notDone = x;
      return { outcome: "not_done", ...x };
    };
    let covered = onDatabase >= plan.upTo;
    if (
      last !== undefined &&
      OWN_WAIT.has(last.why) &&
      last.nextAt !== null &&
      later(ctx.now, 0) < last.nextAt
    ) {
      // What is left is said of the tombstones as they are now, not of those the last run was for.
      const { left: _, ...kept } = last;
      return notYet({
        ...kept,
        fromSeq: plan.fromSeq,
        upTo: plan.upTo,
        ...(covered ? { left: LOG_LEFT } : {}),
      });
    }
    // The steps on the database done, nothing executed since: nothing more to do here.
    if (state.notDone?.why === "purge_permission" && state.notDone.upTo >= plan.upTo)
      return { outcome: "not_done", ...state.notDone };
    const lacking = (await store.residueLacks?.()) ?? [];
    let why: ResidueWhy;
    let ownWaitMs = DISK_FULL_RETRY_MS;
    let detail: Pick<
      ResidueNotDone,
      "holders" | "view" | "sqlState" | "step" | "bytes" | "limitBytes"
    > = {};
    let missing = lacking;
    // Only the steps on the tenant's own database, and those were done after the last tombstone.
    if (lacking.length > 0 && !lacking.includes("pg_maintain") && covered) {
      why = "purge_permission";
      detail = { step: "grants" };
    } else {
      // Those steps alone: for the tombstones they were not done after. The whole: for all.
      const tables =
        lacking.length > 0 && onDatabase >= plan.fromSeq
          ? ((await store.read((tx) => planOf(tx, onDatabase)))?.tables ?? plan.tables)
          : plan.tables;
      try {
        const r = await store.purgeResidue(tables, {
          ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
          ...(lacking.length > 0 ? { lacking } : {}),
          onDatabaseDone: async () => {
            await store.write((tx) => databaseDone(tx, plan.upTo));
            covered = true;
          },
        });
        if (r.ok) {
          await store.write(async (tx) => {
            await tx.query(
              `INSERT INTO residue_progress (id, tombstone_seq) VALUES (1, $1)
               ON CONFLICT (id) DO UPDATE
               SET tombstone_seq = GREATEST(residue_progress.tombstone_seq, EXCLUDED.tombstone_seq)`,
              [plan.upTo],
            );
          });
          state.notDone = undefined;
          return { outcome: "done", upTo: plan.upTo, tables };
        }
        if (r.why === "stopped") return { outcome: "stopped" };
        if (r.why === "in_line") return { outcome: "in_line" };
        why = r.why;
        if (r.why === "snapshot_timeout") detail = { holders: r.holders };
        else if (r.why === "horizon_unreadable")
          detail = { view: r.view, ...(r.sqlState !== undefined ? { sqlState: r.sqlState } : {}) };
        else if (r.why === "server_paused") ownWaitMs = r.waitMs;
        else if ("bytes" in r) detail = { bytes: r.bytes, limitBytes: r.limitBytes };
        else {
          detail = {
            step: r.step,
            ...("sqlState" in r && r.sqlState !== undefined ? { sqlState: r.sqlState } : {}),
          };
        }
      } catch (e) {
        // Another clean-up on this store's backend, through another store object: this one is not.
        if (e instanceof PurgeRunningError) return { outcome: "running" };
        if (!(e instanceof PurgePermissionError)) throw e;
        why = "purge_permission";
        detail = { step: e.step };
        missing = e.missing;
      }
    }
    // A reason's own wait is no back-off: the next one starts over.
    const delayMs = NO_RETRY.has(why)
      ? null
      : OWN_WAIT.has(why)
        ? ownWaitMs
        : nextRetryDelay(
            failedHere === undefined || OWN_WAIT.has(failedHere.why) ? null : failedHere.delayMs,
          );
    return notYet({
      fromSeq: plan.fromSeq,
      upTo: plan.upTo,
      why,
      ...detail,
      ...(missing.length > 0 ? { missing } : {}),
      ...(covered ? { left: LOG_LEFT } : {}),
      at: ctx.now,
      nextAt: delayMs === null ? null : later(ctx.now, delayMs),
      delayMs,
    });
  } finally {
    state.running = false;
  }
}

/** The row of `task_cursors` (02-architecture §8) of the steps on the tenant's own database. */
const DATABASE_KEY = "residue_database";

/** The last tombstone the steps on the tenant's own database were done after, 0 for none. */
export async function residueDatabaseOf(tx: ReadTx): Promise<number> {
  const r = await tx.query<{ cursor: string }>("SELECT cursor FROM task_cursors WHERE task = $1", [
    DATABASE_KEY,
  ]);
  return r.rows[0] === undefined ? 0 : Number(r.rows[0].cursor);
}

/** They were done after `seq`; never moved back by it. */
async function databaseDone(tx: Tx, seq: number): Promise<void> {
  await tx.query(
    `INSERT INTO task_cursors (task, cursor) VALUES ($1, $2)
     ON CONFLICT (task) DO UPDATE
     SET cursor = GREATEST(task_cursors.cursor::bigint, EXCLUDED.cursor::bigint)::text`,
    [DATABASE_KEY, String(seq)],
  );
}

/**
 * Moves the residue progress, and with it how far the steps on the tenant's own database got, back
 * to tombstone `seq` where they are past it: what those tombstones cleared was found again since,
 * and the next clean-up does them over. A clean-up of another process, begun before this and ended
 * after it, moves both forward again: what was found then waits in the files for the next deletion's
 * clean-up, or for autovacuum; no read gives it.
 */
export async function residueBackTo(tx: Tx, seq: number): Promise<void> {
  await tx.query(
    "UPDATE residue_progress SET tombstone_seq = LEAST(tombstone_seq, $1) WHERE id = 1",
    [seq],
  );
  await tx.query(
    `UPDATE task_cursors SET cursor = LEAST(cursor::bigint, $2::bigint)::text WHERE task = $1`,
    [DATABASE_KEY, seq],
  );
}

interface Plan {
  readonly fromSeq: number;
  readonly upTo: number;
  readonly tables: readonly string[];
}

/**
 * The tombstones after the progress (or after `from`) and the tables to clean up for them; undefined
 * when there is none. In one read, so the tables are those of the tombstones read.
 */
export async function planOf(tx: ReadTx, from?: number): Promise<Plan | undefined> {
  const after = from ?? (await residueProgressOf(tx));
  const tombstones = (
    await tx.query<{
      seq: string | number;
      slot: string | null;
      positions: string | null;
      target: string | null;
    }>(
      `SELECT e.seq, e.slot, c.body AS positions, t.body AS target
       FROM log_events e LEFT JOIN log_content c ON c.seq = e.seq AND c.path = 'positions'
       LEFT JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
       WHERE e.type = 'deletion.executed' AND e.seq > $1
       ORDER BY e.seq`,
      [after],
    )
  ).rows;
  if (tombstones.length === 0) return undefined;
  const seqs = new Set<number>();
  const slots = new Set<string>();
  let everySlot = false;
  let wholeSlot = false;
  for (const t of tombstones) {
    if (t.positions === null) {
      throw new OpsError("internal", `tombstone ${t.seq} has no positions block`);
    }
    // A whole slot's: its `target` carries `upto` (09 §5.9 «Deleting a whole slot»).
    if (t.target !== null && "upto" in (JSON.parse(t.target) as object)) wholeSlot = true;
    if (t.slot === null) everySlot = true;
    else slots.add(t.slot);
    for (const p of JSON.parse(t.positions) as { seq: number }[]) seqs.add(p.seq);
  }
  // The slots of the events whose blocks were cleared; one of no slot: every slot (a superset).
  if (seqs.size > 0) {
    const rows = (
      await tx.query<{ slot: string | null }>(
        `SELECT DISTINCT slot FROM log_events
         WHERE seq IN (SELECT value::bigint FROM jsonb_array_elements_text($1::jsonb))`,
        [JSON.stringify([...seqs])],
      )
    ).rows;
    for (const r of rows) {
      if (r.slot === null) everySlot = true;
      else slots.add(r.slot);
    }
  }
  const tableIds = new Set(
    (everySlot
      ? await tx.query<{ id: string }>("SELECT DISTINCT table_id AS id FROM catalog")
      : await tx.query<{ id: string }>(
          `SELECT DISTINCT table_id AS id FROM catalog
           WHERE slot_id IN (SELECT value FROM jsonb_array_elements_text($1::jsonb))`,
          [JSON.stringify([...slots])],
        )
    ).rows.map((r) => r.id),
  );
  const present = (
    await tx.query<{ name: string }>(
      "SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'",
    )
  ).rows.map((r) => r.name);
  // A table no catalog row names any more (its slot removed since: the catalog rows go, the retired
  // versions' physical tables stay) is taken too: it may hold what a tombstone cleared before.
  const named = new Set(
    (await tx.query<{ id: string }>("SELECT DISTINCT table_id AS id FROM catalog")).rows.map(
      (r) => r.id,
    ),
  );
  const physical = present.filter((n) => {
    const id = slotTableOf(n);
    return id !== undefined && (tableIds.has(id) || !named.has(id));
  });
  const kernel = new Set(present);
  const purged = new Set([
    ...RESIDUE_PURGED_KERNEL_TABLES,
    ...(wholeSlot ? SLOT_TOMBSTONE_RESIDUE_TABLES : []),
  ]);
  const tables = [...[...purged].filter((n) => kernel.has(n)), ...physical].sort();
  const first = tombstones[0] as { seq: string | number };
  const last = tombstones[tombstones.length - 1] as { seq: string | number };
  return { fromSeq: Number(first.seq), upTo: Number(last.seq), tables };
}

/** The ID of the slot table a physical table is of (`t_<id>_v<n>`, its `__ver`, `d_<id>_v<n>`). */
export function slotTableOf(physicalName: string): string | undefined {
  return PHYSICAL.exec(physicalName)?.[1];
}

/**
 * The residue of one privacy deletion, as the place `residue` of its states
 * (04-contract-types §4.8 `DeletionState`, 02-architecture §7 «Physical erasure on time»):
 * - where the store cannot clean up in place (its `residueMode`), from the confirmation, so that the
 *   receipt says so: `retained` since the confirmation, `missing`, no `due`;
 * - otherwise once the deletion is executed (its tombstone written): `retained` since the execution;
 *   `due` the next try and `overdue` when a clean-up not done covered it; `missing` and no `due`
 *   once a clean-up found a grant missing;
 * - with `left` in either case once the steps on the tenant's own database were done after its
 *   tombstone: what is not cleaned up yet;
 * - not listed once cleaned up (the progress past its tombstone): no residue left.
 */
export interface ResiduePlaceState {
  readonly place: "residue";
  readonly state: "retained";
  readonly since: Instant;
  readonly due?: Instant;
  readonly overdue?: true;
  readonly missing?: readonly ResidueGrant[];
  readonly left?: readonly ResidueLeft[];
}

/**
 * The residue's state of one deletion, from what is known of it and of the store; undefined: none.
 * Only for a deletion confirmed and not withdrawn: a withdrawn one never reaches its execution and
 * has no residue, but where the store cannot clean up in place this would list one for it from its
 * confirmation. Callers leave withdrawn deletions out.
 */
export function residueStateOf(o: {
  /** When the deletion was confirmed. */
  readonly confirmedAt: Instant;
  /** Its tombstone and when it was written, once executed; null before. */
  readonly executed: { readonly seq: number; readonly at: Instant } | null;
  /** The residue progress (`residueProgressOf`): the last tombstone cleaned up after, 0 for none. */
  readonly progress: number;
  /** The last tombstone the steps on the tenant's own database were done after (`residueDatabaseOf`). */
  readonly onDatabase?: number;
  readonly residueMode?: ResidueMode;
  /** The last clean-up on this store not done (`residueStatus`), if it was. */
  readonly notDone?: ResidueNotDone;
}): ResiduePlaceState | undefined {
  if (o.executed !== null && o.progress >= o.executed.seq) return undefined;
  const left =
    o.executed !== null && (o.onDatabase ?? 0) >= o.executed.seq ? { left: LOG_LEFT } : {};
  // Not in place on this store: from the confirmation.
  if (o.residueMode !== undefined && o.residueMode !== "in_place") {
    return {
      place: "residue",
      state: "retained",
      since: o.confirmedAt,
      missing: o.residueMode.missing,
      ...left,
    };
  }
  if (o.executed === null) return undefined;
  const since = o.executed.at;
  const missing = o.notDone?.missing ?? [];
  if (o.notDone?.why === "purge_permission" || missing.length > 0) {
    return {
      place: "residue",
      state: "retained",
      since,
      ...(missing.length > 0 ? { missing } : {}),
      ...left,
    };
  }
  // A clean-up not done was for this tombstone (its plan from `fromSeq` to `upTo`): overdue, due
  // at its next try.
  const covering =
    o.notDone !== undefined &&
    o.notDone.fromSeq <= o.executed.seq &&
    o.executed.seq <= o.notDone.upTo
      ? o.notDone
      : undefined;
  if (covering === undefined) return { place: "residue", state: "retained", since, ...left };
  return {
    place: "residue",
    state: "retained",
    since,
    ...(covering.nextAt !== null ? { due: covering.nextAt } : {}),
    overdue: true,
    ...left,
  };
}

/** The residue progress: the last tombstone the clean-up was done after, 0 when none was. */
export async function residueProgressOf(tx: ReadTx): Promise<number> {
  const r = await tx.query<{ seq: string | number }>(
    "SELECT tombstone_seq AS seq FROM residue_progress WHERE id = 1",
  );
  return r.rows[0] === undefined ? 0 : Number(r.rows[0].seq);
}
