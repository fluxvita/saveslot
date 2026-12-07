// Tasks that fall due (docs/zh-CN/spec/02-architecture.md §L6 `maintenance`, §4 `openTenant` step 5,
// «后台任务»; 03-data-model/03-deletion.md «删除登记»): in this version, privacy deletions whose grace
// period is over, carried out by their tombstone (./deletion-execute.ts).
//
// `dueDeletions` is the plan: given a transaction and "now", the pending deletions due by then; it
// reads no clock and runs nothing. `runDueDeletions` carries them out, one write transaction each,
// for every caller alike: the tenant's opening (catching up what fell due while nothing ran), the
// local service's timer, the server's scan. Each is checked again under the write lock (still
// pending and due), so two callers reaching the same deletion carry it out once. Before it, the
// registry entry is checked: the registry and the log must both say pending; an entry saying
// otherwise is a combination reconciliation on opening resolves or stops on, so it is left as it
// is and reported. A failure is reported and the rest go on: the deletion stays pending, read as
// overdue, and the caller retries with backoff (02-architecture «物理删除按时执行»).

import type { TenantId } from "@fluxvita/saveslot-contract-core";
import type { AnchorStore } from "../store/anchor.ts";
import type { ReadTx, TenantStore } from "../store/ports.ts";
import { executeDeletion } from "./deletion-execute.ts";

/** A pending deletion due by "now", the earliest first. */
export interface DueDeletion {
  readonly id: string;
  readonly dueAt: string;
}

/** The pending deletions due by `now` (03-deletion «撤回与宽限期»: `now` against the due time). */
export async function dueDeletions(tx: ReadTx, now: string): Promise<DueDeletion[]> {
  const r = await tx.query<{ id: string; due_at: string }>(
    "SELECT id, due_at FROM deletions WHERE state = 'pending' ORDER BY due_at, id",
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
  if (due.length === 0) return { executed, failed };
  const entries = new Map(
    (await anchor.read(input.tenant)).deletions.map((e) => [e.deletion as string, e.state]),
  );
  for (const d of due) {
    const state = entries.get(d.id);
    if (state !== "pending") {
      failed.push({ id: d.id, reason: "registry_mismatch" });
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
