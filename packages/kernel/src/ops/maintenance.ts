// Tasks that fall due (docs/zh-CN/spec/02-architecture.md §L6 `maintenance`, §4 `openTenant` step 5,
// «Background tasks»; 03-data-model/03-deletion.md «deletion register»): in this version, privacy deletions whose grace
// period is over, carried out by their tombstone (./deletion-execute.ts).
//
// `dueDeletions` is the plan: given a transaction and "now", the pending deletions due by then; it
// reads no clock and runs nothing. `runDueDeletions` carries them out, one write transaction each,
// for every caller alike: the tenant's opening (catching up what fell due while nothing ran), the
// local service's timer, the server's scan. Each is checked again under the write lock (still
// pending and due), so two callers reaching the same deletion carry it out once. Before it, the
// registry entry is checked: the registry and the log must both say pending; an entry saying
// otherwise is a combination reconciliation on opening resolves or stops on, so it is left as it
// is and reported, once the log, read again, still has the deletion pending (another process may
// have carried it out in between). The other way round, a registry entry pending and due that the log does not have
// pending (the registry's write after a tombstone failed, left to reconciliation; an entry a restore
// left) has the run reconcile the registry (./deletion-registry.ts), and is reported when that does
// not settle it: else the server's scan, which reads the registry, would find the tenant at every
// run and nothing be done or told. A failure is reported and the rest go on: the deletion stays
// pending, read as overdue, and the next run tries again (02-architecture «Physical erasure on time»).

import type { TenantId } from "@fluxvita/saveslot-contract-core";
import type { AnchorStore } from "../store/anchor.ts";
import type { ReadTx, TenantStore } from "../store/ports.ts";
import { executeDeletion } from "./deletion-execute.ts";
import { reconcileDeletionRegistry } from "./deletion-registry.ts";

/** A pending deletion due by "now", the earliest first. */
export interface DueDeletion {
  readonly id: string;
  readonly dueAt: string;
}

/**
 * The pending deletions due by `now` (03-deletion «Cancelling a deletion and the grace period»: `now` against the due time). A
 * whole slot's deletion is left out: its tombstone (09-event-format «Deleting a whole slot») is not
 * written at its due time in this version, and `executeDeletion` refuses one.
 */
export async function dueDeletions(tx: ReadTx, now: string): Promise<DueDeletion[]> {
  const r = await tx.query<{ id: string; due_at: string }>(
    "SELECT id, due_at FROM deletions WHERE state = 'pending' AND kind <> 'slot' ORDER BY due_at, id",
  );
  const at = Date.parse(now);
  return r.rows
    .filter((x) => Date.parse(x.due_at) <= at)
    .map((x) => ({ id: x.id, dueAt: x.due_at }));
}

/** What a run did. */
export interface DueRun {
  /** Carried out by this run, with their tombstones. */
  readonly executed: readonly { readonly id: string; readonly seq: number }[];
  /** Not carried out: still pending (overdue), with why; the caller retries. */
  readonly failed: readonly {
    readonly id: string;
    readonly reason: "registry_mismatch" | "error";
    readonly error?: unknown;
  }[];
}

/** Carries out the pending deletions due by `now`. */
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
    if (state !== "pending") {
      // Read again in the log: another process may have carried it out, and written its registry
      // entry, between this run's reading of the log and of the registry. Only a log still saying
      // pending against a registry saying otherwise is a mismatch.
      if (await stillPending(store, d.id)) failed.push({ id: d.id, reason: "registry_mismatch" });
      continue;
    }
    try {
      const r = await executeDeletion(store, anchor, {
        tenant: input.tenant,
        id: d.id,
        now: input.now,
        ifDueBy: input.now,
      });
      if (r !== undefined) executed.push({ id: d.id, seq: r.seq });
    } catch (error) {
      failed.push({ id: d.id, reason: "error", error });
    }
  }
  return { executed, failed };
}

/** Whether the log still has the deletion pending. */
async function stillPending(store: TenantStore, id: string): Promise<boolean> {
  const r = await store.read((tx) =>
    tx.query<{ state: string }>("SELECT state FROM deletions WHERE id = $1", [id]),
  );
  return r.rows[0]?.state === "pending";
}
