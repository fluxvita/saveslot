// Tasks that fall due (docs/zh-CN/spec/02-architecture.md §L6 `maintenance`, §4 `openTenant` step 5,
// «Background tasks»; 03-data-model/03-deletion.md «deletion register»): deletions whose grace
// period is over, carried out by their tombstone: a privacy deletion's (./deletion-execute.ts), a
// whole slot's (./slot-deletion-execute.ts).
//
// `dueDeletions` is the plan: given a transaction and "now", the pending deletions due by then; it
// reads no clock and runs nothing. `runDueDeletions` carries them out, one write transaction each,
// for every caller alike: the tenant's opening (catching up what fell due while nothing ran), the
// local service's timer, the server's scan. Each is checked again under the write lock (still
// pending and due), so two callers reaching the same deletion carry it out once. Before it, the
// registry entry is checked: the registry and the log must both say pending; an entry still
// `intent` is a confirmation not yet past its move to pending, left alone unreported for
// `INTENT_LIMIT_MS` after the confirmation; an entry saying otherwise is a combination
// reconciliation on opening resolves or stops on, so it is left as it is and reported, once the
// log, read again, still has the deletion pending (another process may have carried it out in
// between). The other way round, a registry entry pending and due that the log does not have
// pending (the registry's write after a tombstone failed, left to reconciliation; an entry a restore
// left) has the run reconcile the registry (./deletion-registry.ts), and is reported when that does
// not settle it: else the server's scan, which reads the registry, would find the tenant at every
// run and nothing be done or told. A failure is reported and the rest go on: the deletion stays
// pending, read as overdue, and the next run tries again: in this version at the next run, every
// minute, not with the back-off of the design (07-scope-v1 §7; 02-architecture «Physical erasure
// on time»).

import type { TenantId } from "@fluxvita/saveslot-contract-core";
import type { AnchorStore } from "../store/anchor.ts";
import type { ReadTx, TenantStore } from "../store/ports.ts";
import { WriteError } from "../write/errors.ts";
import { executeDeletion } from "./deletion-execute.ts";
import { reconcileDeletionRegistry } from "./deletion-registry.ts";
import { executeSlotDeletion } from "./slot-deletion-execute.ts";

/** A pending deletion due by "now", the earliest first. */
export interface DueDeletion {
  readonly id: string;
  /** Which tombstone carries it out: a privacy deletion's or a whole slot's. */
  readonly kind: "privacy" | "slot";
  readonly dueAt: string;
}

/**
 * The pending deletions due by `now` (03-deletion «Cancelling a deletion and the grace period»:
 * `now` against the due time), of both kinds, with their kind for `runDueDeletions` to dispatch on.
 */
export async function dueDeletions(tx: ReadTx, now: string): Promise<DueDeletion[]> {
  const r = await tx.query<{ id: string; kind: string; due_at: string }>(
    "SELECT id, kind, due_at FROM deletions WHERE state = 'pending' ORDER BY due_at, id",
  );
  const at = Date.parse(now);
  return r.rows
    .filter((x) => Date.parse(x.due_at) <= at)
    .map((x) => ({ id: x.id, kind: x.kind === "slot" ? "slot" : "privacy", dueAt: x.due_at }));
}

/** What a run did. */
export interface DueRun {
  /** Carried out by this run, with their tombstones. */
  readonly executed: readonly { readonly id: string; readonly seq: number }[];
  /** Not carried out: still pending (overdue), with why; the caller retries. */
  readonly failed: readonly {
    readonly id: string;
    /**
     * `drop_waited`: a whole slot's deletion whose tables were not dropped within their wait
     * (./slot-deletion-execute.ts), its tombstone transaction rolled back; the host logs it as
     * `tenant_drop_waited` too (02-architecture §11).
     */
    readonly reason: "registry_mismatch" | "error" | "drop_waited";
    readonly error?: unknown;
  }[];
}

/**
 * Carries out the pending deletions due by `now`, in order of due time.
 *
 * A whole slot's deletion is carried out the same way by `executeSlotDeletion`
 * (./slot-deletion-execute.ts) in place of `executeDeletion`, with the same `ifDueBy` and the same
 * check of its registry entry first: `executed` with its tombstone, a deferral (`drop_waited`) in
 * `failed`, any error in `failed` as `error`. A privacy deletion of the slot carried out with it is
 * then no longer pending and is left alone when its turn comes (`ifDueBy`); it is not listed in
 * `executed`, which lists the deletions given their own tombstone. Its registry entry pending and
 * due is among the log's due deletions like any other, so it has the run reconcile nothing.
 */
export async function runDueDeletions(
  store: TenantStore,
  anchor: AnchorStore,
  input: { readonly tenant: TenantId; readonly now: string },
): Promise<DueRun> {
  const due = await store.read((tx) => dueDeletions(tx, input.now));
  const executed: { id: string; seq: number }[] = [];
  const failed: DueRun["failed"][number][] = [];
  const at = Date.parse(input.now);
  const inLog = new Set(due.map((d) => d.id));
  let registry = (await anchor.read(input.tenant)).deletions;
  const stray = registry.filter(
    (e) => e.state === "pending" && Date.parse(e.dueAt) <= at && !inLog.has(e.deletion),
  );
  if (stray.length > 0) {
    const r = await reconcileDeletionRegistry({ store, anchor, tenant: input.tenant }).catch(
      (error: unknown) => ({ kind: "error" as const, error }),
    );
    if (r.kind === "agrees") registry = (await anchor.read(input.tenant)).deletions;
    else
      for (const e of stray)
        failed.push({
          id: e.deletion,
          reason: "registry_mismatch",
          ...(r.kind === "error" ? { error: r.error } : {}),
        });
  }
  if (due.length === 0) return { executed, failed };
  const entries = new Map(registry.map((e) => [e.deletion as string, e.state]));
  for (const d of due) {
    const state = entries.get(d.id);
    // Its confirmation committed, its entry not yet moved to pending by the process that confirmed
    // it (it writes the move after its commit): an immediate deletion is due at that very instant.
    // Left alone and not reported for `INTENT_LIMIT_MS` after its confirmation (no overdue for what
    // is only in passage); past that, the confirming process went down in between, and it is
    // reported as any other mismatch until normal opening's reconciliation moves it.
    if (state === "intent" && !(await intentStale(store, d.id, at))) continue;
    if (state !== "pending") {
      // Read again in the log: another process may have carried it out, and written its registry
      // entry, between this run's reading of the log and of the registry. Only a log still saying
      // pending against a registry saying otherwise is a mismatch.
      if (await stillPending(store, d.id)) failed.push({ id: d.id, reason: "registry_mismatch" });
      continue;
    }
    const run = { tenant: input.tenant, id: d.id, now: input.now, ifDueBy: input.now };
    try {
      if (d.kind === "slot") {
        const r = await executeSlotDeletion(store, anchor, run);
        if (r?.execution === "executed") executed.push({ id: d.id, seq: r.seq });
        else if (r?.execution === "deferred") failed.push({ id: d.id, reason: r.why });
        continue;
      }
      const r = await executeDeletion(store, anchor, run);
      if (r !== undefined) executed.push({ id: d.id, seq: r.seq });
    } catch (error) {
      failed.push({ id: d.id, reason: "error", error });
    }
  }
  return { executed, failed };
}

/**
 * How long after its confirmation a deletion's register entry may still be `intent` before the
 * due-time scan reports it (03-deletion «The deletion register: restoring a backup does not bring
 * deletions back»): 15 minutes. The move to `pending` follows the confirmation's commit at once, in
 * the same call, before anything else it does (an immediate deletion's execution, with its drop's
 * wait of at most 5 seconds, comes after it), so a live process takes milliseconds to seconds;
 * 15 minutes is far past any commit latency or clock difference between processes, and short of
 * leaving a deletion carried out by nobody, unreported, for long. Measured from the confirmation
 * event's recorded instant (`at`) in the log: the register entry records no time of its own.
 */
export const INTENT_LIMIT_MS = 15 * 60 * 1000;

/** Whether deletion `id`'s confirmation was recorded more than `INTENT_LIMIT_MS` before `at`. */
async function intentStale(store: TenantStore, id: string, at: number): Promise<boolean> {
  const r = await store.read((tx) =>
    tx.query<{ at: string }>(
      "SELECT e.at FROM deletions d JOIN log_events e ON e.seq = d.confirmed_seq WHERE d.id = $1",
      [id],
    ),
  );
  const confirmed = r.rows[0]?.at;
  return confirmed === undefined || at - Date.parse(confirmed) > INTENT_LIMIT_MS;
}

/** Whether the log still has the deletion pending. */
async function stillPending(store: TenantStore, id: string): Promise<boolean> {
  const r = await store.read((tx) =>
    tx.query<{ state: string }>("SELECT state FROM deletions WHERE id = $1", [id]),
  );
  return r.rows[0]?.state === "pending";
}

/** A pending deletion past its due time (`saveslot status`, `saveslot doctor`). */
export interface OverdueDeletion {
  readonly id: string;
  readonly kind: "privacy" | "slot";
  /** The slot it is in: a whole slot's deletion's slot, a privacy deletion's confirmation's slot. */
  readonly slotId: string;
  readonly dueAt: string;
}

/**
 * The deletions overdue for physical erasure at `now`: pending, their due time not after `now`, of
 * either kind, the earliest due first (then by ID). The same judgement as a deletion's `overdue`
 * and the `deletion_overdue` notice (04-contract «delete», 06-cli «saveslot status»). An immediate
 * whole slot's deletion whose execution was deferred is overdue from its confirmation (its due time
 * is that instant). Read-only; no name is given (a whole slot's is not given to any caller but a
 * user session, through `slots.list_deletions`) and no visibility is judged: the caller gives it to
 * the user session, or uses it in the host, only.
 */
export async function overdueDeletions(tx: ReadTx, now: string): Promise<OverdueDeletion[]> {
  const r = await tx.query<{ id: string; kind: string; due_at: string; slot: string | null }>(
    `SELECT d.id, d.kind, d.due_at, COALESCE(d.slot_id, e.slot) AS slot FROM deletions d
       LEFT JOIN log_events e ON e.seq = d.confirmed_seq
      WHERE d.state = 'pending' ORDER BY d.due_at, d.id`,
  );
  const at = Date.parse(now);
  return r.rows
    .filter((x) => Date.parse(x.due_at) <= at)
    .map((x) => {
      if ((x.kind !== "privacy" && x.kind !== "slot") || x.slot === null) {
        throw new WriteError("internal", `deletion ${x.id} is of an unknown kind or slot`, {
          reason: "inconsistent",
        });
      }
      return { id: x.id, kind: x.kind, slotId: x.slot, dueAt: x.due_at };
    });
}
