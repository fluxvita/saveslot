// The rows and entities a deletion still pending affects (03-deletion «Cancelling a deletion and the grace period»: in the grace
// period no decision is taken on them; 04-contract `resolve` step 3, `undo`, the item's `blocked`).
//
// A pending deletion affects a row when its own event lists it: a result for the row, a
// restatement of one of the row's contributions, or a position on one of the row's own events.
// Those are where a change to the row's replay shows: a contribution lives on the row's
// `write.base`, and a deletion that changes what the row's replay gives lists those blocks or
// restates them, or gives the row a result. Positions on an operation's head event (its `task`,
// `request_key`, `idempotency`, the request as sent) and on `source.recorded` events do not count
// by themselves: deleting only an operation's source, such as an undo's or a revocation's
// evidence, leaves the replay as it was, and 03-deletion «Cancelling a deletion and the grace period» does not count such a row as
// affected. Read once for a request from the pending deletions alone, so its cost does not grow
// with the rows or items asked about.

import type { Instant, ItemId, Seq } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";

/** What blocks a row or entity: the pending deletions affecting it, by operation, and the latest due. */
export interface PendingBlock {
  readonly deletions: readonly ItemId[];
  readonly expiresAt: Instant;
  /** When each of `deletions` is due, in their order. */
  readonly dueAt: readonly Instant[];
}

/** The rows and entities pending deletions affect, by table ID and row or entity ID. */
export interface PendingTargets {
  /** Whether any deletion is pending. */
  readonly any: boolean;
  on(table: string, row: string): PendingBlock | undefined;
  /** What blocks a switch that rebuilds one of `tables`, or refers to it first: those affecting a row of one. */
  onTables(tables: readonly string[]): PendingBlock | undefined;
}

const NONE: PendingTargets = { any: false, on: () => undefined, onTables: () => undefined };
const key = (table: string, row: string) => `${table}\u0000${row}`;

/**
 * Transactions that read the pending deletions once (`pinPendingTargets`), and what they read, kept
 * for that transaction only (keyed by its handle).
 */
const pinned = new WeakMap<ReadTx, Promise<PendingTargets> | undefined>();

/**
 * Has `tx` read the pending deletions once and keep the answer, for a write transaction that reads
 * many rows (a schema migration's build): each row's read otherwise reads and parses every pending
 * deletion's blocks again. The answer stays right because of the tenant's write lock, not the
 * isolation level: a write transaction may run at READ COMMITTED, where each statement sees what
 * other connections have committed, but every confirmation, cancellation and execution of a deletion
 * is itself a write transaction taking that lock, which `tx` holds until it ends. Nothing changes
 * the pending deletions while `tx` runs; only a transaction that writes no deletion event itself
 * may pin.
 */
export function pinPendingTargets(tx: ReadTx): void {
  if (!pinned.has(tx)) pinned.set(tx, undefined);
}

/** Reads the pending deletions and what each affects. */
export async function readPendingTargets(tx: ReadTx): Promise<PendingTargets> {
  if (!pinned.has(tx)) return readPendingTargetsNow(tx);
  let p = pinned.get(tx);
  if (p === undefined) {
    p = readPendingTargetsNow(tx);
    pinned.set(tx, p);
  }
  return p;
}

async function readPendingTargetsNow(tx: ReadTx): Promise<PendingTargets> {
  // Privacy deletions only: a whole slot's lists no position, result or restatement (09 §5.9
  // «Deleting a whole slot»), and blocks no row of a slot that does not exist for any caller. The
  // filter is defensive: with none of those blocks, a whole slot's row would add nothing to what
  // is read below, so leaving it out changes no result (no test can tell the two apart); it keeps
  // a whole slot's deletion from ever being read as a privacy deletion's here.
  const pending = await tx.query<{ id: string; due_at: string; confirmed_seq: unknown }>(
    "SELECT id, due_at, confirmed_seq FROM deletions WHERE state = 'pending' AND kind = 'privacy' ORDER BY confirmed_seq",
  );
  if (pending.rows.length === 0) return NONE;
  const touched = await rowsAffected(
    tx,
    pending.rows.map((d) => Number(d.confirmed_seq)),
  );
  const by = new Map<string, { id: ItemId; due: string }[]>();
  for (const d of pending.rows) {
    for (const k of touched.get(Number(d.confirmed_seq)) ?? [])
      by.set(k, [...(by.get(k) ?? []), { id: d.id as ItemId, due: d.due_at }]);
  }
  const blockOf = (ds: readonly { id: ItemId; due: string }[]): PendingBlock | undefined =>
    ds.length === 0
      ? undefined
      : {
          deletions: ds.map((x) => x.id),
          dueAt: ds.map((x) => x.due as Instant),
          // The latest due (instants compare as text).
          expiresAt: ds
            .map((x) => x.due)
            .sort()
            .at(-1) as Instant,
        };
  // Each deletion's tables, by operation as `pending` is.
  const tablesOf = pending.rows.map((d) => ({
    id: d.id as ItemId,
    due: d.due_at,
    tables: new Set(
      [...(touched.get(Number(d.confirmed_seq)) ?? [])].map((k) => k.slice(0, k.indexOf("\u0000"))),
    ),
  }));
  return {
    any: true,
    on: (table, row) => blockOf(by.get(key(table, row)) ?? []),
    onTables: (tables) => blockOf(tablesOf.filter((d) => tables.some((t) => d.tables.has(t)))),
  };
}

/**
 * The rows and entities each privacy deletion affects, as its confirmation (its seq, `own`) lists
 * them, whatever became of it since: by that seq, each row as one key of its table and its ID.
 */
export async function rowsAffected(
  tx: ReadTx,
  own: readonly number[],
): Promise<Map<number, Set<string>>> {
  const blocks = await tx.query<{ seq: unknown; path: string; body: string }>(
    `SELECT seq, path, body FROM ${rawContentOf(
      "$1",
      "x.path = 'positions' OR x.path LIKE 'restated/%' OR x.path LIKE 'results/%/target'",
    )} c WHERE body IS NOT NULL`,
    [own] as never,
  );
  // Each deletion's rows named directly, and the events it points at.
  const rowsOf = new Map<number, Set<string>>();
  const eventsOf = new Map<number, Set<number>>();
  const add = <T>(m: Map<number, Set<T>>, d: number, v: T) => {
    const s = m.get(d) ?? new Set<T>();
    s.add(v);
    m.set(d, s);
  };
  for (const b of blocks.rows) {
    const d = Number(b.seq);
    const v = JSON.parse(b.body) as unknown;
    if (b.path === "positions") {
      for (const p of v as { seq: number }[]) if (p.seq !== d) add(eventsOf, d, Number(p.seq));
    } else if (b.path.startsWith("restated/")) {
      add(eventsOf, d, Number((v as { event: Seq }).event));
    } else {
      const t = v as { table: string; row?: string; entity?: string };
      add(rowsOf, d, key(t.table, (t.row ?? t.entity) as string));
    }
  }
  // The events' rows: their own target. A head event's or a source's positions name no row.
  const seqs = [...new Set([...eventsOf.values()].flatMap((s) => [...s]))];
  const rowOfEvent = new Map<number, string[]>();
  if (seqs.length > 0) {
    const r = await tx.query<{
      seq: unknown;
      target_table: string | null;
      target_row: string | null;
    }>(
      `SELECT e.seq, e.target_table, e.target_row FROM log_events e WHERE e.seq = ANY($1)
         AND e.target_row IS NOT NULL`,
      [seqs] as never,
    );
    for (const x of r.rows) {
      const s = Number(x.seq);
      rowOfEvent.set(s, [
        ...(rowOfEvent.get(s) ?? []),
        key(x.target_table as string, x.target_row as string),
      ]);
    }
  }
  const out = new Map<number, Set<string>>();
  for (const seq of own) {
    const rows = new Set(rowsOf.get(seq));
    for (const e of eventsOf.get(seq) ?? []) for (const k of rowOfEvent.get(e) ?? []) rows.add(k);
    out.set(seq, rows);
  }
  return out;
}

/**
 * The detail of `invalid_argument` (`pending_deletion_target`, 04-contract-types §9): the row or
 * entity at `param` is affected by pending deletions; the target, the deletions by operation and
 * the latest due.
 */
export function pendingDeletionTargetDetail(
  param: string,
  t: { table: string; isState: boolean; row: string; blocked: PendingBlock },
) {
  return {
    reason: "pending_deletion_target" as const,
    param,
    target: { table: t.table, ...(t.isState ? { entity: t.row } : { row: t.row }) },
    deletions: [...t.blocked.deletions],
    expires_at: t.blocked.expiresAt,
  };
}

/** The message of `pending_deletion_target`. */
export const PENDING_DELETION_TARGET =
  "the target is affected by a deletion still in its grace period: decide after it runs, or cancel it first";
