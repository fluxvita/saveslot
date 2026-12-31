// What a privacy deletion would do, worked out on the state now (docs/zh-CN/spec/03-data-model/
// 03-deletion.md «What the preview and the receipt must state», «Definition of the result of a deletion»; 09-event-format §5.9): the (event, target)
// contributions its sources take away, each affected row's or entity's replay, the positions it
// lists, and the impact summary its confirmation handle binds. Read only, in one read transaction;
// the preview and the confirmation both start here, so what is confirmed is what was previewed
// unless the impact summary changed (`preview_outdated`).
//
// Earlier deletions on an affected row are read from the log (./deletion-row.ts): the event is
// worked out with the other pending deletions, the list of positions with this one alone. The
// pending items it changes are changed by item events after its own (./deletion-items.ts).
// Every other shape, and each shape the later parts of the deletion do not apply yet, is
// refused before anything is appended, as `not_implemented` with a kind of its own:
//
// - `ops_after_deletion`: an operation on an affected row after its earliest deletion or
//   cancellation (it meets that event as L of the conflict criterion, not read yet);
// - `executed_deletion_on_row`: a deletion carried out touched an affected row (not applied yet);
// - `pending_items_touched`: an open item of a type other than a conflict or an awaiting
//   confirmation (a `flagged` item) has an entry block on the list of positions (its supersession or
//   refresh, 03-deletion «Definition of the result of a deletion», is not made yet);
// - `awaiting_not_a_write`: an awaiting item the deletion would open is a revert's or a revoke's
//   proposal (its `impact.reverted` / `referrers` are not worked out) (./deletion-items.ts);
// - `items_restored`, `succeeded_as_conflict`: members or candidates go back to their original
//   item, one an earlier deletion superseded or one still open whose candidates an earlier
//   deletion dropped (not reached with no earlier deletion), or a write awaiting is a conflict
//   candidate after (its new conflict item's candidate entry is not made yet)
//   (./deletion-items.ts);
// - `external_key`: the table has an external key (keys with deletion);
// - `premise`: a premise declaration names an affected row, as its target or its dependent row
//   (premises with deletion: the forecast and `premise.changed`);
// - `schema_const`: a schema switch filled a constant `backfill` into an affected row (the whole of it
//   is written, and is reached by the tests alone: `filledRowsForTests`); or a derived table reads
//   what it filled in an affected row's table and was not computed again (`derivedBehindFill`; only
//   a deletion asked for now: a cancellation, which lets the log replay again, and a deletion a
//   restore makes up are not refused for this);
// - `item_numbered_anew`: a restatement gives an (event, target) an item index it did not have
//   (apply does not number items anew);
// - `day_without_source`: on a row a switch filled a constant into, a day would stay in a block that
//   does not say who stated it (./deletion-days.ts; not expected: the list has every such block);
// - `referenced_revoke_awaiting`: an affected row refers to a row whose revoke awaits for its
//   referrers (high impact ②), or such a revoke, undecided, is on an affected row;
//   `revoke_conflict_cleared`, `revoke_noop_now_effective`: on a table that could be referred to
//   when it was written, a revoke that takes effect in the replay where, when written, it was a candidate whose conflict
//   the deletion clears, or a no-op (the row revoked already). A revoke awaits only for high
//   impact ②, so an awaiting one is the kind above (03-deletion «High-impact (recomputed)»: who
//   refers to it is other rows', which the replay of the affected rows does not see). The replay
//   refuses the shapes on the row itself; the referrer on another row is refused here.
// - On a slot that turned `undo_revoke_others` on (decision record undo-of-another-writer-by-
//   policy.md §4), a revoke also awaits for `other_writer`, judged again in the replay:
//   `revoke_noop_other_writer`, a revoke a no-op when written that would take effect removing
//   another principal's values (no item to await in); `revoke_awaiting_now_effective`, on a table
//   that could be referred to when it was written, an awaiting revoke whose item lists no referrer that would take
//   effect (high impact ② is other rows'), naming its item.

import { createHash } from "node:crypto";
import {
  type BizPoint,
  type CompiledBaseTable,
  type CompiledSchema,
  canonicalize,
  type FieldId,
  type FieldValue,
  isRestricted,
  type JsonValue,
  type OpNumber,
  type PartitionId,
  type Seq,
  type TableId,
} from "@fluxvita/saveslot-contract-core";
import { PREMISE_TIME } from "../apply/deletion-version.ts";
import { lastTable, type NamedTable, slotVersions as shapesOf } from "../apply/shapes.ts";
import { itemsResting, oldPlanNow, positionsOf, readPositionIndex } from "../delete/positions.ts";
import type { DerivedWrite } from "../derive/index.ts";
import { fillsLeft } from "../judge/across.ts";
import { edgeSources, endOrigins, endsOf, overwrittenEnds } from "../judge/ends.ts";
import { JudgeError } from "../judge/errors.ts";
import { noItems } from "../judge/fates.ts";
import type { BlockAddress, ItemRef, OpRecord, Restatement, TableShape } from "../judge/index.ts";
import { endSources, scopeSources, stateFromRecord, view } from "../judge/index.ts";
import { entryGivers, type WrittenEntry } from "../judge/items.ts";
import { contributionKey } from "../judge/model.ts";
import { removedByChange } from "../judge/others.ts";
import {
  type DeletionResult,
  deletionSteps,
  type ReplayOthers,
  replaySteps,
} from "../judge/replay-deletion.ts";
import { overlay } from "../judge/restate.ts";
import { endGivers, gapGivers } from "../judge/results.ts";
import { undoEntries, withWriteBackSources } from "../judge/revert.ts";
import { EVERYTHING, type Item, type RowState } from "../judge/state.ts";
import { type BaseCitations, takenAway } from "../judge/taken.ts";
import { withOwnEnds } from "../judge/write.ts";
import { readTail } from "../log/log.ts";
import type { Visibility } from "../read/slots.ts";
import { pendingDeletions, seesWhole } from "../read/sources.ts";
import { CONTRIBUTION, type TouchedRow, touchedBy } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";
import { GIVING_AGAIN, givesItemsAgain } from "../store/restating.ts";
import { restoreHistory } from "../store/restore-point.ts";
import { takingTurns } from "../store/turns.ts";
import { type Interval as Stretch, startOf, within } from "../time/index.ts";
import { readCitations } from "../write/citations.ts";
import { othersOf, type PriorLog, priorDeletions, rowInputs } from "../write/deletion-row.ts";
import { WriteError } from "../write/errors.ts";
import { heldToSource } from "../write/pipeline.ts";
import { droppedIn, replayShape } from "../write/plan.ts";
import { everConfirmsOthers, proposalPolicies, readSlots, rowEvents } from "../write/reads.ts";
import { actorsOf, type Interval, intervalOut } from "../write/receipt.ts";
import {
  creationInLog,
  decodeDeletionRecords,
  type RowContext,
  refIn,
  restatementBlocks,
  type StoredEvent,
} from "../write/record.ts";
import { crossingsOf, withFills } from "../write/switched.ts";
import { type NowOverridden, nowOverridden } from "./choice-covers.ts";
import { type DaysInput, leftAt, type OtherDeletion, unsaidAt } from "./deletion-days.ts";
import { type ItemEventsOut, itemEventsOf, itemsFromLog, type LogItem } from "./deletion-items.ts";
import { derivedBehindFill, refusedForConstant } from "./filled-rows.ts";
import { gapsClosed, type RevertedTo, revertedTo } from "./reverted-to.ts";
import { misreadFields, storedThere } from "./wrong-rows.ts";

/** The kinds of deletion this version refuses (see the file's head). */
export type RefusedKind =
  | "ops_after_deletion"
  | "executed_deletion_on_row"
  | "referenced_revoke_awaiting"
  | "external_key"
  | "premise"
  | "schema_const"
  | "item_numbered_anew"
  | "pending_items_touched"
  | "items_restored"
  | "succeeded_as_conflict"
  | "awaiting_not_a_write"
  /** A day would stay in a block that does not say who stated it (ops/deletion-days.ts). */
  | "day_without_source"
  /** Refused by the replay (judge/replay-deletion.ts), passed on with its kind. */
  | "revoke_conflict_cleared"
  | "revoke_noop_now_effective"
  /** `other_writer` judged again (decision record undo-of-another-writer-by-policy.md §4). */
  | "revoke_noop_other_writer"
  | "revoke_awaiting_now_effective";

const refuse = (
  kind: RefusedKind,
  message: string,
  detail: Record<string, unknown> = {},
  wayOn = "",
) =>
  new WriteError("internal", `a deletion ${message} is not implemented${wayOn}`, {
    reason: "not_implemented",
    kind,
    ...detail,
  });

/** A row or entity in a deletion's results (04-contract-types §1.5 `TargetRef`). */
export type DeletionTarget = NamedTable & { readonly row?: string; readonly entity?: string };

/** One affected row or entity, its replay worked out. */
export interface RowPlan {
  readonly table: CompiledBaseTable;
  /** The table was dropped (03-deletion «Rows of a table dropped since»). */
  readonly dropped: boolean;
  readonly shape: TableShape;
  readonly id: string;
  readonly isState: boolean;
  readonly records: readonly OpRecord[];
  /** The row's events (its own and its items'). */
  readonly events: readonly StoredEvent[];
  /** Its pending items, as their events say. */
  readonly items: ReadonlyMap<string, LogItem>;
  /** The last event of the row's log (its own and its items'): what its version is in the summary. */
  readonly last: Seq;
  readonly result: DeletionResult;
  /** This deletion's restatements alone, without the other pending deletions (its positions). */
  readonly restatedAlone: readonly Restatement[];
  /**
   * The events of the undos and revokes a connection proposed under `user_confirms`: their items
   * list what they would remove (decision record undo-of-another-writer-by-policy.md §3).
   */
  readonly removes: ReadonlySet<number>;
  /** What a connection did that removes another principal's stretches only after the deletion. */
  readonly removesOthersNow: readonly RemovesOthersNow[];
  /** What stands and a person's choice covers only after the deletion. */
  readonly overridden: readonly NowOverridden[];
  /** The stretches of its fields that go back to an earlier value. */
  readonly reverted: readonly RevertedTo[];
}

/**
 * A connection's undo, revoke or resolution that, after the deletion, removes stretches another
 * principal wrote and did not before (04-contract-types `DeletionPreviewResult.now_removes_others`;
 * decision record undo-of-another-writer-by-policy.md §4): it takes effect as recorded and is listed
 * apart. `seq`: the write (an undo or revoke, also one a connection's confirmation put in effect) or
 * the resolution; `item` and `decision` for a resolution; `ops`: the operations whose stretches it
 * now removes, their writers the list's.
 */
export interface RemovesOthersNow {
  readonly seq: Seq;
  readonly item?: string;
  readonly decision?: string;
  readonly ops: readonly number[];
}

/** The affected set, canonical: what the impact summary's hash is of. */
export interface AffectedSet {
  readonly rows: readonly { readonly table: string; readonly id: string; readonly last: Seq }[];
  readonly sources: readonly { readonly seq: Seq; readonly state: string }[];
  /** The pending items on the affected rows, with their versions and how they stand. */
  readonly items: readonly {
    readonly id: string;
    readonly version: number;
    readonly standing: string;
  }[];
  /**
   * The derived partitions the deletion writes, as its trial worked them out (./deletion.ts
   * `planWithDerived`): by group key (JCS), not partition ID, which a new partition gets at random.
   * Absent when no derived table reads an affected row: the hash is then as before.
   */
  readonly derived?: readonly {
    readonly table: string;
    readonly key: string;
    readonly emptied: boolean;
    readonly checksum: string | null;
  }[];
}

export interface DeletionPlan {
  readonly slot: string;
  /** The slot's current definition, the one the plan was worked out in. */
  readonly schema: CompiledSchema;
  /** The slot's policy version now: the deletion's `ctx` and its items record it (09 §5.1). */
  readonly policyVersion: number;
  readonly sources: readonly Seq[];
  readonly sourceIds: readonly string[];
  readonly bases: readonly BaseCitations[];
  /** The (event, target) contributions taken away. */
  readonly deleted: ReadonlySet<string>;
  readonly rows: readonly RowPlan[];
  readonly restated: readonly Restatement[];
  /** Each affected row's item events, worked out with placeholder IDs for new items. */
  readonly items: readonly ItemEventsOut[];
  /** The same, with the new items' IDs `newId` gives. */
  readonly itemEvents: (newId: () => string) => readonly ItemEventsOut[];
  /** The deletion event's own seq, if it were appended now. */
  readonly self: Seq;
  readonly positions: readonly BlockAddress[];
  /** The rows and entities it touches: each loses its history from `o` to `self` at the execution. */
  readonly touched: readonly (TouchedRow & { readonly target: DeletionTarget })[];
  /** The derived writes the deletion appends, as its trial worked them out; none without one. */
  readonly derived?: readonly DerivedWrite[];
  /**
   * The groups whose holding `key` block it lists, so their key is cleared with it (09 §5.7), by
   * derived table ID; none without a trial.
   */
  readonly keysCleared?: readonly { readonly table: string; readonly partition: PartitionId }[];
  readonly affected: AffectedSet;
  /** SHA-256 of the JCS of `affected`, hex. */
  readonly hash: string;
  /** The tail of the log the plan was worked out on. */
  readonly tail: Seq;
}

/** The impact summary's hash: SHA-256 over the JCS of the affected set. */
export const affectedHash = (a: AffectedSet): string =>
  createHash("sha256")
    .update(canonicalize(a as unknown as JsonValue))
    .digest("hex");

/**
 * The sources by their external IDs: one slot, none deleted or pending deletion, all in a slot the
 * caller sees whole. One that is not there or not visible (the same bytes), pending deletion or
 * removed is `not_found` (`source`), each such ID in `sources` with its state (04-contract
 * «deletion_preview»; 04-contract-types `not_found`).
 */
async function sourcesOf(
  tx: ReadTx,
  ids: readonly string[],
  visibility: Visibility = { kind: "all" },
): Promise<{ slot: string; seqs: Seq[]; states: Map<Seq, string> }> {
  if (ids.length === 0) {
    throw new WriteError("invalid_argument", "sources: at least one", {
      reason: "missing",
      param: "sources",
    });
  }
  const r = await tx.query<{
    seq: unknown;
    source_id: string;
    slot_id: string;
    deletion_state: string;
    frozen: boolean;
  }>(
    `SELECT o.seq, o.source_id, o.slot_id, o.deletion_state, s.frozen_by IS NOT NULL AS frozen
     FROM sources o LEFT JOIN slots s ON s.id = o.slot_id WHERE o.source_id = ANY($1)`,
    [[...new Set(ids)] as never],
  );
  // A slot frozen by a whole slot's deletion does not exist for any caller during its grace period
  // (03-deletion «During the grace period»): its sources are as not there, with no state.
  const found = new Map(
    r.rows
      .filter((x) => x.frozen !== true && seesWhole(visibility, x.slot_id))
      .map((x) => [x.source_id, x]),
  );
  const pendingBy = await pendingDeletions(
    tx,
    [...found.values()]
      .filter((x) => x.deletion_state === "pending_deletion")
      .map((x) => Number(x.seq)),
  );
  const states = [...new Set(ids)].flatMap((id) => {
    const x = found.get(id);
    if (x === undefined) return [{ id, state: "unknown" }];
    if (x.deletion_state === "pending_deletion") {
      const d = pendingBy.get(Number(x.seq));
      return [{ id, state: "pending_deletion", ...(d !== undefined ? { deletion: d.item } : {}) }];
    }
    if (x.deletion_state === "removed") return [{ id, state: "removed" }];
    return [];
  });
  if (states.length > 0) {
    throw new WriteError("not_found", "a source is not there, not visible or deleted", {
      reason: "source",
      param: "sources",
      sources: states,
    });
  }
  const slots = [...new Set(r.rows.map((x) => x.slot_id))];
  if (slots.length !== 1) {
    throw new WriteError("invalid_argument", "the sources are in more than one slot", {
      reason: "cross_slot",
      param: "sources",
    });
  }
  const seqs = r.rows.map((x) => Number(x.seq) as Seq).sort((a, b) => a - b);
  return {
    slot: slots[0] as string,
    seqs,
    states: new Map(r.rows.map((x) => [Number(x.seq) as Seq, x.deletion_state])),
  };
}

/**
 * The open items, other than conflicts and awaiting confirmations, the deletion touches: on an
 * affected row or entity, or with an entry block on the list of positions. The item events of this
 * version do not change them.
 */
async function otherItemsTouched(
  tx: ReadTx,
  positions: readonly BlockAddress[],
  rows: ReadonlySet<string>,
): Promise<string[]> {
  const r = await tx.query<{
    id: string;
    target_row: string | null;
    content_seq: unknown;
    content_path: string | null;
  }>(
    `SELECT i.id, i.target_row, e.content_seq, e.content_path FROM pending_items i
     LEFT JOIN pending_entries e ON e.item_id = i.id
     WHERE i.state = 'open' AND i.type NOT IN ('conflict', 'awaiting_confirmation')`,
  );
  const listed = new Set(positions.map((p) => `${p.seq}\u0000${p.path}`));
  return [
    ...new Set(
      r.rows
        .filter(
          (x) =>
            (x.target_row !== null && rows.has(x.target_row)) ||
            (x.content_path !== null &&
              listed.has(`${Number(x.content_seq)}\u0000${x.content_path}`)),
        )
        .map((x) => x.id),
    ),
  ].sort();
}

/**
 * The open items awaiting a revoke of high impact ② (`referencing_row` impact entries) one of whose
 * referrers is among `rows`: the deletion would change who refers to the revoked row, which the
 * replay of the affected rows does not see (03-deletion «High-impact (recomputed)», this version's limit).
 */
async function awaitingReferredBy(tx: ReadTx, rows: ReadonlySet<string>): Promise<string[]> {
  if (rows.size === 0) return [];
  const r = await tx.query<{ item_id: string; body: string }>(
    `SELECT e.item_id, c.body FROM pending_entries e
     JOIN pending_items i ON i.id = e.item_id
     JOIN log_content c ON c.seq = e.content_seq AND c.path = e.content_path
     WHERE i.state = 'open' AND i.type = 'awaiting_confirmation'
       AND e.content_path LIKE 'impact/%' AND c.body IS NOT NULL`,
  );
  const out = new Set<string>();
  for (const x of r.rows) {
    const b = JSON.parse(x.body) as { kind?: string; row?: string; entity?: string };
    const id = b.row ?? b.entity;
    if (b.kind === "referencing_row" && id !== undefined && rows.has(id)) out.add(x.item_id);
  }
  return [...out].sort();
}

/**
 * What a connection did under `undo_revoke_others: user_confirms` that removes another principal's
 * stretches after the deletion and did not before (`RemovesOthersNow`): undos and revokes it
 * proposed in effect when written (by the write's policy version) or by its confirmation (by the
 * write's or the confirmation's), and `take_candidate`, `take_previous` and a flagged item's
 * `revoke` it made (by the resolve's). What an operation removes is read by comparing the row just
 * before it with the row just after it, on the state before the deletion and on the replay's
 * (`removedByChange`), against the proposer or the one resolving.
 */
async function removesOthersNowOf(
  tx: ReadTx,
  records: readonly OpRecord[],
  before: RowState,
  after: RowState,
  events: readonly StoredEvent[],
): Promise<RemovesOthersNow[]> {
  const kinds = ["undo", "revoke", "confirm", "take_candidate", "take_previous"];
  const mine = records.filter((r) => kinds.includes(r.kind));
  if (mine.length === 0) return [];
  const origins = [
    ...new Set(mine.flatMap((r) => (r.kind === "confirm" ? [r.event, r.target] : [r.event]))),
  ];
  const policies = await proposalPolicies(tx, origins);
  const resolutions = new Map<number, { item?: string; decision?: string }>();
  for (const e of events) {
    if (e.header.type !== "item.resolved") continue;
    const t = e.blocks["target"] as { item?: string; decision?: string } | undefined;
    resolutions.set(e.header.seq, {
      ...(t?.item !== undefined ? { item: t.item } : {}),
      ...(t?.decision !== undefined ? { decision: t.decision } : {}),
    });
  }
  const byConnection = (event: number) => {
    const p = policies.get(event);
    return p !== undefined && isRestricted(p.actor) ? p : undefined;
  };
  type Candidate = {
    seq: Seq;
    op: number;
    against: string;
    opts: { values: "any_change" | "to_no_value"; lifts: boolean };
    resolution?: { item?: string; decision?: string };
  };
  const candidates: Candidate[] = [];
  const anyChange = { values: "any_change" as const, lifts: true };
  for (const r of mine) {
    const p = byConnection(r.event);
    if (r.kind === "confirm") {
      const w = records.find((x) => x.event === r.target);
      const proposer = byConnection(r.target);
      if (p === undefined || proposer === undefined) continue;
      if (w?.kind !== "undo" && w?.kind !== "revoke") continue;
      if (!p.confirmsOthers && !proposer.confirmsOthers) continue;
      candidates.push({ seq: w.event, op: r.op, against: proposer.actor, opts: anyChange });
      continue;
    }
    if (p === undefined || !p.confirmsOthers) continue;
    const head = records.find((x) => x.op === r.op && x.event !== r.event);
    const resolution =
      resolutions.get(r.op) ?? (head !== undefined ? resolutions.get(head.event) : undefined);
    if (r.kind === "take_candidate" || r.kind === "take_previous") {
      candidates.push({
        seq: r.event,
        op: r.op,
        against: p.actor,
        opts:
          r.kind === "take_candidate"
            ? { values: "to_no_value", lifts: r.unit === "existence" }
            : anyChange,
        ...(resolution !== undefined ? { resolution } : {}),
      });
      continue;
    }
    // An undo or revoke in effect when written; a flagged item's revoke is one, by its resolution.
    if (r.kind !== "undo" && r.kind !== "revoke") continue;
    const inEffect =
      r.kind === "undo"
        ? r.status === "applied"
        : r.items.some((x) => x.target === "existence" && x.status === "applied");
    if (!inEffect) continue;
    candidates.push({
      seq: r.event,
      op: r.op,
      against: p.actor,
      opts: anyChange,
      ...(resolution !== undefined ? { resolution } : {}),
    });
  }
  if (candidates.length === 0) return [];
  const removed = (st: RowState, c: Candidate) =>
    removedByChange(st, st, { upTo: (c.op - 1) as never }, { upTo: c.op as never }, c.opts);
  const ops = [
    ...new Set(candidates.flatMap((c) => [...removed(before, c), ...removed(after, c)])),
  ];
  const actor = await actorsOf(tx, ops);
  const out: RemovesOthersNow[] = [];
  for (const c of candidates) {
    const others = (st: RowState) =>
      removed(st, c).filter((o) => (actor.get(o) ?? c.against) !== c.against);
    const was = new Set(others(before));
    const now = others(after).filter((o) => !was.has(o));
    if (now.length === 0) continue;
    out.push({
      seq: c.seq,
      ...(c.resolution?.item !== undefined ? { item: c.resolution.item } : {}),
      ...(c.resolution?.decision !== undefined ? { decision: c.resolution.decision } : {}),
      ops: now,
    });
  }
  return out;
}

/** Whether a premise declaration names the row or entity, as its target or its dependent row. */
async function inPremise(tx: ReadTx, id: string): Promise<boolean> {
  const r = await tx.query<{ n: unknown }>(
    "SELECT 1 AS n FROM premise_decls WHERE target_row = $1 OR dep_row = $1 LIMIT 1",
    [id],
  );
  return r.rows.length > 0;
}

/** The operations declaring a premise on the row, or for it. */
async function declaring(tx: ReadTx, id: string): Promise<number[]> {
  const r = await tx.query<{ op: unknown }>(
    "SELECT DISTINCT op FROM premise_decls WHERE target_row = $1 OR dep_row = $1",
    [id],
  );
  return r.rows.map((x) => Number(x.op));
}

/** The writes whose premise's business time `positions` lists. */
const premiseOps = (positions: readonly BlockAddress[]): number[] => [
  ...new Set(positions.filter((p) => PREMISE_TIME.test(p.path)).map((p) => p.seq)),
];

/**
 * What a deletion refused for a premise says besides the row (04-contract-types `premise`): the
 * writes declaring the premises it meets, and which of its sources meet one, so that the others can
 * be deleted without them. A source meets one when it takes something of a row a declaration names,
 * or when a premise's business time came from it. Worked out source by source, on a refusal only.
 */
async function premisesStop(
  tx: ReadTx,
  /** The row the refusal is of; undefined: a premise's business time alone. */
  row: string | undefined,
  of: {
    readonly slot: string;
    readonly seqs: readonly Seq[];
    readonly bases: readonly BaseCitations[];
  },
): Promise<Record<string, unknown>> {
  const ops = new Set<number>(row === undefined ? [] : await declaring(tx, row));
  const met: Seq[] = [];
  for (const s of of.seqs) {
    const taken = takenAway(of.bases, new Set([s]));
    const rows = new Set(
      of.bases.filter((b) => b.targets.some((t) => taken.has(`${b.event}/${t}`))).map((b) => b.row),
    );
    const named = [];
    for (const id of rows) named.push(...(await declaring(tx, id)));
    const index = await readPositionIndex(tx, {
      slot: of.slot,
      sources: [s],
      bases: of.bases,
      deleted: taken,
      restated: [],
    });
    const listed = premiseOps(
      positionsOf({ sources: [s], deleted: taken, restated: [], index, self: Infinity as Seq }),
    );
    for (const op of [...named, ...listed]) ops.add(op);
    if (named.length > 0 || listed.length > 0) met.push(s);
  }
  const ids = await tx.query<{ id: string }>(
    "SELECT source_id AS id FROM sources WHERE seq = ANY($1) ORDER BY seq",
    [met] as never,
  );
  return {
    ops: [...ops].sort((a, b) => a - b),
    sources: ids.rows.map((x) => ({ id: x.id })),
  };
}

/** The row or entity op `i` of the write at `seq` writes. */
export async function rowOfOp(tx: ReadTx, seq: Seq, i: string): Promise<string | undefined> {
  const r = await tx.query<{ body: string }>(
    `SELECT body FROM ${rawContentOf("$1", "x.path = $2")} c`,
    [[seq], `ops/${i}/target`] as never,
  );
  const t =
    r.rows[0] === undefined ? undefined : (JSON.parse(r.rows[0].body) as Record<string, unknown>);
  return (t?.["row"] ?? t?.["entity"]) as string | undefined;
}

/**
 * The `tables/<t>` blocks of the switches whose recorded checksum may no longer hold (09 §5.9
 * `positions`, "those that become invalid as a consequence"): a replay from empty storage builds the
 * table without what the deletion cleared. That is each switch that rebuilt a table no earlier than a
 * block of an item of it that is among `cleared`:
 *
 * - a contribution's of a write (`CONTRIBUTION`, as the replay that finds a checksum left out reads
 *   it, ../apply/unchecked-rebuilds.ts). Whatever the deletion takes has one, and an item it only
 *   gives again too. A row revoked without days and an undo have none: they stand as recorded,
 *   whoever asked for them (`takenAway`);
 * - a constant's stretch, for the switch that filled it as well;
 * - what an earlier deletion or a cancellation gave an item.
 *
 * The last two are kept for safety: in every deletion the tests plan, a block of a write earlier than
 * them is cleared as well, and the list is the same without them. A checksum left out makes the log
 * unreadable; nothing says that such a block always is.
 *
 * Every other checksum still holds, and an import holds the table to it. One of these may hold too
 * (what the deletion takes was written over since); it is listed all the same, without rebuilding.
 */
async function checksumsInvalidated(
  tx: ReadTx,
  slot: string,
  cleared: readonly BlockAddress[],
): Promise<BlockAddress[]> {
  /** By table: the first event a block is cleared of. */
  const since = new Map<string, number>();
  const from = (table: string, seq: number) =>
    since.set(table, Math.min(seq, since.get(table) ?? seq));
  const items = cleared.filter((p) => CONTRIBUTION.test(p.path) || p.path.startsWith("restated/"));
  for (const p of cleared)
    if (p.path.startsWith("backfill/")) from(p.path.split("/")[1] as string, p.seq);
  if (items.length > 0) {
    const r = await tx.query<{ seq: unknown; table: string }>(
      `SELECT x.seq, e.target_table AS "table"
       FROM unnest($1::bigint[], $2::text[]) AS x (seq, path)
         LEFT JOIN log_content c ON c.seq = x.seq AND c.path = x.path AND x.path LIKE 'restated/%'
         JOIN log_events e ON e.seq = COALESCE((c.body::jsonb ->> 'event')::bigint, x.seq)
       WHERE e.type = 'write.base'`,
      [items.map((p) => p.seq), items.map((p) => p.path)] as never,
    );
    for (const x of r.rows) from(x.table, Number(x.seq));
  }
  if (since.size === 0) return [];
  const r = await tx.query<{ seq: unknown; path: string }>(
    `SELECT c.seq, c.path FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.type = 'schema.switched' AND e.slot = $1 AND c.path = ANY($2) AND c.body IS NOT NULL
     ORDER BY c.seq, c.path COLLATE "C"`,
    [slot, [...since.keys()].map((t) => `tables/${t}`)] as never,
  );
  return r.rows
    .map((x) => ({ seq: Number(x.seq) as Seq, path: x.path }))
    .filter((x) => x.seq >= (since.get(x.path.slice("tables/".length)) as number));
}

/**
 * Compatibility with logs written before 0.5.1 (#1119). Two blocks named in `deps` only the items
 * their content is about, not the contributions their ends come from (09 §3.5, §5.8):
 *
 * - an `impact/<k>` entry of what a revoke or an undo would remove (`overwritten_segment`), with the
 *   stretch's writer as its one dep;
 * - an undo proposal's `scope_valid`, naming the proposal and the revert entries;
 * - an `impact/<k>` entry of what a high-impact write awaiting confirmation would overwrite
 *   (#1146), naming the stretch's givers, not the write's own items where the stretch ends on its
 *   edge.
 *
 * The missing contributions are worked out by the rule this version writes them by, with the same
 * functions (`endSources`, `scopeSources`, `overwrittenEnds`), on the row's judged records as of the end of the
 * operation that gave the block: an end by what lies just beyond it, a scope by the writes that
 * keep part of a taken item out of it; never by a date that happens to match, except at a piece
 * boundary of a gap an earlier release wrote piece by piece. The block is listed when one of them
 * is an item this deletion takes away or restates on its own. From the records alone, not the state
 * with the other pending deletions (each deletion lists its own blocks in full). On this version's
 * blocks it gives nothing their `deps` do not already name.
 *
 * A block a deletion or a cancellation gave in its own item event (its operation is that event's)
 * was worked out on the replay right after it (`stateAfter`), not on the records as written, and so
 * are its sources: on the records as written its stretches can be others', which that deletion took
 * away. A deletion confirmed before 0.5.1 and still pending leaves such blocks in the earlier form.
 */
async function removalEntriesResting(
  tx: ReadTx,
  rowSeqs: ReadonlySet<number>,
  records: readonly OpRecord[],
  shape: TableShape,
  deleted: ReadonlySet<string>,
  restatedAlone: readonly Restatement[],
  stateAfter: (seq: Seq) => Promise<RowState>,
): Promise<BlockAddress[]> {
  const r = await tx.query<{
    seq: unknown;
    path: string;
    body: string;
    op: unknown;
    /** The item's origin event and its type, from the `item.created` that opened it. */
    origin: { event: unknown; type: unknown } | string | null;
    dep_count: unknown;
    by_deletion: boolean;
  }>(
    `SELECT c.seq, c.path, c.body, e.op,
       EXISTS (SELECT 1 FROM log_events dl WHERE dl.seq = e.op
               AND ${givesItemsAgain("dl")}) AS by_deletion,
       (SELECT json_build_object('event', o.target_event, 'type', oc.body::jsonb ->> 'type')
        FROM log_events o JOIN log_content oc ON oc.seq = o.seq AND oc.path = 'target'
        WHERE o.type = 'item.created'
          AND (oc.body::jsonb ->> 'item') = (t.body::jsonb ->> 'item') LIMIT 1) AS origin,
       (SELECT count(*) FROM block_deps d WHERE d.seq = c.seq AND d.path = c.path) AS dep_count
     FROM log_content c JOIN log_events e ON e.seq = c.seq
       JOIN log_content t ON t.seq = c.seq AND t.path = 'target'
     WHERE c.body IS NOT NULL AND c.removed_by IS NULL
       AND (c.path = 'scope_valid' OR c.path ~ '^impact/[0-9]+$')
       AND EXISTS (SELECT 1 FROM block_deps d
                   WHERE d.seq = c.seq AND d.path = c.path AND d.dep_event = ANY($1))
     ORDER BY c.seq, c.path`,
    [[...rowSeqs] as never],
  );
  if (r.rows.length === 0) return [];
  const restated = new Set(
    restatedAlone.map((x) => `${x.item.event}/${x.item.target}/${x.item.k}`),
  );
  const away = (g: { event: number; target: string; k: number }) =>
    deleted.has(contributionKey(g.event, g.target as never)) ||
    restated.has(`${g.event}/${g.target}/${g.k}`);
  const atWrite = stateFromRecord(shape, records);
  const iv = (v: { from?: string | null; to?: string | null }) => ({
    from: (v.from ?? null) as BizPoint | null,
    to: (v.to ?? null) as BizPoint | null,
  });
  const out: BlockAddress[] = [];
  for (const x of r.rows) {
    const b = JSON.parse(x.body) as {
      kind?: string;
      field?: string;
      gap?: boolean;
      op?: unknown;
      valid?: { from?: string | null; to?: string | null };
      spans?: { from?: string | null; to?: string | null }[];
    };
    const at = { upTo: Number(x.op) as OpNumber };
    const opened = (typeof x.origin === "string" ? JSON.parse(x.origin) : x.origin) as {
      event: unknown;
      type: unknown;
    } | null;
    const o =
      opened === null || opened.event === null
        ? undefined
        : records.find((y) => y.event === Number(opened.event));
    if (o === undefined) continue;
    const on = x.by_deletion ? await stateAfter(Number(x.op) as Seq) : atWrite;
    // A high-impact write awaiting confirmation: the stretches it would overwrite named their
    // givers, not the write's own items where they end on its edge (#1146). Its scope is the union
    // of its own items' intervals, every end its own. A conflict's entries name their candidate
    // already (`candidateImpact`), and no other item has these blocks.
    if (o.kind !== "undo" && o.kind !== "revoke") {
      if (opened?.type !== "awaiting_confirmation") continue;
      if (x.path === "scope_valid" || b.kind !== "overwritten_segment" || b.valid === undefined)
        continue;
      if (b.field === undefined || b.field === "existence") continue;
      const field = b.field as FieldId;
      const sourcesOf = (state: RowState) =>
        overwrittenEnds(
          state,
          at,
          {
            field,
            valid: iv(b.valid as never),
            gap: b.gap === true,
            ...(typeof b.op === "number" ? { op: b.op as OpNumber } : {}),
          },
          state.items.filter((y) => y.event === o.event && y.target === field),
        );
      if (sourcesOf(on).some(away)) out.push({ seq: Number(x.seq) as Seq, path: x.path });
      continue;
    }
    // An undo's or a revoke's entry written before 0.5.1 named its stretch's writer alone: one
    // with more deps is this version's, and names its ends already (#1129).
    if (x.path !== "scope_valid" && Number(x.dep_count) !== 1) continue;
    const sourcesOn = (state: RowState): { event: number; target: string; k: number }[] => {
      if (x.path === "scope_valid") {
        if (o.kind !== "undo" || o.revert.before === undefined) return [];
        const entries = undoEntries(
          state,
          o.revert.before,
          o.includeLater === true,
          (at.upTo + 1) as OpNumber,
          0,
        );
        const spans = (b.spans ?? []).map(iv);
        return endOrigins(state, scopeSources(state, entries, spans, at), endsOf(spans));
      } else {
        if (b.kind !== "overwritten_segment" || b.valid === undefined) return [];
        if (b.field === undefined || b.field === "existence") return [];
        if (typeof b.op !== "number") return [];
        const range = o.kind === "revoke" ? state.items.filter((y) => y.event === o.event) : null;
        return endSources(
          state,
          at,
          {
            field: b.field as FieldId,
            valid: iv(b.valid),
            op: b.op as OpNumber,
            gap: b.gap === true,
          },
          range === null ? null : { area: range.flatMap((y) => y.valid as never), items: range },
        );
      }
    };
    if (sourcesOn(on).some(away)) out.push({ seq: Number(x.seq) as Seq, path: x.path });
  }
  return out;
}

/**
 * Compatibility with logs written before 0.6.1 (#1521, #1529): a block keeping a stretch and its
 * ends named what gives the ends, but not always the write that stated the day, where a giver's own
 * end is another contribution's, or the day is one of the write's that gives the block. They are
 * `ack/<j>` of the row's writes; `candidates/<k>`, `impact/<k>`, `current/<k>` and `previous/<k>` of its items; and
 * `results/<i>/*` of the deletions and cancellations on it, those of a gap and at the boundary of a
 * value besides (#1504).
 *
 * What is missing is worked out by the functions this version names them with, on the state the
 * block was worked out on: the row's records as written, or, for one a deletion or a cancellation
 * gave, the replay with the deletions pending right after it (`stateAfter`). Nothing is written to
 * a row after a deletion on it (`ops_after_deletion`), so the records are the same. The block is
 * listed when one of them is an item this deletion takes away or restates on its own, as one named
 * in `deps` is (09 §3.5 rule 1). On this version's blocks it gives nothing their `deps` do not
 * already name.
 */
async function endsResting(
  tx: ReadTx,
  row: string,
  rowSeqs: ReadonlySet<number>,
  records: readonly OpRecord[],
  shape: TableShape,
  prior: PriorLog,
  deleted: ReadonlySet<string>,
  restatedAlone: readonly Restatement[],
  stateAfter: (seq: Seq) => Promise<RowState>,
): Promise<BlockAddress[]> {
  if (shape.kind !== "state") return [];
  const restated = new Set(
    restatedAlone.map((x) => `${x.item.event}/${x.item.target}/${x.item.k}`),
  );
  const away = (g: ItemRef) =>
    deleted.has(contributionKey(g.event, g.target)) ||
    restated.has(`${g.event}/${g.target}/${g.k}`);
  const out: BlockAddress[] = [];
  const atWrite = stateFromRecord(shape, records);
  for (const o of records) {
    if (!("ack" in o) || o.ack === undefined) continue;
    const own = atWrite.items.filter((x) => x.event === o.event);
    o.ack.forEach((a, j) => {
      const ends = [startOf(a.valid), a.valid[a.valid.length - 1]?.to ?? null];
      const named = { ...a, deps: endOrigins(atWrite, a.deps, ends) };
      if (withOwnEnds(atWrite, [named], own, o.kind !== "write").some((x) => x.deps.some(away)))
        out.push({ seq: o.event as Seq, path: `ack/${j}` });
    });
  }
  type Valid = { readonly from?: string | null; readonly to?: string | null };
  const iv = (v: Valid): Stretch => ({
    from: (v.from ?? null) as BizPoint | null,
    to: (v.to ?? null) as BizPoint | null,
  });
  const items = await tx.query<{ seq: unknown; path: string; body: string; after: unknown }>(
    `SELECT c.seq, c.path, c.body, dl.seq AS after
     FROM log_content c JOIN log_events e ON e.seq = c.seq
       LEFT JOIN log_events dl ON dl.seq = e.op
         AND ${givesItemsAgain("dl")}
     WHERE c.body IS NOT NULL AND c.removed_by IS NULL
       AND e.type IN ('item.created', 'item.refreshed', 'item.merged')
       AND (c.path = 'scope_valid' OR c.path ~ '^(candidates|impact|current|previous|proposed)/[0-9]+$')
       AND EXISTS (SELECT 1 FROM block_deps d
                   WHERE d.seq = c.seq AND d.path = c.path AND d.dep_event = ANY($1))
     ORDER BY c.seq, c.path`,
    [[...rowSeqs] as never],
  );
  // The item's interval as the same event gave it: an entry that stops at its edge rests on what
  // gives the edge, which earlier versions named in `scope_valid` only.
  const scopes = new Map(
    items.rows.flatMap((x) => {
      if (x.path !== "scope_valid") return [];
      const b = JSON.parse(x.body) as { spans?: readonly Valid[]; deps?: readonly unknown[] };
      return [[Number(x.seq), { spans: (b.spans ?? []).map(iv), deps: b.deps ?? [] }] as const];
    }),
  );
  for (const x of items.rows) {
    const b = JSON.parse(x.body) as {
      valid?: Valid;
      spans?: readonly Valid[];
      items?: readonly { readonly valid?: Valid }[];
      deps?: readonly unknown[];
    };
    if (oldPlanNow() && x.path.startsWith("proposed/")) continue;
    const spans =
      b.spans ??
      (b.valid !== undefined
        ? [b.valid]
        : (b.items ?? []).flatMap((i) => (i.valid === undefined ? [] : [i.valid])));
    if (spans.length === 0 || b.deps === undefined) continue;
    const state = x.after === null ? atWrite : await stateAfter(Number(x.after) as Seq);
    const ends = endsOf(spans.map(iv));
    const scope = x.path.startsWith("current/") ? scopes.get(Number(x.seq)) : undefined;
    const edge =
      scope === undefined ? [] : edgeSources(state, scope.spans, scope.deps.map(refIn), ends);
    if (endOrigins(state, [...b.deps.map(refIn), ...edge], ends).some(away))
      out.push({ seq: Number(x.seq) as Seq, path: x.path });
  }
  for (const e of prior.events) {
    if (e.header.type === "deletion.executed") continue;
    for (const [path, body] of Object.entries(e.blocks)) {
      if (!/^restated\/\d+$/.test(path)) continue;
      const b = body as {
        event: number;
        valid?: Valid;
        seen_valid?: Valid;
        deps?: readonly unknown[];
      };
      const v = b.valid ?? b.seen_valid;
      if (!rowSeqs.has(b.event) || v === undefined || b.deps === undefined) continue;
      const state = await stateAfter(e.header.seq);
      // The item's own sources on that replay: an earlier version named fewer for a write-back.
      const it = refIn(b);
      const own = state.items.find(
        (x) => x.event === it.event && x.target === it.target && x.k === it.k,
      );
      const refs = [...b.deps.map(refIn), ...(own?.deps ?? [])];
      if (endOrigins(state, refs, endsOf([iv(v)])).some(away))
        out.push({ seq: e.header.seq, path });
    }
    const at = Object.keys(e.blocks).find((p) => {
      if (!/^results\/\d+\/target$/.test(p)) return false;
      const t = e.blocks[p] as { row?: string; entity?: string };
      return (t.entity ?? t.row) === row;
    });
    if (at === undefined) continue;
    const prefix = at.slice(0, -"target".length);
    for (const [path, body] of Object.entries(e.blocks)) {
      if (!path.startsWith(prefix) || path === at) continue;
      const state = await stateAfter(e.header.seq);
      const field = /^fields\/(f\d+)\/\d+$/.exec(path.slice(prefix.length));
      const b = body as { valid?: Valid; gaps?: readonly Valid[] };
      const from =
        field !== null
          ? b.valid === undefined
            ? []
            : endGivers(state, field[1] as FieldId, [iv(b.valid)])
          : gapGivers(state, (b.gaps ?? []).map(iv));
      if (from.some(away)) out.push({ seq: e.header.seq, path });
    }
  }
  return out;
}

/**
 * What the operations of earlier deletions and cancellations on the row gave (`given`: their events'
 * seqs) that rests on what this deletion takes away by an item carried: the values in their results
 * (`results/<i>/fields/<f>/<j>`), the items they restate (`restated/<j>`) and the entries of the items
 * they refresh. Such a block names the item giving the value, not always where that item had it from
 * then: a write-back takes the value of another write once a deletion takes away what it had
 * carried. This deletion alone, apart from that one, need not touch the write-back, so its
 * restatements do not name it either. The source is followed on the replay right after the event
 * (`stateAfter`), from item to item carried (09 §3.5 rule 1). On a state table a dep may give an end
 * alone. There a result's value is followed from what the block carries, and a restated item's `deps`
 * name its sources in full; an entry of an item names neither, and is followed from the items its
 * value comes from (`entryGivers`).
 */
async function givenResting(
  tx: ReadTx,
  given: readonly Seq[],
  rowSeqs: ReadonlySet<number>,
  isState: boolean,
  deleted: ReadonlySet<string>,
  restatedAlone: readonly Restatement[],
  stateAfter: (seq: Seq) => Promise<RowState>,
  switched: boolean,
): Promise<BlockAddress[]> {
  if (given.length === 0) return [];
  const r = await tx.query<{
    op: unknown;
    seq: unknown;
    path: string;
    dep_event: unknown;
    dep_field: string;
    dep_k: unknown;
    /** An entry of an item on a state table that has a value. */
    entry: string | null;
  }>(
    `SELECT e.op, d.seq, d.path, d.dep_event, d.dep_field, d.dep_k,
       CASE WHEN $3::boolean AND d.dep_kind <> 'carried' THEN c.body END AS entry
     FROM log_events e JOIN block_deps d ON d.seq = e.seq
       JOIN log_content c ON c.seq = d.seq AND c.path = d.path
     WHERE e.op = ANY($1) AND d.dep_event = ANY($2) AND c.body IS NOT NULL
       AND (d.dep_kind = 'carried' OR NOT $3::boolean OR
         c.path ~ '^(current|previous|impact|proposed)/[0-9]+$')
     ORDER BY d.seq, d.path COLLATE "C"`,
    [[...given] as never, [...rowSeqs] as never, isState],
  );
  const restated = new Set(restatedAlone.map((x) => itemRef(x.item)));
  const away = (g: ItemRef) =>
    deleted.has(contributionKey(g.event, g.target)) || restated.has(itemRef(g));
  const blocks = new Map<
    string,
    { op: Seq; at: BlockAddress; names: ItemRef[]; entry: WrittenEntry | null }
  >();
  for (const x of r.rows) {
    const at = { seq: Number(x.seq) as Seq, path: x.path };
    const b = blocks.get(`${at.seq} ${at.path}`) ?? {
      op: Number(x.op) as Seq,
      at,
      names: [],
      entry: x.entry === null ? null : (JSON.parse(x.entry) as WrittenEntry),
    };
    b.names.push({
      event: Number(x.dep_event) as Seq,
      target: x.dep_field as ItemRef["target"],
      k: Number(x.dep_k),
    });
    blocks.set(`${at.seq} ${at.path}`, b);
  }
  const out: BlockAddress[] = [];
  const byRef = new Map<Seq, ReadonlyMap<string, Item>>();
  for (const { op, at, names, entry } of blocks.values()) {
    const items =
      byRef.get(op) ?? new Map((await stateAfter(op)).items.map((x) => [itemRef(x), x]));
    byRef.set(op, items);
    const seen = new Set<string>();
    for (
      let next = entry === null ? names : entryGivers(items, names, entry, switched);
      next.length > 0;
    ) {
      if (next.some(away)) {
        out.push(at);
        break;
      }
      for (const g of next) seen.add(itemRef(g));
      next = next
        .flatMap((g) => items.get(itemRef(g))?.carried ?? [])
        .filter((g) => !seen.has(itemRef(g)));
    }
  }
  return out;
}

/** The cancellations with an item event among `events`, the row's. */
const cancellationsRefreshing = (prior: PriorLog, events: readonly StoredEvent[]): Seq[] => {
  const ops = new Set(events.map((e) => e.header.op ?? e.header.seq));
  return prior.events
    .filter((e) => e.header.type === "deletion.cancelled" && ops.has(e.header.seq))
    .map((e) => e.header.seq);
};

/** The slot's pending deletions, each with the blocks it lists. */
async function otherDeletions(tx: ReadTx, prior: PriorLog): Promise<OtherDeletion[]> {
  const pending = prior.deletions.filter((d) => d.state === "pending");
  if (pending.length === 0) return [];
  const listed = new Map(pending.map((d) => [d.seq as number, new Set<string>()]));
  const r = await tx.query<{ deletion_seq: unknown; seq: unknown; path: string }>(
    "SELECT deletion_seq, seq, path FROM pending_blocks WHERE deletion_seq = ANY($1)",
    [pending.map((d) => d.seq)] as never,
  );
  for (const b of r.rows) listed.get(Number(b.deletion_seq))?.add(`${Number(b.seq)} ${b.path}`);
  return pending.map((d) => ({
    deleted: d.deleted,
    listed: listed.get(d.seq as number) as Set<string>,
  }));
}

const itemRef = (x: ItemRef): string => `${x.event}/${x.target}/${x.k}`;

/**
 * The items whose block last given is a restatement among `listed`: this deletion clears it, and
 * gives the item again (09 §5.9 rule 2). A cancelled deletion's blocks do not count (§5.7).
 *
 * Only logs written before 0.6.2 need it. There an item was not restated when one it carries was, so
 * its last block can be an older one than that of the item it takes its value from, and nothing else
 * restates it (earlier-results-sample.test.ts, "chain"). In a log of this version the restatements
 * go from item to item carried, and give the same without it.
 * A `restated/<k>` of a `values.resettled` never decides here: it has the deps of the block it
 * copies (09 §5.14), so a deletion that lists the one lists the other.
 */
function lastGivenIn(
  ctx: RowContext,
  prior: PriorLog,
  listed: readonly BlockAddress[],
): ReadonlySet<string> {
  const at = new Set(listed.map((b) => `${b.seq} ${b.path}`));
  const cancelled = new Set(
    prior.deletions.filter((d) => d.state === "cancelled").map((d) => d.seq as number),
  );
  const last = new Map<string, string>();
  for (const e of prior.events) {
    if (cancelled.has(e.header.seq)) continue;
    if (!GIVING_AGAIN.includes(e.header.type)) continue;
    for (const { k, restatement } of restatementBlocks(ctx, e.blocks))
      last.set(itemRef(restatement.item), `${e.header.seq} restated/${k}`);
  }
  return new Set([...last].filter(([, b]) => at.has(b)).map(([item]) => item));
}

/**
 * Compatibility with logs written before 0.6.1 (#1171, #1628): a revert's write-back
 * (`span/<target>/<k>` of an undo, a merge-base revert or a confirmation of an undo) did not name
 * all it rests on: before 0.5.1, the write-backs of the reverts that bound what a covering write
 * still covers; before 0.6.1, what makes the giver of a state stop at one of its ends (a write in a
 * revoke's hole). `completed` are the row's records with those named (`withWriteBackSources`, by
 * the functions this version names them with); the block is listed when one is an item this
 * deletion takes away or restates on its own. On this version's blocks it gives nothing their
 * `deps` do not already name. Only the row operations' `write.base` blocks need it: a deletion's
 * `restated/<k>` is followed on the replay (`endsResting`). The item is given again with its
 * sources in full, as the replay works them out (`restatements`, rule 1). The records as written
 * are the state these blocks were worked out on: a row written after a deletion touched it, or
 * touched by a deletion carried out, is refused before this runs (`ops_after_deletion`,
 * `executed_deletion_on_row`). Cost: nothing on a row with no revert record; otherwise one read of
 * those events' `span/*` blocks by their `seq`.
 */
async function writeBacksResting(
  tx: ReadTx,
  completed: readonly OpRecord[],
  deleted: ReadonlySet<string>,
  restatedAlone: readonly Restatement[],
): Promise<BlockAddress[]> {
  const reverts = completed.filter(
    (o) =>
      (o.kind === "undo" || o.kind === "take_previous" || o.kind === "confirm") &&
      o.revert !== undefined,
  );
  if (reverts.length === 0) return [];
  const present = new Set(
    (
      await tx.query<{ seq: unknown; path: string }>(
        `SELECT b.seq, b.path FROM ${rawContentOf(
          "$1",
          "x.path LIKE 'span/%' AND x.body IS NOT NULL AND x.removed_by IS NULL",
        )} b`,
        [[...new Set(reverts.map((x) => x.event))] as never],
      )
    ).rows.map((x) => `${Number(x.seq)} ${x.path}`),
  );
  const restated = new Set(
    restatedAlone.map((x) => `${x.item.event}/${x.item.target}/${x.item.k}`),
  );
  const away = (g: ItemRef) =>
    deleted.has(contributionKey(g.event, g.target)) ||
    restated.has(`${g.event}/${g.target}/${g.k}`);
  const out: BlockAddress[] = [];
  for (const o of reverts)
    for (const x of "items" in o ? o.items : []) {
      const path = `span/${x.target}/${x.k}`;
      if (present.has(`${o.event} ${path}`) && x.deps.some(away))
        out.push({ seq: o.event as Seq, path });
    }
  return out;
}

/**
 * The shapes of an affected row this version refuses before replaying it (see the file's head):
 * `external_key`, `premise`, `schema_const`. A cancellation refuses the same.
 */
export async function refuseRowShapes(
  tx: ReadTx,
  table: CompiledBaseTable,
  id: string,
  /** What a deletion's `premise` refusal names besides the row; a cancellation gives none. */
  premises?: () => Promise<Record<string, unknown>>,
): Promise<void> {
  if (table.external_key !== undefined) {
    throw refuse("external_key", "on a table with an external key", { table: table.id });
  }
  if (await inPremise(tx, id)) {
    throw refuse("premise", "on a row a premise declaration names", {
      row: id,
      ...(await premises?.()),
    });
  }
  if (await refusedForConstant(tx, id)) {
    throw refuse("schema_const", "on a row holding a schema constant", { row: id });
  }
}

/**
 * Refuses a deletion listing a premise declaration's business time (09 §5.7), or its cancellation:
 * apply reads it, and this version does not work out the marks it changes (`premise.changed`), so
 * none is written. `detail`: what the refusal names, of the first position listed.
 */
export async function refusePremiseTime(
  positions: readonly { readonly seq: number; readonly path: string }[],
  detail: (p: { readonly seq: Seq; readonly path: string }) => Promise<Record<string, unknown>>,
): Promise<void> {
  const p = positions.find((x) => PREMISE_TIME.test(x.path));
  if (p !== undefined)
    throw refuse(
      "premise",
      "clearing the business time of a premise declaration",
      await detail({ seq: p.seq as Seq, path: p.path }),
    );
}

const lastOf = (events: readonly StoredEvent[]): Seq =>
  events.reduce((m, e) => Math.max(m, e.header.seq), 0) as Seq;

/**
 * Works out a deletion of `sourceIds` on the state `tx` reads. Refuses (`WriteError`) what this
 * version does not do, before anything else is worked out where it can.
 */
export async function planDeletion(
  tx: ReadTx,
  input: { readonly sourceIds: readonly string[]; readonly visibility?: Visibility },
): Promise<DeletionPlan> {
  const { slot, seqs, states } = await sourcesOf(tx, input.sourceIds, input.visibility);
  return planDeletionOf(tx, {
    slot,
    sources: seqs,
    states,
    sourceIds: input.sourceIds,
    asked: true,
  });
}

/**
 * The same, from the sources' seqs in `slot`, already found to be there and not pending deletion
 * (`planDeletion` checks that from their IDs). `states`: each source's deletion state, for the
 * summary (`present` when not given).
 */
export async function planDeletionOf(
  tx: ReadTx,
  input: {
    readonly slot: string;
    readonly sources: readonly Seq[];
    readonly states?: ReadonlyMap<Seq, string>;
    readonly sourceIds?: readonly string[];
    /**
     * Asked for now, by someone who can put a derived table right first (`derivedBehindFill`); not
     * one a restore makes up, which goes through: refused, the backup could not be restored at all.
     */
    readonly asked?: boolean;
  },
): Promise<DeletionPlan> {
  const slot = input.slot;
  const seqs = [...new Set(input.sources)].sort((a, b) => a - b);
  const states = input.states ?? new Map<Seq, string>();
  const slotRow = (await readSlots(tx)).find((s) => s.slot === slot);
  if (slotRow === undefined) {
    throw new WriteError("internal", "the sources' slot has no current schema", {
      reason: "inconsistent",
    });
  }
  const compiled: CompiledSchema = slotRow.compiled;
  const tail = ((await readTail(tx))?.seq ?? 0) as Seq;
  const bases = await readCitations(tx, slot, seqs);
  const deleted = takenAway(bases, new Set(seqs));

  // The rows and entities a contribution is taken away from.
  const byRow = new Map<string, string>();
  for (const b of bases) {
    if (b.targets.some((t) => deleted.has(`${b.event}/${t}`))) byRow.set(b.row, b.table);
  }
  const prior = byRow.size === 0 ? { deletions: [], events: [] } : await priorDeletions(tx, slot);
  // The same as of right after one of them, read once each.
  const priorsAt = new Map<Seq, Promise<PriorLog>>();
  const priorAt = (seq: Seq) => {
    const p = priorsAt.get(seq) ?? priorDeletions(tx, slot, (seq + 1) as Seq);
    priorsAt.set(seq, p);
    return p;
  };
  const slotShapes = await shapesOf(tx, slot);
  const versions = slotShapes.map((v) => v.compiled);
  // A slot that never had `undo_revoke_others` at `user_confirms`: nothing for `other_writer` to
  // judge again or to list (decision record undo-of-another-writer-by-policy.md §4).
  const everOthers = await everConfirmsOthers(tx, slot);
  // A referrer of a revoke awaiting for high impact ②, on another row: refused, as the replay
  // refuses such a revoke on the row itself (`referenced_revoke_awaiting`).
  const awaiting = await awaitingReferredBy(tx, new Set(byRow.keys()));
  if (awaiting.length > 0) {
    throw refuse("referenced_revoke_awaiting", "of a row referring to a revoke awaiting for it", {
      items: awaiting,
    });
  }
  const restores = await restoreHistory(tx);
  const rows: RowPlan[] = [];
  /** Items whose value or ends rest on what this deletion takes away or restates on its own. */
  const resting = new Set<string>();
  /** Removal entries written before 0.5.1 whose ends rest on what this deletion takes away. */
  const removalEnds: BlockAddress[] = [];
  /** The rows with a constant this deletion clears, for the days it could leave behind. */
  const withDays: DaysInput[] = [];
  for (const [id, tableId] of [...byRow].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const table = lastTable(versions, tableId);
    if (table === undefined || table.kind !== "base") {
      throw new WriteError("internal", "a cited row's table is not a base table now", {
        reason: "inconsistent",
      });
    }
    await refuseRowShapes(tx, table, id, () => premisesStop(tx, id, { slot, seqs, bases }));
    // From when on the table may be referred to, by every version the slot has had: the replay
    // refuses a revoke a candidate or a no-op when written since then that takes effect
    // (`revoke_conflict_cleared`, `revoke_noop_now_effective`).
    const shape = replayShape(table, slotShapes);
    const isState = shape.kind === "state";
    const read: RowContext = {
      ...(droppedIn(versions, table.id) ? { dropped: true as const } : {}),
      deleting: deleted,
      table: table.id,
      target: isState ? { entity: id as never } : { row: id as never },
      shape,
      granularity: isState && table.time.type === "state" ? table.time.granularity : "date",
      restores,
    };
    // The row from every contribution, those earlier pending deletions list included: the replay
    // works out this deletion's positions as the confirmation will (each lists its own in full).
    const events = await rowEvents(tx, table.id, id, { includePendingDeletionBlocks: true });
    const crossings = await withFills(
      tx,
      read,
      crossingsOf(slotShapes, table.id, shape.referable),
      slotShapes,
      slot,
      id,
      events,
      prior,
    );
    const ctx: RowContext = { ...read, crossings };
    // Earlier deletions on the row: the other pending ones and the blocks they and the
    // cancellations gave (./deletion-row.ts); what this version does not read, refused.
    const inputs = rowInputs(ctx, events, prior);
    if ("kind" in inputs) {
      throw refuse(
        inputs.kind,
        inputs.kind === "ops_after_deletion"
          ? "on a row written or decided on after an earlier deletion"
          : "on a row a deletion carried out touched",
        { row: id, ...inputs },
      );
    }
    const records = inputs.records;
    const rowSeqs = new Set(events.map((e) => e.header.seq as number));
    const replayOthers: ReplayOthers = everOthers
      ? await othersOf(tx, records, events, id)
      : { confirms: new Set(), actorOf: new Map(), referenced: new Set() };
    // The state before this deletion: the records', with the other pending deletions (and what
    // cancellations kept in effect) replayed, given to `deletionSteps`. An awaiting item an
    // earlier deletion opened has its members there, not in the records as written.
    const state =
      inputs.pendingBefore.size > 0 || inputs.keptEffective.size > 0
        ? (
            await takingTurns(
              replaySteps(
                shape,
                records,
                inputs.pendingBefore,
                [],
                inputs.latest,
                new Set(),
                inputs.keptEffective,
                undefined,
                replayOthers,
              ),
            )
          ).state
        : stateFromRecord(shape, records);
    // Which pending item each (event, target) is in, as the row's item events say.
    const logItems = itemsFromLog(
      events,
      state,
      inputs.pendingBefore.size > 0 || inputs.keptEffective.size > 0
        ? stateFromRecord(shape, records)
        : undefined,
      prior.events,
      ctx.crossings,
    );
    // The row as the replay had it right after a deletion or a cancellation on it: one replay for
    // each, not one for each block it gave.
    const states = new Map<Seq, Promise<RowState>>();
    const replayedAt = async (seq: Seq): Promise<RowState> => {
      // Without the item events of the deletions after it.
      const until = events.filter((e) => (e.header.op ?? e.header.seq) <= seq);
      const then = rowInputs(ctx, until, await priorAt(seq));
      if ("kind" in then) {
        throw new WriteError("internal", "a deletion on the row that its log does not read", {
          reason: "inconsistent",
          row: id,
        });
      }
      return (
        await takingTurns(
          replaySteps(
            shape,
            records,
            then.pendingBefore,
            [],
            then.latest,
            new Set(),
            then.keptEffective,
            undefined,
            replayOthers,
          ),
        )
      ).state;
    };
    const stateAfter = (seq: Seq) => {
      const known = states.get(seq) ?? replayedAt(seq);
      states.set(seq, known);
      return known;
    };
    let result: DeletionResult;
    let restatedAlone: readonly Restatement[];
    // The blocks earlier deletions and cancellations gave that rest on what this one takes away.
    let given: readonly BlockAddress[] = [];
    try {
      const withOthers = inputs.pendingBefore.size > 0 || inputs.touchedBy.length > 0;
      // The list of positions is this deletion's alone, apart from the other pending ones
      // (03-deletion «Each deletion lists all its positions on its own»): its own replay's
      // restatements, against the row with no pending deletion. The blocks the log last gave without
      // the pending deletions' restatements (`latestAlone`) are not that row: a cancellation made
      // while another deletion was pending gave blocks with that deletion in effect. The replay with
      // no deletion gives the row its blocks, the baseline.
      const baseline = withOthers
        ? overlay(
            inputs.latestAlone,
            (
              await takingTurns(
                replaySteps(
                  shape,
                  records,
                  new Set(),
                  [],
                  inputs.latestAlone,
                  new Set(),
                  inputs.keptEffective,
                  undefined,
                  replayOthers,
                ),
              )
            ).restated,
            new Set(),
            records,
          )
        : undefined;
      const alone =
        baseline !== undefined
          ? (
              await takingTurns(
                replaySteps(
                  shape,
                  records,
                  deleted,
                  [],
                  baseline,
                  new Set(),
                  inputs.keptEffective,
                  undefined,
                  replayOthers,
                ),
              )
            ).restated
          : undefined;
      // What its own list clears, the event restates as it is too (09 §5.9 rule 2): by a dep
      // or a carried item deleted or restated alone.
      const byRef = new Map(
        (alone ?? []).map((r) => [`${r.item.event}/${r.item.target}/${r.item.k}`, r]),
      );
      const ref = (d: { event: number; target: string; k: number }) =>
        `${d.event}/${d.target}/${d.k}`;
      const takenHere = (d: { event: number; target: string }) =>
        deleted.has(`${d.event}/${d.target}`);
      if (alone !== undefined)
        given = await givenResting(
          tx,
          // Also a cancellation that gave entries of the row's items and nothing else on the row:
          // `touchedBy` does not have it, as its own event does not name the row.
          [...new Set([...inputs.touchedBy, ...cancellationsRefreshing(prior, events)])],
          rowSeqs,
          isState,
          deleted,
          alone,
          stateAfter,
          (ctx.crossings?.length ?? 0) > 0,
        );
      const again = lastGivenIn(ctx, prior, given);
      const there = await storedThere(tx, slotShapes, table, id);
      result = await takingTurns(
        deletionSteps(
          shape,
          records,
          new Set([...deleted, ...inputs.pendingBefore]),
          inputs.pendingBefore,
          logItems.given,
          () => [],
          inputs.latest,
          inputs.keptEffective,
          withOthers
            ? {
                dep: (d) => takenHere(d) || byRef.has(ref(d)),
                carried: (d) => takenHere(d) || byRef.has(ref(d)),
                own: (d) => again.has(ref(d)),
              }
            : undefined,
          replayOthers,
          state,
          await misreadFields(tx, slot, slotShapes, table, id),
          {
            origin: creationInLog(events, prior.events),
            ...(there === undefined ? {} : { there }),
          },
        ),
      );
      if (ctx.dropped === true) result = { ...result, items: noItems(result.items) };
      restatedAlone = alone ?? result.replay.restated;
    } catch (e) {
      // A shape the replay refuses (`not_implemented`, by its kind): refused as this version's.
      if (e instanceof JudgeError && e.reason === "not_implemented") {
        // An awaiting revoke the deletion would put in effect (decision record
        // undo-of-another-writer-by-policy.md §4): named, with the way past it that lasts. A
        // `reject` is one too, but a connection may propose the revoke again and close it again.
        if (e.detail["kind"] === "revoke_awaiting_now_effective") {
          // Every such revoke of the row (the replay names them all, the first one first), so
          // that one refusal lists what blocks the deletion: `item` the first, `items` all.
          const events = (e.detail["events"] as readonly number[] | undefined) ?? [
            e.detail["event"] as number,
          ];
          const items = events.flatMap((ev) => {
            const x = [...logItems.items.values()].find(
              (y) => y.origin === ev && y.standing.kind === "open",
            );
            return x === undefined ? [] : [x.id];
          });
          throw new WriteError(
            "internal",
            `this deletion would put the awaiting ${items.length > 1 ? "revokes" : "revoke"} ${items.join(", ")} into effect, which this version does not do; confirm ${items.length > 1 ? "them" : "it"} in a user session, then delete again (rejecting lets the Agent propose the revoke again)`,
            {
              reason: "not_implemented",
              kind: "revoke_awaiting_now_effective",
              row: id,
              ...(items.length > 0 ? { item: items[0], items } : {}),
            },
          );
        }
        // `undo on a revoked row` is not named with an item: no history reaches it once an
        // awaiting revoke no longer of high impact takes effect at its own number. A revoke in
        // effect before the undo leaves nothing of the write it takes back in effect, so the undo
        // has nothing to write back and its item closes with the deletion (the replay's
        // `now.items.length === 0`); the property test of the replay and the fixed cases never
        // reach it. The replay keeps refusing it, as any shape it does not judge.
        throw new WriteError("internal", e.message, {
          reason: "not_implemented",
          kind: String(e.detail["kind"] ?? "replay"),
          row: id,
        });
      }
      throw e;
    }
    // Judged against the row as the pending deletions leave it: held to what is stored, which one
    // an earlier version confirmed may have left otherwise.
    if (inputs.pendingBefore.size > 0) await heldToSource(tx, ctx, id, events, state, "sources");
    // An item index a restatement gives that the (event, target) did not have.
    for (const r of result.replay.restated) {
      const had = result.before.items.some(
        (x) => x.event === r.item.event && x.target === r.item.target && x.k === r.item.k,
      );
      const given = records.some(
        (x) =>
          x.event === r.item.event &&
          "items" in x &&
          x.items.some((y) => y.target === r.item.target && y.k === r.item.k),
      );
      if (!had && !given) {
        // An undo with more to put back once what lay over it is gone: the write it took back, whose
        // sources deleted as well leave the undo nothing to put back.
        const by = records.find((x) => x.event === r.item.event);
        const undone = by?.kind === "undo" ? by.revert.before : undefined;
        throw refuse(
          "item_numbered_anew",
          undone === undefined
            ? "numbering an item anew"
            : `leaving the undo of operation ${undone} (operation ${r.item.event}) more to put back`,
          {
            row: id,
            item: `${r.item.event}/${r.item.target}/${r.item.k}`,
            ...(undone === undefined ? {} : { undone }),
          },
          undone === undefined
            ? ""
            : `. Deleting every source of operation ${undone} together with these may go through`,
        );
      }
    }
    // Every restatement any deletion or cancellation gave the row's items, cancelled ones' too: an
    // entry an older version wrote rests on what its item was given then (`itemsResting`).
    const everGiven = decodeDeletionRecords(ctx, prior.events).flatMap((r) =>
      "restated" in r ? r.restated.filter((x) => rowSeqs.has(x.item.event)) : [],
    );
    // A switch's constants this deletion alone clears, its other pending ones apart: their blocks go.
    // Another block goes by its sources, those an older log leaves unsaid worked out below.
    const constantsGone: Restatement[] = [];
    for (const r of inputs.records) {
      if (r.kind !== "schema_switch") continue;
      const left = new Set(fillsLeft(r.items, deleted));
      for (const f of r.items) {
        if (left.has(f)) continue;
        if (f.path !== undefined) removalEnds.push({ seq: r.event, path: f.path });
        const item = { event: r.event, target: f.target, k: f.k };
        constantsGone.push({ item, status: "dropped", deps: [] });
      }
    }
    const goneAlone = [...restatedAlone, ...constantsGone];
    // Asked of every row a switch filled, whether or not a constant goes: a request deleted may lie over
    // one that stays, and an older log keeps its days unsaid just so.
    if (records.some((r) => r.kind === "schema_switch" && r.items.length > 0)) {
      const days: DaysInput = {
        row: id,
        events,
        prior: prior.events,
        state: stateFromRecord(shape, records),
        gone: constantsGone.map((x) => x.item),
        deleted,
      };
      withDays.push(days);
      removalEnds.push(...unsaidAt(days, new Set(restatedAlone.map((x) => itemRef(x.item)))));
    }
    for (const x of itemsResting(records, inputs.latest, deleted, goneAlone, everGiven))
      resting.add(x);
    // An end followed through a write-back an earlier version wrote needs what that one left out.
    const completed = withWriteBackSources(shape, records);
    removalEnds.push(
      ...(await removalEntriesResting(
        tx,
        rowSeqs,
        completed,
        shape,
        deleted,
        restatedAlone,
        stateAfter,
      )),
      ...(await writeBacksResting(tx, completed, deleted, restatedAlone)),
      ...(await endsResting(
        tx,
        id,
        rowSeqs,
        completed,
        shape,
        prior,
        deleted,
        restatedAlone,
        stateAfter,
      )),
      ...given,
    );
    const overridden = nowOverridden(
      records,
      table.fields.map((f) => f.id),
      result.before,
      result.replay.state,
      deleted,
    );
    rows.push({
      table,
      dropped: ctx.dropped === true,
      shape,
      id,
      isState,
      records,
      events,
      items: logItems.items,
      // The deletion and cancellation events that touched it count: cancelling another deletion
      // since the preview changes what this one does (preview_outdated).
      last: Math.max(lastOf(events), ...inputs.touchedBy) as Seq,
      result,
      restatedAlone,
      removes: replayOthers.confirms,
      removesOthersNow: everOthers
        ? await removesOthersNowOf(tx, records, result.before, result.replay.state, events)
        : [],
      overridden,
      reverted: revertedTo(
        records,
        table.fields.map((f) => f.id),
        result.before,
        result.replay.state,
        deleted,
        new Set(
          [...result.items.fates].flatMap(([key, fate]) =>
            fate.kind === "now_effective" ? [key] : [],
          ),
        ),
        overridden,
      ),
    });
  }

  const restated = rows.flatMap((r) => r.result.replay.restated);
  // Without the constants that go: a dep on one does not say which row's it is, and is no source
  // (09-event-format «3.5 Computed content is its own block, with `deps`»).
  const alone = rows.flatMap((r) => r.restatedAlone);
  const self = (tail + 1) as Seq;
  const index = await readPositionIndex(tx, {
    slot,
    sources: seqs,
    bases,
    deleted,
    restated: alone,
    resting,
  });
  const positions = positionsOf({
    sources: seqs,
    deleted,
    restated: alone,
    index,
    self,
    resting,
  });
  const besides = (more: readonly BlockAddress[]) => {
    const has = new Set(positions.map((p) => `${p.seq} ${p.path}`));
    positions.push(...more.filter((p) => !has.has(`${p.seq} ${p.path}`)));
    positions.sort((a, b) => a.seq - b.seq || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  };
  besides([...new Map(removalEnds.map((p) => [`${p.seq} ${p.path}`, p])).values()]);
  // By the whole list: what is cleared besides the contributions deleted counts too.
  besides(await checksumsInvalidated(tx, slot, positions));
  // For the preview and for the confirmation, which both plan here; with what stops it.
  await refusePremiseTime(positions, async (p) => {
    const row = await rowOfOp(tx, p.seq, p.path.split("/")[1] as string);
    return {
      ...(row !== undefined ? { row } : {}),
      ...(await premisesStop(tx, undefined, { slot, seqs, bases })),
    };
  });
  const listed = new Set(positions.map((p) => `${p.seq} ${p.path}`));
  const behind =
    input.asked === true
      ? await derivedBehindFill(tx, compiled, slotShapes, new Set(byRow.values()))
      : undefined;
  if (behind !== undefined) {
    throw refuse(
      "schema_const",
      `from a table that derived table "${behind.name}" reads, while that one is behind it,`,
      { table: behind.id },
      ": a schema change filled a constant into a field its rule reads, and it was not computed again. Nothing was deleted; saveslot verify --repair puts it right",
    );
  }
  const otherPending = withDays.length === 0 ? [] : await otherDeletions(tx, prior);
  for (const days of withDays)
    if (leftAt(days, listed, otherPending).length > 0)
      throw refuse(
        "day_without_source",
        "leaving a day in a block that does not say who stated it",
        {
          row: days.row,
        },
        ". Deleting every source written on that row together with these may go through",
      );
  const others = await otherItemsTouched(tx, positions, new Set(rows.map((r) => r.id)));
  if (others.length > 0) {
    throw refuse(
      "pending_items_touched",
      "changing a pending item other than a conflict or an awaiting confirmation",
      {
        items: others,
      },
    );
  }
  // The item events, worked out now so that a shape they do not cover refuses at the preview; the
  // confirmation works them out again with the new items' IDs.
  const itemEvents = (newId: () => string) =>
    rows.map((r) =>
      itemEventsOf({
        slot,
        table: r.table.id,
        target: r.isState ? { entity: r.id } : { row: r.id },
        events: r.events,
        items: r.items,
        layer: r.result.items,
        before: r.result.before,
        after: r.result.replay.state,
        records: r.records,
        listed,
        self,
        newId,
        policyVersion: slotRow.policyVersion,
        removes: r.removes,
      }),
    );
  let n = 0;
  const items = itemEvents(() => `pi_${String(++n).padStart(16, "0")}`);

  const affected: AffectedSet = {
    rows: rows.map((r) => ({ table: r.table.id, id: r.id, last: r.last })),
    sources: seqs.map((seq) => ({ seq, state: states.get(seq) ?? "present" })),
    items: rows
      .flatMap((r) =>
        [...r.items.values()].map((x) => ({
          id: x.id,
          version: x.versionOp,
          standing: x.standing.kind,
        })),
      )
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
  };
  return {
    slot,
    schema: compiled,
    policyVersion: slotRow.policyVersion,
    sources: seqs,
    sourceIds: [...(input.sourceIds ?? [])],
    bases,
    deleted,
    rows,
    restated,
    self,
    positions,
    // Named by the slot's versions, not by `rows`: a row no `RowPlan` is worked out for has its name too.
    touched: (await touchedBy(tx, positions, self)).map((x) => {
      const t = lastTable(versions, x.table);
      return {
        ...x,
        target: targetOf({
          table: { id: x.table, name: t?.name ?? x.table },
          dropped: droppedIn(versions, x.table),
          id: x.row,
          isState: t?.kind === "base" && t.time.type === "state",
        }),
      };
    }),
    items,
    itemEvents,
    affected,
    hash: affectedHash(affected),
    tail,
  };
}

/** A row or entity as a deletion's results name it: a dropped table's ID beside its last name. */
export const targetOf = (r: {
  readonly table: { readonly id: string; readonly name: string };
  readonly dropped: boolean;
  readonly id: string;
  readonly isState: boolean;
}): DeletionTarget => ({
  table: r.table.name,
  ...(r.dropped ? { dropped_table: r.table.id as TableId } : {}),
  ...(r.isState ? { entity: r.id } : { row: r.id }),
});

/** A row's or entity's line of the preview (04-contract-types §4.7 `DeletionRowResult`): outcome, what it is after, what it rests on. */
export interface PreviewRow {
  readonly target: DeletionTarget;
  readonly result: string;
  /** The row or entity exists only after the deletion: a revoke no longer in effect, for one. */
  readonly absent_before?: true;
  /** Not given when deleted, nor for a row that does not exist after (revoked throughout). */
  readonly after?: {
    readonly values?: Readonly<Record<string, FieldValue>>;
    readonly spans?: readonly (Interval & {
      readonly values: Readonly<Record<string, FieldValue>> | null;
    })[];
  };
  /**
   * State tables: the stretches that had a value before the deletion and have none after, with
   * why (04-contract-types §4.7 `DeletionRowResult.gaps_opened`).
   */
  readonly gaps_opened?: readonly { readonly valid: Interval; readonly cause: GapCause }[];
  /** State tables: the stretches that have a value again (`gapsClosed`). */
  readonly gaps_closed?: readonly Interval[];
  /** Of all of them, when more than are listed. */
  readonly gaps_closed_total?: number;
  /** The fields whose value becomes that of another write, each stretch in the order of the days. */
  readonly reverted_to?: Readonly<Record<string, readonly RevertedToOut[]>>;
  /** Of all its entries, when more than are listed. */
  readonly reverted_to_total?: number;
  /** Each required field: the writes (their `write.base` seq) still giving it. */
  readonly basis?: Readonly<Record<string, readonly Seq[]>>;
}

export interface RevertedToOut {
  readonly value: FieldValue;
  readonly from_seq?: Seq;
  readonly schema_const?: { readonly sv: number };
  readonly valid?: Interval;
  readonly reason: RevertedTo["reason"];
}

type GapCause = "required_field_removed" | "revocation_extended";

/**
 * The stretches of a state entity that have a value before the deletion and none after it, worked
 * out in the preview and the receipt, never stored (03-deletion «What the preview and the receipt
 * must state»). Each is listed once: within the part a revoke is extended by through this deletion
 * (a field that decides "has a value" is a revoke's hole there after it, and that revoke did not
 * cover the stretch before it) it is `revocation_extended`; otherwise `required_field_removed`,
 * also where the revoke covered it already and only a write filling that hole is deleted, so a
 * revoke given both ends never gives `revocation_extended`. Contiguous pieces of one cause are one
 * stretch.
 */
function gapsOpened(
  before: RowState,
  after: RowState,
): { readonly from: string | null; readonly to: string | null; readonly cause: GapCause }[] {
  const out: { from: string | null; to: string | null; cause: GapCause }[] = [];
  const pieces = after.pieces([
    ...before.items.map((i) => i.valid),
    ...after.items.map((i) => i.valid),
  ]);
  const deciding = after.decidingFields();
  for (const s of pieces) {
    if (!before.hasValue(s, EVERYTHING) || after.hasValue(s, EVERYTHING)) continue;
    const cause: GapCause = deciding.some((f) => {
      const there = after.fieldState(f, s, EVERYTHING);
      return there.kind === "hole" && !coveredBefore(before, there.by, s);
    })
      ? "revocation_extended"
      : "required_field_removed";
    const last = out[out.length - 1];
    if (last !== undefined && last.cause === cause && last.to !== null && last.to === s.from) {
      last.to = s.to;
    } else {
      out.push({ from: s.from, to: s.to, cause });
    }
  }
  return out;
}

/**
 * Whether a revoke was in effect over a stretch before the deletion, whatever lay over it: the same
 * item, applied, its interval then covering the stretch, not registered as reverted there.
 */
function coveredBefore(before: RowState, revoke: Item, s: Stretch): boolean {
  return before.items.some(
    (x) =>
      x.event === revoke.event &&
      x.index === revoke.index &&
      x.content.kind === "revoke" &&
      x.status === "applied" &&
      within(s, x.valid) &&
      !before.registeredOn(x, s, EVERYTHING),
  );
}

/** How many stretches a row's `reverted_to` and `gaps_closed` list each, the earliest. */
const STRETCHES_LISTED = 50;

/** `reverted_to` of a row, by field name; nothing when no field goes back. */
function revertedOut(
  r: RowPlan,
  name: (f: FieldId) => string,
): Pick<PreviewRow, "reverted_to" | "reverted_to_total"> {
  if (r.reverted.length === 0) return {};
  const byDate = r.table.time.type === "state" && r.table.time.granularity === "date";
  const out: Record<string, RevertedToOut[]> = {};
  // The earliest over all the fields; an open beginning first. Of one day, in the fields' order.
  const from = (x: RevertedTo) => x.valid.from ?? "";
  const first = [...r.reverted].sort((a, b) =>
    from(a) < from(b) ? -1 : from(a) > from(b) ? 1 : 0,
  );
  for (const x of first.slice(0, STRETCHES_LISTED)) {
    out[name(x.field)] ??= [];
    out[name(x.field)]?.push({
      value: x.value,
      ...("sv" in x.from ? { schema_const: { sv: x.from.sv } } : { from_seq: x.from.seq }),
      ...(r.isState ? { valid: intervalOut(x.valid, byDate) } : {}),
      reason: x.reason,
    });
  }
  return {
    reverted_to: out,
    ...(first.length > STRETCHES_LISTED ? { reverted_to_total: first.length } : {}),
  };
}

/** The preview's rows: each listed row's outcome, what it is after, and what it rests on. */
export function previewRows(plan: DeletionPlan): PreviewRow[] {
  const out: PreviewRow[] = [];
  for (const r of plan.rows) {
    if (!r.result.result.listed) continue;
    const outcome = r.result.outcome as string;
    const nameOf = new Map(r.table.fields.map((f) => [f.id, f.name]));
    const name = (f: FieldId) => nameOf.get(f) ?? f;
    const state = r.result.replay.state;
    const v = view(state);
    // Of the fields the table has now: one a switch removed has no name, and reads nowhere.
    const fields = Object.entries(v.fields).filter(([f]) => nameOf.has(f as FieldId));
    const target = targetOf(r);
    const { existedBefore, existsAfter } = r.result.result;
    const back = !existedBefore && existsAfter ? { absent_before: true as const } : {};
    const basis: Record<string, Seq[]> = {};
    for (const f of r.shape.required) {
      basis[name(f)] = [
        ...new Set(
          state.items
            .filter(
              (x) => x.target === f && (x.status === "applied" || x.status === "corroborated"),
            )
            .map((x) => x.event),
        ),
      ].sort((a, b) => a - b);
    }
    if (outcome === "deleted") {
      out.push({ target, result: outcome, basis });
      continue;
    }
    // A row that does not exist after the deletion and was not deleted by it (so did not exist
    // before either: revoked throughout) gives no `after`; one that exists with every field empty
    // gives `values` empty (04-contract-types `DeletionRowResult.after`).
    if (!r.isState && !v.exists) {
      out.push({ target, result: outcome, basis });
      continue;
    }
    let after: PreviewRow["after"];
    let gapsOut: Pick<PreviewRow, "gaps_opened" | "gaps_closed" | "gaps_closed_total"> = {};
    if (!r.isState) {
      const values: Record<string, FieldValue> = {};
      for (const [f, stretches] of fields) {
        const s = stretches?.[0];
        if (s !== undefined && s.value !== null) values[name(f as FieldId)] = s.value;
      }
      after = { values };
    } else {
      // Spans: the pieces where the entity has a value and where it has none, each with every
      // field's value there, as the contract's `Span` (04-contract-types §4.7).
      const byDate = r.table.time.type === "state" && r.table.time.granularity === "date";
      const ends = new Set<string | null>();
      for (const [, stretches] of fields) {
        for (const s of stretches ?? []) for (const iv of s.valid) ends.add(iv.from).add(iv.to);
      }
      for (const g of v.gaps) ends.add(g.from).add(g.to);
      const points = [...ends].filter((p): p is string => p !== null).sort();
      const bounds: (string | null)[] = [null, ...points, null];
      const spans: NonNullable<NonNullable<PreviewRow["after"]>["spans"]>[number][] = [];
      for (let i = 0; i + 1 < bounds.length; i++) {
        const from = bounds[i] ?? null;
        const to = bounds[i + 1] ?? null;
        if (from !== null && to !== null && from >= to) continue;
        const inside = (iv: { from: string | null; to: string | null }) =>
          (iv.from === null || (from !== null && iv.from <= from)) &&
          (iv.to === null || (to !== null && to <= iv.to));
        const gap = v.gaps.some(inside);
        let values: Record<string, FieldValue> | null = null;
        if (!gap) {
          values = {};
          for (const [f, stretches] of fields) {
            const s = stretches?.find((x) => x.valid.some(inside));
            if (s !== undefined && s.value !== null) values[name(f as FieldId)] = s.value;
          }
        }
        // The open ends before the first and after the last point carry nothing when nothing is
        // there: left out.
        if (gap && (from === null || to === null) && points.length > 0) continue;
        spans.push({ ...intervalOut({ from, to }, byDate), values });
      }
      after = { spans };
      const gaps = gapsOpened(r.result.before, state).map((g) => ({
        valid: intervalOut({ from: g.from, to: g.to }, byDate),
        cause: g.cause,
      }));
      const closed = r.result.result.existedBefore
        ? gapsClosed(r.result.before, state).map((g) => intervalOut(g, byDate))
        : [];
      gapsOut = {
        ...(gaps.length > 0 ? { gaps_opened: gaps } : {}),
        ...(closed.length > 0 ? { gaps_closed: closed.slice(0, STRETCHES_LISTED) } : {}),
        ...(closed.length > STRETCHES_LISTED ? { gaps_closed_total: closed.length } : {}),
      };
    }
    out.push({
      target,
      result: outcome,
      ...back,
      after,
      ...gapsOut,
      ...revertedOut(r, name),
      basis,
    });
  }
  return out;
}
