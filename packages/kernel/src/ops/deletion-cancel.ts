// Cancelling a privacy deletion in its grace period: `resolve` `{id: pi_…, decision: "cancel"}` on a
// `deletion` item (docs/zh-CN/spec/04-contract.md §6 «deletion · cancel», `resolve`;
// 04-contract-types `ResolveReceipt.cancelled`; 03-data-model/03-deletion.md «Cancelling a deletion and the grace period»,
// «deletion register»; 09-event-format §5.9 `deletion.cancelled`).
//
// The deletion cancelled no longer counts: each row or entity it touched is replayed without it,
// the other pending deletions still taken away (judge's `cancellationResult`), and the
// cancellation's event gives the rows' `results`, the restatements, the first creations, the items
// it puts back (`restored_items`) and, after it, the item events: the awaiting items the deletion
// opened superseded (`deletion_cancelled`), the candidates it dropped from open items put back
// (`item.refreshed`, `entries_restored`), the items it only refreshed given again
// (./deletion-items.ts `cancellationItemEventsOf`). The derived partitions the rows fall in before
// and after get a derived write each (03-deletion «Cancelling a deletion is symmetric with confirming it»).
//
// The order (04-contract `resolve`): a deletion not there, or in a slot the caller does not see
// whole or that a whole slot's deletion froze or deleted, is `not_found`; cancelled already: the
// receipt again, `replayed: true`, rebuilt from the event; past its due time (or executed):
// `item_closed` (`expired`). `item_ver` is not checked.
//
// Then under the tenant's serial write lock, in one write transaction: the event, its item events
// and derived writes, applied. After the commit the registry entry becomes `cancelled`; a failure
// there is left to normal opening's reconciliation (./reconcile-deletions.ts: the registry pending
// with the log cancelled is set to cancelled).
//
// This version refuses, as `not_implemented` with a kind, what the confirmation refuses on the rows
// (./deletion-plan.ts), and so an operation on an affected row after its earliest deletion event
// (`ops_after_deletion`): with none, nothing was written in the grace period, nothing is kept in
// effect or kept superseded. A cancellation that would open an item is refused too
// (`cancellation_opens_item`).

import type {
  CompiledBaseTable,
  CompiledSchema,
  Instant,
  ItemId,
  JsonValue,
  PartitionId,
  Seq,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { deletionMetadata, deletionVersion, rowsTouched } from "../apply/deletion-version.ts";
import { maybeLost, type RowOf, settleFromLog } from "../apply/from-log.ts";
import { applyEvents, eventsOf, RowChangesUnlisted } from "../apply/index.ts";
import { lastTable, slotVersions, tableNaming } from "../apply/shapes.ts";
import { encodeCancellation } from "../delete/index.ts";
import type { DerivedWrite } from "../derive/index.ts";
import { JudgeError } from "../judge/errors.ts";
import { noItems } from "../judge/fates.ts";
import type { Restatement } from "../judge/index.ts";
import { type RowState, stateFromRecord, view } from "../judge/index.ts";
import {
  type CancellationResult,
  cancellationSteps,
  type ReplayOthers,
  replaySteps,
} from "../judge/replay-deletion.ts";
import { onlyCancelledGave } from "../judge/restate.ts";
import type { NewEvent } from "../log/build.ts";
import { type CallEffect, noteEffect, restoresAt } from "../log/effect.ts";
import { appendOperation, continueOperation, readEvents, readTail } from "../log/log.ts";
import type { InTheWay } from "../pending/beside-executed.ts";
import { othersFirstUntil } from "../pending/cancellable-until.ts";
import { type PendingDeletionRef, stillPending } from "../read/deletion-order.ts";
import { privacyDeletionSeen } from "../read/sources.ts";
import type { AnchorStore, TenantId } from "../store/anchor.ts";
import { notedUntilNow } from "../store/appended.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import { READABLE_CONTENT } from "../store/readable-content.ts";
import { restoreCount, restoreHistory } from "../store/restore-point.ts";
import { takingTurns } from "../store/turns.ts";
import { canonical } from "../time/index.ts";
import { baseTargetsOf, compareMarks, liftedTargets } from "../write/affected-reads.ts";
import { premisesOfCancellation } from "../write/cancel-premises.ts";
import { readCitations } from "../write/citations.ts";
import { othersOf, type PriorLog, priorDeletions, rowInputs } from "../write/deletion-row.ts";
import { WriteError } from "../write/errors.ts";
import { type SameKey, sameKeysOf } from "../write/keys.ts";
import { droppedIn, replayShape } from "../write/plan.ts";
import type { PremiseAffected } from "../write/premise-affected.ts";
import { everConfirmsOthers, readSlots, rowEvents } from "../write/reads.ts";
import { type DerivedChange, derivedChangesOf } from "../write/receipt.ts";
import { creationInLog, type RowContext, type StoredEvent } from "../write/record.ts";
import { findRequest, type RequestKey, requestKeyOf } from "../write/request-key.ts";
import type { ResolveReceipt } from "../write/resolve.ts";
import { recordsAsGiven } from "../write/row-as-given.ts";
import { crossingsOf, withFills } from "../write/switched.ts";
import type { OpsContext } from "./context.ts";
import {
  existingAt,
  itemVerOf,
  premisesAffectedBy,
  verOut,
  versionsAgain,
  versionsAt,
} from "./deletion.ts";
import { type DerivedBehindListener, refreshDerivedAround } from "./deletion-derived.ts";
import {
  type CancellationItemsOut,
  cancellationItemEventsOf,
  itemsFromLog,
} from "./deletion-items.ts";
import { type DeletionTarget, refuseRowShapes, targetOf } from "./deletion-plan.ts";
import {
  type RegistryRefusal,
  refuseClosedInRegister,
  registerCancelled,
} from "./deletion-registry.ts";
import { advanceToEnd } from "./high-water.ts";
import { randomCrockford } from "./ids.ts";
import { storedThere } from "./wrong-rows.ts";

/** The receipt's `cancelled` (04-contract-types `ResolveReceipt.cancelled`). */
export interface CancelledOut {
  /** Each row or entity the cancellation lists, with its version after (none when it is gone). */
  readonly rows: readonly {
    readonly target: { readonly table: string; readonly row?: string; readonly entity?: string };
    readonly ver?: string;
    /** In a replayed receipt: the version of then, or whether the row was there, is not known. */
    readonly ver_unknown?: true;
    /** It was not there before, and not this deletion took it: see `cameBack`. */
    readonly came_back?: { readonly fields: readonly string[] };
  }[];
  /** The writes going back to how they stood before the deletion: no longer in effect. */
  readonly reverted: readonly {
    readonly seq: Seq;
    readonly target: { readonly table: string; readonly row?: string; readonly entity?: string };
  }[];
  /**
   * The items put back undecided: those the deletion superseded, and open ones it took candidates
   * out of that come back (03-deletion «What the preview and the receipt must state»: "列在恢复的事项里").
   */
  readonly restored: readonly string[];
  readonly kept_superseded: readonly { readonly item: string; readonly by: Seq }[];
  readonly kept_effective: readonly {
    readonly seq: Seq;
    readonly target: { readonly table: string; readonly row?: string; readonly entity?: string };
    readonly by: Seq;
  }[];
  /**
   * The keys that several entities with a value hold now: written again in the grace period. Not
   * given when there are none, nor in a replayed receipt (`omitted`: `lists`).
   */
  readonly same_key?: readonly SameKey[];
  /** None in this version (04-contract «Candidates judged again at cancel time»). */
  readonly rejudged: readonly never[];
  /** The derived values the cancellation changes (first receipt; a replayed one: none). */
  readonly derived: readonly DerivedChange[];
  /** The dependent rows whose premises it changed (04-contract-types); absent: none. */
  readonly premise_affected?: PremiseAffected;
  /** The deletions left on its rows, when one confirmed after it is among them; absent: none. */
  readonly still_pending?: readonly PendingDeletionRef[];
}

/** A cancellation's receipt: `resolve`'s, with `cancelled`. */
export type CancelReceipt = ResolveReceipt & {
  readonly cancelled: CancelledOut;
  /** A replayed receipt: what the log does not keep apart (`reverted`, `derived`) is not rebuilt. */
  readonly omitted?: readonly ("lists" | "derived_values" | "deleted_content")[];
};

/** A deletion as the deletion table and its confirmation event say. */
export interface DeletionRow {
  readonly id: string;
  readonly state: "pending" | "cancelled" | "executed";
  readonly dueAt: string;
  readonly confirmed: Seq;
  readonly slot: string;
}

export async function deletionRow(tx: ReadTx, id: string): Promise<DeletionRow | undefined> {
  const r = await tx.query<{
    id: string;
    state: string;
    due_at: string;
    confirmed_seq: unknown;
    slot: string;
  }>(
    `SELECT d.id, d.state, d.due_at, d.confirmed_seq, e.slot FROM deletions d
     JOIN log_events e ON e.seq = d.confirmed_seq WHERE d.id = $1`,
    [id],
  );
  const x = r.rows[0];
  return x === undefined
    ? undefined
    : {
        id: x.id,
        state: x.state as DeletionRow["state"],
        dueAt: x.due_at,
        confirmed: Number(x.confirmed_seq) as Seq,
        slot: x.slot,
      };
}

/**
 * An executed deletion's `resolution`, the execute branch (04-contract-types `ItemResolution`): its
 * tombstone (09-event-format §5.9 `deletion.executed`), the head event of a system operation.
 */
async function executedResolution(
  tx: ReadTx,
  id: string,
): Promise<{ executed: true; seq: Seq; at: string; reason: string } | undefined> {
  const r = await tx.query<{ seq: unknown; at: string; body: string }>(
    `SELECT e.seq, e.at, c.body FROM log_events e JOIN ${READABLE_CONTENT} c ON c.seq = e.seq AND c.path = 'target'
     WHERE e.type = 'deletion.executed' AND c.body IS NOT NULL AND (c.body::jsonb ->> 'deletion') = $1
     ORDER BY e.seq LIMIT 1`,
    [id],
  );
  const x = r.rows[0];
  if (x === undefined) return undefined;
  const target = JSON.parse(x.body) as { reason: string };
  return { executed: true, seq: Number(x.seq) as Seq, at: x.at, reason: target.reason };
}

const notFound = () => new WriteError("not_found", "no such item", { reason: "item", param: "id" });

const refuse = (kind: string, message: string, detail: Record<string, unknown> = {}) =>
  new WriteError("internal", `a cancellation ${message} is not implemented`, {
    reason: "not_implemented",
    kind,
    ...detail,
  });

/** What keeps a row from being read beside a deletion carried out on it, as the refusal says it. */
const BESIDE: Readonly<Record<InTheWay, string>> = {
  cleared: ", clearing what this cancellation has to read,",
  switched: ", its table changed by a schema switch since the row was written,",
  resettled: ", its values settled again before,",
};

/**
 * What the caller is told of a cancellation that did not go through, whatever stopped it: the
 * deletion is still pending and is carried out at `expires_at`. `others`, where cancelling one of
 * them first may let this one be cancelled: the other deletions pending on its rows; given with
 * `cancellable_until`, until when that can be tried (`othersFirstUntil`).
 */
export interface Uncancelled {
  readonly deletion: string;
  readonly expires_at: Instant;
  readonly cancellable_until?: Instant;
  readonly others?: readonly ItemId[];
}

/** `u` in words: times and IDs only. `named`: the error names those to cancel first itself. */
export function uncancelledText(u: Uncancelled, named = false): string {
  const pending = `The deletion is still pending: what it deletes is erased at ${u.expires_at}`;
  if (u.others === undefined || u.cancellable_until === undefined) return pending;
  const others = named
    ? ""
    : `. Other deletions of the same rows are pending too (${u.others.join(", ")}): cancelling one of them first may let this one be cancelled; delete again afterwards what should still go`;
  return `${pending}${others}. This can be tried until ${u.cancellable_until}`;
}

/**
 * The error `e` of a cancellation of `d`, with what is told of it (`uncancelled`) where the
 * deletion is still pending: read again, as the transaction is over. The error stays the one it is,
 * a refusal saying it in its message too; where nothing can be read, nothing is added.
 */
async function withUncancelled(store: TenantStore, e: unknown, d: DeletionRow): Promise<unknown> {
  if (!(e instanceof Error)) return e;
  const detail = e instanceof WriteError ? (e.detail as Record<string, unknown>) : {};
  // A refusal says itself which others to cancel first, where that is known to help.
  const mayHelp = detail["reason"] !== "not_implemented" || detail["deletions"] !== undefined;
  const told = await store
    .read(async (tx): Promise<Uncancelled | undefined> => {
      const now = await deletionRow(tx, d.id);
      if (now?.state !== "pending") return undefined;
      const base = { deletion: d.id, expires_at: d.dueAt as Instant };
      if (!mayHelp) return base;
      const rows = await rowsTouched(tx, [await deletionMetadata(tx, d.confirmed)]);
      const { until, others } = await othersFirstUntil(tx, {
        slot: d.slot,
        rows,
        dueAt: d.dueAt as Instant,
        except: d.id,
      });
      return others.length === 0 ? base : { ...base, cancellable_until: until, others };
    })
    .catch(() => undefined);
  if (told === undefined) return e;
  if (e instanceof WriteError)
    e.message = `${e.message}. ${uncancelledText(told, detail["deletions"] !== undefined)}`;
  return Object.assign(e, { uncancelled: told });
}

/** One row the cancellation touches, worked out. */
interface CancelRow {
  readonly table: { readonly id: string; readonly name: string };
  readonly dropped: boolean;
  readonly id: string;
  readonly isState: boolean;
  readonly result: CancellationResult;
  readonly items: CancellationItemsOut;
}

/** What a cancellation appends, worked out on the state `tx` reads. */
export interface CancellationPlan {
  readonly slot: string;
  readonly schema: CompiledSchema;
  readonly policyVersion: number;
  readonly deletion: DeletionRow;
  readonly rows: readonly CancelRow[];
  readonly restated: readonly Restatement[];
  /** The cancellation event's own seq, if it were appended now. */
  readonly self: Seq;
  /** Why rows were left out that only the positions the deletion lists name (`planCancellation`). */
  readonly leftOut?: WriteError;
}

/** Told of the rows a cancellation touches, each with its table's last definition. */
type OnRows = (rows: readonly (RowOf & { readonly of: CompiledBaseTable })[]) => Promise<void>;

/**
 * Works out the cancellation of pending deletion `d` on the state `tx` reads. Refuses
 * (`WriteError`) what this version does not do.
 * `onRows`: told of the rows it touches before their tables are read.
 *
 * A row that only the positions the deletion lists name may be one the cancellation changes: a write
 * on two pieces of evidence no longer cites its own once the deletion of the other was carried out.
 * It may as well be one it changes nothing of, the other deletion having taken the same. So where
 * it is refused with those rows, it is worked out without them (`leftOut`): applying it stops at a
 * row that changes and is not listed.
 */
export async function planCancellation(
  tx: ReadTx,
  d: DeletionRow,
  onRows?: OnRows,
): Promise<CancellationPlan> {
  const prior = await priorDeletions(tx, d.slot);
  const mine = prior.deletions.find((x) => x.id === d.id);
  const head = prior.events.find((e) => e.header.seq === d.confirmed);
  if (mine === undefined || mine.state !== "pending" || head === undefined) {
    throw new WriteError("internal", "the deletion to cancel is not pending in the log", {
      reason: "inconsistent",
    });
  }
  const citing = await rowsTakenFrom(tx, d.slot, prior, mine);
  const all = new Map([...(await rowsTouched(tx, [head.blocks as never])), ...citing]);
  return orWithout(
    () => planOn(tx, d, prior, mine, all, onRows),
    all.size === citing.size ? undefined : () => planOn(tx, d, prior, mine, citing),
  );
}

/**
 * The plan `first` works out or, where this version refuses it, the one `without` the rows added,
 * with that refusal as `leftOut`. Any other error is a defect and stands.
 */
export async function orWithout(
  first: () => Promise<CancellationPlan>,
  without: (() => Promise<CancellationPlan>) | undefined,
): Promise<CancellationPlan> {
  try {
    return await first();
  } catch (e) {
    const refused = e instanceof WriteError && e.detail["reason"] === "not_implemented";
    if (!refused || without === undefined) throw e;
    return { ...(await without()), leftOut: e };
  }
}

/** `planCancellation` on the rows `byRow`, with their tables. */
async function planOn(
  tx: ReadTx,
  d: DeletionRow,
  prior: PriorLog,
  mine: PriorLog["deletions"][number],
  byRow: ReadonlyMap<string, string>,
  onRows?: OnRows,
): Promise<CancellationPlan> {
  const slotRow = (await readSlots(tx)).find((s) => s.slot === d.slot);
  if (slotRow === undefined) {
    throw new WriteError("internal", "the deletion's slot has no current schema", {
      reason: "inconsistent",
    });
  }
  const compiled = slotRow.compiled;
  const self = (((await readTail(tx))?.seq ?? 0) + 1) as Seq;
  const slotShapes = await slotVersions(tx, d.slot);
  const versions = slotShapes.map((v) => v.compiled);
  await onRows?.(
    [...byRow].flatMap(([id, table]) => {
      const of = lastTable(versions, table);
      return of?.kind === "base" ? [{ table, id, of }] : [];
    }),
  );
  // As the deletion's plan: a slot that ever had `undo_revoke_others` at `user_confirms` judges
  // `other_writer` again in both replays (decision record undo-of-another-writer-by-policy.md §4).
  const everOthers = await everConfirmsOthers(tx, d.slot);
  const restores = await restoreHistory(tx);
  /** The row or entity `id`, as a cancellation reads it. */
  const cancelledRow = async (tableId: string, id: string) => {
    const table = lastTable(versions, tableId);
    if (table === undefined || table.kind !== "base") {
      throw new WriteError("internal", "a cited row's table is not a base table now", {
        reason: "inconsistent",
      });
    }
    refuseRowShapes(table);
    const shape = replayShape(table, slotShapes);
    const isState = shape.kind === "state";
    const read: RowContext = {
      ...(droppedIn(versions, table.id) ? { dropped: true as const } : {}),
      table: table.id,
      target: isState ? { entity: id as never } : { row: id as never },
      shape,
      granularity: isState && table.time.type === "state" ? table.time.granularity : "date",
      restores,
    };
    const events: StoredEvent[] = await rowEvents(tx, table.id, id, {
      includePendingDeletionBlocks: true,
    });
    const crossings = await withFills(
      tx,
      read,
      crossingsOf(slotShapes, table.id, shape.referable),
      slotShapes,
      d.slot,
      id,
      events,
      prior,
    );
    return { table, isState, ctx: { ...read, crossings }, events };
  };
  const rows: CancelRow[] = [];
  const cancelledAt = cancellationsOf(prior);
  // The first refusal cancelling later deletions may get around: thrown only once no other row is
  // refused for something that does not help.
  let held: WriteError | undefined;
  for (const [id, tableId] of [...byRow].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const { table, isState, ctx, events } = await cancelledRow(tableId, id);
    const there = await storedThere(tx, slotShapes, table, id);
    const worked = await rowCancellation(
      tx,
      ctx,
      id,
      events,
      prior,
      d,
      mine.deleted,
      everOthers,
      there,
    );
    if (worked === undefined) continue;
    const { withIt, records, replayOthers, logItems, result } = worked;
    // A deletion of the row confirmed after this one, whose cancellation left a write awaiting in
    // no item (`lastOnRow`): the state after this cancellation would not be one the log had, and a
    // restore, which puts withdrawals back in the order of confirmation, would put this one back
    // first and then refuse that one (03-deletion «Cancelling a deletion and the grace period»).
    for (const x of prior.deletions) {
      const at = cancelledAt.get(x.id);
      if (x.state !== "cancelled" || x.seq <= d.confirmed || at === undefined) continue;
      if (!withIt.touchedBy.includes(x.seq) && !withIt.touchedBy.includes(at as Seq)) continue;
      if (
        await leftInNoItem(tx, ctx, id, d.slot, x, at as Seq, withIt.touchedBy, everOthers, prior)
      ) {
        throw refuse(
          "cancellation_opens_item",
          "before a later one whose cancellation left a write awaiting in no item",
          { row: id, after: x.id },
        );
      }
    }
    if (result.keptEffective.length > 0) {
      // Not reached: nothing is written in the grace period of a row this version cancels on.
      throw new WriteError("internal", "a cancellation keeping a write in effect", {
        reason: "inconsistent",
      });
    }
    const later = laterFirst(prior, d, withIt.touchedBy, events, logItems.orphans) ?? [];
    // An item index a restatement gives that the (event, target) did not have.
    const anew = result.replay.restated.find((r) => {
      const had = result.before.items.some(
        (x) => x.event === r.item.event && x.target === r.item.target && x.k === r.item.k,
      );
      const given = records.some(
        (x) =>
          x.event === r.item.event &&
          "items" in x &&
          x.items.some((y) => y.target === r.item.target && y.k === r.item.k),
      );
      return !had && !given;
    });
    if (anew !== undefined) {
      const e = refuse("item_numbered_anew", "numbering an item anew", {
        row: id,
        item: `${anew.item.event}/${anew.item.target}/${anew.item.k}`,
      });
      if (later.length === 0) throw e;
      held ??= e;
      continue;
    }
    // A candidate or an awaiting write the cancellation's replay leaves in an item an earlier
    // cancellation superseded (the item layer's `unheld`): this version puts no such item back
    // and opens none (07-scope «Cancellations in this version»).
    if (result.items.unheld.length > 0) {
      const e = refuse("cancellation_opens_item", "leaving a pending write in no open item", {
        row: id,
        members: result.items.unheld,
      });
      if (later.length === 0) throw e;
      held ??= e;
      continue;
    }
    let items: CancellationItemsOut;
    try {
      items = cancellationItemEventsOf({
        slot: d.slot,
        events,
        items: logItems.items,
        layer: result.items,
        before: result.before,
        after: result.replay.state,
        self,
        cancelled: d.confirmed,
        opOf: (seq) => {
          const e = events.find((x) => x.header.seq === seq);
          return e === undefined ? undefined : (e.header.op ?? e.header.seq);
        },
        removes: replayOthers.confirms,
        listed: worked.cancelling.listed,
        lastOnRow: lastOnRow(prior, d, withIt.touchedBy),
        orphans: logItems.orphans,
      });
    } catch (e) {
      if (later.length === 0 || !laterMayHelp(e)) throw e;
      held ??= e;
      continue;
    }
    rows.push({
      table: { id: table.id, name: table.name },
      dropped: ctx.dropped === true,
      id,
      isState,
      result,
      items,
    });
  }
  if (held !== undefined) {
    const order = await laterOnEveryRow(prior, d.id, {
      rowsOf: (x) => rowsTakenFrom(tx, d.slot, prior, x),
      later: async (x, tableId, id) => {
        const { ctx, events } = await cancelledRow(tableId, id);
        const of = { id: x.id, confirmed: x.seq };
        const worked = await rowCancellation(tx, ctx, id, events, prior, of, x.deleted, everOthers);
        if (worked === undefined) return [];
        return laterFirst(prior, of, worked.withIt.touchedBy, events, worked.logItems.orphans);
      },
    });
    throw order === undefined ? held : withLaterFirst(held, order);
  }
  return {
    slot: d.slot,
    schema: compiled,
    policyVersion: slotRow.policyVersion,
    deletion: d,
    rows,
    restated: rows.flatMap((r) => r.result.replay.restated),
    self,
  };
}

/** The rows and entities deletion `x` took a contribution away from, as what cites its sources tells: their tables. */
async function rowsTakenFrom(
  tx: ReadTx,
  slot: string,
  prior: PriorLog,
  x: PriorLog["deletions"][number],
): Promise<Map<string, string>> {
  const head = prior.events.find((e) => e.header.seq === x.seq);
  const sources = ((head?.blocks["target"] as { sources?: Seq[] } | undefined)?.sources ??
    []) as Seq[];
  const byRow = new Map<string, string>();
  for (const b of await readCitations(tx, slot, sources)) {
    if (b.targets.some((t) => x.deleted.has(`${b.event}/${t}`))) byRow.set(b.row, b.table);
  }
  return byRow;
}

/**
 * The deletions to cancel before `refused`, the last confirmed first: the later ones still pending
 * on every row it touched (one it is not refused on now may be, once some of its later ones are
 * cancelled and others not), and on every row each of these touched, until no more are added. `later` gives one deletion's on one
 * of its rows (`laterFirst`). Undefined, none to name, where that is not known to work for one of
 * them: `laterFirst` holds it so, or its cancellation is not implemented on the row.
 */
async function laterOnEveryRow(
  prior: PriorLog,
  refused: string,
  read: {
    readonly rowsOf: (x: PriorLog["deletions"][number]) => Promise<ReadonlyMap<string, string>>;
    readonly later: (
      x: PriorLog["deletions"][number],
      table: string,
      row: string,
    ) => Promise<readonly string[] | undefined>;
  },
): Promise<readonly string[] | undefined> {
  // A Set gives what is added while it is walked, each once; only later ones are added, so it ends.
  const named = new Set([refused]);
  for (const id of named) {
    const x = prior.deletions.find((y) => y.id === id);
    if (x === undefined) continue;
    for (const [row, table] of await read.rowsOf(x)) {
      let later: readonly string[] | undefined;
      try {
        later = await read.later(x, table, row);
      } catch (e) {
        if (!notImplemented(e)) throw e;
      }
      if (later === undefined) return undefined;
      for (const y of later) named.add(y);
    }
  }
  return prior.deletions
    .filter((x) => x.id !== refused && named.has(x.id))
    .sort((a, b) => b.seq - a.seq)
    .map((x) => x.id);
}

/**
 * The deletions of the row confirmed after `d` and still pending, the last confirmed first, when
 * its cancellation is refused for the items it would have to put back or open: cancelled from the
 * last back, the row goes through states the log had. None where that does not hold: a deletion of
 * the row was cancelled while one confirmed after it, still pending now, was (two left may then each
 * be refused for the other), or one left a write awaiting in no item (`leftUnheld`): undefined.
 */
function laterFirst(
  prior: PriorLog,
  d: { readonly id: string; readonly confirmed: Seq },
  touchedBy: readonly Seq[],
  events: readonly StoredEvent[],
  orphans: ReadonlySet<string>,
): readonly string[] | undefined {
  const cancelledAt = cancellationsOf(prior);
  const pending = prior.deletions.filter((x) => x.state === "pending" && touchedBy.includes(x.seq));
  const outOfOrder = prior.deletions.some((c) => {
    const at = cancelledAt.get(c.id);
    if (c.state !== "cancelled" || at === undefined) return false;
    if (!touchedBy.includes(c.seq) && !touchedBy.includes(at as Seq)) return false;
    return pending.some((x) => c.seq < x.seq && x.seq < at);
  });
  if (outOfOrder || leftUnheld(prior, events, orphans)) return undefined;
  return pending
    .filter((x) => x.seq > d.confirmed)
    .sort((a, b) => b.seq - a.seq)
    .map((x) => x.id);
}

/**
 * Whether a deletion of the row restated a candidate as awaiting and opened no item for it, as
 * versions before each write had a successor of its own did (`orphans`, ./deletion-items.ts, are
 * the (event, target)s this may be so for).
 */
function leftUnheld(
  prior: PriorLog,
  events: readonly StoredEvent[],
  orphans: ReadonlySet<string>,
): boolean {
  if (orphans.size === 0) return false;
  const opened = new Set(
    events
      .filter((e) => e.header.type === "item.created")
      .map(
        (e) =>
          `${e.header.op} ${(e.blocks["target"] as { origin_event?: number } | undefined)?.origin_event}`,
      ),
  );
  return prior.events
    .filter((e) => e.header.type === "deletion.confirmed")
    .some((e) =>
      Object.entries(e.blocks).some(([path, b]) => {
        if (!path.startsWith("restated/")) return false;
        const x = b as { event: number; field?: string; status?: string };
        return (
          x.status === "awaiting" &&
          orphans.has(`${x.event}/${x.field ?? "existence"}`) &&
          !opened.has(`${e.header.op ?? e.header.seq} ${x.event}`)
        );
      }),
    );
}

/** Whether `e` is a refusal that cancelling the row's later pending deletions first may get around. */
function laterMayHelp(e: unknown): e is WriteError {
  const kind = e instanceof WriteError && (e.detail as { kind?: unknown } | undefined)?.kind;
  return kind === "cancellation_opens_item";
}

/** Whether `e` is the refusal of a case this version does not reach. */
const notImplemented = (e: unknown): boolean =>
  e instanceof WriteError &&
  (e.detail as { reason?: unknown } | undefined)?.reason === "not_implemented";

/** The refusal `e` with the deletions to cancel first named (`deletions`) and said. */
function withLaterFirst(e: WriteError, later: readonly string[]): WriteError {
  return new WriteError(
    e.code,
    `${e.message}. Later deletions of the same rows are still pending: cancelling them first, in this order, and then this one may go through: ${later.join(", ")}. What they delete comes back: delete it again afterwards if it should still go`,
    { ...e.detail, deletions: later } as never,
  );
}

/** Each deletion's cancellation event, by its ID. */
function cancellationsOf(prior: PriorLog): Map<string, number> {
  const at = new Map<string, number>();
  for (const e of prior.events) {
    if (e.header.type !== "deletion.cancelled") continue;
    const id = (e.blocks["target"] as { deletion?: string } | undefined)?.deletion;
    if (id !== undefined) at.set(id, Math.max(at.get(id) ?? 0, e.header.seq));
  }
  return at;
}

/**
 * The deletion `d` cancelled is the last of the deletions that touched the row (`touchedBy`) to
 * change it: the state after its cancellation is the one it was confirmed on, as the log had it.
 * Not so with a deletion of the row confirmed after it, whatever its state (pending, cancelled or
 * carried out), or one confirmed before it and cancelled after its confirmation (the state after is
 * then one the log never had). Which deletions were confirmed, not which are cancelled now: a
 * restore puts withdrawals back in the order of confirmation, and judges each the same
 * (03-deletion «Cancelling a deletion and the grace period»).
 */
function lastOnRow(
  prior: PriorLog,
  d: { readonly id: string; readonly confirmed: Seq },
  touchedBy: readonly Seq[],
): boolean {
  const cancelledAt = cancellationsOf(prior);
  return !prior.deletions.some((x) => {
    if (x.id === d.id) return false;
    const at = cancelledAt.get(x.id);
    if (!touchedBy.includes(x.seq) && (at === undefined || !touchedBy.includes(at as Seq)))
      return false;
    if (x.seq > d.confirmed) return true;
    return x.state === "cancelled" && (at ?? 0) > d.confirmed;
  });
}

/**
 * The row as the log last gave it, where its items in effect are not those of `replayed`, the
 * replay with the pending deletions (`events`: with every block, those listed too): an earlier version confirmed one of them by the rules it had.
 * What the cancellation changes is then told from what is stored, or applying it is refused.
 * Undefined too for a row this reading does not take (an item a deletion refreshed or opened, a
 * restatement of one): the replay stands, as it does for a row this version recorded.
 */
function storedOtherwise(
  ctx: RowContext,
  id: string,
  events: readonly StoredEvent[],
  prior: PriorLog,
  replayed: RowState,
): RowState | undefined {
  // The blocks the deletions of `prior` list are not read, as at the time `prior` is of: a deletion
  // confirmed since (`leftInNoItem` looks back) hides none.
  const cancelled = new Set(
    prior.deletions.filter((x) => x.state === "cancelled").map((x) => x.seq),
  );
  const listed = new Set<string>();
  for (const e of prior.events) {
    if (cancelled.has(e.header.seq as Seq) || !Array.isArray(e.blocks["positions"])) continue;
    for (const x of e.blocks["positions"] as { seq: unknown; path: unknown }[])
      listed.add(`${x.seq} ${x.path}`);
  }
  const own = events.map((e) => ({
    header: e.header,
    blocks: Object.fromEntries(
      Object.entries(e.blocks).filter(([path]) => !listed.has(`${e.header.seq} ${path}`)),
    ),
  }));
  let given: ReturnType<typeof recordsAsGiven>;
  try {
    given = recordsAsGiven(ctx, id, own, prior);
  } catch (e) {
    if (e instanceof WriteError && e.detail?.["reason"] === "not_implemented") return undefined;
    throw e;
  }
  if (given.unknown !== undefined) return undefined;
  // The constants of switches are in none of the row's own events: those the replay has.
  const filled = replayed.records.filter((r) => r.kind === "schema_switch" && r.items.length > 0);
  const stored = stateFromRecord(
    ctx.shape,
    [...given.records, ...filled].sort((a, b) => a.op - b.op),
  );
  const inEffect = (st: RowState) =>
    JSON.stringify(
      st.items
        .filter((x) => x.status === "applied" || x.status === "corroborated")
        .map((x) => [x.event, x.target, x.k, x.status, canonical([...x.valid])])
        .map((x) => JSON.stringify(x))
        .sort(),
    );
  return inEffect(stored) === inEffect(replayed) ? undefined : stored;
}

/**
 * One row's cancellation of `d` worked out on the row's events and the slot's deletions as given:
 * the replays with it and without it, the items as the log has them, judge's result. Undefined
 * when the deletion is not one the row reads (`rowInputs`). Refuses (`WriteError`) a row this
 * version does not read, and a replay's refusal.
 */
async function rowCancellation(
  tx: ReadTx,
  ctx: RowContext,
  id: string,
  events: readonly StoredEvent[],
  prior: PriorLog,
  d: { readonly id: string; readonly confirmed: Seq },
  deleted: ReadonlySet<string>,
  everOthers: boolean,
  /** Whether the row is there as its table has it (`storedThere`), for a cancellation made now. */
  there?: boolean,
  /** The slot's deletions now, where `events` and `prior` are those of an earlier time. */
  now?: PriorLog,
) {
  const shape = ctx.shape;
  // With the deletion still pending (the state before), and without it (the cancellation's).
  const withIt = rowInputs(ctx, events, prior, undefined, true, now);
  const without = rowInputs(ctx, events, prior, d.id, true, now);
  for (const x of [withIt, without]) {
    if (!("kind" in x)) continue;
    if (x.kind === "ops_after_deletion")
      throw refuse(x.kind, "on a row written or decided on after a deletion", { row: id, ...x });
    const { kind, deletion, why } = x;
    throw refuse(kind, `on a row a deletion carried out touched${BESIDE[why ?? "cleared"]}`, {
      row: id,
      kind,
      deletion,
    });
  }
  if ("kind" in withIt || "kind" in without || without.cancelling === undefined) return undefined;
  const cancelling = without.cancelling;
  const records = without.records;
  const replayOthers: ReplayOthers = everOthers
    ? await othersOf(tx, records, events, id)
    : { confirms: new Set(), actorOf: new Map(), referenced: new Set() };
  let logItems: ReturnType<typeof itemsFromLog>;
  let result: CancellationResult;
  // Both replays inside: a replay's refusal (`JudgeError`, `not_implemented`) is the contract's.
  try {
    const before = (
      await takingTurns(
        replaySteps(
          shape,
          records,
          withIt.pendingBefore,
          [],
          withIt.latest,
          new Set(),
          withIt.keptEffective,
          undefined,
          replayOthers,
        ),
      )
    ).state;
    logItems = itemsFromLog(
      events,
      before,
      stateFromRecord(shape, records),
      prior.events,
      ctx.crossings,
    );
    result = await takingTurns(
      cancellationSteps(
        shape,
        records,
        without.pendingBefore,
        deleted,
        logItems.given,
        onlyCancelledGave(without.latest, cancelling.cancelledGave),
        new Set([...cancelling.fromCancelled, ...cancelling.returning]),
        () => [],
        {
          cancelledOp: d.confirmed,
          // No operation on the row after its earliest deletion event (`rowInputs`): none while it
          // was covered, whatever the bound.
          coveredSince: d.confirmed,
          keptEffective: without.keptEffective,
          effectiveSince: () => 0,
        },
        replayOthers,
        storedOtherwise(ctx, id, events, prior, before),
        {
          origin: creationInLog(events, prior.events),
          ...(there === undefined ? {} : { there }),
        },
      ),
    );
  } catch (e) {
    if (e instanceof JudgeError && e.reason === "not_implemented") {
      throw refuse(String(e.detail["kind"] ?? "replay"), e.message, { row: id });
    }
    throw e;
  }
  if (ctx.dropped === true) result = { ...result, items: noItems(result.items) };
  return { withIt, cancelling, records, replayOthers, logItems, result };
}

/**
 * Whether the cancellation of `x` (its event `at`) left a write awaiting in no item on the row
 * (`cancellationItemEventsOf`'s allowance under `lastOnRow`), read from the log: `x` the last on
 * the row then, and its cancellation worked out again on the log as it stood just before `at`
 * opening an item (each such item is one the allowance left out). `touchedBy`: the deletion
 * events that touched the row, as now.
 */
async function leftInNoItem(
  tx: ReadTx,
  ctx: RowContext,
  id: string,
  slot: string,
  x: { readonly id: string; readonly seq: Seq },
  at: Seq,
  touchedBy: readonly Seq[],
  everOthers: boolean,
  now: PriorLog,
): Promise<boolean> {
  const then = await priorDeletions(tx, slot, at);
  const d = { id: x.id, confirmed: x.seq };
  if (
    !lastOnRow(
      then,
      d,
      touchedBy.filter((s) => s < at),
    )
  )
    return false;
  const mine = then.deletions.find((y) => y.id === x.id);
  if (mine === undefined || mine.state !== "pending") return false;
  const events = (
    await rowEvents(tx, ctx.table, id, { includePendingDeletionBlocks: true })
  ).filter((e) => e.header.seq < at);
  // What a deletion carried out since took away was pending then, and is taken as gone; its blocks
  // are cleared now.
  const worked = await rowCancellation(
    tx,
    ctx,
    id,
    events,
    then,
    d,
    mine.deleted,
    everOthers,
    undefined,
    now,
  );
  return worked !== undefined && worked.result.items.opened.length > 0;
}

/**
 * Told, once a cancellation is committed, of the rows of its slot that were not what the log gives
 * and were put right for it to go through: how many, for the host to log. What damaged them is not
 * known, and nothing else says that they were.
 */
export type SettledAgainListener = (x: { readonly slot: string; readonly rows: number }) => void;

/** What a cancellation is appended with. */
interface CancellationHead {
  readonly actor: OpsContext["actor"];
  readonly now: OpsContext["now"];
  readonly head?: Readonly<Record<string, JsonValue>>;
  /**
   * Why it is cancelled (09 §5.9 `target.origin`): `request` (the default), or the restore flow's
   * `restore_cancel`, appended as `system` with `trigger: "restore"`.
   */
  readonly origin?: "request" | "restore_cancel";
  readonly newPartitionId?: () => PartitionId;
}

/** A cancellation appended and applied. */
interface AppendedCancellation {
  readonly seq: Seq;
  readonly derived: readonly DerivedWrite[];
  /** The derived tables not computed in full (./deletion-derived.ts `DerivedAround`). */
  readonly behind: readonly string[];
}

/**
 * Works out the cancellation of pending deletion `d` and appends it, as `deletion.cancelled` (09
 * §5.9) with its item events, and applies it, with the derived writes after it. The caller holds the
 * write lock.
 *
 * The rows it touches may not be what the log gives (03-deletion «Cancelling a deletion and the
 * grace period»). Those that lost rows of the business table or their first creation are put right
 * before it is worked out: nothing would stop it at one, and what it records goes by whether the row
 * was there. Where applying it stops at a row that changes and is not listed, what was done is taken
 * back, the damaged ones of all the rows are put right, and it is worked out and appended once more.
 * With none put right, or stopped again, the first error stands; why a row was left out is its cause. `settledAgain`: how many were.
 * `planned`: tests only, another way to work it out.
 */
export async function appendCancellation(
  tx: Tx,
  d: DeletionRow,
  head: CancellationHead,
  planned: typeof planCancellation = planCancellation,
): Promise<
  AppendedCancellation & { readonly plan: CancellationPlan; readonly settledAgain: number }
> {
  const notedBefore = notedUntilNow(tx);
  const back = async () => {
    await tx.query("ROLLBACK TO SAVEPOINT cancellation");
    notedBefore();
  };
  const append = async (plan: CancellationPlan, settledAgain: number) => {
    leftOut = plan.leftOut;
    const appended = await appendOnce(tx, plan, head);
    await tx.query("RELEASE SAVEPOINT cancellation");
    return { ...appended, plan, settledAgain };
  };
  let touched: readonly RowOf[] = [];
  let lost = 0;
  let leftOut: WriteError | undefined;
  await tx.query("SAVEPOINT cancellation");
  try {
    const plan = await planned(tx, d, async (rows) => {
      touched = rows;
      const suspect = await maybeLost(tx, rows);
      // One that cannot be put right does not keep the deletion from being cancelled.
      if (suspect.length > 0) lost = (await settleFromLog(tx, d.slot, suspect, "lost")).put;
    });
    return await append(plan, lost);
  } catch (e) {
    if (!(e instanceof RowChangesUnlisted)) throw e;
    e.cause ??= leftOut;
    await back();
    try {
      const { put, failed } = await settleFromLog(tx, d.slot, touched, "either");
      // The first error says what stopped it; why putting right did not help is its cause.
      if (failed !== undefined) e.cause ??= failed;
      if (put > 0) return await append(await planned(tx, d), put);
    } catch (again) {
      e.cause ??= again;
    }
    await back();
    throw e;
  }
}

async function appendOnce(
  tx: Tx,
  plan: CancellationPlan,
  d: CancellationHead,
): Promise<AppendedCancellation> {
  const listed = plan.rows.filter((r) => r.result.result.listed);
  const restored = [...new Set(plan.rows.flatMap((r) => r.items.restored))].sort();
  const blocks = {
    ctx: {
      now: d.now,
      today: d.now.slice(0, 10),
      ruleset_version: 1,
      policy_version: plan.policyVersion,
    },
    ...(d.head ?? {}),
    ...encodeCancellation({
      id: plan.deletion.id,
      origin: d.origin ?? "request",
      results: listed.map((r) => ({
        table: r.table.id,
        id: r.id,
        outcome: r.result.outcome as string,
        stretches: r.result.result.stretches,
        ...(r.result.result.gaps !== undefined ? { gaps: r.result.result.gaps } : {}),
      })),
      restated: plan.restated,
      recreated: listed.flatMap((r) => r.result.result.recreated),
      restoredItems: restored,
      keptSuperseded: [],
      keptEffective: [],
    }),
  };
  const { v } = await deletionVersion(tx, "deletion.cancelled", plan.slot, [
    await deletionMetadata(tx, plan.deletion.confirmed),
    blocks,
  ]);
  let seq: Seq | undefined;
  const { derived, behind } = await refreshDerivedAround(
    tx,
    {
      schema: plan.schema,
      rows: plan.rows.map((r) => ({ table: r.table.id as TableId, row: r.id })),
      actor: d.actor,
      newPartitionId: d.newPartitionId ?? (() => `p_${randomCrockford(16)}` as PartitionId),
      failWhole: false,
    },
    async () => {
      const op = await appendOperation(tx, {
        actor: d.actor,
        now: d.now,
        events: [
          {
            type: "deletion.cancelled",
            v,
            slot: plan.slot,
            ...(d.actor === "system" ? { trigger: "restore" } : {}),
            blocks,
          } as NewEvent,
          // 09 §4.4: every item.superseded, then every item.refreshed.
          ...plan.rows.flatMap((r) => r.items.events.filter((e) => e.type === "item.superseded")),
          ...plan.rows.flatMap((r) => r.items.events.filter((e) => e.type === "item.refreshed")),
        ],
      });
      seq = op.events[0]?.seq as Seq;
      if (seq !== plan.self) {
        throw new WriteError("internal", "the cancellation did not get the seq worked out for it", {
          reason: "inconsistent",
        });
      }
      await applyEvents(tx, eventsOf(op));
      // The marks on what it touches and those it set aside, compared (02-integrity «Querying the
      // reads a correction affects»). A cancellation adds no mark: what comes back was there before.
      await compareMarks(tx, op.op, [
        ...baseTargetsOf(plan.schema, plan.rows),
        ...(await liftedTargets(tx, plan.deletion.id)),
      ]);
      // After the cancellation and its items, before the derived writes (09 §4.4): at most one.
      const premises = await premisesOfCancellation(
        tx,
        seq,
        plan.deletion.confirmed,
        plan.slot,
        (id) =>
          plan.schema.tables.find((t) => t.id === id && t.kind === "base") as
            | CompiledBaseTable
            | undefined,
      );
      if (premises === undefined) return op;
      const more = await continueOperation(tx, op, [premises]);
      await applyEvents(tx, eventsOf(more));
      return more;
    },
  );
  return { seq: seq as Seq, derived, behind };
}

/**
 * The writes a cancellation turns back (04-contract-types `cancelled.reverted`): an (event, row)
 * one of whose items was in effect before it (with the deletion) and is pending after it (a
 * candidate or awaiting). A restatement of an item pending on both sides (09 §5.9 rules 2 and 3
 * restate some whose result did not change) is not one.
 */
function revertedOf(rows: readonly CancelRow[]) {
  const seen = new Set<string>();
  const out: { seq: Seq; target: DeletionTarget }[] = [];
  const isIn = (s: string) => s === "applied" || s === "corroborated";
  for (const r of rows) {
    const before = r.result.before.items;
    for (const x of r.result.replay.state.items) {
      if (x.status !== "candidate" && x.status !== "awaiting") continue;
      const was = before.find((y) => y.event === x.event && y.target === x.target && y.k === x.k);
      if (was === undefined || !isIn(was.status)) continue;
      const key = `${x.event} ${r.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ seq: x.event as Seq, target: targetOf(r) });
    }
  }
  return out.sort((a, b) => a.seq - b.seq);
}

/** The items put back undecided: those restored, and open ones some candidates of which come back. */
const restoredOf = (rows: readonly CancelRow[]) =>
  [
    ...new Set(
      rows.flatMap((r) => [
        ...r.items.restored,
        ...r.items.events
          .filter((e) => {
            const t = (e.blocks as { target?: { restored_candidates?: unknown[] } }).target;
            return e.type === "item.refreshed" && (t?.restored_candidates?.length ?? 0) > 0;
          })
          .map((e) => (e.blocks as { target: { item: string } }).target.item),
      ]),
    ),
  ].sort();

/**
 * The rows a cancellation's event lists (`results/<k>/target`), each with its version after when
 * it exists after (04-contract-types `cancelled.rows`; `existingAt`). `again`: for a receipt sent
 * again, which has to tell a row that was not there from one it can no longer tell of.
 */
async function rowsOf(
  tx: ReadTx,
  slot: string,
  seq: Seq,
  head: Readonly<Record<string, unknown>>,
  rc: number,
  again: boolean,
): Promise<CancelledOut["rows"][number][]> {
  const named = await tableNaming(tx, slot, seq);
  const listed = Object.entries(head)
    .filter(([p]) => /^results\/\d+\/target$/.test(p))
    .map(([p, b]) => {
      const v = b as Record<string, unknown>;
      const k = Number(p.split("/")[1]);
      const isState = typeof v["entity"] === "string";
      return {
        k,
        table: v["table"] as string,
        id: (v["entity"] ?? v["row"]) as string,
        isState,
        outcome: v["outcome"] as string,
      };
    })
    .sort((a, b) => a.k - b.k);
  const vers = again ? await versionsAgain(tx, slot, listed, seq) : await versionsNow();
  return listed.map((x) => ({
    target: { ...named(x.table), ...(x.isState ? { entity: x.id } : { row: x.id }) },
    ...verOut(vers.get(x.id), rc),
  }));

  async function versionsNow() {
    const existing = await existingAt(tx, slot, listed, seq);
    return versionsAt(
      tx,
      slot,
      listed.filter((x) => existing.has(x.id)),
      seq,
    );
  }
}

/**
 * A cancellation's receipt rebuilt from its operation's events (a replay), read as readable now:
 * the rows and their versions, the items put back (`restored_items`, and the items an
 * `item.refreshed` of it gave candidates back). The writes it turned back need the replay's states,
 * which the log does not keep apart, and the derived values are not rebuilt: both empty, `omitted`.
 */
async function replayedReceipt(
  tx: ReadTx,
  d: DeletionRow,
  now: Instant,
): Promise<{ receipt: CancelReceipt; effect: CallEffect }> {
  const heads = await tx.query<{ seq: unknown }>(
    "SELECT seq FROM log_events WHERE type = 'deletion.cancelled' AND slot = $1 AND seq > $2 ORDER BY seq",
    [d.slot, d.confirmed],
  );
  let seq: Seq | undefined;
  for (const h of heads.rows) {
    const [e] = await readEvents(tx, Number(h.seq) as Seq, Number(h.seq) as Seq);
    const t = e?.blocks.get("target");
    if (t?.state === "present" && (t.value as { deletion?: string }).deletion === d.id) {
      seq = Number(h.seq) as Seq;
      break;
    }
  }
  if (seq === undefined) {
    throw new WriteError("internal", "a cancelled deletion with no cancellation in the log", {
      reason: "inconsistent",
    });
  }
  const last = await tx.query<{ m: unknown }>(
    "SELECT max(seq) AS m FROM log_events WHERE seq = $1 OR op = $1",
    [seq],
  );
  const events = (await readEvents(tx, seq, Number(last.rows[0]?.m ?? seq) as Seq)).map((e) => ({
    seq: e.seq,
    type: e.header["type"] as string,
    blocks: Object.fromEntries(
      [...e.blocks].flatMap(([p, b]) => (b.state === "present" ? [[p, b.value]] : [])),
    ) as Record<string, unknown>,
  }));
  const head = events.find((e) => e.seq === seq)?.blocks ?? {};
  // Its versions as the first receipt wrote them, whatever was restored or imported since.
  const rc = await restoresAt(tx, seq);
  const rows = await rowsOf(tx, d.slot, seq, head, rc, true);
  const restored = [
    ...new Set([
      ...((head["restored_items"] as string[] | undefined) ?? []),
      ...events
        .filter((e) => e.type === "item.refreshed")
        .map((e) => e.blocks["target"] as { item: string; restored_candidates?: unknown[] })
        .filter((t) => (t.restored_candidates?.length ?? 0) > 0)
        .map((t) => t.item),
    ]),
  ].sort();
  const left = await stillPending(tx, { ...d, now });
  const premises = await premisesAffectedBy(tx, d.slot, seq, true);
  return {
    effect: { effect: "replayed", seq, restores: rc },
    receipt: {
      id: d.id as never,
      type: "deletion" as never,
      decision: "cancel" as never,
      item_ver: itemVerOf(d.id, seq, rc),
      status: "resolved",
      cancelled: {
        rows,
        reverted: [],
        restored,
        kept_superseded: [],
        kept_effective: [],
        rejudged: [],
        derived: [],
        // As they stand now, not when it was cancelled.
        ...(left !== undefined ? { still_pending: left } : {}),
        ...(premises !== undefined ? { premise_affected: premises } : {}),
      },
      replayed: true,
      omitted: [
        "lists",
        "derived_values",
        ...(rows.some((x) => x.ver_unknown === true) ? (["deleted_content"] as const) : []),
      ],
    },
  };
}

/**
 * The rows that were not there and are after the cancellation, though another deletion took them, by
 * ID with the names of the fields that show again: a required field was made optional since, and the
 * cancellation settles the row anew (03-deletion «Cancelling a deletion and the grace period»). Told
 * by the definition of now having it there before already: not so where the cancellation itself gives
 * back a value it lacked. A row the deletion cancelled took itself is what is cancelled, and not
 * among them.
 */
async function cameBack(
  tx: ReadTx,
  plan: CancellationPlan,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const back = plan.rows.filter(
    ({ result: { result: x } }) => x.listed && x.goneAsStored && x.existsAfter,
  );
  if (back.length === 0) return new Map();
  const own = new Set(
    Object.entries(await deletionMetadata(tx, plan.deletion.confirmed)).flatMap(([path, b]) => {
      const x = b as unknown as { outcome?: string; row?: string; entity?: string };
      return path.startsWith("results/") && x.outcome === "deleted" ? [x.entity ?? x.row] : [];
    }),
  );
  return new Map(
    back
      .filter((r) => !own.has(r.id))
      .map((r) => {
        const { fields } = view(r.result.replay.state);
        const t = plan.schema.tables.find((x) => x.id === r.table.id);
        return [
          r.id,
          (t?.kind === "base" ? t.fields : [])
            .filter((f) => (fields[f.id] ?? []).some((x) => x.value !== null))
            .map((f) => f.name),
        ];
      }),
  );
}

/** The keys the entities a cancellation brought back share with one written since, table by table. */
async function sameKeysAfter(tx: ReadTx, plan: CancellationPlan): Promise<SameKey[]> {
  const byTable = new Map<string, string[]>();
  for (const r of plan.rows)
    if (r.isState) byTable.set(r.table.id, [...(byTable.get(r.table.id) ?? []), r.id]);
  const out: SameKey[] = [];
  for (const [id, entities] of byTable) {
    const t = plan.schema.tables.find((x) => x.id === id);
    if (t?.kind === "base") out.push(...(await sameKeysOf(tx, t, entities)));
  }
  return out;
}

/**
 * Cancels deletion `id` (`resolve` `{decision: "cancel"}`). `request`: the request's content for
 * its request key (09 §5.1), as `normalizeResolve` gives it.
 */
export async function cancelDeletion(
  store: TenantStore,
  anchor: AnchorStore,
  ctx: OpsContext,
  input: {
    readonly id: string;
    readonly request: {
      readonly content: string;
      readonly idempotencyKey?: string;
      readonly fingerprint?: string;
    };
    /** Told when the high water mark could not be advanced after the commit (`AfterCommit`). */
    readonly onHighWaterError?: ((error: unknown) => void) | undefined;
    readonly onRowsSettledAgain?: SettledAgainListener | undefined;
    readonly onDerivedBehind?: DerivedBehindListener | undefined;
  } & RegistryRefusal,
): Promise<CancelReceipt> {
  const key: RequestKey = requestKeyOf(ctx.actor, ctx.task, input.request);
  let tried: DeletionRow | undefined;
  const written = store.write(
    async (
      tx,
    ): Promise<{
      receipt: CancelReceipt;
      effect: CallEffect;
      cancelled?: DeletionRow;
      settledAgain?: { slot: string; rows: number };
      derivedBehind?: { slot: string; tables: readonly string[] };
    }> => {
      const d = await deletionRow(tx, input.id);
      // 1. Not there, or in a slot the caller does not see whole (a deletion is the slot's), or a
      // whole slot's, or in a slot frozen or deleted whole (`privacyDeletionSeen`).
      if (d === undefined || !(await privacyDeletionSeen(tx, ctx.visibility, d.id)))
        throw notFound();
      await findRequest(tx, key, ctx.now, {
        requestKey: ctx.idempotency_window,
        idempotencyKey: ctx.idempotency_key_window,
      });
      const rc = await restoreCount(tx);
      // 2. Cancelled already: the same decision, its receipt again.
      if (d.state === "cancelled") {
        return await replayedReceipt(tx, d, ctx.now);
      }
      // Past its grace period: executed, or due and not yet executed.
      if (d.state === "executed") {
        const resolution = await executedResolution(tx, d.id);
        // An executed deletion always has its tombstone; without one, the registry and the log disagree.
        if (resolution === undefined) {
          throw new WriteError("internal", "an executed deletion without its tombstone", {
            reason: "inconsistent",
          });
        }
        throw new WriteError("item_closed", "the deletion's grace period is over", {
          reason: "expired",
          resolution,
        } as never);
      }
      if (Date.parse(ctx.now) >= Date.parse(d.dueAt)) {
        throw new WriteError("item_closed", "the deletion's grace period is over", {
          reason: "expired",
          expires_at: d.dueAt,
        } as never);
      }
      await refuseClosedInRegister(anchor, ctx.tenant as TenantId, d.id, ctx.now, input);
      tried = d;
      const { plan, seq, derived, behind, settledAgain } = await appendCancellation(tx, d, {
        actor: ctx.actor,
        now: ctx.now,
        head: { ...key.block, ...(ctx.task !== null ? { task: ctx.task } : {}) },
      }).catch((e: unknown) => {
        if (!(e instanceof RowChangesUnlisted)) throw e;
        const refused = refuse(
          "row_changes_unlisted",
          "on a row that changes otherwise than the log gives",
        );
        throw Object.assign(refused, { cause: e });
      });
      // The rows as its event lists them, read back as a replayed receipt reads them.
      const [own] = await readEvents(tx, seq, seq);
      const head = Object.fromEntries(
        [...(own?.blocks ?? [])].flatMap(([p, b]) => (b.state === "present" ? [[p, b.value]] : [])),
      );
      const back = await cameBack(tx, plan);
      const rows = (await rowsOf(tx, plan.slot, seq, head, rc, false)).map((x) => {
        const fields = back.get((x.target.entity ?? x.target.row) as string);
        return fields === undefined ? x : { ...x, came_back: { fields } };
      });
      const slotName = (await readSlots(tx)).find((x) => x.slot === plan.slot)?.name ?? plan.slot;
      const sameKey = await sameKeysAfter(tx, plan);
      const left = await stillPending(tx, { ...d, now: ctx.now });
      const premises = await premisesAffectedBy(tx, plan.slot, seq, true);
      return {
        receipt: {
          id: d.id as never,
          type: "deletion" as never,
          decision: "cancel" as never,
          item_ver: itemVerOf(d.id, seq, rc),
          status: "resolved",
          cancelled: {
            rows,
            reverted: revertedOf(plan.rows),
            restored: restoredOf(plan.rows),
            kept_superseded: [],
            kept_effective: [],
            ...(sameKey.length > 0 ? { same_key: sameKey } : {}),
            rejudged: [],
            derived: derivedChangesOf(derived, plan.schema, slotName),
            ...(left !== undefined ? { still_pending: left } : {}),
            ...(premises !== undefined ? { premise_affected: premises } : {}),
          },
        },
        cancelled: d,
        ...(settledAgain > 0 ? { settledAgain: { slot: plan.slot, rows: settledAgain } } : {}),
        ...(behind.length > 0 ? { derivedBehind: { slot: plan.slot, tables: behind } } : {}),
        effect: { effect: "appended", seq, restores: rc },
      };
    },
  );
  const { receipt, cancelled, effect, settledAgain, derivedBehind } = await written.catch(
    async (e: unknown) => {
      throw tried === undefined ? e : await withUncancelled(store, e, tried);
    },
  );
  if (settledAgain !== undefined) input.onRowsSettledAgain?.(settledAgain);
  if (derivedBehind !== undefined) input.onDerivedBehind?.(derivedBehind);
  if (cancelled !== undefined) {
    await registerCancelled(anchor, ctx.tenant as TenantId, cancelled.id, ctx.now, input);
    await advanceToEnd(store, anchor, ctx.tenant as TenantId, input);
  }
  return noteEffect(receipt, effect);
}
