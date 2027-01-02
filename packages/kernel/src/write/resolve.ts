// Resolving a pending item (docs/zh-CN/spec/04-contract.md `resolve`, §6; 01-objects «Pending item»;
// 09-event-format §5.8 `item.resolved`), in the caller's transaction:
//   1. the request checked and normalized;
//   2. the request key looked up in its window: a hit returns the original result;
//   3. the item: none (or not visible) → `not_found`; resolved the same way → the original result
//      (`replayed`), resolved another way or superseded → `item_closed`;
//   4. the decision fits the item's type;
//   5. the item version brought back (or taken by fallback) is the item's current one, else
//      `confirmation_mismatch`;
//   6. `take_candidate` on an item with several candidates names one (`candidate_required`);
//   7. the decision judged on the row's state; the events (`item.resolved`, its sources, the write
//      it triggers) appended, with the other items on the row that write reaches settled as a write
//      settles them (01-objects «No expiry»), and applied;
//   8. the result, read back from the log.
//
// This version: a conflict item's `keep_effective`, `take_candidate`, `take_previous`; an awaiting
// item's `confirm`, `reject`; a flagged item's `keep` (nothing written, the flag taken off) and
// `revoke` (the flagged row revoked, a revoke judged as any). Decisions of later phases are refused
// when normalizing. The flagged items whose rows a decision's write reaches are judged again as a
// write's are (./flagged.ts).

import type {
  CompiledBaseTable,
  EntityId,
  ItemId,
  JsonValue,
  OpNumber,
  PartitionId,
  RowId,
  Seq,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { isRestricted } from "@fluxvita/saveslot-contract-core";
import { ApplyError, confirmationHash, entryChecksums, internalDetailOf } from "../apply/index.ts";
import { slotVersions, versionAt } from "../apply/shapes.ts";
import { lastRead, type ReadId } from "../audit/index.ts";
import type { DerivedWrite } from "../derive/index.ts";
import {
  EVERYTHING,
  type GapEntry,
  gapsByRevoke,
  JudgeError,
  type JudgeInput,
  type Judgement,
  judgeOp,
  type Limit,
  type Lost,
  LostError,
  type RowState,
  reaches,
  removedBy,
  removedByChange,
  type UndoInput,
  type Unit,
  undoesFirstCreation,
  writersOf,
} from "../judge/index.ts";
import {
  type ActorAsOf as Actor,
  actorsAsOf,
  type EffectSlot,
  type NewEvent,
  readTail,
  restoresAt,
} from "../log/index.ts";
import {
  actorsNow,
  closingOf,
  droppedFieldsOf,
  entriesOnFields,
  itemEntries,
  PENDING_DELETION_TARGET,
  pendingDeletionTargetDetail,
  readPendingTargets,
  revertedOut,
  undoneByItem,
} from "../pending/index.ts";
import {
  normalizeResolve,
  type ResolveDecision,
  type WriteValidationDetail,
} from "../request/index.ts";
import type { ReadTx, Tx } from "../store/ports.ts";
import { taskKnown, taskOfOperation } from "../store/readable-content.ts";
import { restorePoint } from "../store/restore-point.ts";
import { type AffectedReads, affectedReadsOf } from "./affected-reads.ts";
import { appendWithDerived } from "./derive-step.ts";
import { WriteError } from "./errors.ts";
import { settleFlagged } from "./flagged.ts";
import {
  byFieldName,
  confirmIsUsersOnly,
  gapDetails,
  judgeFailure,
  keyTransferred,
  liveCandidates,
  loadRow,
  type RowWork,
  RULESET,
  reachScope,
  readFirst,
  refreshReferenced,
  requestFailure,
  revertEntriesNow,
  settleItems,
  type TrackedItem,
  type WriteInput,
  yieldedTo,
} from "./pipeline.ts";
import { tableShape, todayIn, writable } from "./plan.ts";
import {
  everConfirmsOthers,
  readSlots,
  readUnderAnotherTask,
  restoreCount,
  type SlotRow,
  schemaItemRemoves,
  visibleSlotRows,
} from "./reads.ts";
import type { PendingRef } from "./receipt.ts";
import {
  actorsOf,
  type FirstWriteReceipt,
  itemVer,
  type ReplayedWriteReceipt,
  readReceipt,
  type WriteReceipt,
  withDerived,
} from "./receipt.ts";
import { takenOf } from "./receipt-taken.ts";
import { encodeResolution, type RowContext } from "./record.ts";
import { givenItems, refProblems, tableInRange } from "./refs.ts";
import { findRequest, requestKeyOf } from "./request-key.ts";
import { evidenceSource, placeEvidence } from "./sources.ts";

/** The write a decision triggered: as the write receipt gives it. */
type Triggered<W extends WriteReceipt> = Pick<
  W,
  | "sv"
  | "ops"
  | "derived"
  | "derived_total"
  | "pending"
  | "superseded"
  | "affected_reads"
  | "premise_affected"
  | "omitted"
> & { readonly seq: OpNumber };

interface ResolveReceiptBase {
  readonly id: ItemId;
  readonly type: ItemType;
  readonly decision: ResolveDecision;
  /** The item's version after the decision. */
  readonly item_ver: string;
  readonly status: "resolved";
  /**
   * `take_previous`: the writes it took back or hid, as the item's details listed them at the
   * version the decision bound (04-contract-types §4.8 `reverted_by_previous`).
   */
  readonly reverted_by_previous?: readonly {
    readonly seq: number;
    readonly actor: Actor;
    readonly fields: readonly string[];
  }[];
  /**
   * `take_previous`, and `confirm` of an undo: the fields not written back, dropped by a schema
   * switch since (04-contract-types §5.2 `dropped_fields`).
   */
  readonly dropped_fields?: readonly string[];
  /**
   * A `schema_change` decision: whether the slot switched, and to which version; a confirmation
   * whose migration failed has `migration` (04-contract-types `MigrationStatus`).
   */
  readonly schema?: {
    readonly switched: boolean;
    readonly sv?: number;
    readonly slot?: string;
    readonly migration?: {
      readonly target_sv: number;
      readonly state: "building" | "failed";
      readonly item?: ItemId;
    };
  };
  readonly warnings?: readonly ResolveWarning[];
}

/** 04-contract-types §5.2 `FirstResolveResult`. */
export interface FirstResolveReceipt extends ResolveReceiptBase {
  readonly replayed?: never;
  readonly write?: Triggered<FirstWriteReceipt>;
}

/** 04-contract-types §5.2 `ReplayedResolveResult`. */
export interface ReplayedResolveReceipt extends ResolveReceiptBase {
  readonly replayed: true;
  readonly write?: Triggered<ReplayedWriteReceipt>;
}

/** A decision's result (04-contract-types §5.2 `ResolveResult`). */
export type ResolveReceipt = FirstResolveReceipt | ReplayedResolveReceipt;

/** `item_ver` taken by fallback (04-contract §2 «Fallback»). */
export interface ResolveWarning {
  readonly code: "item_ver_fallback";
  readonly item_ver: string;
  readonly read?: ReadId;
}

/** The decisions each item type takes in this version (04-contract §6). */
const DECISIONS_OF: Readonly<Record<string, readonly ResolveDecision[]>> = {
  conflict: ["keep_effective", "take_candidate", "take_previous"],
  awaiting_confirmation: ["confirm", "reject"],
  flagged: ["keep", "revoke"],
};
/**
 * Decisions of item types of other paths that take one of this version's decisions. Not reached:
 * `schema_change` items are resolved by ../ops/schema-resolve.ts (the ops entry sends them there),
 * and an item without a target table is `not_found` first here.
 */
const LATER: Readonly<Record<string, readonly ResolveDecision[]>> = {
  schema_change: ["confirm", "reject"],
};

/** An item's type (09-event-format §5.8). */
type ItemType = PendingRef["type"];

/** A pending item as `pending_items` keeps it. */
export interface ItemRow {
  readonly id: ItemId;
  readonly type: ItemType;
  readonly slot: string | null;
  readonly table: string | null;
  readonly row: string | null;
  readonly state: string;
  readonly decision: string | null;
  readonly versionOp: OpNumber;
}

/** The item `id` as `pending_items` keeps it, visible or not: the caller decides visibility. */
export async function itemRow(tx: ReadTx, id: string): Promise<ItemRow | undefined> {
  const r = await tx.query<{
    id: string;
    type: string;
    slot_id: string | null;
    target_table: string | null;
    target_row: string | null;
    state: string;
    decision: string | null;
    version_op: unknown;
  }>(
    `SELECT id, type, slot_id, target_table, target_row, state, decision, version_op
     FROM pending_items WHERE id = $1`,
    [id],
  );
  const x = r.rows[0];
  return x === undefined
    ? undefined
    : {
        id: x.id as ItemId,
        type: x.type as ItemType,
        slot: x.slot_id,
        table: x.target_table,
        row: x.target_row,
        state: x.state,
        decision: x.decision,
        versionOp: Number(x.version_op) as OpNumber,
      };
}

/** The indices of the candidates still in an item: `candidates/<k>` of its item events, less those a refresh dropped. */
async function liveIndices(tx: ReadTx, item: string): Promise<number[]> {
  const given = await tx.query<{ path: string }>(
    `SELECT DISTINCT c.path FROM log_events e
     JOIN log_content t ON t.seq = e.seq AND t.path = 'target' AND t.body IS NOT NULL
     JOIN log_content c ON c.seq = e.seq AND c.path LIKE 'candidates/%'
     WHERE e.type IN ('item.created', 'item.merged') AND (t.body::jsonb ->> 'item') = $1`,
    [item],
  );
  // Those a refresh dropped are no longer the item's (09 §5.8 `dropped_candidates`), until a later
  // refresh puts them back (`restored_candidates`): in log order.
  const refreshes = await tx.query<{ body: string }>(
    `SELECT t.body FROM log_events e
     JOIN log_content t ON t.seq = e.seq AND t.path = 'target' AND t.body IS NOT NULL
     WHERE e.type = 'item.refreshed' AND (t.body::jsonb ->> 'item') = $1 ORDER BY e.seq`,
    [item],
  );
  const dropped = new Set<number>();
  for (const x of refreshes.rows) {
    const t = JSON.parse(x.body) as {
      dropped_candidates?: number[];
      restored_candidates?: number[];
    };
    for (const k of t.restored_candidates ?? []) dropped.delete(k);
    for (const k of t.dropped_candidates ?? []) dropped.add(k);
  }
  return given.rows
    .map((x) => Number(x.path.split("/")[1]))
    .filter((k) => !dropped.has(k))
    .sort((a, b) => a - b);
}

/**
 * item_closed (04-contract-types §9): how the item closed, in the shape its details give, the
 * principal named as they are now (an error's details are read, not a receipt: §1.6).
 */
export async function closed(tx: ReadTx, item: string, message: string): Promise<WriteError> {
  const c = await closingOf(tx, item);
  const who = await actorsNow(tx, c.principals);
  const out = c.out((p) => who.get(p));
  // A closed item always has the event that closed it; without one, its state and the log disagree.
  if (!("resolution" in out) && !("superseded" in out)) {
    return new WriteError("internal", "a closed item without the event that closed it", {
      reason: "inconsistent",
    });
  }
  return new WriteError("item_closed", message, {
    reason: "resolution" in out ? "resolved" : "superseded",
    ...out,
  });
}

/** The `target` block and the operation of the item's latest event of type `type`. */
export async function itemEvent(
  tx: ReadTx,
  item: string,
  type: "item.resolved" | "item.superseded",
): Promise<{ op: OpNumber; actor: string; target: Record<string, JsonValue> } | undefined> {
  const r = await tx.query<{ op: unknown; actor: string; body: string }>(
    `SELECT e.op, e.actor, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
     WHERE e.type = $1 AND c.body IS NOT NULL AND (c.body::jsonb ->> 'item') = $2
     ORDER BY e.seq DESC LIMIT 1`,
    [type, item],
  );
  const x = r.rows[0];
  return x === undefined
    ? undefined
    : {
        op: Number(x.op) as OpNumber,
        actor: x.actor,
        target: JSON.parse(x.body) as Record<string, JsonValue>,
      };
}

/**
 * The item version the caller's own receipt gave whole (04-contract §2 «Fallback»): the latest of its
 * operations under the call's task that opened the item. `task_mismatch`: it did so only under
 * another task (or without one). Any item type: the operation is the one whose `item.created`
 * names the item.
 */
export async function itemVerFromOwn(
  tx: ReadTx,
  item: string,
  actor: string,
  task: string | null,
): Promise<
  | { op: OpNumber; restoreCount: number }
  | { reason: "no_read" | "task_mismatch"; readTask?: string | null }
> {
  const r = await tx.query<{ op: unknown; task: string | null }>(
    `SELECT h.seq AS op,
       ${taskOfOperation("h.seq")} AS task
     FROM log_events h
     JOIN log_events c ON c.op = h.seq AND c.type = 'item.created'
     JOIN log_content t ON t.seq = c.seq AND t.path = 'target' AND t.body IS NOT NULL
     WHERE h.actor = $1 AND (t.body::jsonb ->> 'item') = $2 AND ${taskKnown("h.seq")}
     ORDER BY h.seq DESC`,
    [actor, item],
  );
  const same = r.rows.find((x) => (x.task ?? null) === task);
  if (same !== undefined) {
    // The version as that receipt gave it: with the restore count of its time (the latest restore
    // or import event before it), so a receipt from before a restore or an import does not bind
    // the item now (04-contract §15: `restored`).
    const { restoreCount } = await restorePoint(tx, { before: Number(same.op) });
    return { op: Number(same.op) as OpNumber, restoreCount };
  }
  const other = r.rows[0];
  return other !== undefined
    ? { reason: "task_mismatch", readTask: other.task ?? null }
    : { reason: "no_read" };
}

/** The result of a decision, read back from the log (the original one, for a repeated request). */
async function readResolution(
  tx: ReadTx,
  op: OpNumber,
  o: {
    readonly slot: SlotRow;
    readonly restoreCount: number;
    readonly replayed: boolean;
    /** A first receipt's derived writes, in memory (a replay has only the log). */
    readonly derived?: readonly DerivedWrite[];
    /** A first receipt's affected reads (a replay leaves them out). */
    readonly affected?: AffectedReads;
    /** Whether the caller can see a table: what the receipt lists is filtered by it. */
    readonly visible: (id: TableId) => boolean;
    /** Where this resolution's effect is handed back (log/effect.ts). */
    readonly effectSlot?: EffectSlot;
  },
): Promise<ResolveReceipt> {
  const head = await tx.query<{ type: string; body: string | null }>(
    `SELECT e.type, c.body FROM log_events e LEFT JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
     WHERE e.seq = $1`,
    [op],
  );
  const h = head.rows[0];
  if (h === undefined || h.type !== "item.resolved" || h.body === null) {
    throw new WriteError("internal", "the operation is not a decision", { reason: "inconsistent" });
  }
  const t = JSON.parse(h.body) as { item: ItemId; decision: ResolveDecision; item_op?: number };
  const item = await itemRow(tx, t.item);
  // take_previous: what the item's details listed it would take back, at the version the decision
  // bound (its contents are in the log: a replay reads the same, nothing judged again).
  let previous: { seq: number; actor: Actor; fields: string[] }[] | undefined;
  // The writes reverted are named by the item's entries: one a deletion took since, and the list is
  // not given (04-contract §14 «A replay after a deletion»).
  let previousTaken = false;
  const versions = await slotVersions(tx, o.slot.slot);
  const sv = versionAt(versions, op as unknown as Seq);
  let dropped: string[] = [];
  if (t.decision === "confirm" && item?.type === "awaiting_confirmation") {
    const undone = await undoneByItem(tx, t.item);
    if (undone !== undefined && item.table !== null && item.row !== null)
      dropped = await droppedFieldsOf(tx, {
        slot: o.slot.slot,
        table: item.table,
        row: item.row,
        sv,
        from: undone,
        to: undone,
      });
  }
  if (t.decision === "take_previous" && t.item_op !== undefined && item?.table != null) {
    const e = (await itemEntries(tx, [t.item], t.item_op)).get(t.item);
    previousTaken =
      o.replayed &&
      (await takenOf(tx, t.item_op as OpNumber, [], [t.item])).entries(t.item, "impact");
    if (e !== undefined && !previousTaken) {
      // In the version the decision was taken in, as the item's details had it then.
      const table = versions
        .find((v) => v.sv === sv)
        ?.compiled.tables.find((x) => x.id === item.table);
      const shown = entriesOnFields(
        e,
        (id) => table?.kind === "base" && table.fields.some((f) => f.id === id),
      );
      if (e.mergeBase !== undefined && item.row !== null)
        dropped = await droppedFieldsOf(tx, {
          slot: o.slot.slot,
          table: item.table,
          row: item.row,
          sv,
          from: e.mergeBase + 1,
          to: op - 1,
          ...(table?.kind === "base" && table.time.type === "state" ? { within: e.scope } : {}),
        });
      const writers = [...e.actorOfOp.values()];
      const names = await actorsAsOf(tx, [...new Set(writers)], op);
      // As the details name them (pending `revertedOut`), with the writers as of this operation.
      previous = revertedOut(
        shown,
        {
          field: (id) => table?.fields.find((f) => f.id === id)?.name ?? id,
          interval: () => ({}),
          actor: (p): Actor => names.get(p) ?? { kind: "user", id: p, name: p },
          value: (v) => v,
          isState: true,
        },
        shown.impact,
      );
    }
  }
  // The current definition and names: a resolve names no version (04-contract-types
  // `ResolveParams` has no `sv`), so the write it triggers is in the version current then, the one
  // in effect at its operation; a replay reads in that one too (`readReceipt`), and the two agree.
  const read = await readReceipt(tx, op, {
    compiled: o.slot.compiled,
    slotName: o.slot.name,
    restoreCount: o.restoreCount,
    replayed: o.replayed,
    visible: o.visible,
  });
  const write =
    read !== undefined && read.replayed !== true && o.derived !== undefined
      ? withDerived(read, o.derived, o.slot.compiled, o.slot.name)
      : read;
  // `write` is of the kind `replayed` says: `readReceipt` was asked by the same flag.
  const receipt = {
    id: t.item,
    type: item?.type ?? "conflict",
    decision: t.decision,
    item_ver: itemVer(t.item, op, o.restoreCount),
    status: "resolved",
    ...(write !== undefined
      ? {
          write: {
            seq: write.seq,
            sv: write.sv,
            ops: write.ops,
            derived: write.derived,
            derived_total: write.derived_total,
            pending: write.pending,
            superseded: write.superseded,
            ...(o.affected !== undefined ? { affected_reads: o.affected } : {}),
            ...(write.premise_affected !== undefined
              ? { premise_affected: write.premise_affected }
              : {}),
            ...omittedWith(write.omitted, previousTaken),
          },
        }
      : {}),
    ...(previous !== undefined ? { reverted_by_previous: previous } : {}),
    ...(dropped.length > 0 ? { dropped_fields: dropped } : {}),
    ...(o.replayed ? { replayed: true as const } : {}),
  } as ResolveReceipt;
  // Its effect for the call records (log/effect.ts), handed back explicitly: this resolution's own
  // operation, not one read off its item's version (a later change of the item renews it); a
  // replay's restore count is its operation's time's, not the count now.
  if (o.effectSlot !== undefined) {
    o.effectSlot.effect = {
      effect: o.replayed ? "replayed" : "appended",
      seq: op,
      restores: o.replayed ? await restoresAt(tx, op) : o.restoreCount,
      ...(write !== undefined ? { status: write.status } : {}),
    };
  }
  return receipt;
}

/** The triggered write's `omitted`, with `deleted_content` when the resolution left some out too. */
const omittedWith = (
  omitted: WriteReceipt["omitted"],
  taken: boolean,
): Pick<WriteReceipt, "omitted"> =>
  taken && omitted?.includes("deleted_content") !== true
    ? { omitted: [...(omitted ?? []), "deleted_content"] }
    : omitted !== undefined
      ? { omitted }
      : {};

/**
 * The item version a decision binds (04-contract §6; §2 «Fallback»): the one brought back, or else the
 * latest the caller read of the item or had whole in its own receipt, under the call's task (an
 * `item_ver_fallback` warning says which). None: read first (`read_first`). Not the item's current
 * version: `confirmation_mismatch`, without its detail (the ops entry adds it). Any item type.
 */
export async function boundItemVer(
  tx: ReadTx,
  input: Pick<WriteInput, "actor" | "reads" | "readsUnrecorded">,
  item: ItemRow,
  given: { op: OpNumber; restoreCount: number } | undefined,
  task: string | null,
  restore: number,
): Promise<ResolveWarning[]> {
  const actor = input.actor;
  const current = { op: item.versionOp, restoreCount: restore };
  const warnings: ResolveWarning[] = [];
  let seen = given;
  // A caller whose reads are not recorded falls back on nothing (WriteInput `readsUnrecorded`).
  if (seen === undefined && input.readsUnrecorded === true)
    throw readFirst({ reason: "no_read" }, { target: "item", ref: item.id }, task, "item_ver");
  if (seen === undefined) {
    const read = await lastRead(tx, input.reads, { actor, task, kind: "item", target: item.id });
    const own = await itemVerFromOwn(tx, item.id, actor, task);
    if (read !== undefined && (!("op" in own) || read.op >= own.op)) {
      seen = { op: read.op as OpNumber, restoreCount: read.restoreCount };
      warnings.push({
        code: "item_ver_fallback",
        item_ver: itemVer(item.id, read.op, read.restoreCount),
        read: read.read,
      });
    } else if ("op" in own) {
      seen = { op: own.op, restoreCount: own.restoreCount };
      warnings.push({
        code: "item_ver_fallback",
        item_ver: itemVer(item.id, own.op, own.restoreCount),
      });
    } else {
      const other =
        own.reason === "task_mismatch"
          ? { readTask: own.readTask ?? null }
          : await readUnderAnotherTask(tx, actor, task, "item", item.id).then((x) =>
              x === undefined ? undefined : { readTask: x.task },
            );
      throw readFirst(
        other !== undefined
          ? { reason: "task_mismatch", readTask: other.readTask }
          : { reason: "no_read" },
        { target: "item", ref: item.id },
        task,
        "item_ver",
      );
    }
  }
  if (seen.op !== current.op || seen.restoreCount !== current.restoreCount) {
    throw new WriteError("confirmation_mismatch", "the item changed since it was read", {
      reason: seen.restoreCount !== current.restoreCount ? "restored" : "changed",
      current: {
        id: item.id,
        type: item.type,
        item_ver: itemVer(item.id, current.op, current.restoreCount),
      },
    });
  }
  return warnings;
}

/** The intent of the `write.base` event `event` on the row (`update` when there is none). */
function intentOf(
  work: { events: readonly { header: { seq: number }; blocks: Record<string, unknown> }[] },
  event: number,
) {
  const e = work.events.find((x) => x.header.seq === event);
  return ((e?.blocks["target"] as { intent?: string } | undefined)?.intent ?? "update") as
    | "insert"
    | "update"
    | "correct"
    | "revoke";
}

/** A conflict or awaiting item's decision as judge takes it. */
function decisionInput(
  decision: ResolveDecision,
  base: { op: OpNumber; index: number; event: Seq; ruleset: number; policy: number },
  tracked: TrackedItem,
  candidate: number | undefined,
): JudgeInput {
  const unit = tracked.unit as Unit;
  if (decision === "confirm" || decision === "reject")
    return { ...base, kind: decision, target: tracked.origin };
  if (decision === "take_candidate")
    return {
      ...base,
      kind: "take_candidate",
      unit,
      candidates: liveCandidates(tracked),
      take: tracked.cands[candidate as number] as Seq,
    };
  if (decision === "keep_effective" || decision === "take_previous")
    return { ...base, kind: decision, unit, candidates: liveCandidates(tracked) };
  throw new Error(`not a conflict or awaiting decision: ${decision}`);
}

/**
 * Whether `actor` undoing `n` now would take effect as it is written: not refused, and not waiting
 * for a confirmation, the user's for what another principal wrote included (`other_writer`,
 * 04-contract §5.1). A pending deletion that affects the row refused the decision before.
 */
async function undoTakesEffect(
  tx: ReadTx,
  state: RowWork["state"],
  n: OpNumber,
  base: Pick<UndoInput, "op" | "index" | "event" | "ruleset" | "policy">,
  slot: { readonly confirmsOthers: boolean },
  actor: string,
): Promise<boolean> {
  const input: UndoInput = {
    ...base,
    kind: "undo",
    seen: (base.op - 1) as OpNumber,
    seenExplicit: true,
    target: n,
  };
  let judgement: Judgement;
  try {
    judgement = judgeOp(state, input).judgement;
  } catch (e) {
    if (e instanceof JudgeError) return false;
    throw e;
  }
  if (judgement.record.kind !== "undo" || judgement.record.status !== "applied") return false;
  if (!slot.confirmsOthers || !isRestricted(actor)) return true;
  const { removes, judgeOnly } = removedBy(state, judgement, input);
  const writers = [...new Set([...writersOf(removes), ...judgeOnly])];
  const actors = await actorsOf(tx, writers);
  return writers.every((w) => (actors.get(w) ?? actor) === actor);
}

/**
 * A candidate taken, or a write confirmed, that would leave a required field out where the entity
 * has no value (05-time «Intervals without a value»), with the ways on; the item stays open.
 */
function decisionGap(
  decision: "take_candidate" | "confirm",
  details: readonly WriteValidationDetail[],
): WriteError {
  // Undone where it left only some of the stretches, the others would still refuse the decision.
  const undo = details.every((d) => d.revoked_by !== undefined)
    ? "undo the revoke that left it without one (revoked_by) and decide again, "
    : "";
  const keep = decision === "confirm" ? "reject" : "keep_effective";
  return new WriteError(
    "validation_failed",
    `the entity has no value there, and this decision does not give the required field; nothing was written: ${undo}keep the value in effect (${keep}), or write it anew with the field`,
    { reason: "write", decision, details },
  );
}

/** Resolves the pending item the request names, in `tx`; returns the decision's result. */
export async function resolveInTx(tx: Tx, input: WriteInput): Promise<ResolveReceipt> {
  const { actor, now } = input;
  const normalized = normalizeResolve(input.params);
  if (!normalized.ok) throw requestFailure(normalized.error);
  const req = normalized.request;
  const task = req.task ?? input.task;
  const restore = await restoreCount(tx);
  const slots = await readSlots(tx);

  // The request key in its window.
  const rk = requestKeyOf(actor, task, req.requestKey);
  const hit = await findRequest(tx, rk, now, input.windows);
  const item = await itemRow(tx, req.id);
  const slot = slots.find((s) => s.slot === item?.slot);
  const visible =
    item !== undefined &&
    slot !== undefined &&
    item.table !== null &&
    writable(input.visibility, slot.slot, item.table);
  // What the caller can see, for what a receipt lists (`premise_affected.rows`) and for refs: the
  // tables in range, as the write path takes them (04-contract «Names are resolved only within the visible range»).
  const visibleSlots = await visibleSlotRows(tx, input.visibility);
  const inRange = tableInRange(visibleSlots);
  if (hit !== undefined) {
    // A decision taken on this item by this caller: out of range now when a user session narrowed
    // the caller's range since (04-contract §12, `resolve` step 1): refused as an item that does
    // not exist, its result not replayed.
    if (!visible)
      throw new WriteError("not_found", "no such item", { reason: "item", param: "id" });
    return readResolution(tx, hit, {
      ...(input.effect !== undefined ? { effectSlot: input.effect } : {}),
      slot,
      restoreCount: restore,
      replayed: true,
      visible: inRange,
    });
  }
  if (!visible || item.row === null || item.table === null) {
    throw new WriteError("not_found", "no such item", { reason: "item", param: "id" });
  }

  // A closed item: the same decision again is a repeat, any other is refused.
  if (item.state === "resolved") {
    const done = await itemEvent(tx, item.id, "item.resolved");
    if (done === undefined) {
      throw new WriteError("internal", "a resolved item without its decision", {
        reason: "inconsistent",
      });
    }
    const was = done.target as { decision: string; candidate?: number };
    // The candidate the request names, as an open item would take it: left out, the only one
    // still in the item; left out among several, none (an open item would refuse it,
    // `candidate_required`).
    const live = req.decision === "take_candidate" ? await liveIndices(tx, item.id) : [];
    const named =
      req.decision !== "take_candidate"
        ? undefined
        : (req.candidate ?? (live.length === 1 ? live[0] : undefined));
    const same =
      was.decision === req.decision &&
      (req.decision !== "take_candidate" || (named !== undefined && named === was.candidate));
    if (same)
      return readResolution(tx, done.op, {
        ...(input.effect !== undefined ? { effectSlot: input.effect } : {}),
        slot,
        restoreCount: restore,
        replayed: true,
        visible: inRange,
      });
    throw await closed(tx, item.id, "the item was resolved another way");
  }
  if (item.state !== "open") throw await closed(tx, item.id, "the item was superseded");

  // Step 3 (04-contract `resolve`): an item whose target a pending deletion affects takes no
  // decision in the grace period, a deletion's and a schema change's own aside; before the
  // decision and the item version are checked, nothing appended.
  // (A deletion's own item is not one of these: it is not resolved here in this version.)
  if (item.type !== "schema_change") {
    const blocked = (await readPendingTargets(tx)).on(item.table, item.row);
    if (blocked !== undefined) {
      const table = slot.compiled.tables.find((t) => t.id === item.table);
      throw new WriteError(
        "invalid_argument",
        PENDING_DELETION_TARGET,
        pendingDeletionTargetDetail("id", {
          table: `${slot.name}.${table?.name ?? ""}`,
          isState: table?.kind === "base" && table.time.type === "state",
          row: item.row,
          blocked,
        }),
      );
    }
  }

  // The decision fits the item's type.
  if (!(DECISIONS_OF[item.type] ?? []).includes(req.decision)) {
    // Not reached: schema_change items are resolved elsewhere (see LATER).
    if ((LATER[item.type] ?? []).includes(req.decision)) {
      throw new WriteError("not_in_this_version", "not in this version", {
        reason: "value",
        param: "decision",
        value: req.decision,
      });
    }
    // The decisions it does take, as the error names them (04-contract-types §9 `allowed_values`).
    throw new WriteError("invalid_argument", "the item does not take this decision", {
      reason: "malformed",
      param: "decision",
      allowed_values: [...(DECISIONS_OF[item.type] ?? [])],
    });
  }

  // The item version the decision binds (04-contract §6): brought back, or the latest the caller
  // read or had whole in its own receipt.
  const warnings = await boundItemVer(tx, input, item, req.itemVer, task, restore);

  // The row and the item on it.
  const table = slot.compiled.tables.find((t) => t.id === item.table && t.kind === "base") as
    | CompiledBaseTable
    | undefined;
  // An open item on a table the current version does not have: the switch dropping it supersedes
  // its items (01-objects «Schema switch»), so the log is at odds with itself.
  if (table === undefined)
    throw new WriteError(
      "internal",
      `an open item on table ${String(item.table)}, not in the slot`,
      {
        reason: "inconsistent",
      },
    );
  const shape = tableShape(table);
  const isState = shape.kind === "state";
  const ctx: RowContext = {
    table: table.id as TableId,
    target: isState ? { entity: item.row as EntityId } : { row: item.row as RowId },
    shape,
    granularity: table.time.type === "state" ? table.time.granularity : "date",
  };
  // A flagged item's decision (01-objects «Execution semantics of each decision»): not one of the row's tracked items.
  const flagged = item.type === "flagged" ? (req.decision as "keep" | "revoke") : undefined;
  const work = await loadRow(tx, ctx, "id");
  const tracked = work.items.find((x) => x.item === item.id);
  if (tracked === undefined && flagged === undefined) {
    throw new WriteError("internal", "an open item not on its row", { reason: "inconsistent" });
  }

  // `confirm` of an undo or revoke a connection proposed that would remove what another principal
  // wrote, under `undo_revoke_others: user_confirms`: a user session's only (decision record
  // undo-of-another-writer-by-policy.md §3), judged on the state now, in this transaction. Not one
  // nobody can confirm now: the judgement below says so, as the item's details do
  // (`usersOnlyDecisions`).
  const undone = req.decision === "confirm" ? await undoneByItem(tx, item.id) : undefined;
  const tail = ((await readTail(tx))?.seq ?? 0) as OpNumber;
  if (
    req.decision === "confirm" &&
    tracked !== undefined &&
    isRestricted(actor) &&
    confirmRefused(work.state, undone, tracked, nextOp(tail, slot.policyVersion)) === undefined &&
    (await confirmIsUsersOnly(tx, work.state, tracked, tail, slot.confirmsOthers))
  ) {
    throw new WriteError(
      "insufficient_scope",
      "confirming this needs the user: it would remove what another writer wrote",
      { required_scope: "user_session" },
    );
  }

  // `take_candidate`: which candidate (04-contract `resolve`).
  let candidate: number | undefined;
  if (req.decision === "take_candidate") {
    // A conflict item's decision: the item is a tracked one (checked above).
    const t = tracked as TrackedItem;
    const cands = t.cands;
    const n = cands.length;
    // The candidates still in the item, by index: one a refresh dropped is not (09 §5.8).
    const live = cands.flatMap((e, index) =>
      t.dropped?.has(index) === true ? [] : [{ e, index }],
    );
    if (req.candidate === undefined && live.length > 1) {
      const ops = await tx.query<{ seq: unknown; op: unknown; actor: string }>(
        "SELECT seq, op, actor FROM log_events WHERE seq = ANY($1)",
        [cands] as never,
      );
      const by = new Map(ops.rows.map((x) => [Number(x.seq), x]));
      // The writers as they are now, as the item's details give them (04-contract-types §1.6).
      const who = await actorsNow(
        tx,
        ops.rows.map((x) => x.actor),
      );
      throw new WriteError("invalid_argument", "several candidates: name one", {
        reason: "candidate_required",
        param: "candidate",
        candidate_choices: live.map(({ e, index }) => ({
          index,
          seq: Number(by.get(e)?.op ?? e),
          actor: who.get(by.get(e)?.actor ?? ""),
        })),
      });
    }
    candidate = req.candidate ?? live[0]?.index ?? 0;
    if (candidate >= n || t.dropped?.has(candidate) === true) {
      throw new WriteError("invalid_argument", "no such candidate", {
        reason: "index_out_of_range",
        param: "candidate",
      });
    }
  }

  // The confirmation: the item's entries as read (09 §5.8, computed on appending).
  const hash = confirmationHash(await entryChecksums(tx, item.id));
  if (hash === "removed") {
    throw new WriteError(
      "internal",
      "resolving an item whose entries were deleted is not implemented",
      {
        reason: "not_implemented",
      },
    );
  }

  // The decision, judged on the row's state.
  const op = (((await readTail(tx))?.seq ?? 0) + 1) as OpNumber;
  const triggers =
    ["take_candidate", "take_previous", "confirm"].includes(req.decision) || flagged === "revoke";
  // Sources (09 §4.3): each evidence segment, then the request itself as an `api_call` when it
  // has a note, or when it triggers a write and has no evidence. The triggered write's own items
  // take the evidence as their value sources, or else the `api_call`.
  // A `source_ref` segment is the source it names, with no event of its own (04-contract §3).
  const evidence = await placeEvidence(
    tx,
    req.evidence.map((segment, k) => ({ segment, param: `evidence/${k}` })),
    {
      slot: slot.slot,
      visibleSlots: new Set((await visibleSlotRows(tx, input.visibility)).map((s) => s.slot)),
    },
  );
  const evidenceSeqs = [...new Set(evidence.seqsFrom(op + 1))];
  const apiCall = req.note !== undefined || (triggers && req.evidence.length === 0);
  const apiCallSeq = (op + 1 + evidence.fresh.length) as Seq;
  const nSources = evidence.fresh.length + (apiCall ? 1 : 0);
  const sourceSeqs = [...evidenceSeqs, ...(apiCall ? [apiCallSeq] : [])];
  // The value sources of the triggered write's own values. Not used in this version: the items of a
  // decision's write are carried (their sources the carried items'); a value of the decision's own
  // comes with migration_diff's `set` (later).
  const valueSources = req.evidence.length > 0 ? evidenceSeqs : sourceSeqs;
  const event = (op + 1 + nSources) as Seq;
  const base = { op, index: 0, event, ruleset: RULESET, policy: slot.policyVersion };
  // "Now" as a write takes it: the day, or the instant on a state table by the instant.
  const nowPoint = (ctx.granularity === "date" ? todayIn(now, slot.timezone) : now) as never;
  const judgeInput: JudgeInput | undefined =
    flagged === "keep"
      ? undefined
      : flagged === "revoke"
        ? // The whole row revoked, on the item's version as the decision binds it.
          { ...base, kind: "revoke", seen: (op - 1) as OpNumber, seenExplicit: true, now: nowPoint }
        : decisionInput(req.decision, base, tracked as TrackedItem, candidate);
  let judged: ReturnType<typeof judgeOp> | undefined;
  try {
    judged = judgeInput === undefined ? undefined : judgeOp(work.state, judgeInput);
  } catch (e) {
    // A decision has no ops: its triggered write's failures name no op and no `ops/…` parameter.
    // `no_value_now` (a correction without an interval, no value "now") is not reached here in
    // this version: a taken candidate keeps the interval its write resolved, it is not resolved
    // again at "now", so a gap there is `required_in_gap`. judgeFailure gives its field by name.
    if (e instanceof JudgeError) {
      const at = { slot: slot.name, table, id: item.row as string };
      const { gaps } = e.detail as { gaps?: readonly GapEntry[] };
      if (
        e.reason === "validation_failed" &&
        gaps !== undefined &&
        (req.decision === "take_candidate" || req.decision === "confirm")
      ) {
        const now: Limit = { upTo: (op - 1) as OpNumber };
        const undoable = new Set<OpNumber>();
        for (const n of new Set(gapsByRevoke(work.state, gaps, now).map((g) => g.revokedBy)))
          if (n !== undefined && (await undoTakesEffect(tx, work.state, n, base, slot, actor)))
            undoable.add(n);
        const told = gapsByRevoke(work.state, gaps, now, (n) => undoable.has(n));
        throw decisionGap(req.decision, gapDetails(told, at));
      }
      // An undo that waited, of what a deletion made the first creation since: the item stays open.
      // What it would take from the row (`LostError`) says so itself.
      if (
        req.decision === "confirm" &&
        e.detail["reason"] === "undo_target" &&
        !(e instanceof LostError)
      )
        throw new WriteError(
          "invalid_argument",
          "what this would undo is now the first creation, which cannot be undone: reject the item; to change a value, write it, and to have the row or entity gone, revoke it",
          { ...e.detail, param: "decision" },
        );
      // A decision has no op to name the parameter under.
      if (e instanceof LostError) {
        const empty = byFieldName(e.lost, at.table).fields;
        throw new WriteError("invalid_argument", e.message, {
          ...e.detail,
          ...(empty !== undefined ? { empty_fields: empty } : {}),
        });
      }
      throw judgeFailure(e, at);
    }
    throw e;
  }
  const j = judged?.judgement;
  // The four resolutions that take away what another principal wrote (decision record
  // undo-of-another-writer-by-policy.md §2, §2.2): under `undo_revoke_others: user_confirms` in this
  // resolve's policy, a connection's `take_candidate`, `take_previous` or a flagged item's `revoke`
  // that would remove a stretch someone else wrote is a user session's only. Judged here, on the
  // state now, against the caller.
  if (
    judged !== undefined &&
    slot.confirmsOthers &&
    isRestricted(actor) &&
    (req.decision === "take_candidate" ||
      req.decision === "take_previous" ||
      flagged === "revoke") &&
    (await takesOthers(tx, work.state, judged.state, {
      decision: req.decision,
      existence: tracked !== undefined && tracked.unit === "existence",
      caller: actor,
      op,
    }))
  ) {
    throw new WriteError(
      "insufficient_scope",
      "this needs the user: it would remove what another writer wrote",
      { required_scope: "user_session" },
    );
  }
  // The ref fields the decision's write gives (a taken candidate, a confirmed write): their targets
  // now, as a write's (refs.ts). Refused, the item stays as it is.
  const refs = await refProblems(tx, {
    slot: slot.name,
    table,
    tableOf: (id) =>
      slot.compiled.tables.find((t) => t.id === id && t.kind === "base") as
        | CompiledBaseTable
        | undefined,
    items: j === undefined ? [] : givenItems(j.record),
    known: (id) =>
      id === item.row ? { table: table.id as TableId, state: work.state } : undefined,
    inRange: visibleSlots,
    stored: new Map(),
    at: { upTo: (op - 1) as OpNumber },
  });
  if (refs.length > 0) {
    throw new WriteError("validation_failed", "a ref field's target is not there", {
      reason: "write",
      details: refs,
    });
  }
  // Confirming a revert proposal that would write nothing is not reached: an item whose undo, judged
  // again, has nothing to write back and nothing to hide is closed by the write that leaves it so,
  // in that write's transaction (../write/pipeline.ts `nothingToRevert`; 04-write-and-read
  // «Undoing a write (undo)»). Refused rather than recorded as an empty write.
  if (
    j?.record.kind === "confirm" &&
    j.record.revert !== undefined &&
    j.record.items.length === 0
  ) {
    throw new WriteError("internal", "an awaiting undo with nothing to revert is still open", {
      reason: "inconsistent",
    });
  }
  // A row that gave its key up exists again by no decision (04-write-and-read
  // «Adding keys to rows that have none»): confirming an undo that restores it, taking a candidate that would.
  if (
    judged !== undefined &&
    table.time.type !== "state" &&
    work.state.revoked(EVERYTHING) &&
    !judged.state.revoked(EVERYTHING)
  ) {
    const holder = await yieldedTo(tx, table.id, item.row as string);
    if (holder !== undefined) throw keyTransferred(undefined, holder);
  }
  if (judged !== undefined) work.state = judged.state;
  // The intent the triggered write carries on (09 §6.1 «Intent»): the taken candidate's write, the
  // proposal's, or for `take_previous` the write of the latest entry its revert takes back; a
  // flagged item's revoke is a revoke.
  const r = j?.record;
  const intent =
    flagged !== undefined
      ? "revoke"
      : r?.kind === "take_previous"
        ? r.revert.entries.length === 0
          ? "update"
          : intentOf(work, Math.max(...r.revert.entries.map((x) => x.event)))
        : r?.kind === "take_candidate"
          ? intentOf(work, r.take)
          : intentOf(work, (tracked as TrackedItem).origin);
  const enc = encodeResolution(ctx, j, {
    ...(flagged !== undefined ? { flagged } : {}),
    item: item.id,
    ...(candidate !== undefined ? { candidate } : {}),
    intent,
    sv: slot.sv,
    itemOp: item.versionOp,
    restoreCount: restore,
    sources: valueSources,
  });

  // The events: the decision, its sources, the write it triggers, then the other items on the row.
  const freshIds = evidence.fresh.map(() => input.newId("source"));
  // Each segment by its source's ID: a new one's, or the one a `source_ref` names.
  let freshAt = 0;
  const evidenceIds = req.evidence.map((ev) =>
    ev.kind === "source_ref" ? ev.id : (freshIds[freshAt++] as string),
  );
  const sources: NewEvent[] = [
    ...evidence.fresh.map((ev, k) => evidenceSource(ev, slot.slot, freshIds[k] as string)),
    ...(apiCall
      ? [
          {
            type: "source.recorded" as const,
            slot: slot.slot,
            blocks: {
              target: {
                source_id: input.newId("source"),
                kind: "api_call",
                level: "agent_inferred",
              },
              // The decision as asked, without the evidence's content: each segment is a source of
              // its own, named here by its ID (09 §5.4 `request`).
              request: {
                id: req.id,
                decision: req.decision,
                ...(req.candidate !== undefined ? { candidate: req.candidate } : {}),
                ...(req.note !== undefined ? { note: req.note } : {}),
                ...(evidenceIds.length > 0 ? { evidence: evidenceIds } : {}),
              },
            } as never,
          },
        ]
      : []),
  ];
  const opEvents: NewEvent[] = [];
  // The item the decision closes gets nothing more in this request (one set of contents).
  if (tracked !== undefined) work.items.splice(work.items.indexOf(tracked), 1);
  if (enc.base !== undefined) {
    opEvents.push({ type: "write.base", slot: slot.slot, blocks: enc.base as never });
    work.lastBase = event;
    const before = { upTo: (op - 1) as OpNumber, request: { op, below: 0 } };
    const after = { upTo: (op - 1) as OpNumber, request: { op, below: 1 } };
    for (const t of work.items) {
      if (reaches(work.state, before, after, t.unit, reachScope(work.state, t)))
        t.reachedBy = event;
    }
  }
  // High impact ②: a decision changing a referrer (taking a candidate that points a ref elsewhere,
  // confirming a revoke of a referrer) refreshes the items on the targets, as a write does.
  const self = work.ctx.target;
  const rows = new Map<string, RowWork>([
    [("row" in self ? self.row : self.entity) as string, work],
  ]);
  await refreshReferenced(tx, rows, { tables: slot.compiled.tables, op });
  await settleItems(tx, rows.values(), {
    op,
    slot: slot.slot,
    writer: input,
    task,
    restore,
    events: opEvents,
  });
  // Other flagged items listing the row the decision's write wrote (../write/flagged.ts); the item
  // decided is closed by the decision.
  if (enc.base !== undefined && "row" in ctx.target) {
    const flagged = await settleFlagged(tx, {
      slot: slot.slot,
      tableOf: (id) =>
        slot.compiled.tables.find((t) => t.id === id && t.kind === "base") as
          | CompiledBaseTable
          | undefined,
      written: [
        {
          table: ctx.table,
          row: ctx.target.row,
          state: work.state,
          lastBase: event,
          bases: [{ index: 0, seq: event }],
        },
      ],
      op,
      opCount: 1,
      boundary: (i) => ({ upTo: (op - 1) as OpNumber, request: { op, below: i } }),
      except: item.id,
    });
    // A decision opens no flagged item: nothing to leave unopened.
    opEvents.push(...flagged.events);
  }
  const head: NewEvent = {
    type: "item.resolved",
    slot: slot.slot,
    blocks: {
      ctx: {
        now,
        today: todayIn(now, slot.timezone),
        ruleset_version: RULESET,
        policy_version: slot.policyVersion,
      },
      ...(task !== null ? { task } : {}),
      ...rk.block,
      target: enc.target,
      ...(sourceSeqs.length > 0 ? { op_sources: sourceSeqs } : {}),
      ...(hash !== undefined ? { confirmation: { hash } } : {}),
    } as never,
  };
  // Appended and applied; the derived tables the triggered write reaches refreshed in the same
  // transaction (K5).
  let step: Awaited<ReturnType<typeof appendWithDerived>>;
  try {
    step = await appendWithDerived(tx, {
      actor,
      now,
      events: [head, ...sources, ...opEvents],
      schema: slot.compiled,
      newPartitionId: () => input.newId("partition") as PartitionId,
    });
  } catch (e) {
    if (e instanceof ApplyError) {
      throw new WriteError("internal", "the decision could not be applied", internalDetailOf(e));
    }
    throw e;
  }
  if (step.prepared.op !== op) {
    throw new WriteError("internal", "the operation's numbers are not as planned");
  }
  const out = await readResolution(tx, op, {
    ...(input.effect !== undefined ? { effectSlot: input.effect } : {}),
    slot,
    restoreCount: restore,
    replayed: false,
    derived: step.derived,
    ...(step.impact !== undefined ? { affected: await affectedReadsOf(tx, step.impact) } : {}),
    visible: inRange,
  });
  return warnings.length > 0 ? { ...out, warnings } : out;
}

/**
 * Testing: for an open awaiting revert proposal, the revert entries its undo judged again now and
 * its confirmation judged now list (pipeline.ts `revertEntriesNow`); undefined for another item.
 */
export async function revertEntriesOf(
  tx: Tx,
  id: string,
): Promise<ReturnType<typeof revertEntriesNow> | undefined> {
  const item = await itemRow(tx, id);
  if (item === undefined || item.state !== "open" || item.row === null || item.table === null)
    return undefined;
  const slot = (await readSlots(tx)).find((x) => x.slot === item.slot);
  const table = slot?.compiled.tables.find((t) => t.id === item.table && t.kind === "base") as
    | CompiledBaseTable
    | undefined;
  if (table === undefined) return undefined;
  const shape = tableShape(table);
  const isState = shape.kind === "state";
  const work = await loadRow(
    tx,
    {
      table: table.id as TableId,
      target: isState ? { entity: item.row as EntityId } : { row: item.row as RowId },
      shape,
      granularity: table.time.type === "state" ? table.time.granularity : "date",
    },
    "id",
  );
  const tracked = work.items.find((x) => x.item === item.id);
  if (tracked === undefined) return undefined;
  // The last operation's number, as the pipeline judges a refresh (`upTo` is an operation number;
  // the tail's seq is an event's, past it by the operation's other events).
  const last = await tx.query<{ op: unknown }>("SELECT max(op) AS op FROM log_events");
  const upTo = Number(last.rows[0]?.op ?? 0) as OpNumber;
  return revertEntriesNow(work.state, tracked, upTo);
}

/**
 * The writers of the stretches a resolution (`take_candidate`, `take_previous`, a flagged item's
 * `revoke`) taking the row from `before` to `after` would remove (decision record
 * undo-of-another-writer-by-policy.md §2: a candidate that is a modification only overwrites values;
 * revokes it lifts count on an item whose target is the row's existence). An operation with no
 * actor in the log (one of the request now being written) is `caller`'s; none: empty.
 */
async function writersRemoved(
  tx: ReadTx,
  before: RowWork["state"],
  after: RowWork["state"],
  o: { decision: string; existence: boolean; caller: string | undefined; op: OpNumber },
): Promise<Set<string>> {
  const ops = removedByChange(
    before,
    after,
    { upTo: (o.op - 1) as OpNumber },
    { upTo: o.op },
    {
      values: o.decision === "take_candidate" ? "to_no_value" : "any_change",
      lifts: o.decision !== "take_candidate" || o.existence,
    },
  );
  if (ops.length === 0) return new Set();
  const writers = await actorsOf(tx, ops);
  const out = new Set<string>();
  for (const x of ops) {
    const w = writers.get(x) ?? o.caller;
    if (w !== undefined) out.add(w);
  }
  return out;
}

/** Whether such a resolution removes a stretch someone but `caller` wrote (§2.2, §2.3). */
async function takesOthers(
  tx: ReadTx,
  before: RowWork["state"],
  after: RowWork["state"],
  o: { decision: string; existence: boolean; caller: string; op: OpNumber },
): Promise<boolean> {
  return [...(await writersRemoved(tx, before, after, o))].some((w) => w !== o.caller);
}

/**
 * Whether the item `id`'s resolution, answered again to a request for `decision` (its request key
 * or explicit idempotency key hit, or the same decision on a resolved item, a repeat), may have been
 * a decision of its `user_session_only` when it was taken. The log does not record which decisions
 * were reserved then; so, conservatively: the item is resolved with `decision`, by a user principal
 * (a connection is never given one), and the slot's policy reserves decisions of that kind (now,
 * or for an awaiting item, ever). For a caller that takes none of them (the web viewer's session,
 * ../ops/resolve.ts `usersOnlyRefused`): refused, never replayed to it, though its own retry of a
 * decision it could take in such a slot is refused too. Read only.
 */
export async function resolvedMayBeUsersOnly(
  tx: ReadTx,
  id: string,
  decision: string,
): Promise<boolean> {
  const item = await itemRow(tx, id);
  if (item === undefined || item.state !== "resolved") return false;
  const done = await itemEvent(tx, id, "item.resolved");
  if (done === undefined || (done.target as { decision?: unknown }).decision !== decision)
    return false;
  if (isRestricted(done.actor)) return false;
  const slot = (await readSlots(tx)).find((x) => x.slot === item.slot);
  if (slot === undefined) return false;
  switch (item.type) {
    case "schema_change":
      return decision === "confirm" && slot.schemaConfirmsByUser === true;
    case "awaiting_confirmation":
      return (
        decision === "confirm" && (slot.confirmsOthers || (await everConfirmsOthers(tx, slot.slot)))
      );
    case "conflict":
      return (decision === "take_candidate" || decision === "take_previous") && slot.confirmsOthers;
    case "flagged":
      return decision === "revoke" && slot.confirmsOthers;
    default:
      return false;
  }
}

/** The numbers of an operation judged on the state now and not written. */
const nextOp = (tail: OpNumber, policy: number) => ({
  op: (tail + 1) as OpNumber,
  index: 0,
  event: (tail + 2) as Seq,
  ruleset: RULESET,
  policy,
});

/** What a decision that goes back would take from the row now, for which it would be refused. */
function lostIn(state: RowState, input: JudgeInput): Lost | undefined {
  try {
    judgeOp(state, input);
  } catch (e) {
    if (e instanceof LostError) return e.lost;
    if (!(e instanceof JudgeError)) throw e;
  }
  return undefined;
}

/** Why nobody can confirm a waiting undo of operation `undone` now; of any other item, nothing. */
function confirmRefused(
  state: RowState,
  undone: number | undefined,
  tracked: TrackedItem | undefined,
  base: ReturnType<typeof nextOp>,
): { readonly reason: "first_creation" } | Lost | undefined {
  if (undone === undefined) return undefined;
  if (undoesFirstCreation(state, undone as OpNumber)) return { reason: "first_creation" };
  return tracked && lostIn(state, decisionInput("confirm", base, tracked, undefined));
}

/** The decisions on an open item reserved for a user session, and those `caller` may not take. */
export interface UsersOnly {
  /**
   * 04-contract-types `user_session_only`, the same whoever views (decision record
   * undo-of-another-writer-by-policy.md §3): `confirm` of an awaiting undo or revoke a connection
   * proposed that would remove another's values (by the proposer); under the current policy of
   * `user_confirms`, a resolution no connection could take: what it would remove has two or more
   * writers, or its one writer is not a connection; and the `confirm` of a schema change that is
   * destructive or drops a table, under a policy whose `user_session_only` holds it.
   */
  readonly only: ResolveDecision[];
  /**
   * For `caller` a connection, the resolutions it may not take though not reserved above: their one
   * writer is another connection (that connection may take them). Left out of its `decisions`.
   */
  readonly notCaller: ResolveDecision[];
  /**
   * 04-contract-types `decisions_refused`: what would be refused now, whoever asks, and why
   * (04-write-and-read «What write n is»): `confirm` of an undo that waits, `take_previous`.
   */
  readonly refused?: readonly {
    readonly decision: "confirm" | "take_previous";
    readonly reason: "first_creation" | Lost["reason"];
    /** Of `required_left_empty`: the fields, by name. */
    readonly fields?: readonly string[];
  }[];
}

/**
 * The decisions on the open item `id` reserved for a user session as things are now, and those the
 * viewing `caller` may not take besides (`UsersOnly`). For reference only: `resolve` judges again
 * in its own transaction, against its caller. Read only.
 */
export async function usersOnlyDecisions(
  tx: Tx,
  id: string,
  o: { readonly caller: string; readonly now: string },
): Promise<UsersOnly> {
  const none: UsersOnly = { only: [], notCaller: [] };
  const item = await itemRow(tx, id);
  // A schema change that removes (destructive, or a table dropped) under `user_session_only` in the
  // slot's policy now: its `confirm`,
  // for every viewer (decision record schema-change-confirm-by-user-session.md §3).
  if (item !== undefined && item.state === "open" && item.type === "schema_change") {
    const policy = (await readSlots(tx)).find((s) => s.slot === item.slot);
    return policy?.schemaConfirmsByUser === true && (await schemaItemRemoves(tx, item.id))
      ? { only: ["confirm"], notCaller: [] }
      : none;
  }
  if (item === undefined || item.state !== "open" || item.row === null || item.table === null)
    return none;
  if (item.type !== "awaiting_confirmation" && item.type !== "conflict" && item.type !== "flagged")
    return none;
  const slot = (await readSlots(tx)).find((s) => s.slot === item.slot);
  const table = slot?.compiled.tables.find((t) => t.id === item.table && t.kind === "base") as
    | CompiledBaseTable
    | undefined;
  if (slot === undefined || table === undefined) return none;
  // Only a slot whose policy has had the key loads the row (`apply`, the default, never does): a
  // resolution is reserved under the current policy, a confirmation under the proposing write's too.
  // An undo that waits loads it too: whether it can be confirmed at all follows the row.
  const undone =
    item.type === "awaiting_confirmation" ? await undoneByItem(tx, item.id) : undefined;
  const byPolicy =
    slot.confirmsOthers ||
    (item.type === "awaiting_confirmation" && (await everConfirmsOthers(tx, slot.slot)));
  // And so does a conflict item, for whether its `take_previous` would be refused.
  if (undone === undefined && !byPolicy && item.type !== "conflict") return none;
  const shape = tableShape(table);
  const isState = shape.kind === "state";
  const ctx: RowContext = {
    table: table.id as TableId,
    target: isState ? { entity: item.row as EntityId } : { row: item.row as RowId },
    shape,
    granularity: table.time.type === "state" ? table.time.granularity : "date",
  };
  let work: RowWork;
  try {
    work = await loadRow(tx, ctx, "id");
  } catch (e) {
    // The policy asks nothing of this row: one that cannot be judged now does not take the item's
    // details with it. `confirm` is refused on it as before.
    if (!byPolicy && (e instanceof WriteError || e instanceof JudgeError)) return none;
    throw e;
  }
  const tail = ((await readTail(tx))?.seq ?? 0) as OpNumber;
  const tracked = work.items.find((x) => x.item === item.id);
  const base = nextOp(tail, slot.policyVersion);
  if (item.type === "awaiting_confirmation") {
    const why = confirmRefused(work.state, undone, tracked, base);
    if (why !== undefined)
      return {
        ...none,
        refused: [
          {
            decision: "confirm",
            ...(why.reason === "first_creation" ? why : byFieldName(why, table)),
          },
        ],
      };
    return tracked !== undefined &&
      (await confirmIsUsersOnly(tx, work.state, tracked, tail, slot.confirmsOthers))
      ? { only: ["confirm"], notCaller: [] }
      : none;
  }
  const connection = isRestricted(o.caller);
  const judged = (input: JudgeInput) => {
    try {
      return judgeOp(work.state, input).state;
    } catch (e) {
      if (e instanceof JudgeError) return undefined;
      throw e;
    }
  };
  // Where a resolution falls: reserved for a user session, not the viewing connection's, or open.
  const placed = async (
    decision: string,
    input: JudgeInput,
  ): Promise<"only" | "notCaller" | null> => {
    const after = judged(input);
    if (after === undefined) return null;
    const writers = await writersRemoved(tx, work.state, after, {
      decision,
      existence: tracked?.unit === "existence",
      caller: undefined,
      op: base.op,
    });
    const [one] = writers;
    if (writers.size > 1 || (one !== undefined && !isRestricted(one))) return "only";
    return connection && one !== undefined && one !== o.caller ? "notCaller" : null;
  };
  const only: ResolveDecision[] = [];
  const notCaller: ResolveDecision[] = [];
  const put = (d: ResolveDecision, where: "only" | "notCaller" | null) => {
    if (where === "only") only.push(d);
    else if (where === "notCaller") notCaller.push(d);
  };
  if (item.type === "flagged") {
    const nowPoint = (
      ctx.granularity === "date" ? todayIn(o.now as never, slot.timezone) : o.now
    ) as never;
    const input: JudgeInput = {
      ...base,
      kind: "revoke",
      seen: tail,
      seenExplicit: true,
      now: nowPoint,
    };
    put("revoke", await placed("revoke", input));
    return { only, notCaller };
  }
  if (tracked === undefined) return { only, notCaller };
  const back = decisionInput("take_previous", base, tracked, undefined);
  const lost = lostIn(work.state, back);
  const refused: UsersOnly["refused"] =
    lost === undefined ? [] : [{ decision: "take_previous", ...byFieldName(lost, table) }];
  if (!slot.confirmsOthers) return { only, notCaller, refused };
  // `take_candidate`: the strictest among the candidates still on the item.
  let cand: "only" | "notCaller" | null = null;
  for (const k of tracked.cands.keys()) {
    if (tracked.dropped?.has(k) === true) continue;
    const where = await placed("take_candidate", decisionInput("take_candidate", base, tracked, k));
    if (where === "only") {
      cand = "only";
      break;
    }
    cand ??= where;
  }
  put("take_candidate", cand);
  // Refused, it has no state to read writers from: in neither list.
  put("take_previous", await placed("take_previous", back));
  return { only, notCaller, refused };
}
