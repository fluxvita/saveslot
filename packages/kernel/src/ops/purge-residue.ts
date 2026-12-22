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
// clean-up again. A statement refused for want of a grant (PostgreSQL) is kept the same way, with
// no time to try again: the in-place clean-up is not repeated on such a store.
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
    possibly_affected: { kept: "local; never exported; a whole slot's tombstone deletes its rows" },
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
  "possibly_affected",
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
 * (`purge_permission`, with `step`), not tried again in place.
 */
export type ResidueWhy =
  | "snapshot_timeout"
  | "horizon_unreadable"
  | "lock_timeout"
  | "purge_permission";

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
   * `lock_timeout`: the step whose statement did not get its locks; `purge_permission`: the step
   * refused or skipped (`grants`: refused before any step).
   */
  readonly step?: string;
  /**
   * `purge_permission`: what is missing, when the backend knows (before any step, every grant or
   * `wal_recycle`; at a step, the one it needs).
   */
  readonly missing?: readonly ResidueGrant[];
  /** When it was found not done (the context's `now`). */
  readonly at: Instant;
  /** When to try again; null for `purge_permission` (not again in place). */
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
 * host going down), the statement running finishes and the progress does not move.
 */
export async function runResidueCleanUp(
  store: TenantStore,
  ctx: OpsContext,
  opts: { readonly signal?: AbortSignal } = {},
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
  // Refused for want of a grant on this store: not asked again until it is opened again
  // (02-architecture §7: the in-place sequence is not retried).
  if (state.notDone?.why === "purge_permission") return { outcome: "not_done", ...state.notDone };
  state.running = true;
  try {
    if (opts.signal?.aborted === true) return { outcome: "stopped" };
    const plan = await store.read((tx) => planOf(tx));
    if (plan === undefined) {
      state.notDone = undefined;
      return { outcome: "nothing" };
    }
    let why: ResidueWhy;
    let detail: Pick<ResidueNotDone, "holders" | "view" | "sqlState" | "step" | "missing"> = {};
    try {
      const r = await store.purgeResidue(
        plan.tables,
        opts.signal !== undefined ? { signal: opts.signal } : {},
      );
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
        return { outcome: "done", upTo: plan.upTo, tables: plan.tables };
      }
      if (r.why === "stopped") return { outcome: "stopped" };
      why = r.why;
      if (r.why === "snapshot_timeout") detail = { holders: r.holders };
      else if (r.why === "lock_timeout") detail = { step: r.step };
      else detail = { view: r.view, ...(r.sqlState !== undefined ? { sqlState: r.sqlState } : {}) };
    } catch (e) {
      // Another clean-up on this store's backend, through another store object: this one is not.
      if (e instanceof PurgeRunningError) return { outcome: "running" };
      if (!(e instanceof PurgePermissionError)) throw e;
      why = "purge_permission";
      detail = { step: e.step, ...(e.missing.length > 0 ? { missing: e.missing } : {}) };
    }
    const delayMs =
      why === "purge_permission" ? null : nextRetryDelay(state.notDone?.delayMs ?? null);
    const notDone: ResidueNotDone = {
      fromSeq: plan.fromSeq,
      upTo: plan.upTo,
      why,
      ...detail,
      at: ctx.now,
      nextAt: delayMs === null ? null : later(ctx.now, delayMs),
      delayMs,
    };
    state.notDone = notDone;
    return { outcome: "not_done", ...notDone };
  } finally {
    state.running = false;
  }
}

interface Plan {
  readonly fromSeq: number;
  readonly upTo: number;
  readonly tables: readonly string[];
}

/**
 * The tombstones after the progress and the tables to clean up for them; undefined when there is
 * none. In one read, so the tables are those of the tombstones read.
 */
export async function planOf(tx: ReadTx): Promise<Plan | undefined> {
  const progress = (
    await tx.query<{ seq: string | number }>(
      "SELECT tombstone_seq AS seq FROM residue_progress WHERE id = 1",
    )
  ).rows[0];
  const after = progress === undefined ? 0 : Number(progress.seq);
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
 *   once a clean-up was refused for want of a grant;
 * - not listed once cleaned up (the progress past its tombstone): no residue left.
 */
export interface ResiduePlaceState {
  readonly place: "residue";
  readonly state: "retained";
  readonly since: Instant;
  readonly due?: Instant;
  readonly overdue?: true;
  readonly missing?: readonly ResidueGrant[];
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
  readonly residueMode?: ResidueMode;
  /** The last clean-up on this store not done (`residueStatus`), if it was. */
  readonly notDone?: ResidueNotDone;
}): ResiduePlaceState | undefined {
  if (o.executed !== null && o.progress >= o.executed.seq) return undefined;
  // Not in place on this store: from the confirmation.
  if (o.residueMode !== undefined && o.residueMode !== "in_place") {
    return {
      place: "residue",
      state: "retained",
      since: o.confirmedAt,
      missing: o.residueMode.missing,
    };
  }
  if (o.executed === null) return undefined;
  const since = o.executed.at;
  if (o.notDone?.why === "purge_permission") {
    const missing = o.notDone.missing ?? [];
    return {
      place: "residue",
      state: "retained",
      since,
      ...(missing.length > 0 ? { missing } : {}),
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
  if (covering === undefined) return { place: "residue", state: "retained", since };
  return {
    place: "residue",
    state: "retained",
    since,
    ...(covering.nextAt !== null ? { due: covering.nextAt } : {}),
    overdue: true,
  };
}

/** The residue progress: the last tombstone the clean-up was done after, 0 when none was. */
export async function residueProgressOf(tx: ReadTx): Promise<number> {
  const r = await tx.query<{ seq: string | number }>(
    "SELECT tombstone_seq AS seq FROM residue_progress WHERE id = 1",
  );
  return r.rows[0] === undefined ? 0 : Number(r.rows[0].seq);
}
