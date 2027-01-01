// The restore flow (docs/zh-CN/spec/02-architecture.md §8 «恢复备份、快照、冷租户归档之后必须走恢复
// 流程»; 03-data-model/03-deletion.md «In the restore procedure the register is authoritative and fills in the log», «seq is not reused after a restore»): after a
// backup, a snapshot or an archive is put back, and before the tenant serves,
//
//   1. the anchor's "restore in progress" marker is set and the restore count raised (`beginRestore`), and
//      its connection state brought up to a restored log newer than it (`catchUpConnectionState`);
//   2. `tenant.restored` is appended (a new node ID, the count, the restore point, the high water
//      mark; its `seq` follows the larger of the log's end and the high water mark: no `seq` is
//      reused);
//   3. the revocations and changes of range the anchor's connection state has and the restored log
//      lacks are appended, in one transaction (`reapplyConnectionState`; 03-deletion «Connection state»),
//      then the host's clean-up of revoked connections runs (`revokedCleanup`);
//   4. the deletion registry is made up in the log: confirmations, withdrawals and tombstones the
//      restored log lacks are appended, in the order its trial run found (`trialDeletions`), entries
//      with nothing of theirs in it marked (`reapplyDeletions`, ./restore-deletions.ts; 03-deletion
//      «In the restore procedure the register is authoritative and fills in the log»);
//   5. the marker is cleared and the high water mark advanced to the log's end (`endRestore`).
//
// The anchor store and the tenant storage share no transaction, so the flow re-enters on the
// marker: any step done is found done (step 2 by the marker's restore ID in a `tenant.restored`
// header, steps 3 and 4 by comparing again and finding nothing to append) and not done again.
//
// A combination no timeline leaves is refused before anything is changed
// (`registry_log_impossible`), never restored over: a restore that skipped it would let a deleted
// thing come back.

import {
  type Instant,
  isId,
  type NodeId,
  type Seq,
  type TenantId,
} from "@fluxvita/saveslot-contract-core";
import { applyEvents, eventsOf } from "../apply/index.ts";
import { appendOperation, forgetRestores, readTail, recordedAt } from "../log/index.ts";
import { loadRsql } from "../rules/index.ts";
import type { AnchorStore, RestoreId } from "../store/anchor.ts";
import type { TenantStore } from "../store/ports.ts";
import { leftInTenant } from "./clear-left.ts";
import {
  ConnectionStateError,
  catchUpConnectionState,
  impossibleStates,
  type ReappliedState,
  reapplyConnectionState,
} from "./connection-state.ts";
import type { SettledAgainListener } from "./deletion-cancel.ts";
import type { DerivedBehindListener } from "./deletion-derived.ts";
import { OpsError, RestoreRefusal } from "./errors.ts";
import { restoredHighWater } from "./high-water.ts";
import { newNodeId, randomCrockford } from "./ids.ts";
import {
  clearingsAmong,
  type DeletionsReapplied,
  heldBeforehand,
  type LeftOutListener,
  type PositionsPassedOver,
  RestoreDeletionsError,
  reapplyDeletions,
  refusedRows,
  restoreRowsOf,
  trialDeletions,
} from "./restore-deletions.ts";

export type RestoreErrorCode =
  /**
   * The registry and the restored log have a combination no timeline leaves (`cancelled` in one,
   * executed in the other). `kind` `block_past_upto`: a privacy deletion to make up would append a
   * block of a slot after the whole-slot confirmation the restored log has and keeps (03-deletion
   * "When the restored log already has the whole-slot confirmation").
   */
  | "registry_log_impossible"
  /**
   * A confirmation or withdrawal step 4 would make again on the restored log is one this version
   * refuses (its kind in `kind`): found by trying step 4 before anything is written.
   */
  | "deletion_again_not_implemented"
  /**
   * An executed deletion's content is in the log: checked before anything is written (the entries
   * executed and those step 4 marks so), and again after step 4.
   */
  | "positions_not_cleared"
  /** An import is in progress: it re-enters first (`openTenant` step 1). */
  | "import_in_progress"
  /** The storage has no log: there is nothing to restore into. */
  | "log_empty";

export class RestoreError extends RestoreRefusal {
  readonly code: RestoreErrorCode;
  /** The deletions the refusal is about, for the codes of the registry. */
  readonly deletions: readonly string[];
  /**
   * For `deletion_again_not_implemented`: the shape this version refuses; for
   * `registry_log_impossible`, the case where it has a name (`block_past_upto`).
   */
  readonly kind: string | undefined;
  /**
   * For a refusal of step 4's trial run: how many orders the group of the deletion named tried past
   * its own registry's order, whether it stopped at its bound before trying every order it allows,
   * and the bound for one group of steps (`ORDERS_TRIED`; where it tried orders that take an
   * erasure's steps apart, so many more than it had tried before them). The refusal given
   * (`deletions`, `kind`) is that group's first, ordered alone; or the registry's order's, with the search off; or that
   * of the order merged from the groups' (`searchOrder`). For the merged order refused, `tried` is
   * the sum of every group's tries, which may exceed `limit` while `bound` is false.
   */
  readonly search:
    | { readonly tried: number; readonly bound: boolean; readonly limit: number }
    | undefined;
  constructor(
    code: RestoreErrorCode,
    message: string,
    deletions: readonly string[] = [],
    kind?: string,
    search?: { readonly tried: number; readonly bound: boolean; readonly limit: number },
  ) {
    super(message);
    this.name = "RestoreError";
    this.code = code;
    this.deletions = deletions;
    this.kind = kind;
    this.search = search;
  }
}

export const newRestoreId = (): RestoreId => `rs_${randomCrockford(16)}`;

export interface RestoreInput {
  readonly store: TenantStore;
  readonly anchor: AnchorStore;
  readonly tenant: TenantId;
  readonly now: Instant;
  /**
   * After step 3: the host's clean-up of each connection the anchor has revoked (the server mode
   * drops its OAuth grants' refresh tokens). Called on every re-entry, whatever step 3 appended: it
   * must be idempotent.
   */
  readonly revokedCleanup?: (connections: readonly string[]) => Promise<void>;
  /**
   * Told, before anything is written, of the deletions some of whose positions in the register are
   * not looked at, the restored log having a part of their source data only (03-deletion, the check
   * for content held). IDs and counts, for the host to log.
   */
  readonly onPositionsPassedOver?: (deletions: readonly PositionsPassedOver[]) => void;
  /**
   * Told of each deletion whose list, worked out again on the restored log, leaves out places the
   * register's former list had there and which hold content, and how many: nothing clears them, and
   * the register no longer has them. Before the step's writes: a step taken up again tells it again.
   */
  readonly onPositionsLeftOut?: LeftOutListener;
  readonly onRowsSettledAgain?: SettledAgainListener;
  readonly onDerivedBehind?: DerivedBehindListener;
  /** For tests: the IDs a new restore takes. */
  readonly ids?: { readonly restore?: RestoreId; readonly node?: NodeId };
}

export interface RestoreResult {
  readonly restore: RestoreId;
  /** The restore count after this restore. */
  readonly restoreCount: number;
  /** The `seq` of `tenant.restored`. */
  readonly restoredSeq: Seq;
  /** The log's end when the flow finished: where the high water mark now is. */
  readonly logEnd: Seq;
  /** The marker was already set: this call took up a restore an earlier one began. */
  readonly resumed: boolean;
  /** `tenant.restored` was already in the log: this call did not append it. */
  readonly eventWasThere: boolean;
  /** What this call put back of the connection state (step 3); nothing on a done restore. */
  readonly reapplied: ReappliedState;
  /** What this call made up of the deletion registry (step 4); nothing on a done restore. */
  readonly deletions: DeletionsReapplied;
  /**
   * How many blocks deletions of earlier versions left are in the restored log, which a clearing
   * after the backup may have cleared before (03-deletion «Clearing what earlier versions left»);
   * `failed`: could not be worked out. The restore stands either way.
   */
  readonly leftBlocks: number | "failed";
  /**
   * How many clearings of what earlier versions left (`clearingsAmong`) have nothing in the restored
   * log yet: the backup is from before what they cleared. A later backup restored is cleared again.
   * `failed`: the register could not be read. The restore stands either way.
   */
  readonly clearingsAbsent: number | "failed";
}

const NOTHING_REAPPLIED: DeletionsReapplied = {
  confirmed: [],
  executed: [],
  cancelled: [],
  marked: [],
  corrected: [],
  slots: [],
};

/** The `tenant.restored` event for `restore`, if the log has one. */
async function restoredEventOf(
  store: TenantStore,
  restore: RestoreId,
): Promise<{ readonly seq: Seq; readonly restoreCount: number; readonly at: Instant } | undefined> {
  return store.read(async (tx) => {
    const r = await tx.query<{ seq: unknown; header: string }>(
      "SELECT seq, header FROM log_events WHERE type = 'tenant.restored' ORDER BY seq DESC",
    );
    for (const row of r.rows) {
      const h = JSON.parse(row.header) as {
        restore_id?: string;
        restore_count?: number;
        at: Instant;
      };
      if (h.restore_id === restore) {
        return { seq: Number(row.seq), restoreCount: h.restore_count ?? 0, at: h.at };
      }
    }
    return undefined;
  });
}

/** Runs the flow, or takes up the one the marker says was begun. */
export async function restoreTenant(o: RestoreInput): Promise<RestoreResult> {
  // Not known until the marker is read.
  const progress = { beforeWriting: false };
  try {
    const r = await runFlow(o, progress);
    const left = await leftInTenant(o.store).catch(() => undefined);
    // The restore is done by now: what only tells of it does not make it a failed one.
    const entries = await o.anchor.read(o.tenant).then(
      (a) => a.deletions,
      () => undefined,
    );
    const clearings = clearingsAmong(entries ?? []);
    const absent = entries?.filter(
      (e) => clearings.has(e.deletion) && e.absentAtRestore === r.restoreCount,
    );
    return {
      ...r,
      leftBlocks: left?.length ?? "failed",
      clearingsAbsent: absent?.length ?? "failed",
    };
  } catch (e) {
    if (e instanceof RestoreRefusal) e.beforeWriting = progress.beforeWriting;
    throw e;
  }
}

/** The flow; `progress` is kept to whether anything of this restore is written, by any run. */
async function runFlow(
  o: RestoreInput,
  progress: { beforeWriting: boolean },
): Promise<Omit<RestoreResult, "leftBlocks" | "clearingsAbsent">> {
  // Carrying out a deletion again, or replaying, refreshes derived tables: their rules are
  // evaluated, and a host calls this without having opened the tenant to serve.
  await loadRsql();
  const before = await o.anchor.read(o.tenant);
  const resumed = before.restoreInProgress !== undefined;
  progress.beforeWriting = !resumed;
  if (before.importInProgress !== undefined) {
    throw new RestoreError("import_in_progress", "an import is in progress; it re-enters first");
  }
  const tail = await o.store.read((tx) => readTail(tx));
  if (tail === undefined) {
    throw new RestoreError("log_empty", "the storage has no log to restore into");
  }
  // A connection state normal running cannot leave: refused before anything changes, as the
  // registry's refusals are.
  const impossible = await o.store.read((tx) => impossibleStates(tx, before.principals));
  if (impossible.length > 0) throw new ConnectionStateError(impossible);
  // Whether a deletion is due yet is taken as of this restore's beginning, its event's time, or the
  // time the event will get while the log has none, so that the checks before writing and a restore
  // taken up later see the same steps (03-deletion «Absent at restore»).
  const begun =
    before.restoreInProgress === undefined
      ? undefined
      : await restoredEventOf(o.store, before.restoreInProgress);
  const asOf = begun?.at ?? recordedAt(o.now, tail);
  // Step 4's rows no timeline leaves, refused before anything changes.
  const stop = refusedRows(await restoreRowsOf(o.store, o.anchor, o.tenant, asOf));
  if (stop !== undefined) {
    throw new RestoreError(
      stop.code,
      stop.kind === "block_past_upto"
        ? "a deletion to make up in the restored log would write a block of a slot past the upto of its whole-slot confirmation, which the restored log has"
        : "the deletion registry and the restored log have a combination no timeline leaves",
      stop.deletions,
      stop.kind,
    );
  }
  const passedOver: PositionsPassedOver[] = [];
  const held = await heldBeforehand({ ...o, asOf, onPassedOver: (p) => passedOver.push(p) });
  if (held.length > 0) {
    throw new RestoreError(
      "positions_not_cleared",
      "an executed deletion's content is in the restored log",
      held,
    );
  }
  // Step 4 tried on the restored log and rolled back, in the registry's order and, where that is
  // refused, in other orders live could have had: a confirmation or withdrawal this version refuses
  // in every order tried stops the restore here, before anything is written, not halfway through
  // it. Step 4 then appends in the order found.
  const trial = await trialDeletions({ ...o, asOf, begun: begun !== undefined });
  if (!trial.accepted) {
    const refused = trial.refused;
    const search = { tried: trial.tried, bound: trial.bound, limit: trial.limit };
    throw refused.kind === "registry_log_impossible"
      ? new RestoreError(
          "registry_log_impossible",
          "the deletion registry and the restored log have a combination no timeline leaves",
          [refused.deletion],
          undefined,
          search,
        )
      : refused.kind === "positions_not_cleared"
        ? new RestoreError(
            "positions_not_cleared",
            "an executed deletion's content is in the restored log",
            [refused.deletion],
            undefined,
            search,
          )
        : new RestoreError(
            "deletion_again_not_implemented",
            `confirming, withdrawing or carrying out a deletion again on the restored log is not implemented for this shape (${refused.kind}), in the registry's order or in any of the ${search.tried} other orders tried${search.bound ? `, the most this version tries for a group of steps (${search.limit})` : ""}`,
            [refused.deletion],
            refused.kind,
            search,
          );
  }

  const restore = before.restoreInProgress ?? o.ids?.restore ?? newRestoreId();
  // A restore that is done (its event in the log, no marker): asked again by its ID, it is
  // answered as it is, and the anchor is not touched (`beginRestore` would raise the count again).
  if (!resumed) {
    const done = await restoredEventOf(o.store, restore);
    if (done !== undefined) {
      const end = await o.store.read((tx) => readTail(tx));
      return {
        restore,
        restoreCount: done.restoreCount,
        restoredSeq: done.seq,
        logEnd: end?.seq ?? done.seq,
        resumed: false,
        eventWasThere: true,
        reapplied: { revoked: [], ranges: [], members: { revoked: [], changed: [] } },
        deletions: NOTHING_REAPPLIED,
      };
    }
  }
  // Step 1. A marker already set is left as it is: `beginRestore` returns the anchor unchanged
  // then, so the restore count is raised once for a restore however often it is taken up.
  if (passedOver.length > 0) o.onPositionsPassedOver?.(passedOver);
  progress.beforeWriting = false;
  const a = await o.anchor.beginRestore(o.tenant, restore);

  // Before the event is appended and the mark moves: by the mark it had it is told what it lacks.
  await o.store.read((tx) => catchUpConnectionState(tx, o.anchor, o.tenant));

  // Step 2.
  let event = await restoredEventOf(o.store, restore);
  const eventWasThere = event !== undefined;
  if (event === undefined) {
    await o.store.write(async (tx) => {
      const tail = await readTail(tx);
      if (tail === undefined) throw new OpsError("internal", "the log lost its events");
      const op = await appendOperation(tx, {
        actor: "system",
        now: o.now,
        events: [
          {
            type: "tenant.restored",
            trigger: "restore",
            node_id: o.ids?.node ?? newNodeId(),
            restore_id: restore as `rs_${string}`,
            restore_count: a.restoreCount,
            restored_to: tail.seq,
            high_water: restoredHighWater(a),
            blocks: {},
          },
        ],
      });
      await applyEvents(tx, eventsOf(op));
    });
    // The restore count changed under this store: what effects noted of it is read again.
    forgetRestores(o.store);
    event = await restoredEventOf(o.store, restore);
    if (event === undefined) throw new OpsError("internal", "tenant.restored was not appended");
  }
  // Before the register changes: step 4 writes the restored log's own `seq`s over larger ones, which
  // a run stopped after that and taken up on another backup would no longer find there.
  await o.anchor.advanceHighWater(o.tenant, event.seq as Seq);

  // Step 3.
  const reapplied = await o.store.write((tx) =>
    reapplyConnectionState(tx, o.anchor, o.tenant, o.now),
  );
  if (o.revokedCleanup !== undefined) {
    const { principals } = await o.anchor.read(o.tenant);
    await o.revokedCleanup(
      principals
        .filter((e) => e.state === "revoked" && isId("connection", e.principal))
        .map((e) => e.principal),
    );
  }

  // Step 4.
  const deletions = await reapplyDeletions({
    store: o.store,
    anchor: o.anchor,
    tenant: o.tenant,
    now: o.now,
    asOf: event.at,
    restoreCount: event.restoreCount,
    order: trial.order,
    onPositionsLeftOut: o.onPositionsLeftOut,
    onRowsSettledAgain: o.onRowsSettledAgain,
    onDerivedBehind: o.onDerivedBehind,
  }).catch((e: unknown) => {
    // The marker stays: the tenant does not serve, and running the flow again re-enters here.
    if (e instanceof RestoreDeletionsError) {
      throw new RestoreError(e.code, e.message, e.deletions, e.kind);
    }
    throw e;
  });

  // Step 5: the high water mark goes to the log's end, where the flow left it.
  const end = await o.store.read((tx) => readTail(tx));
  const logEnd = end?.seq ?? event.seq;
  await o.anchor.endRestore(o.tenant, restore, logEnd);
  return {
    restore,
    restoreCount: event.restoreCount,
    restoredSeq: event.seq,
    logEnd,
    resumed,
    eventWasThere,
    reapplied,
    deletions,
  };
}
