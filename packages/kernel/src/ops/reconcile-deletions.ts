// Reconciling the deletion registry with the log in normal opening
// (docs/zh-CN/spec/03-data-model/03-deletion.md «The deletion register: restoring a backup does not bring deletions back», the first table):
// the log is the truth, the registry is corrected. Pure: the caller reads the registry's entries
// and what the log says of each deletion, and applies the actions returned, in the order of the
// spec's total rule — the registry never has less to delete than the committed log.
//
// "Impossible" rows are the registry having a state the log cannot have reached: the tenant's
// storage was replaced by an older one without the restore flow. They are not corrected here; the
// caller enters the restore flow (02-architecture §8).
//
// `cancelled` / `executed` with no such deletion in the log is what the restore flow leaves when the
// restored log had none of it, and it marks the entry with that restore's count (03-deletion
// «Absent at restore»): consistent while the log still has that `tenant.restored`, impossible once
// the log went back to before it, or without the mark. So is `cancelled` with a tombstone, which an
// earlier restore had made up in that log when it lacked the slot.

import type { DeletionEntry, DeletionEntryState, DeletionId } from "../store/anchor.ts";

/** What the log says of one deletion. `none`: the log has no `deletion.confirmed` for it. */
export const LOG_DELETION_STATES = ["pending", "cancelled", "executed", "none"] as const;
export type LogDeletionState = (typeof LOG_DELETION_STATES)[number];

/** The registry's side: an entry's state, or no entry. */
export type RegistryState = DeletionEntryState | "absent";

/** The states an entry can be moved to or added in: the ones the log can be in, except none. */
export type SettledState = Exclude<LogDeletionState, "none">;

export type ReconcileStep =
  /** Nothing to do. */
  | { readonly kind: "none" }
  /** Set the existing entry's state. */
  | { readonly kind: "set_state"; readonly to: SettledState }
  /** The transaction never committed: remove the entry. */
  | { readonly kind: "remove" }
  /** No entry: add one in this state (the anchor was lost or is new). */
  | { readonly kind: "add"; readonly state: SettledState }
  /** A combination normal running cannot reach: the storage went back; enter the restore flow. */
  | { readonly kind: "impossible" };

/**
 * One cell of the table: registry state × what the log says. `checkedAtRestore`: the entry has the
 * "absent at restore" mark and the log has the `tenant.restored` whose count the mark records; it
 * decides only `cancelled` / `executed` × none, and, with `madeUpAbsent` (the log's tombstone was made
 * up when it lacked the slot, `LogDeletion`), `cancelled` × executed.
 */
export function reconcileStep(
  registry: RegistryState,
  log: LogDeletionState,
  checkedAtRestore = false,
  madeUpAbsent = false,
): ReconcileStep {
  switch (registry) {
    case "intent":
      if (log === "pending") return { kind: "set_state", to: "pending" };
      if (log === "none") return { kind: "remove" };
      return { kind: "set_state", to: log };
    case "pending":
      if (log === "pending") return { kind: "none" };
      if (log === "none") return { kind: "impossible" };
      return { kind: "set_state", to: log };
    case "cancelled":
    case "executed":
      if (log === registry) return { kind: "none" };
      if (log === "none" && checkedAtRestore) return { kind: "none" };
      if (registry === "cancelled" && log === "executed" && checkedAtRestore && madeUpAbsent)
        return { kind: "none" };
      return { kind: "impossible" };
    case "absent":
      return log === "none" ? { kind: "none" } : { kind: "add", state: log };
  }
}

export interface LogDeletion {
  readonly deletion: DeletionId;
  readonly state: SettledState;
  /** A whole slot's deletion: its slot. */
  readonly slotId?: string;
  /**
   * `executed` by a whole-slot tombstone a restore made up in this log when it lacked the slot: its
   * own, or one that lists it. Nothing was carried out by it.
   */
  readonly madeUpAbsent?: boolean;
}

export interface ReconcileAction {
  readonly deletion: DeletionId;
  readonly step: Exclude<ReconcileStep, { readonly kind: "none" }>;
}

export interface ReconcilePlan {
  /** Corrections to apply, in `deletion` order; empty when the registry already agrees. */
  readonly actions: readonly ReconcileAction[];
  /** Some deletion is in a combination normal running cannot reach: enter the restore flow. */
  readonly needsRestore: boolean;
}

/**
 * Whether `entry` has the "absent at restore" mark and the log still has the restore it names. For a
 * whole slot's `executed` entry the log must have a tombstone of its slot too (`deletedSlots`), this
 * deletion's or another's: the restore that marked it left one there, so a log without one went back.
 * `restoreCounts`: the restore counts of the log's `tenant.restored` events (an import's count is
 * not one of them).
 */
export const checkedAtRestore = (
  entry: DeletionEntry | undefined,
  restoreCounts: ReadonlySet<number>,
  deletedSlots: ReadonlySet<string>,
): boolean =>
  entry?.absentAtRestore !== undefined &&
  (entry.slotId === undefined || entry.state !== "executed" || deletedSlots.has(entry.slotId)) &&
  restoreCounts.has(entry.absentAtRestore);

/** The slots the log has a whole-slot tombstone of. */
export const deletedSlotsOf = (log: readonly LogDeletion[]): ReadonlySet<string> =>
  new Set(log.flatMap((d) => (d.state === "executed" && d.slotId !== undefined ? [d.slotId] : [])));

/**
 * The plan for the whole registry: every entry against the log, and every deletion the log has
 * against the registry. When any deletion is impossible the plan has no other action: the restore
 * flow decides everything from the registry, and a half-corrected registry would mislead it.
 * `restoreCounts`: as for `checkedAtRestore`.
 */
export function reconcileDeletions(
  entries: readonly DeletionEntry[],
  log: readonly LogDeletion[],
  restoreCounts: ReadonlySet<number>,
): ReconcilePlan {
  const entryOf = new Map(entries.map((e) => [e.deletion, e]));
  const logOf = new Map(log.map((l) => [l.deletion, l]));
  const ids = [...new Set([...entryOf.keys(), ...logOf.keys()])].sort();
  const deletedSlots = deletedSlotsOf(log);
  const actions: ReconcileAction[] = [];
  for (const id of ids) {
    const entry = entryOf.get(id);
    const step = reconcileStep(
      entry?.state ?? "absent",
      logOf.get(id)?.state ?? "none",
      checkedAtRestore(entry, restoreCounts, deletedSlots),
      logOf.get(id)?.madeUpAbsent,
    );
    if (step.kind === "impossible") return { actions: [], needsRestore: true };
    if (step.kind !== "none") actions.push({ deletion: id, step });
  }
  return { actions, needsRestore: false };
}
