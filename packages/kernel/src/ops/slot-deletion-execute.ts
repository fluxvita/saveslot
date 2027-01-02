// A whole slot's deletion carried out: the whole-slot branch of the internal operation
// `expireDeletions` (02-architecture «Contract operations and internal operations», «Physical
// erasure on time»; 03-data-model/03-deletion.md «Deleting a whole slot», "Due execution",
// "What is deleted, what is kept", "Immediately"; 09-event-format «Deleting a whole slot»).
//
// It is its own entry, not a branch of `executeDeletion` (./deletion-execute.ts), for what differs
// from a privacy deletion's: the tombstone's form (`v` = 2, `upto`, `confirmed`, `max_ids` and the
// listed deletions, in place of positions), the privacy deletions of the slot carried out with it
// (no tombstone of their own, executed in the deletions table and in the register at the same
// time), the bounded wait to drop the slot's tables and its outcome (rolled back, still pending),
// which is no error to its callers but a deletion deferred. Its callers are in the kernel: the
// due-time scan (`runDueDeletions`, ./maintenance.ts), which dispatches on the deletion's kind, and
// the confirmation with `immediate` (`confirmSlotDeletion`, ./slot-deletion.ts). No outer layer
// calls it: the service and the daemon reach it through those two.

import {
  deletionEventVersion,
  type JsonValue,
  type Seq,
  type TenantId,
} from "@fluxvita/saveslot-contract-core";
import { DROP_WAIT_MS } from "../apply/apply.ts";
import { applyEvents, eventsOf } from "../apply/index.ts";
import type { NewEvent } from "../log/build.ts";
import { appendOperation, readMetaBlocks } from "../log/log.ts";
import type { AnchorStore } from "../store/anchor.ts";
import { inState } from "../store/anchor-check.ts";
import { type ReadTx, sqlStateOf, type TenantStore, type Tx } from "../store/ports.ts";
import { WriteError } from "../write/errors.ts";
import type { ExecutionReason } from "./deletion-execute.ts";
import { advanceToEnd } from "./high-water.ts";

/**
 * Why a whole slot's deletion due was not carried out, the deletion staying pending (overdue):
 * `drop_waited`, its tables not dropped within their wait, or its transaction ended for a deadlock
 * (02-architecture «Dropping a table waits a bounded time», «Dropping a table and a read can deadlock»; the service log's `tenant_drop_waited`), the tombstone transaction rolled back with
 * nothing changed. Any other failure is thrown, as by `executeDeletion`.
 */
export type SlotExecutionDeferral = "drop_waited";

/** What carrying out a whole slot's deletion did. */
export type SlotExecutionOutcome =
  | {
      readonly execution: "executed";
      /** The tombstone's `seq`. */
      readonly seq: Seq;
      /** The privacy deletions of the slot carried out with it (listed `executed` on the tombstone). */
      readonly alsoExecuted: readonly string[];
    }
  | { readonly execution: "deferred"; readonly why: SlotExecutionDeferral };

/**
 * Carries out whole slot deletion `input.id` (03-deletion «Deleting a whole slot», "Due execution").
 *
 * In one tenant write transaction: the deletion read under the lock; with `ifDueBy` (the due-time
 * scan's), one no longer pending (carried out or cancelled since it was read) or not due by then is
 * left alone and the result is `undefined`; without it, one not pending is refused (`internal`,
 * `inconsistent`). Then `deletion.executed` at `v` = 2, `system`, `trigger: "deletion_expiry"`,
 * `target.reason: "expiry"` (an immediate deletion's too: it is the same path), `target.upto` taken
 * from the confirmation event, with `confirmed`, the confirmation's `max_ids` and one
 * `deletions/<k>` for each deletion the confirmation listed (09-event-format «Deleting a whole
 * slot»): a privacy deletion of the slot still pending is listed `executed`, the others in their
 * state. Applied as `planSlotTombstone` (../apply/deletion.ts) plans it, its physical tables dropped
 * within `DROP_WAIT_MS`: every data block of the slot up to `upto` cleared, the slot and everything
 * of it out of the materialized state, its request keys among them (the `schema_draft` that created
 * it can be sent again and creates a new slot). When the slot's row (a read record being written
 * holds it) or the drop does not get its lock in time, the whole transaction is rolled back with
 * nothing changed and the result is `deferred` (`drop_waited`): the deletion stays pending, overdue, and the next run of the due-time scan tries
 * again (in this version at its next run, every minute, not with the back-off of the design;
 * 07-scope-v1 §7, 02-architecture «Physical erasure on time»).
 *
 * After the commit, the register: this deletion's entry and the entry of each privacy deletion
 * carried out with it become `executed` (03-deletion «The deletion register: restoring a backup does
 * not bring deletions back»); a failure there is left to normal opening's reconciliation, as after
 * `executeDeletion`. The residue clean-up is the host's to run after it, as after any due run, with
 * the fixed set of tables 02-architecture «Physical erasure on time» names for a whole slot's
 * tombstone, worked out by the residue plan from the tombstone (./purge-residue.ts `planOf`), not
 * handed in here.
 */
export async function executeSlotDeletion(
  store: TenantStore,
  anchor: AnchorStore,
  input: {
    readonly tenant: TenantId;
    readonly id: string;
    readonly now: string;
    /** As `executeDeletion`'s: carry it out only if it is still pending and due by this time. */
    readonly ifDueBy?: string;
    /** Told when the high water mark could not be advanced after the commit (`AfterCommit`). */
    readonly onHighWaterError?: ((error: unknown) => void) | undefined;
  },
): Promise<SlotExecutionOutcome | undefined> {
  let done: { seq: Seq; alsoExecuted: string[] } | undefined;
  try {
    done = await store.write(async (tx) => {
      const row = await slotDeletionRow(tx, input.id);
      if (input.ifDueBy !== undefined) {
        if (row?.state !== "pending" || Date.parse(row.due_at) > Date.parse(input.ifDueBy)) {
          return undefined;
        }
      } else if (row?.state !== "pending") {
        throw new WriteError("internal", `no pending whole slot's deletion ${input.id}`, {
          reason: "inconsistent",
        });
      }
      return appendSlotTombstone(tx, { id: input.id, now: input.now, row });
    });
  } catch (e) {
    // The slot's row or the drop did not get its locks within its wait (`Tx.execBounded`, SQLSTATE
    // 55P03), or the database ended it for a deadlock (40P01): the store rolled the transaction
    // back whole, nothing changed; the deletion stays pending.
    if (lockNotHad(e)) return { execution: "deferred", why: "drop_waited" };
    throw e;
  }
  if (done === undefined) return undefined;
  // Committed: the register entries are executed, this deletion's and those carried out with it. A
  // failure here is left to reconciliation (pending × executed in the log).
  try {
    const entries = (await anchor.read(input.tenant)).deletions;
    for (const id of [input.id, ...done.alsoExecuted]) {
      const entry = entries.find((x) => x.deletion === id);
      if (entry !== undefined && entry.state !== "executed")
        await anchor.putDeletion(input.tenant, inState(entry, "executed"));
    }
  } catch {
    // Normal opening's reconciliation moves pending to executed (the log has the tombstone).
  }
  await advanceToEnd(store, anchor, input.tenant, input);
  return { execution: "executed", seq: done.seq, alsoExecuted: done.alsoExecuted };
}

/** A lock not had within its timeout (PostgreSQL's SQLSTATE, as `Tx.execBounded` gives it). */
const LOCK_NOT_AVAILABLE = "55P03";
/** A transaction the database ended for a deadlock. */
const DEADLOCK = "40P01";

/** Whether `e`, or an error it was raised over, is a lock not had: its timeout, or a deadlock. */
function lockNotHad(e: unknown): boolean {
  let at: unknown = e;
  for (let depth = 0; depth < 8 && at !== null && typeof at === "object"; depth++) {
    const state = sqlStateOf(at);
    if (state === LOCK_NOT_AVAILABLE || state === DEADLOCK) return true;
    at = (at as { cause?: unknown }).cause;
  }
  return false;
}

interface SlotDeletionRow {
  readonly state: string;
  readonly due_at: string;
  readonly confirmed_seq: unknown;
  readonly slot_id: string | null;
}

/** The log's whole slot deletion `id`; a privacy deletion is refused (`executeDeletion`'s). */
async function slotDeletionRow(tx: ReadTx, id: string): Promise<SlotDeletionRow | undefined> {
  const r = await tx.query<SlotDeletionRow & { kind: string }>(
    "SELECT kind, state, due_at, confirmed_seq, slot_id FROM deletions WHERE id = $1",
    [id],
  );
  const row = r.rows[0];
  if (row !== undefined && row.kind !== "slot") {
    throw new WriteError("internal", `deletion ${id} is not a whole slot's`, {
      reason: "inconsistent",
    });
  }
  return row;
}

/**
 * Appends the tombstone of pending whole slot deletion `id` and applies it, its tables dropped
 * within `DROP_WAIT_MS`: its `seq`, and the privacy deletions it carried out with it.
 */
async function appendSlotTombstone(
  tx: Tx,
  input: { readonly id: string; readonly now: string; readonly row: SlotDeletionRow },
): Promise<{ seq: Seq; alsoExecuted: string[] }> {
  const confirmed = Number(input.row.confirmed_seq) as Seq;
  const meta = (await readMetaBlocks(tx, [confirmed])).get(confirmed);
  const target = meta?.get("target") as { upto?: unknown; due_at?: unknown } | undefined;
  const maxIds = meta?.get("max_ids");
  const listed = (meta?.get("deletions") ?? []) as { deletion: string; kind: string }[];
  const slot = input.row.slot_id;
  if (
    slot === null ||
    typeof target?.upto !== "number" ||
    target.due_at !== input.row.due_at ||
    maxIds === undefined ||
    !Array.isArray(listed)
  ) {
    throw new WriteError("internal", `the confirmation of ${input.id} is not a whole slot's`, {
      reason: "inconsistent",
    });
  }
  // Each deletion the confirmation listed, in its order, as it is now: a privacy deletion still
  // pending is carried out with this one (its blocks are all within `upto`), so it is listed
  // executed and gets no tombstone of its own; the others in their state, closed.
  const states = new Map(
    (
      await tx.query<{ id: string; kind: string; state: string; due_at: string; seq: unknown }>(
        "SELECT id, kind, state, due_at, confirmed_seq AS seq FROM deletions WHERE id = ANY($1)",
        [listed.map((d) => d.deletion)] as never,
      )
    ).rows.map((x) => [x.id, x]),
  );
  const alsoExecuted: string[] = [];
  const blocks = listed.map((d): ListedInTombstone => {
    const now = states.get(d.deletion);
    const pendingPrivacy = now?.state === "pending" && d.kind === "privacy";
    if (now === undefined || now.kind !== d.kind || (now.state === "pending" && !pendingPrivacy)) {
      throw new WriteError(
        "internal",
        `deletion ${d.deletion}, listed by ${input.id}, is not there as listed`,
        { reason: "inconsistent" },
      );
    }
    if (pendingPrivacy) alsoExecuted.push(d.deletion);
    return {
      deletion: d.deletion,
      kind: d.kind,
      seq: Number(now.seq),
      due_at: now.due_at,
      state: pendingPrivacy ? "executed" : (now.state as ListedInTombstone["state"]),
    };
  });
  const seq = await appendWholeSlotTombstone(tx, {
    id: input.id,
    slot,
    now: input.now,
    upto: target.upto as Seq,
    confirmed: { seq: confirmed, due_at: input.row.due_at },
    maxIds,
    listed: blocks,
    why: { reason: "expiry", trigger: "deletion_expiry" },
  });
  return { seq, alsoExecuted };
}

/** One deletion a whole slot's tombstone lists (09-event-format «deletion.executed (tombstone)»). */
export interface ListedInTombstone {
  readonly deletion: string;
  readonly kind: string;
  /** The `seq` of its confirmation. */
  readonly seq: number;
  readonly due_at: string;
  readonly state: "executed" | "cancelled";
}

/**
 * Appends a whole slot's tombstone (`deletion.executed` at `v` = 2, `system`; 09-event-format
 * «Deleting a whole slot») and applies it, its tables dropped within `DROP_WAIT_MS`: its `seq`.
 * Every source of such a tombstone builds it here (the due execution, a restore's backfill, an
 * import's placeholder), each giving what it takes from where: `upto` and `max_ids` always from the
 * confirmation event in the log, `confirmed` its `seq` and due time, and the deletions it lists.
 */
export async function appendWholeSlotTombstone(
  tx: Tx,
  t: {
    readonly id: string;
    readonly slot: string;
    readonly now: string;
    readonly upto: Seq;
    readonly confirmed: { readonly seq: Seq; readonly due_at: string };
    readonly maxIds: JsonValue;
    readonly listed: readonly ListedInTombstone[];
    readonly why: ExecutionReason;
  },
): Promise<Seq> {
  const target = { deletion: t.id, reason: t.why.reason, upto: t.upto };
  const op = await appendOperation(tx, {
    actor: "system" as never,
    now: t.now as never,
    events: [
      {
        type: "deletion.executed",
        v: deletionEventVersion("deletion.executed", target),
        trigger: t.why.trigger,
        slot: t.slot as never,
        blocks: {
          target,
          positions: [],
          confirmed: { seq: t.confirmed.seq, due_at: t.confirmed.due_at },
          max_ids: t.maxIds,
          ...Object.fromEntries(
            t.listed.map((b, k) => [
              `deletions/${k}`,
              {
                deletion: b.deletion,
                kind: b.kind,
                seq: b.seq,
                due_at: b.due_at,
                state: b.state,
              } as unknown as JsonValue,
            ]),
          ),
        },
      } as NewEvent,
    ],
  });
  await applyEvents(tx, eventsOf(op), { dropWaitMs: DROP_WAIT_MS });
  return op.events[0]?.seq as Seq;
}
