// The restore flow's step 4: the deletion registry is the truth, and the log is made up from it
// (docs/zh-CN/spec/03-data-model/03-deletion.md «In the restore procedure the register is authoritative and fills in the log», «Absent at restore»;
// 02-architecture §8). Each entry is judged by the restore table, in the registry's order: what
// the restored log says of the deletion, and whether any of its deleted source data is in it. The
// confirmations, withdrawals and tombstones to append are made in the order the trial run found
// (`trialDeletions`): the registry's, or where that is refused another one live could have had.
//
// - A confirmation the restored log lacks is worked out again from the entry's sources that are in
//   the log and appended as `system` (`trigger: "restore"`), the entry written first (02 §8): a
//   `pending` entry keeps its due time (`restored_pending`); an `intent` one gets a new grace period
//   from the restore (`restored_unconfirmed`), and becomes `pending` once the event is in.
// - A withdrawal the restored log lacks is appended (`restore_cancel`): what the person withdrew
//   stays.
// - An `executed` entry the restored log has confirmed and not executed: its tombstone is appended as
//   `system` (`restore_backfill`), without working the confirmation out again.
// - An `executed` entry the restored log has not even confirmed, some of its sources in it: the
//   confirmation is worked out again on the log (`restored_executed`, due at the event's time), the
//   entry written first (02 §8), and its tombstone appended as a step of its own (`stepsOf`): right
//   after it, or after confirmations and withdrawals of its group that cannot come later
//   (`groupOrder`).
// - None of the deleted source data in the restored log: nothing to delete, no event; the entry is
//   left `executed` (or stays `cancelled`) with the "absent at restore" mark of this restore.
// - Where the registry is one step behind, the log is the truth, as when a tenant opens.
// - Then every position of an `executed` entry is checked to hold no content.
//
// Not done here yet: carrying out a whole slot's deletion (its tombstone has another form); a
// registry holding such an `executed` entry the restored log has not executed is refused before the
// flow changes anything (`deletion_backfill_not_implemented`, `restoreRowsOf`). A `pending` deletion whose due time has passed is left pending here, for the run of due
// deletions to carry out.
//
// Re-entry: the flow runs again under the "restore in progress" marker. Each step is found done
// (the log has the confirmation or withdrawal now; the entry has the state and mark) or done again
// with the same result: the confirmation worked out again is a function of the log and the
// deleted sources (03-deletion «An event regenerated on re-entry is the same as the first time»). An erasure's confirmation and
// tombstone are two steps: stopped between them, a re-entry finds the entry `executed` and the
// deletion pending in the log, a row the table answers with the tombstone (`stepsOf`); the
// "restore in progress" marker keeps the tenant from serving, and from its run of due deletions,
// meanwhile.

import type { Instant, Seq } from "@fluxvita/saveslot-contract-core";
import { loadRsql } from "../rules/index.ts";
import type { AnchorStore, DeletionEntry, DeletionId, TenantId } from "../store/anchor.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";
import { WriteError } from "../write/errors.ts";
import { appendDeletion, GRACE_MS, planWithDerived } from "./deletion.ts";
import { appendCancellation, deletionRow, planCancellation } from "./deletion-cancel.ts";
import { appendTombstone, type ExecutionReason } from "./deletion-execute.ts";
import { type DeletionPlan, planDeletionOf } from "./deletion-plan.ts";
import { entryFromLog, loggedDeletions } from "./deletion-registry.ts";
import { randomCrockford } from "./ids.ts";
import type { LogDeletionState, RegistryState, SettledState } from "./reconcile-deletions.ts";

/** How much of a deletion's source data the restored log has. */
export type SourcesInLog = "none" | "some";

export type RestoreStep =
  /** Nothing to write. */
  | { readonly kind: "none" }
  /** The registry is behind the log: the log's state is written. */
  | { readonly kind: "set_state"; readonly to: SettledState }
  /** No entry: the log's deletion gets one, as a tenant's opening adds it. */
  | { readonly kind: "add"; readonly state: SettledState }
  /** The confirmation is worked out again and appended. */
  | {
      readonly kind: "confirm";
      readonly origin: "restored_unconfirmed" | "restored_pending";
    }
  /** The withdrawal is appended (`restore_cancel`). */
  | { readonly kind: "cancel" }
  /** Nothing of it in the restored log: the entry takes this state and the mark. */
  | { readonly kind: "mark"; readonly state: "cancelled" | "executed" }
  /** The tombstone is appended (`restore_backfill`), the confirmation as the log has it. */
  | { readonly kind: "tombstone" }
  /**
   * The confirmation is worked out again (`restored_executed`) and its tombstone appended: two
   * steps, made apart (`stepsOf`).
   */
  | { readonly kind: "erase" }
  /** A whole slot's deletion to carry out again: the restore does not make these yet. */
  | { readonly kind: "not_implemented"; readonly what: "tombstone" | "erase" }
  /** A combination no timeline leaves: the flow stops, the tenant does not serve. */
  | { readonly kind: "impossible" };

/**
 * One row of the restore table: the registry's state × what the restored log says of the deletion,
 * and how much of its source data the log has (it decides only the rows where the log has none of
 * the deletion). `wholeSlot`: the deletion deletes a whole slot, which this version does not carry
 * out again.
 */
export function restoreStep(
  registry: RegistryState,
  log: LogDeletionState,
  sources: SourcesInLog,
  wholeSlot = false,
): RestoreStep {
  switch (registry) {
    case "absent":
      return log === "none" ? { kind: "none" } : { kind: "add", state: log };
    case "executed":
      if (log === "executed") return { kind: "none" };
      if (log === "pending") {
        return wholeSlot ? { kind: "not_implemented", what: "tombstone" } : { kind: "tombstone" };
      }
      if (log === "none") {
        if (sources === "none") return { kind: "mark", state: "executed" };
        return wholeSlot ? { kind: "not_implemented", what: "erase" } : { kind: "erase" };
      }
      // Withdrawn in the log, executed in the registry: a tombstone follows only a pending entry.
      return { kind: "impossible" };
    case "pending":
      if (log === "pending") return { kind: "none" };
      if (log === "none") {
        return sources === "none"
          ? { kind: "mark", state: "executed" }
          : { kind: "confirm", origin: "restored_pending" };
      }
      return { kind: "set_state", to: log };
    case "intent":
      if (log === "none") {
        return sources === "none"
          ? { kind: "mark", state: "executed" }
          : { kind: "confirm", origin: "restored_unconfirmed" };
      }
      return { kind: "set_state", to: log };
    case "cancelled":
      if (log === "pending") return { kind: "cancel" };
      if (log === "cancelled") return { kind: "none" };
      if (log === "none") return { kind: "mark", state: "cancelled" };
      // A tombstone follows only a pending entry.
      return { kind: "impossible" };
  }
}

/** One deletion's row of the restore table, as the registry and the restored log have it now. */
export interface RestoreRow {
  readonly deletion: DeletionId;
  readonly registry: RegistryState;
  readonly log: LogDeletionState;
  readonly step: RestoreStep;
  /**
   * Of an `erase` row's two steps (`stepsOf`), which this is: the confirmation worked out again, or
   * its tombstone. On a `tombstone` row, `tombstone` when the log's confirmation is one an erasure
   * made (`restored_executed`), its tombstone not yet appended: a restore stopped between the two
   * (`restoreRowsOf`). Absent otherwise.
   */
  readonly part?: "confirmation" | "tombstone";
}

/**
 * The steps of `rows`, in their order: each row one step, but an `erase` row two,
 * its confirmation worked out again, then its tombstone. Live never confirms or withdraws a deletion
 * on a row once a deletion of it was carried out, so every confirmation and withdrawal of a row comes
 * before its tombstones; made in one step, the confirmation of a second deletion carried out on the
 * same row would always come after the first one's tombstone, and be refused. As two steps the
 * search may put the tombstone after the group's other confirmations and withdrawals, as it does a
 * tombstone the restored log lacks alone (`groupOrder`), once the orders that keep the two together
 * are refused.
 *
 * Stopped between the two, a re-entry finds the entry `executed` and the deletion pending in the
 * log, its confirmation `restored_executed`: its row is then a `tombstone` marked as an erasure's
 * second step (`restoreRowsOf`), in the same place among the steps, with its confirmation made, as
 * in the try the first run made at that point.
 *
 * Not covered: the confirmations, worked out again or not, keep the registry's order among
 * themselves. Where the registry lists a deletion before one of the same row live confirmed before
 * it (as an entry the opening of a tenant added back), the later one's confirmation is worked out
 * with the other pending, which live never did, whether or not the two were carried out: the items
 * it opens and closes may differ from live's; where it falls in a shape this version refuses, the
 * restore is refused as a whole, changing nothing. The search does not put confirmations in
 * another order.
 */
export function stepsOf(rows: readonly RestoreRow[]): RestoreRow[] {
  return rows.flatMap((r) =>
    r.step.kind === "erase"
      ? [
          { ...r, part: "confirmation" as const },
          { ...r, part: "tombstone" as const },
        ]
      : [r],
  );
}

/** The entry's deleted sources the log has (`sources` keeps them by their `source.recorded` seq). */
async function sourcesInLog(
  tx: ReadTx,
  sources: readonly Seq[],
): Promise<{ readonly seq: Seq; readonly slot: string; readonly state: string }[]> {
  if (sources.length === 0) return [];
  const r = await tx.query<{ seq: unknown; slot_id: string; deletion_state: string }>(
    "SELECT seq, slot_id, deletion_state FROM sources WHERE seq = ANY($1) ORDER BY seq",
    [[...sources]] as never,
  );
  return r.rows.map((x) => ({
    seq: Number(x.seq) as Seq,
    slot: x.slot_id,
    state: x.deletion_state,
  }));
}

/** Why the confirmation at `seq` was appended (09 §5.9 `target.origin`). */
async function originOf(tx: ReadTx, seq: Seq): Promise<unknown> {
  const r = await tx.query<{ body: string | null }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = 'target'",
    [seq],
  );
  const body = r.rows[0]?.body;
  return body === null || body === undefined
    ? undefined
    : (JSON.parse(body) as { origin?: unknown }).origin;
}

/**
 * Every deletion's row of the restore table, the registry's entries in their order, then the log's
 * deletions the registry has no entry for.
 */
export async function restoreRowsOf(
  store: TenantStore,
  anchor: AnchorStore,
  tenant: TenantId,
): Promise<RestoreRow[]> {
  const entries = (await anchor.read(tenant)).deletions;
  return store.read(async (tx) => {
    const all = await loggedDeletions(tx);
    const logged = new Map(all.map((d) => [d.id, d.state]));
    const slotWide = new Set(all.filter((d) => d.kind === "slot").map((d) => d.id));
    const confirmedAt = new Map(all.map((d) => [d.id, d.confirmedSeq]));
    const rows: RestoreRow[] = [];
    for (const e of entries) {
      const log = logged.get(e.deletion) ?? "none";
      const sources = (await sourcesInLog(tx, e.sources)).length > 0 ? "some" : "none";
      const wholeSlot = (e.kind as string) === "slot" || slotWide.has(e.deletion);
      const step = restoreStep(e.state, log, sources, wholeSlot);
      // An erasure stopped between its two steps (`stepsOf`): the tombstone left is its second.
      const second =
        step.kind === "tombstone" &&
        (await originOf(tx, confirmedAt.get(e.deletion) as Seq)) === "restored_executed";
      rows.push({
        deletion: e.deletion,
        registry: e.state,
        log,
        step,
        ...(second ? { part: "tombstone" as const } : {}),
      });
    }
    const listed = new Set<string>(entries.map((e) => e.deletion));
    for (const [id, state] of [...logged].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (listed.has(id)) continue;
      rows.push({
        deletion: id as DeletionId,
        registry: "absent",
        log: state,
        step: restoreStep("absent", state, "none"),
      });
    }
    return rows;
  });
}

/** Why the restore flow stops at its deletions. */
export class RestoreDeletionsError extends Error {
  override readonly name = "RestoreDeletionsError";
  readonly code:
    | "registry_log_impossible"
    | "deletion_backfill_not_implemented"
    | "positions_not_cleared";
  /** The deletions concerned, in the registry's order. */
  readonly deletions: readonly DeletionId[];
  constructor(code: RestoreDeletionsError["code"], deletions: readonly DeletionId[]) {
    super(
      code === "registry_log_impossible"
        ? "the deletion registry and the restored log have a combination no timeline leaves"
        : code === "deletion_backfill_not_implemented"
          ? "the deletion registry has executed deletions of a whole slot the restored log has not executed; carrying them out again is not implemented yet"
          : "an executed deletion's content is still in the log after the restore",
    );
    this.code = code;
    this.deletions = deletions;
  }
}

/** What step 4 did, each list in the registry's order. */
export interface DeletionsReapplied {
  /** Confirmations worked out again and appended. */
  readonly confirmed: readonly DeletionId[];
  /** Executed deletions carried out again: a tombstone, or the confirmation and a tombstone. */
  readonly executed: readonly DeletionId[];
  /** Withdrawals appended. */
  readonly cancelled: readonly DeletionId[];
  /** Entries given the "absent at restore" mark of this restore. */
  readonly marked: readonly DeletionId[];
  /** Entries corrected or added from the log. */
  readonly corrected: readonly DeletionId[];
}

/** Why the restore flow appends a tombstone (09 §5.9). */
const RESTORE_BACKFILL: ExecutionReason = {
  reason: "restore_backfill",
  trigger: "restore_backfill",
};

/** The entry as written with no mark: a mark holds only for the rows that write it. */
function unmarked(e: DeletionEntry): DeletionEntry {
  const { absentAtRestore: _, confirmedAtRestore: __, ...rest } = e;
  return rest;
}

/**
 * Step 4 of the restore flow: the registry's entries made up in the log (module comment), with
 * `restoreCount` the count of this restore's `tenant.restored`.
 * Throws `RestoreDeletionsError` for a combination no timeline leaves, for an executed deletion the
 * restored log has not executed, and for an executed deletion's content still in the log; the
 * marker stays, the tenant does not serve.
 */
export async function reapplyDeletions(o: {
  readonly store: TenantStore;
  readonly anchor: AnchorStore;
  readonly tenant: TenantId;
  readonly now: Instant;
  readonly restoreCount: number;
  /**
   * The order to append in, as the trial run found it (`trialDeletions`): the deletions of the
   * confirmations, withdrawals and tombstones. Undefined: the registry's.
   */
  readonly order?: readonly DeletionId[] | undefined;
}): Promise<DeletionsReapplied> {
  // Carrying out a deletion again, or replaying, refreshes derived tables: their rules are
  // evaluated, and a host calls this without having opened the tenant to serve.
  await loadRsql();
  const rows = inOrder(stepsOf(await restoreRowsOf(o.store, o.anchor, o.tenant)), o.order);
  for (const kind of ["impossible", "not_implemented"] as const) {
    const stop = rows.filter((r) => r.step.kind === kind);
    if (stop.length > 0) {
      throw new RestoreDeletionsError(
        kind === "impossible" ? "registry_log_impossible" : "deletion_backfill_not_implemented",
        stop.map((r) => r.deletion),
      );
    }
  }
  const out = {
    confirmed: [] as DeletionId[],
    executed: [] as DeletionId[],
    cancelled: [] as DeletionId[],
    marked: [] as DeletionId[],
    corrected: [] as DeletionId[],
  };
  for (const row of rows) {
    const entry = (await o.anchor.read(o.tenant)).deletions.find(
      (e) => e.deletion === row.deletion,
    );
    const step = row.step;
    switch (step.kind) {
      case "none":
        // A mark from an earlier restore holds only while its row is one that writes it.
        if (entry?.absentAtRestore !== undefined)
          await o.anchor.putDeletion(o.tenant, unmarked(entry));
        break;
      case "set_state":
        await o.anchor.putDeletion(o.tenant, {
          ...unmarked(entry as DeletionEntry),
          state: step.to,
        });
        out.corrected.push(row.deletion);
        break;
      case "add": {
        const added = await o.store.read(async (tx) => {
          const d = (await loggedDeletions(tx)).find((x) => x.id === row.deletion);
          return d === undefined ? undefined : entryFromLog(tx, d, step.state);
        });
        if (added !== undefined) await o.anchor.putDeletion(o.tenant, added);
        out.corrected.push(row.deletion);
        break;
      }
      case "mark":
        await o.anchor.putDeletion(o.tenant, {
          ...unmarked(entry as DeletionEntry),
          state: step.state,
          absentAtRestore: o.restoreCount,
        });
        out.marked.push(row.deletion);
        break;
      case "cancel":
        await withdraw(o, row.deletion);
        if (entry?.absentAtRestore !== undefined)
          await o.anchor.putDeletion(o.tenant, unmarked(entry));
        out.cancelled.push(row.deletion);
        break;
      case "confirm":
        await confirmAgain(o, entry as DeletionEntry, step.origin);
        out.confirmed.push(row.deletion);
        break;
      case "tombstone":
        // The entry is `executed` already; a mark from an earlier restore is dropped.
        if (entry?.absentAtRestore !== undefined)
          await o.anchor.putDeletion(o.tenant, unmarked(entry));
        await o.store.write(async (tx) => {
          const d = await deletionRow(tx, row.deletion);
          // Executed since the rows were read: nothing to append.
          if (d === undefined || d.state !== "pending") return;
          await appendTombstone(tx, { id: row.deletion, now: o.now, why: RESTORE_BACKFILL });
        });
        out.executed.push(row.deletion);
        break;
      case "erase":
        if (row.part === "confirmation") {
          await confirmExecutedAgain(o, entry as DeletionEntry);
          break;
        }
        // Its tombstone, a step of its own (`stepsOf`): as for a tombstone the restored log lacks.
        await o.store.write(async (tx) => {
          const d = await deletionRow(tx, row.deletion);
          if (d === undefined || d.state !== "pending") return;
          await appendTombstone(tx, { id: row.deletion, now: o.now, why: RESTORE_BACKFILL });
        });
        out.executed.push(row.deletion);
        break;
      case "impossible":
      case "not_implemented":
        // Refused above.
        break;
    }
  }
  await checkCleared(o);
  return out;
}

/**
 * The confirmation the restored log lacks, worked out again from the entry's sources it has, in
 * `tx`; undefined when the log has it already (appended since the rows were read). A source another
 * deletion holds or removed in the restored log is a combination no timeline leaves (one pending
 * deletion holds a source at a time; the registry's order puts back a withdrawal before a later
 * confirmation of the same source). A shape this version refuses throws as the confirmation does
 * (`not_implemented`, with its kind).
 */
async function planAgain(tx: Tx, entry: DeletionEntry): Promise<DeletionPlan | undefined> {
  if ((await deletionRow(tx, entry.deletion)) !== undefined) return undefined;
  const sources = await sourcesInLog(tx, entry.sources);
  if (sources.some((s) => s.state !== "present")) {
    throw new RestoreDeletionsError("registry_log_impossible", [entry.deletion]);
  }
  const slots = [...new Set(sources.map((s) => s.slot))];
  if (slots.length !== 1) {
    throw new RestoreDeletionsError("registry_log_impossible", [entry.deletion]);
  }
  return planWithDerived(
    tx,
    await planDeletionOf(tx, { slot: slots[0] as string, sources: sources.map((s) => s.seq) }),
  );
}

/**
 * The due time a confirmation worked out again gets. A `pending` entry keeps its own. An `intent`
 * entry gets a new grace period from `now`, the moment this restore writes it, unless this restore
 * (`restoreCount`) wrote it already: a re-entry then keeps the due time the registry holds
 * (03-deletion «The expiry instant is the one recorded in the register»), whatever the log holds by then, and only one already past
 * is given a new grace period from `now`, so that the confirmation is never appended overdue.
 */
const dueAtOf = (
  entry: DeletionEntry,
  origin: "restored_unconfirmed" | "restored_pending",
  now: Instant,
  restoreCount: number | undefined,
): DeletionEntry["dueAt"] => {
  if (origin === "restored_pending") return entry.dueAt;
  const ours = restoreCount !== undefined && entry.confirmedAtRestore === restoreCount;
  if (ours && Date.parse(entry.dueAt) > Date.parse(now)) return entry.dueAt;
  return new Date(Date.parse(now) + GRACE_MS).toISOString() as DeletionEntry["dueAt"];
};

/**
 * The confirmation the restored log lacks, worked out again (`planAgain`) and appended as
 * `system`; the entry written first, under the tenant's write lock, with the seq the event gets
 * (02 §8).
 */
async function confirmAgain(
  o: {
    readonly store: TenantStore;
    readonly anchor: AnchorStore;
    readonly tenant: TenantId;
    readonly now: Instant;
    readonly restoreCount: number;
  },
  entry: DeletionEntry,
  origin: "restored_unconfirmed" | "restored_pending",
): Promise<void> {
  const dueAt = dueAtOf(entry, origin, o.now, o.restoreCount);
  const written = await o.store.write(async (tx) => {
    const plan = await planAgain(tx, entry);
    if (plan === undefined) return undefined;
    const next: DeletionEntry = {
      ...unmarked(entry),
      dueAt,
      confirmedSeq: plan.self,
      positions: plan.positions.map((p) => ({ seq: p.seq, path: p.path })) as never,
      ...(origin === "restored_unconfirmed" ? { confirmedAtRestore: o.restoreCount } : {}),
    };
    await o.anchor.putDeletion(o.tenant, next);
    await appendDeletion(tx, plan, {
      id: entry.deletion,
      dueAt,
      actor: "system",
      now: o.now,
      origin,
      newId: () => `pi_${randomCrockford(16)}`,
    });
    return next;
  });
  // Committed: an `intent` entry is pending now. A failure here is left to the re-entry, which
  // finds `intent` × pending and does the same.
  if (written !== undefined && written.state === "intent") {
    await o.anchor.putDeletion(o.tenant, unmarked({ ...written, state: "pending" }));
  }
}

/**
 * An `executed` entry the restored log has not confirmed, carried out again (03-deletion «In the
 * restore procedure the register is authoritative and fills in the log»: worked out by the
 * definition and erased at once, with no grace period), its first step (`stepsOf`): the
 * confirmation worked out again (`planAgain`) and appended as `system` (`restored_executed`, due at
 * its own time), under the tenant's write lock; the entry, still `executed` and keeping its due time
 * (when it was carried out), written first with the confirmation's seq and positions (02 §8). Its
 * tombstone is the next step. A re-entry finds the deletion confirmed in the log, the row then a
 * `tombstone`, or not there at all and does the same.
 */
async function confirmExecutedAgain(
  o: {
    readonly store: TenantStore;
    readonly anchor: AnchorStore;
    readonly tenant: TenantId;
    readonly now: Instant;
  },
  entry: DeletionEntry,
): Promise<void> {
  await o.store.write(async (tx) => {
    const plan = await planAgain(tx, entry);
    if (plan === undefined) return;
    await o.anchor.putDeletion(o.tenant, {
      ...unmarked(entry),
      confirmedSeq: plan.self,
      positions: plan.positions.map((p) => ({ seq: p.seq, path: p.path })) as never,
    });
    await appendExecutedAgain(tx, entry.deletion, plan, o.now);
  });
}

/** The confirmation of `plan` an `executed` entry gets again (`restored_executed`, due at once), in `tx`. */
async function appendExecutedAgain(
  tx: Tx,
  id: DeletionId,
  plan: DeletionPlan,
  now: Instant,
): Promise<void> {
  await appendDeletion(tx, plan, {
    id,
    dueAt: now,
    actor: "system",
    now,
    origin: "restored_executed",
    newId: () => `pi_${randomCrockford(16)}`,
  });
}

/** A confirmation or withdrawal step 4 would make that this version refuses. */
export interface RefusedAgain {
  readonly deletion: DeletionId;
  /** The refused shape (`not_implemented`'s kind), or `registry_log_impossible`. */
  readonly kind: string;
}

/** What the trial run of step 4 found. */
export type TrialOfDeletions =
  /**
   * An order accepted: the deletions of the steps to append, in it (undefined only with the
   * search off, `restoreOrderSearchForTests`: the registry's order, as the real run reads it).
   */
  | { readonly accepted: true; readonly order: readonly DeletionId[] | undefined }
  /**
   * No order tried is accepted: the refusal in the registry's order, the count of the other orders
   * tried, and whether the search stopped at its bound (`ORDERS_TRIED`) before trying them all.
   */
  | {
      readonly accepted: false;
      readonly refused: RefusedAgain;
      readonly tried: number;
      readonly bound: boolean;
      /** The most orders it tries for the group named (`ORDERS_TRIED`; more, `groupOrder`). */
      readonly limit: number;
    };

/** The steps of step 4 that append: tried by the trial run, made in the order it found. */
const APPENDS: ReadonlySet<RestoreStep["kind"]> = new Set([
  "confirm",
  "cancel",
  "tombstone",
  "erase",
]);

/**
 * The most orders, past the registry's, the trial run tries for one group of steps
 * (`searchOrder`) before the restore is refused; for a group with a deletion to carry out again,
 * its confirmation and tombstone kept together, and as many more with them apart (`groupOrder`). Each try is step 4 worked out again, rolled back,
 * from the longest beginning it shares with the try before it.
 */
export const ORDERS_TRIED = 8;

/**
 * Tests only: try the registry's order alone and leave the real run to take it on its own, as
 * before the search (`trialDeletions`).
 */
let searchOrders = true;
export function restoreOrderSearchForTests(on: boolean): void {
  searchOrders = on;
}

/**
 * `rows` with their steps that append in `order` (the deletions'), the others where they are. An
 * erasure's two steps (`stepsOf`) are its deletion's first and second places in `order`: the search
 * never puts its tombstone first (`groupOrder`).
 */
function inOrder(rows: readonly RestoreRow[], order?: readonly DeletionId[]): RestoreRow[] {
  if (order === undefined) return [...rows];
  const appends = rows.filter((r) => APPENDS.has(r.step.kind));
  const by = new Map<string, RestoreRow[]>();
  for (const r of appends) by.set(r.deletion, [...(by.get(r.deletion) ?? []), r]);
  const next = order.flatMap((id) => by.get(id)?.shift() ?? []);
  next.push(...appends.filter((r) => by.get(r.deletion)?.includes(r)));
  let i = 0;
  return rows.map((r) => (APPENDS.has(r.step.kind) ? (next[i++] as RestoreRow) : r));
}

/**
 * Step 4 tried before the restore writes anything (`tenant.restored`, the connection state):
 * every confirmation, withdrawal and tombstone it would append, each on the log the ones before it
 * leave, appended and applied in one transaction, all of it rolled back, as a deletion's derived
 * side is worked out (`planWithDerived`). Nothing is written to the anchor. Then the deletions it
 * carried out are checked to hold no content, as step 4 checks after (`positions_not_cleared`).
 *
 * In the registry's order first: a restore it accepts is made in that order, as without this
 * search. Where it is refused, other orders of the same steps are tried (`searchOrder`), where the
 * restore does not know the order the steps a backup lacks were made in (03-deletion «Cancelling a
 * deletion and the grace period»), each group of steps that touch no row in common alone
 * (`groupsOf`), and the orders found merged and tried whole. When none is accepted, the refusal
 * given is that of the first group not ordered (its first refusal), or of the merged order.
 *
 * Every step is made under a savepoint of its own: a try goes back to the end of the longest
 * beginning it shares with the try before it and works out only the steps after it. A refusal is
 * thrown before the refused step's statements fail (a `not_implemented` or an inconsistency found
 * by reading), so going back to its savepoint leaves the transaction as it was; a statement that
 * fails is not a refusal and stops the restore, its transaction rolled back.
 *
 * The restore's own events come before step 4 in the flow and not here; working out a deletion
 * reads neither (`tenant.restored` is no write; the connection state is not read by a deletion's
 * replay, 03-deletion «Re-applying deletions does not read a principal's current state»), so what is refused here is what step 4 would refuse.
 */
export async function trialDeletions(o: {
  readonly store: TenantStore;
  readonly anchor: AnchorStore;
  readonly tenant: TenantId;
  readonly now: Instant;
}): Promise<TrialOfDeletions> {
  // Carrying out a deletion again, or replaying, refreshes derived tables: their rules are
  // evaluated, and a host calls this without having opened the tenant to serve.
  await loadRsql();
  const steps = stepsOf(await restoreRowsOf(o.store, o.anchor, o.tenant)).filter((r) =>
    APPENDS.has(r.step.kind),
  );
  if (steps.length === 0) return { accepted: true, order: [] };
  const all = (await o.anchor.read(o.tenant)).deletions;
  const entries = new Map(all.map((e) => [e.deletion, e]));
  const orderOf = (xs: readonly number[]) => xs.map((i) => (steps[i] as RestoreRow).deletion);
  const found = await o.store.write(async (tx) => {
    await tx.query("SAVEPOINT restore_deletions_trial");
    try {
      const groups = await groupsOf(tx, steps, all);
      const trial = new TrialRun(tx, o.now, entries, steps);
      return await searchOrder(steps, entries, groups, (xs) => trial.run(xs), searchOrders);
    } finally {
      await tx.query("ROLLBACK TO SAVEPOINT restore_deletions_trial");
      await tx.query("RELEASE SAVEPOINT restore_deletions_trial");
    }
  });
  // Tests only: as before the search, the real run then takes the registry's order on its own
  // (but on a re-entry stopped between an erasure's two steps, `restOf`).
  if (!searchOrders && found.order?.every((x, i) => x === i))
    return { accepted: true, order: undefined };
  if (found.order !== undefined) return { accepted: true, order: orderOf(found.order) };
  return {
    accepted: false,
    refused: (found.refused as { readonly refused: RefusedAgain }).refused,
    tried: found.tried,
    bound: found.bound,
    limit: found.limit ?? ORDERS_TRIED,
  };
}

/**
 * The group of each of `steps`: steps whose deletions are joined, directly or through other
 * entries of the registry (`entries`, every one of them, with a step or not), by a row they touch
 * or by source data they delete are in one group. The rows an entry touches are those of the
 * events its positions are in (the deleted writes' rows, its items'), read from the log's
 * `target_table` and `target_row` index columns, which an erasure leaves (it clears blocks, not
 * events), so a re-entry finds the same groups. Whether a step is refused is taken not to depend on
 * the steps of other groups, and the search orders each group alone (`searchOrder`). Derived values
 * a step appends may still depend on them (a derived partition reading rows of several groups): the
 * order merged from the groups' is tried whole before it is made, and a group drawn too small only
 * leads to a restore refused.
 */
export async function groupsOf(
  tx: ReadTx,
  steps: readonly RestoreRow[],
  entries: readonly DeletionEntry[],
): Promise<number[]> {
  const parent = entries.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i] as number] as number;
      i = parent[i] as number;
    }
    return i;
  };
  const join = (a: number, b: number) => {
    const x = find(a);
    const y = find(b);
    if (x !== y) parent[Math.max(x, y)] = Math.min(x, y);
  };
  const seqs = [...new Set(entries.flatMap((e) => e.positions.map((p) => p.seq as number)))];
  const rowOf = new Map<number, string>();
  if (seqs.length > 0) {
    const r = await tx.query<{ seq: unknown; target_table: string; target_row: string }>(
      "SELECT seq, target_table, target_row FROM log_events WHERE seq = ANY($1) AND target_row IS NOT NULL",
      [seqs] as never,
    );
    for (const x of r.rows) rowOf.set(Number(x.seq), `${x.target_table} ${x.target_row}`);
  }
  const first = new Map<string, number>();
  const by = (key: string, i: number) => {
    const j = first.get(key);
    if (j === undefined) first.set(key, i);
    else join(i, j);
  };
  for (const [i, e] of entries.entries()) {
    for (const s of e.sources) by(`source ${s}`, i);
    for (const p of e.positions) {
      const row = rowOf.get(p.seq as number);
      if (row !== undefined) by(`row ${row}`, i);
    }
  }
  const at = new Map(entries.map((e, i) => [e.deletion as string, i]));
  // A step's deletion is in the registry (steps are made of its entries); one without is its own.
  return steps.map((s, k) => {
    const i = at.get(s.deletion);
    return i === undefined ? entries.length + k : find(i);
  });
}

/**
 * The order `trialDeletions` makes `steps` (by index, the registry's order) in, and the first
 * `trial` accepts. The registry's order of every step first. Where it is refused, each group of
 * steps (`groups`, in the order of its first step) is ordered alone (`groupOrder`): its own steps
 * only, tried without the other groups' steps, with its own count and bound. The orders the groups
 * found are then merged, each next step the one, among the groups' next steps, that comes first in
 * the registry (so groups whose order is the registry's keep their places), and the merged order is
 * tried whole once. `search` false: the registry's order alone (tests).
 *
 * Refused: the first group none of whose orders is accepted, or which reaches its bound, its first
 * refusal and its count; or, where the merged order is refused, that refusal. A group is ordered
 * alone on the assumption that the other groups' steps do not change whether its own are refused
 * (`groupsOf`); the whole try is the check: an order is made only once accepted whole.
 *
 * Re-entry. Step 4 appends the merged order M one step at a time; stopped after the first k, the
 * restore runs this again on the steps left, on the log those k left. For each group, the steps
 * made are the beginning of the order the first run found for it (M keeps each group's order), and
 * the group's search on the steps left goes through the tries its first search went through from
 * that beginning (`groupOrder`) and finds the rest of the same order; the other groups' steps made
 * since do not change its answers, as above. Merging those rests picks the steps in the order M has
 * them, since the merge takes each next step from the heads of the groups' orders alone. The first
 * try, the registry's order of the steps left, is accepted only where each group's is, its own
 * steps alone; for each group that is then the rest of the order found for it (its first search
 * tried it from that beginning and took it), so it is M's rest too: the registry's order of steps
 * each group of which is in the registry's order is their merge. The merged rest is accepted, being
 * the rest of an order accepted on the log its beginning leaves.
 */
export async function searchOrder<R extends { readonly at: number }>(
  steps: readonly RestoreRow[],
  entries: ReadonlyMap<string, DeletionEntry>,
  groups: readonly number[],
  trial: (order: readonly number[]) => Promise<R | undefined>,
  search = true,
): Promise<{
  readonly order?: readonly number[];
  /**
   * The refusal given: the registry's order's with the search off; else that of the group not
   * ordered (its first refusal), or of the merged order.
   */
  readonly refused?: R;
  /** The orders the group named tried past its own registry's order; with an order, all groups'. */
  readonly tried: number;
  readonly bound: boolean;
  /** The bound of the group named, where it is not `ORDERS_TRIED` (`groupOrder`). */
  readonly limit?: number;
}> {
  const all = steps.map((_, i) => i);
  const ids = [...new Set(all.map((i) => groups[i] as number))];
  // The registry's order, but an erasure's tombstone whose confirmation is made already first in
  // its group (`restOf`): only on a re-entry stopped between the two.
  const first = mergeOf(
    ids,
    new Map(
      ids.map((g) => [
        g,
        restOf(
          steps,
          all.filter((i) => groups[i] === g),
        ),
      ]),
    ),
  );
  const root = await trial(first);
  if (root === undefined) return { order: first, tried: 0, bound: false };
  if (!search) return { refused: root, tried: 0, bound: false };
  const found = new Map<number, readonly number[]>();
  let total = 0;
  for (const g of ids) {
    const own = all.filter((i) => groups[i] === g);
    // A single group's first try is the registry's order of every step, tried already.
    const r = await groupOrder(
      steps,
      entries,
      own,
      trial,
      own.length === all.length ? root : undefined,
    );
    total += r.tried;
    if (r.order === undefined) {
      return {
        ...(r.refused !== undefined ? { refused: r.refused } : {}),
        tried: r.tried,
        bound: r.bound,
        ...(r.limit !== undefined ? { limit: r.limit } : {}),
      };
    }
    found.set(g, r.order);
  }
  // One group: its order was tried with every step.
  if (ids.length === 1)
    return { order: found.get(ids[0] as number) as number[], tried: total, bound: false };
  const merged = mergeOf(ids, found);
  const whole = await trial(merged);
  if (whole === undefined) return { order: merged, tried: total, bound: false };
  return { refused: whole, tried: total, bound: false };
}

/**
 * The groups' orders (`found`, by group, `ids` in the order of their first steps) merged: each next
 * step the one, among the groups' next steps, that comes first in the registry (the least index).
 */
function mergeOf(ids: readonly number[], found: ReadonlyMap<number, readonly number[]>): number[] {
  const next = new Map(ids.map((g) => [g, 0]));
  const merged: number[] = [];
  for (;;) {
    let pick: number | undefined;
    let from: number | undefined;
    for (const g of ids) {
      const o = found.get(g) as readonly number[];
      const k = next.get(g) as number;
      if (k < o.length && (pick === undefined || (o[k] as number) < pick)) {
        pick = o[k];
        from = g;
      }
    }
    if (pick === undefined) return merged;
    next.set(from as number, (next.get(from as number) as number) + 1);
    merged.push(pick);
  }
}

/**
 * Of `left` (steps by index, in the registry's order), the erasures' tombstones whose confirmation
 * is not among them (`stepsOf`): made already, in this try or, on a re-entry, in the log.
 */
function dangling(steps: readonly RestoreRow[], left: readonly number[]): number[] {
  const confirming = new Set(
    left.flatMap((i) => {
      const r = steps[i] as RestoreRow;
      return r.part === "confirmation" ? [r.deletion as string] : [];
    }),
  );
  return left.filter((i) => {
    const r = steps[i] as RestoreRow;
    return r.part === "tombstone" && !confirming.has(r.deletion);
  });
}

/**
 * The order in which `left` is tried after a beginning: the registry's, but the erasures' tombstones
 * whose confirmation is made first (`dangling`), so that each comes right after its confirmation, as
 * when the two were one step.
 */
function restOf(steps: readonly RestoreRow[], left: readonly number[]): number[] {
  const first = dangling(steps, left);
  return [...first, ...left.filter((i) => !first.includes(i))];
}

/**
 * One group's order (`own`: its steps by index, in the registry's order), its steps alone, depth
 * first over the orders' beginnings. At each beginning (none at first), the registry's order of
 * the group's steps left after it (`restOf`) is tried first. Where that is refused at a step past the
 * beginning, the steps that may come next are tried after it in turn, in the registry's order, and
 * so on: those live could have had there,
 *
 * - the confirmations (an erasure's included, its first step, `stepsOf`) keep the registry's order
 *   among themselves;
 * - a withdrawal of a deletion comes before the confirmation of a later one (in the registry) of
 *   any of the same source data: one pending deletion holds a source at a time;
 * - tombstones come after every confirmation and withdrawal: live refuses a confirmation or a
 *   withdrawal on a row once a deletion of it was carried out;
 * - an erasure's tombstone comes right after its confirmation, the two placed as one step, or,
 *   where those orders are refused, with other steps between them (below).
 *
 * Two rounds. `together(p)` goes through the orders that begin with `p` and keep each erasure's two
 * steps together, and tries at most `ORDERS_TRIED` past its first: a function of `p` and the
 * answers alone, since it counts its own orders, those answered before included. `find(p)` is
 * `together(p)`, and where that finds none, `find` of `p` and each step that may come next, the two
 * steps of an erasure apart, its tombstone after the others. `find` of the empty beginning is the search; past its first
 * `together` it makes at most `ORDERS_TRIED` tries more, then refuses. So every order found with an
 * erasure as one step is found, the same one, whatever the orders that take it apart cost.
 *
 * A refused step (`at`) rules out every order with the same steps up to it. Each order tried past
 * the group's registry's order counts, an order made in the log only once.
 *
 * Re-entry. Stopped after the group's first j steps `p` of the order found, the restore runs
 * `find(p)` on the group's steps left, on the same log as far as the group is concerned (a trial
 * appends what step 4 appends, step 4's own events are not read, and other groups' steps do not
 * change its answers). The order found is `together(q)`'s for one beginning `q` of it.
 *
 * - `p` before `q`: the first run went through `find(p)`, and found the order there.
 * - `p` past `q`: `together(q)` went through `p`, or accepted, before it came to `p`, the order that
 *   is the registry's after it; `together(p)` goes through the same tries from there, and finds the
 *   rest of the same order. Between an erasure's two steps, its tombstone, whose confirmation is made
 *   (`dangling`, `restoreRowsOf`), comes first, which is where `together(q)` had it.
 *
 * Its counts start anew and stay within what the first run counted.
 */
async function groupOrder<R extends { readonly at: number }>(
  steps: readonly RestoreRow[],
  entries: ReadonlyMap<string, DeletionEntry>,
  own: readonly number[],
  trial: (order: readonly number[]) => Promise<R | undefined>,
  /** The answer to the group's registry's order, where it was tried already. */
  known?: R,
): Promise<{
  readonly order?: readonly number[];
  readonly refused?: R;
  readonly tried: number;
  readonly bound: boolean;
  /** The most orders it could try, where it tried any that takes an erasure's steps apart. */
  readonly limit?: number;
}> {
  const kind = (i: number) => {
    const row = steps[i] as RestoreRow;
    const k = row.step.kind;
    return k === "cancel"
      ? "cancel"
      : k === "tombstone" || row.part === "tombstone"
        ? "tombstone"
        : "confirm";
  };
  const sources = (i: number) =>
    new Set<number>(entries.get((steps[i] as RestoreRow).deletion)?.sources ?? []);
  // The withdrawals each confirmation comes after: earlier deletions of any of its sources.
  const after = new Map(
    own.map((j) => [
      j,
      kind(j) !== "confirm"
        ? []
        : own.filter(
            (i) => i < j && kind(i) === "cancel" && [...sources(i)].some((x) => sources(j).has(x)),
          ),
    ]),
  );
  // The tombstone of each erasure whose two steps are the group's, by its confirmation.
  const tombstoneOf = new Map<number, number>();
  for (const i of own) {
    const r = steps[i] as RestoreRow;
    if (r.part !== "confirmation") continue;
    const t = own.find((j) => {
      const x = steps[j] as RestoreRow;
      return x.part === "tombstone" && x.deletion === r.deletion;
    });
    if (t !== undefined) tombstoneOf.set(i, t);
  }
  /** The steps that may come next after `placed`, but the tombstones whose confirmation is made. */
  const next = (placed: ReadonlySet<number>): number[] => {
    const left = own.filter((i) => !placed.has(i));
    const tails = dangling(steps, left);
    const confirm = left.find((i) => kind(i) === "confirm");
    const out = left.filter(
      (i) => kind(i) === "cancel" && (after.get(i) as number[]).every((x) => placed.has(x)),
    );
    if (confirm !== undefined && (after.get(confirm) as number[]).every((i) => placed.has(i)))
      out.push(confirm);
    if (out.length === 0 && tails.length === 0) {
      const tombstone = left.find((i) => kind(i) === "tombstone");
      if (tombstone !== undefined) out.push(tombstone);
    }
    return out.sort((a, b) => a - b);
  };
  const orderAfter = (prefix: readonly number[]): number[] => {
    const placed = new Set(prefix);
    return [
      ...prefix,
      ...restOf(
        steps,
        own.filter((i) => !placed.has(i)),
      ),
    ];
  };
  const answers = new Map<string, R | undefined>(
    known === undefined ? [] : [[orderAfter([]).join(","), known]],
  );
  let tried = 0;
  /** The most `tried` may reach: raised once, when the erasures' steps are taken apart. */
  let most = Number.POSITIVE_INFINITY;
  let apart = false;
  let bound = false;
  /** The second round's tries are used up: the search is over. */
  let over = false;
  let first: R | undefined = known;
  /** `order` tried, or its answer when tried already; "bound" past the bound. */
  const attempt = async (
    order: readonly number[],
    seen: Set<string>,
  ): Promise<R | undefined | "bound"> => {
    const key = order.join(",");
    if (!seen.has(key)) {
      if (seen.size > ORDERS_TRIED) return "bound";
      seen.add(key);
    }
    if (answers.has(key)) return answers.get(key);
    if (answers.size > 0) {
      if (tried >= most) {
        over = true;
        return "bound";
      }
      tried++;
    }
    const r = await trial(order);
    answers.set(key, r);
    if (r !== undefined && first === undefined) first = r;
    return r;
  };
  // An order accepted that begins with `from`; or the index, in `from`, of the step refused; or
  // `from.length`: none found, all refused past `from` or the bound reached.
  const together = async (from: readonly number[]): Promise<readonly number[] | number> => {
    const seen = new Set<string>();
    let stopped = false;
    let inFrom: number | undefined;
    // An order accepted; or the last index of the steps every order beginning with which is
    // refused (-1: past the bound).
    const visit = async (prefix: readonly number[]): Promise<readonly number[] | number> => {
      const order = orderAfter(prefix);
      const r = await attempt(order, seen);
      if (r === "bound") {
        bound = true;
        stopped = true;
        return -1;
      }
      if (r === undefined) return order;
      if (r.at < from.length) inFrom = r.at;
      if (r.at < prefix.length) return r.at;
      for (const i of next(new Set(prefix))) {
        const tombstone = tombstoneOf.get(i);
        const x = await visit([...prefix, i, ...(tombstone === undefined ? [] : [tombstone])]);
        if (typeof x !== "number") return x;
        if (stopped) return -1;
        if (x < prefix.length) return x;
      }
      return prefix.length - 1;
    };
    const placed = new Set(from);
    const x = await visit([
      ...from,
      ...dangling(
        steps,
        own.filter((i) => !placed.has(i)),
      ),
    ]);
    return typeof x === "number" ? (inFrom ?? from.length) : x;
  };
  // As `together`, the erasures' two steps apart where it finds none; the last index of the steps
  // every order beginning with which is refused (-1: the search is over).
  const find = async (prefix: readonly number[]): Promise<readonly number[] | number> => {
    const r = await together(prefix);
    if (typeof r !== "number") return r;
    if (over) return -1;
    if (r < prefix.length) return r;
    const placed = new Set(prefix);
    const left = own.filter((i) => !placed.has(i));
    const tails = dangling(steps, left);
    // No erasure left to take apart: `together` went through every order after `prefix`.
    if (tails.length === 0 && !left.some((i) => tombstoneOf.has(i))) return prefix.length - 1;
    if (!apart) {
      apart = true;
      most = tried + ORDERS_TRIED;
    }
    // The tombstones whose confirmation is made last: "tombstones last" is what live always could
    // have had, and each one put before a confirmation or a withdrawal of its row costs a try.
    for (const i of [...next(placed), ...tails]) {
      const x = await find([...prefix, i]);
      if (typeof x !== "number") return x;
      if (over) return -1;
      if (x < prefix.length) return x;
    }
    return prefix.length - 1;
  };
  const r = await find([]);
  if (typeof r !== "number") return { order: r, tried, bound: false };
  return {
    ...(first !== undefined ? { refused: first } : {}),
    tried,
    bound,
    // The first round's tries and its own bound, where the second made any.
    ...(apart && tried > most - ORDERS_TRIED ? { limit: most } : {}),
  };
}

/**
 * Step 4 worked out in `tx`, each step under a savepoint of its own (`trialDeletions`): `run`
 * goes back to the end of the longest beginning the order shares with the steps made, and makes the
 * rest in turn. The first step this version refuses, with its index (the last for
 * `positions_not_cleared`, found after them all), or undefined when none is; the steps before a
 * refused one stay made, for the next try to start from.
 */
class TrialRun {
  /** The steps made, accepted, in order; savepoint `restore_step_<k>` is the log before step k. */
  readonly #made: number[] = [];
  /** For each step made, the deletion it carried out, with its positions, if any. */
  readonly #carried: (DeletionEntry | undefined)[] = [];
  #opened = false;

  readonly tx: Tx;
  readonly now: Instant;
  readonly entries: ReadonlyMap<string, DeletionEntry>;
  readonly steps: readonly RestoreRow[];

  constructor(
    tx: Tx,
    now: Instant,
    entries: ReadonlyMap<string, DeletionEntry>,
    steps: readonly RestoreRow[],
  ) {
    this.tx = tx;
    this.now = now;
    this.entries = entries;
    this.steps = steps;
  }

  async run(
    order: readonly number[],
  ): Promise<{ readonly at: number; readonly refused: RefusedAgain } | undefined> {
    if (!this.#opened) {
      await this.tx.query("SAVEPOINT restore_step_0");
      this.#opened = true;
    }
    let k = 0;
    while (k < this.#made.length && k < order.length && this.#made[k] === order[k]) k++;
    if (k < this.#made.length) {
      await this.tx.query(`ROLLBACK TO SAVEPOINT restore_step_${k}`);
      this.#made.length = k;
      this.#carried.length = k;
    }
    for (let at = k; at < order.length; at++) {
      const row = this.steps[order[at] as number] as RestoreRow;
      let carried: DeletionEntry | undefined;
      try {
        carried = await this.#make(row);
      } catch (e) {
        const refused = refusalOf(e, row);
        if (refused === undefined) throw e;
        await this.tx.query(`ROLLBACK TO SAVEPOINT restore_step_${at}`);
        return { at, refused };
      }
      this.#made.push(order[at] as number);
      this.#carried.push(carried);
      await this.tx.query(`SAVEPOINT restore_step_${at + 1}`);
    }
    const [held] = await heldIn(
      this.tx,
      this.#carried.filter((x): x is DeletionEntry => x !== undefined),
    );
    return held === undefined
      ? undefined
      : { at: order.length - 1, refused: { deletion: held, kind: "positions_not_cleared" } };
  }

  /** `row`'s step made in `tx`: the deletion it carried out, if any. Throws a refusal. */
  async #make(row: RestoreRow): Promise<DeletionEntry | undefined> {
    const tx = this.tx;
    if (row.step.kind === "confirm") {
      const entry = this.entries.get(row.deletion) as DeletionEntry;
      const plan = await planAgain(tx, entry);
      if (plan === undefined) return undefined;
      await appendDeletion(tx, plan, {
        id: entry.deletion,
        dueAt: dueAtOf(entry, row.step.origin, this.now, undefined),
        actor: "system",
        now: this.now,
        origin: row.step.origin,
        newId: () => `pi_${randomCrockford(16)}`,
      });
      return undefined;
    }
    if (row.step.kind === "erase" && row.part === "confirmation") {
      const entry = this.entries.get(row.deletion) as DeletionEntry;
      const plan = await planAgain(tx, entry);
      if (plan === undefined) return undefined;
      await appendExecutedAgain(tx, entry.deletion, plan, this.now);
      // Checked once every step is made, its tombstone among them, as the entry will list them.
      return {
        ...entry,
        positions: plan.positions.map((p) => ({ seq: p.seq, path: p.path })) as never,
      };
    }
    if (row.step.kind === "erase") {
      // Its tombstone: the positions to check are those of its confirmation's step.
      const d = await deletionRow(tx, row.deletion);
      if (d === undefined || d.state !== "pending") return undefined;
      await appendTombstone(tx, { id: row.deletion, now: this.now, why: RESTORE_BACKFILL });
      return undefined;
    }
    if (row.step.kind === "tombstone") {
      const d = await deletionRow(tx, row.deletion);
      if (d === undefined || d.state !== "pending") return undefined;
      await appendTombstone(tx, { id: row.deletion, now: this.now, why: RESTORE_BACKFILL });
      return this.entries.get(row.deletion) as DeletionEntry;
    }
    if (row.step.kind === "cancel") {
      const d = await deletionRow(tx, row.deletion);
      if (d === undefined || d.state !== "pending") return undefined;
      await appendCancellation(tx, await planCancellation(tx, d), {
        actor: "system",
        now: this.now,
        origin: "restore_cancel",
      });
    }
    return undefined;
  }
}

/** The refusal `e` is for `row`'s step, or undefined when it is no refusal. */
function refusalOf(e: unknown, row: RestoreRow): RefusedAgain | undefined {
  if (e instanceof RestoreDeletionsError)
    return { deletion: row.deletion, kind: "registry_log_impossible" };
  const detail = e instanceof WriteError ? (e.detail as Record<string, unknown>) : {};
  if (detail["reason"] === "not_implemented")
    return { deletion: row.deletion, kind: String(detail["kind"] ?? "not_implemented") };
  return undefined;
}

/** The withdrawal the restored log lacks, appended as `system` (`restore_cancel`). */
async function withdraw(
  o: { readonly store: TenantStore; readonly now: Instant },
  id: DeletionId,
): Promise<void> {
  await o.store.write(async (tx) => {
    const d = await deletionRow(tx, id);
    // Withdrawn since the rows were read: nothing to append.
    if (d === undefined || d.state !== "pending") return;
    await appendCancellation(tx, await planCancellation(tx, d), {
      actor: "system",
      now: o.now,
      origin: "restore_cancel",
    });
  });
}

/**
 * 03-deletion "补删后核对登记里的位置都已清除": no position of an `executed` entry holds content
 * in the log (its block removed, or not in the restored log at all).
 */
async function checkCleared(o: {
  readonly store: TenantStore;
  readonly anchor: AnchorStore;
  readonly tenant: TenantId;
}): Promise<void> {
  const executed = (await o.anchor.read(o.tenant)).deletions.filter((e) => e.state === "executed");
  const held = await positionsHeld(o.store, executed);
  if (held.length > 0) throw new RestoreDeletionsError("positions_not_cleared", held);
}

/**
 * The check above made before the restore writes anything: the entries `executed` now, and those
 * step 4 will mark `executed`, less those step 4 carries out again (a tombstone, an erasure's two steps:
 * `trialDeletions` checks those on the log it leaves). The rest step 4 does not erase, so what it
 * would find held after is held now; refused here, the restore does not stop halfway. The
 * deletions whose positions hold content, in the registry's order.
 */
export async function heldBeforehand(o: {
  readonly store: TenantStore;
  readonly anchor: AnchorStore;
  readonly tenant: TenantId;
}): Promise<DeletionId[]> {
  const rows = await restoreRowsOf(o.store, o.anchor, o.tenant);
  const willBe = new Set(
    rows
      .filter((r) => r.step.kind === "mark" && r.step.state === "executed")
      .map((r) => r.deletion as string),
  );
  const carried = new Set(
    rows
      .filter((r) => r.step.kind === "tombstone" || r.step.kind === "erase")
      .map((r) => r.deletion as string),
  );
  const entries = (await o.anchor.read(o.tenant)).deletions.filter(
    (e) => (e.state === "executed" || willBe.has(e.deletion)) && !carried.has(e.deletion),
  );
  return positionsHeld(o.store, entries);
}

/** The deletions of `entries` one of whose positions holds content in the log. */
async function positionsHeld(
  store: TenantStore,
  entries: readonly DeletionEntry[],
): Promise<DeletionId[]> {
  if (entries.length === 0) return [];
  return store.read((tx) => heldIn(tx, entries));
}

/** `positionsHeld` in `tx`. */
async function heldIn(tx: ReadTx, entries: readonly DeletionEntry[]): Promise<DeletionId[]> {
  const out: DeletionId[] = [];
  for (const e of entries) {
    const seqs = [...new Set(e.positions.map((p) => p.seq))];
    if (seqs.length === 0) continue;
    const r = await tx.query<{ seq: unknown; path: string }>(
      `SELECT c.seq, c.path FROM ${rawContentOf("$1")} c WHERE c.body IS NOT NULL`,
      [seqs] as never,
    );
    const listed = new Set(e.positions.map((p) => `${p.seq} ${p.path}`));
    if (r.rows.some((x) => listed.has(`${Number(x.seq)} ${x.path}`))) out.push(e.deletion);
  }
  return out;
}
