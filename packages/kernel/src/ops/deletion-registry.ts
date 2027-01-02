// The deletion registry reconciled with the log when a tenant opens, before each confirmation of a
// deletion and before the due-time scan (docs/zh-CN/spec/03-data-model/03-deletion.md «The deletion register: restoring a backup does not bring deletions back», the second table; 02-architecture
// §4 `openTenant` step 4): the log is the truth, the registry is corrected by `reconcileDeletions`'
// rules; a combination normal running cannot reach leaves the registry as it is and stops the
// tenant, naming each such deletion with the registry's state and the log's.
//
// Done in a write transaction of the tenant: a confirmation writes its `intent` entry holding the
// tenant's write lock, before its transaction commits, so under the lock an `intent` entry with no
// deletion in the log is one whose transaction never committed, not one another process is about
// to commit (03-deletion: the registry is written first, then the tenant's transaction).
//
// One implementation for the three (`reconcileRegistryIn`): the opening in a transaction of its own
// (`reconcileDeletionRegistry`), a confirmation in its own transaction, before it writes its entry
// (`registerIntent`), so that no entry an earlier confirmation left uncommitted stands beside a
// later one's; the scan compares first without the lock (`registryDiffers`) and takes it only when
// there is something to correct (./maintenance.ts). A cancellation does not reconcile: it must not
// fail for the anchor being out of reach or for another deletion's mismatch, and what it leaves is
// settled by the next of the three. It looks at its own entry alone, where that can be read, and is
// refused where the register has the deletion closed (`refuseClosedInRegister`).
//
// The connection state is corrected from the log at the opening only, in the same transaction
// (03-deletion «Connection state», `correctConnectionState`), for the same reason: a revocation or
// a change of range writes it holding the lock, before its transaction commits.

import type { JsonValue, Seq } from "@fluxvita/saveslot-contract-core";
import { readMetaBlocks } from "../log/log.ts";
import type {
  AnchorStore,
  DeletionEntry,
  DeletionId,
  DeletionKind,
  TenantId,
} from "../store/anchor.ts";
import { inState } from "../store/anchor-check.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";
import { WriteError } from "../write/errors.ts";
import { correctConnectionState } from "./connection-state.ts";
import { allIdsKnown, idsFromConfirmation, sourceIdsOf } from "./deleted-sources.ts";
import { placesFromConfirmation, placesWith } from "./listed-events.ts";
import {
  checkedAtRestore,
  deletedSlotsOf,
  type LogDeletion,
  type LogDeletionState,
  type ReconcileAction,
  type RegistryState,
  reconcileDeletions,
  reconcileStep,
} from "./reconcile-deletions.ts";

/** One deletion whose registry entry and log normal running cannot have left as they are. */
export interface RegistryMismatch {
  readonly deletion: DeletionId;
  readonly registry: RegistryState;
  readonly log: LogDeletionState;
  /** Its kind, as the registry's entry has it, or else the log (`slot`: a whole slot's deletion). */
  readonly kind: DeletionKind;
  /** A whole slot's deletion only: its slot (`sl_…`), from the entry, or else the log. */
  readonly slotId?: string;
}

export type RegistryReconciled =
  /**
   * The registry agrees with the log, after the corrections made (none when it already did); the
   * connections whose state in the anchor was corrected from the log, ascending.
   */
  | {
      readonly kind: "agrees";
      readonly corrected: readonly ReconcileAction[];
      readonly connections: readonly string[];
    }
  /**
   * The registry has what the log cannot have reached: the tenant's storage went back without the
   * restore flow. Nothing corrected; the tenant does not serve.
   */
  | { readonly kind: "log_behind_registry"; readonly mismatches: readonly RegistryMismatch[] };

/** A deletion as the log has it: the `deletions` table `apply` keeps from the log's events. */
export interface LoggedDeletion {
  readonly id: string;
  readonly kind: string;
  readonly state: Exclude<LogDeletionState, "none">;
  readonly dueAt: string;
  readonly confirmedSeq: Seq;
}

export async function loggedDeletions(tx: ReadTx): Promise<LoggedDeletion[]> {
  const r = await tx.query<{
    id: string;
    kind: string;
    state: string;
    due_at: string;
    confirmed_seq: unknown;
  }>("SELECT id, kind, state, due_at, confirmed_seq FROM deletions ORDER BY id");
  return r.rows.map((x) => ({
    id: x.id,
    kind: x.kind,
    state: x.state as LoggedDeletion["state"],
    dueAt: x.due_at,
    confirmedSeq: Number(x.confirmed_seq) as Seq,
  }));
}

/**
 * The restore counts of the log's `tenant.restored` events, read only when an entry has a mark: an "absent at restore" mark holds while
 * the log has the restore it names (03-deletion «Absent at restore»). Import events do not count.
 */
async function restoreCountsInLog(
  tx: ReadTx,
  entries: readonly DeletionEntry[],
): Promise<Set<number>> {
  if (entries.every((e) => e.absentAtRestore === undefined)) return new Set();
  const r = await tx.query<{ header: string }>(
    "SELECT header FROM log_events WHERE type = 'tenant.restored'",
  );
  const counts = new Set<number>();
  for (const row of r.rows) {
    const n = (JSON.parse(row.header) as { restore_count?: unknown }).restore_count;
    if (typeof n === "number") counts.add(n);
  }
  return counts;
}

/**
 * A registry entry made from the log, for a deletion the registry lacks (here, and at an import's
 * step ⑥): its sources and positions from its `deletion.confirmed` event (09 §5.9 `target`,
 * `positions`: metadata, never removed). A whole slot's entry takes its slot from the log too, and
 * its list copied, not worked out again (03-deletion «Where the list comes from»): from the
 * confirmation's `deletions`, or, once executed, from what the tombstone lists, which is more than
 * the confirmation's where a restore made that tombstone up from the register.
 */
export async function entryFromLog(
  tx: ReadTx,
  d: LoggedDeletion,
  state: DeletionEntry["state"],
): Promise<DeletionEntry> {
  const r = await tx.query<{ path: string; body: string | null }>(
    `SELECT path, body FROM ${rawContentOf("$1")} c WHERE path IN ('target', 'positions', 'deletions')`,
    [[d.confirmedSeq]] as never,
  );
  const block = (p: string) => {
    const b = r.rows.find((x) => x.path === p)?.body;
    return b === undefined || b === null ? undefined : (JSON.parse(b) as JsonValue);
  };
  const target = block("target") as { sources?: Seq[] } | undefined;
  const positions = (block("positions") ?? []) as { seq: Seq; path: string }[];
  const entry: DeletionEntry = {
    deletion: d.id as DeletionId,
    kind: d.kind as DeletionEntry["kind"],
    state,
    dueAt: d.dueAt as DeletionEntry["dueAt"],
    confirmedSeq: d.confirmedSeq,
    sources: [...(target?.sources ?? [])],
    ...(d.kind === "slot" ? {} : await sourceIdsOf(tx, target?.sources ?? [])),
    positions: positions.map((p) => ({ seq: p.seq, path: p.path })),
    ...(d.kind === "slot" ? {} : await placesWith(tx, positions, d.confirmedSeq)),
  };
  if (d.kind !== "slot") return entry;
  // The deletions table has the slot of each: a whole slot's withdrawn and only listed by a later
  // one's tombstone may have no confirmation of its own in the log.
  const slot = (await wholeSlotsInLog(tx)).get(d.id) as string;
  const list =
    (state === "executed" ? await listOfTombstone(tx, slot, d.id) : undefined) ??
    ((block("deletions") ?? []) as { deletion: string; kind: string }[]);
  return {
    ...entry,
    slotId: slot,
    deletions: list.map((x) => ({
      deletion: x.deletion as DeletionId,
      kind: x.kind as DeletionEntry["kind"],
    })),
  };
}

/** The deletions the tombstone of whole slot deletion `id` of `slot` lists, in its order. */
async function listOfTombstone(
  tx: ReadTx,
  slot: string,
  id: string,
): Promise<{ deletion: string; kind: string }[] | undefined> {
  const r = await tx.query<{ seq: unknown }>(
    "SELECT seq FROM log_events WHERE type = 'deletion.executed' AND slot = $1",
    [slot],
  );
  const metas = await readMetaBlocks(
    tx,
    r.rows.map((x) => Number(x.seq) as Seq),
  );
  for (const m of metas.values()) {
    if ((m.get("target") as { deletion?: unknown } | undefined)?.deletion !== id) continue;
    return [...m.keys()]
      .filter((p) => /^deletions\/\d+$/.test(p))
      .sort((a, b) => Number(a.slice(10)) - Number(b.slice(10)))
      .map((p) => m.get(p) as { deletion: string; kind: string });
  }
  return undefined;
}

/**
 * Whether the restored log has slot `slot` at all: the header of some event but a deletion's names it
 * (03-deletion «An entry for a whole-slot deletion», "The restored log has no such slot at all"). A
 * restore makes a whole slot's deletion up in a log without the slot too: the log then has the slot
 * in the headers of that deletion's events alone.
 */
export async function slotInRestoredLog(tx: ReadTx, slot: string): Promise<boolean> {
  const r = await tx.query<{ one: unknown }>(
    `SELECT 1 AS one FROM log_events WHERE slot = $1
     AND type NOT IN ('deletion.confirmed', 'deletion.cancelled', 'deletion.executed') LIMIT 1`,
    [slot],
  );
  return r.rows.length > 0;
}

/**
 * The deletions `log` has `executed` by a whole-slot tombstone made up when it lacked the slot: the
 * whole slot's and those the tombstone lists (`LogDeletion.madeUpAbsent`). Read only when an entry
 * `cancelled` with the mark has one `executed`, which nothing else explains.
 */
async function madeUpAbsentIn(
  tx: ReadTx,
  entries: readonly DeletionEntry[],
  log: readonly LogDeletion[],
): Promise<Set<string>> {
  const executed = log.filter((d) => d.state === "executed");
  const ids = new Set(executed.map((d) => d.deletion as string));
  const out = new Set<string>();
  if (
    !entries.some(
      (e) => e.state === "cancelled" && e.absentAtRestore !== undefined && ids.has(e.deletion),
    )
  )
    return out;
  for (const d of executed) {
    if (d.slotId === undefined || (await slotInRestoredLog(tx, d.slotId))) continue;
    out.add(d.deletion);
    for (const x of (await listOfTombstone(tx, d.slotId, d.deletion)) ?? []) out.add(x.deletion);
  }
  return out;
}

/** The log's whole slots' deletions, by ID: their slots. */
async function wholeSlotsInLog(tx: ReadTx): Promise<Map<string, string>> {
  const r = await tx.query<{ id: string; slot_id: string | null }>(
    "SELECT id, slot_id FROM deletions WHERE kind = 'slot'",
  );
  return new Map(r.rows.flatMap((x) => (x.slot_id === null ? [] : [[x.id, x.slot_id]])));
}

/** The registry against the log as `tx` reads it: what there is to correct, and what it read. */
async function registryPlan(tx: ReadTx, entries: readonly DeletionEntry[]) {
  const logged = await loggedDeletions(tx);
  const restoreCounts = await restoreCountsInLog(tx, entries);
  const slotOf = logged.some((d) => d.kind === "slot")
    ? await wholeSlotsInLog(tx)
    : new Map<string, string>();
  const plain = logged.map((d): LogDeletion => {
    const slotId = slotOf.get(d.id);
    return {
      deletion: d.id as DeletionId,
      state: d.state,
      ...(slotId !== undefined ? { slotId } : {}),
    };
  });
  const absent = await madeUpAbsentIn(tx, entries, plain);
  const log = plain.map((d) => (absent.has(d.deletion) ? { ...d, madeUpAbsent: true } : d));
  return {
    plan: reconcileDeletions(entries, log, restoreCounts),
    absent,
    logged,
    restoreCounts,
    deletedSlots: deletedSlotsOf(log),
  };
}

/**
 * Whether the registry's `entries` differ from the log in anything a reconciliation corrects; not
 * when a combination normal running cannot reach stands in its way (nothing is corrected then).
 * Read without the write lock, so a confirmation about to commit can look like one that never did:
 * the answer only says whether to take the lock and work it out again there.
 */
export async function registryDiffers(
  tx: ReadTx,
  entries: readonly DeletionEntry[],
): Promise<boolean> {
  const { plan } = await registryPlan(tx, entries);
  return !plan.needsRestore && plan.actions.length > 0;
}

/**
 * Reconciles the tenant's deletion registry with its log, in write transaction `tx`, before it
 * writes anything: every correction `reconcileDeletions` gives is made; with any combination normal
 * running cannot reach, none is, and the mismatches are returned. What it corrects follows from the
 * log committed before `tx`, so it stands whether or not `tx` commits.
 */
export async function reconcileRegistryIn(
  tx: Tx,
  anchor: AnchorStore,
  tenant: TenantId,
): Promise<
  | { readonly kind: "agrees"; readonly corrected: readonly ReconcileAction[] }
  | Extract<RegistryReconciled, { kind: "log_behind_registry" }>
> {
  const entries = (await anchor.read(tenant)).deletions;
  const { plan, logged, restoreCounts, deletedSlots, absent } = await registryPlan(tx, entries);
  if (plan.needsRestore) {
    const entryOf = new Map(entries.map((e) => [e.deletion as string, e]));
    const logOf = new Map(logged.map((d) => [d.id, d]));
    const slotOf = await wholeSlotsInLog(tx);
    const ids = [...new Set([...entryOf.keys(), ...logOf.keys()])].sort();
    const mismatches = ids.flatMap((id): RegistryMismatch[] => {
      const entry = entryOf.get(id);
      const registry = entry?.state ?? "absent";
      const state = logOf.get(id)?.state ?? "none";
      if (
        reconcileStep(
          registry,
          state,
          checkedAtRestore(entry, restoreCounts, deletedSlots),
          absent.has(id),
        ).kind !== "impossible"
      )
        return [];
      const kind = (entry?.kind ?? logOf.get(id)?.kind ?? "privacy") as DeletionKind;
      const slotId = kind === "slot" ? (entry?.slotId ?? slotOf.get(id)) : undefined;
      return [
        {
          deletion: id as DeletionId,
          registry,
          log: state,
          kind,
          ...(slotId !== undefined ? { slotId } : {}),
        },
      ];
    });
    return { kind: "log_behind_registry", mismatches };
  }
  for (const a of plan.actions) {
    const step = a.step;
    if (step.kind === "remove") {
      await anchor.removeDeletion(tenant, a.deletion);
    } else if (step.kind === "set_state") {
      const entry = entries.find((e) => e.deletion === a.deletion) as DeletionEntry;
      await anchor.putDeletion(tenant, inState(entry, step.to));
    } else if (step.kind === "add") {
      const d = logged.find((x) => x.id === a.deletion) as LoggedDeletion;
      await anchor.putDeletion(tenant, await entryFromLog(tx, d, step.state));
    }
  }
  return { kind: "agrees", corrected: plan.actions };
}

/**
 * `reconcileRegistryIn` in a write transaction of its own, then the connection state corrected in
 * the same one: the tenant's opening (`openTenant` step 4). With mismatches, neither is.
 */
export async function reconcileDeletionRegistry(o: {
  readonly store: TenantStore;
  readonly anchor: AnchorStore;
  readonly tenant: TenantId;
}): Promise<RegistryReconciled> {
  return o.store.write(async (tx) => {
    const r = await reconcileRegistryIn(tx, o.anchor, o.tenant);
    if (r.kind !== "agrees") return r;
    await completeEntries(tx, o.anchor, o.tenant);
    return { ...r, connections: await correctConnectionState(tx, o.anchor, o.tenant) };
  });
}

/**
 * What entries an earlier release wrote lack, from their confirmations in the log, on opening, in the
 * write transaction that reads them: the IDs of their sources (03-deletion «Source data is recognized
 * by its ID») and the events of their positions («Listed positions are recognized by their events»).
 * From then on another timeline's log is read by them. One whose confirmation the log has not stays
 * without; so it does without the IDs where a restore made that, and without the events where the
 * entry's list is not that one's.
 */
async function completeEntries(tx: ReadTx, anchor: AnchorStore, tenant: TenantId): Promise<void> {
  const without = (await anchor.read(tenant)).deletions.filter(
    (e) => (e.kind as string) !== "slot" && (!allIdsKnown(e) || e.places === undefined),
  );
  if (without.length === 0) return;
  const at = new Map((await loggedDeletions(tx)).map((d) => [d.id, d.confirmedSeq]));
  for (const e of without) {
    const confirmed = at.get(e.deletion);
    if (confirmed === undefined) continue;
    const ids = await idsFromConfirmation(tx, e, confirmed);
    const places = await placesFromConfirmation(tx, e, confirmed);
    if (ids !== undefined || places !== undefined)
      await anchor.putDeletion(tenant, { ...e, ...ids, ...places });
  }
}

/** What a refusal for the register tells its caller. */
export interface RegistryRefusal {
  /**
   * Told of the deletions a confirmation or a cancellation is refused for, before it throws: IDs,
   * states and kinds only. The refusal's answer does not name the restore procedure, so the host
   * reports it as it reports a tenant that does not open for the same. Told too, nothing refused, of
   * one cancelled in the log whose entry, read only after the commit, has it carried out.
   */
  readonly onRegistryMismatch?: ((mismatches: readonly RegistryMismatch[]) => void) | undefined;
}

/** Tells the host of `mismatches`; a report that fails is not the call's. */
function tell(mismatches: readonly RegistryMismatch[], o: RegistryRefusal): void {
  try {
    o.onRegistryMismatch?.(mismatches);
  } catch {
    // The host's own.
  }
}

function refuse(mismatches: readonly RegistryMismatch[], o: RegistryRefusal): never {
  tell(mismatches, o);
  const which = mismatches.map((m) => `${m.deletion} (${m.registry}, log ${m.log})`).join(", ");
  throw new WriteError(
    "internal",
    `the deletion registry has what the log cannot have reached: ${which}`,
    { reason: "inconsistent" },
  );
}

/**
 * A confirmation's register entry, `intent`, written in its transaction before its event (03-deletion
 * «The deletion register: restoring a backup does not bring deletions back»): the registry
 * reconciled first, in the same lock, so an entry an earlier confirmation left whose transaction
 * never committed is removed rather than standing beside this one, where a restore would make both
 * up. With a combination normal running cannot reach, the confirmation is refused (`internal`,
 * `inconsistent`) and nothing written.
 */
export async function registerIntent(
  tx: Tx,
  anchor: AnchorStore,
  tenant: TenantId,
  entry: DeletionEntry,
  o: RegistryRefusal = {},
): Promise<void> {
  const r = await reconcileRegistryIn(tx, anchor, tenant);
  if (r.kind !== "agrees") refuse(r.mismatches, o);
  await anchor.putDeletion(tenant, entry);
}

/**
 * Whether the register has entry `e` carried out at `now`. Not where a restore alone wrote it
 * `executed`, its log having nothing of the deletion (the "absent at restore" mark), and it is not due
 * yet: a further restore takes it as pending (`restoreEntries`), and the user may still withdraw it.
 * It is where a whole slot's deletion carried out lists it, whose tombstone carries it out.
 */
function carriedOutInRegister(
  e: DeletionEntry,
  entries: readonly DeletionEntry[],
  now: string,
): boolean {
  const markedAlone = (x: DeletionEntry) =>
    x.absentAtRestore !== undefined && Date.parse(x.dueAt) > Date.parse(now);
  if (e.state !== "executed") return false;
  return (
    !markedAlone(e) ||
    entries.some(
      (x) =>
        x.slotId !== undefined &&
        x.state === "executed" &&
        !markedAlone(x) &&
        (x.deletions ?? []).some((d) => d.deletion === e.deletion),
    )
  );
}

const mismatchOf = (e: DeletionEntry, log: LogDeletionState): RegistryMismatch => ({
  deletion: e.deletion,
  registry: e.state,
  log,
  kind: e.kind,
  ...(e.slotId === undefined ? {} : { slotId: e.slotId }),
});

/**
 * Before the cancellation, at `now`, of deletion `id`, pending in the log, writes anything: refused
 * when the register has that deletion closed, carried out (`carriedOutInRegister`) or `cancelled`,
 * which a pending one cannot have reached (03-deletion «The deletion register: restoring a backup does
 * not bring deletions back»). A register that cannot be read does not stop a cancellation.
 */
export async function refuseClosedInRegister(
  anchor: AnchorStore,
  tenant: TenantId,
  id: string,
  now: string,
  o: RegistryRefusal,
): Promise<void> {
  const deletions = await anchor.read(tenant).then(
    (a) => a.deletions,
    () => [],
  );
  const e = deletions.find((x) => x.deletion === id);
  if (e === undefined) return;
  if (e.state === "cancelled" || carriedOutInRegister(e, deletions, now))
    refuse([mismatchOf(e, "pending")], o);
}

/**
 * Once a cancellation made at `now` committed, its register entry `cancelled`; never over one carried
 * out, which would hide that the log went back (the entry could not be read before the commit): the
 * host is told of that one instead. A failure is left to the reconciliation, which moves `pending` to
 * `cancelled`: the log has the event.
 */
export async function registerCancelled(
  anchor: AnchorStore,
  tenant: TenantId,
  id: string,
  now: string,
  o: RegistryRefusal,
): Promise<void> {
  try {
    const { deletions } = await anchor.read(tenant);
    const entry = deletions.find((x) => x.deletion === id);
    if (entry === undefined) return;
    if (carriedOutInRegister(entry, deletions, now)) tell([mismatchOf(entry, "cancelled")], o);
    else await anchor.putDeletion(tenant, inState(entry, "cancelled"));
  } catch {
    // The next reconciliation.
  }
}
