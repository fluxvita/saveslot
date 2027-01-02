// What a deletion's replay of one row needs from a log that already has deletions on it
// (03-deletion «Cancelling a deletion and the grace period», «Each deletion lists all its positions on its own»; 09 §5.7 "Blocks given by a cancelled
// deletion do not count", §5.9): the other deletions still pending and what they take away, and the
// blocks last given with the earlier deletions' and cancellations' restatements laid over in log
// order.
//
// Two sets of blocks last given: the deletion's event (its `restated/<k>`, `results`, the item
// layer) is worked out with the other pending deletions; its list of positions with this deletion
// alone (no other pending deletion's restatements), as each deletion lists its positions apart
// from the others.
//
// This version reads a row only when nothing was done on it after its earliest deletion event
// (`ops_after_deletion`): an operation after a deletion or a cancellation meets it as L of the
// conflict criterion, which neither the write path nor this replay reads yet. A row a deletion
// carried out (`deletion.executed`) touched is refused (`executed_deletion_on_row`): this replay
// does not read its erased stretch. Only a cancellation asks for such a row (`beside`), and is given
// it where no block its replay reads is missing (../pending/beside-executed.ts).

import {
  type CompiledSchema,
  type FieldId,
  isRestricted,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import { acrossSwitches } from "../judge/across.ts";
import type {
  CancellationRecord,
  DeletionRecord,
  OpRecord,
  ResettlementRecord,
  Restatement,
} from "../judge/index.ts";
import { contributionKey, type ItemUnits, type SwitchSuperseded } from "../judge/model.ts";
import type { ReplayOthers } from "../judge/replay-deletion.ts";
import { type GivenBlock, givenByRecords, type LatestGiven, overlay } from "../judge/restate.ts";
import { takenAway } from "../judge/taken.ts";
import {
  type Clearing,
  clearingBoth,
  clearingOf,
  firstInTheWay,
  type InTheWay,
  settledAgain,
  takenBeside,
} from "../pending/beside-executed.ts";
import type { ReadTx } from "../store/ports.ts";
import { READABLE_CONTENT, rawContentOf } from "../store/readable-content.ts";
import { givesItemsAgain } from "../store/restating.ts";
import { readCitations } from "./citations.ts";
import { actorsOf, proposalPolicies } from "./reads.ts";
import {
  decodeDeletionRecords,
  decodeRecords,
  type RowContext,
  restatementBlocks,
  type StoredEvent,
} from "./record.ts";

/** A deletion confirmed in the slot, as the deletion table and its event say. */
export interface PriorDeletion {
  readonly id: string;
  readonly seq: Seq;
  readonly state: "pending" | "cancelled" | "executed";
  /** The contributions it takes away (`pending` only; empty otherwise). */
  readonly deleted: ReadonlySet<string>;
}

/** The slot's deletions and the deletion events, as read once for every row. */
export interface PriorLog {
  readonly deletions: readonly PriorDeletion[];
  /**
   * The slot's `deletion.confirmed` / `deletion.cancelled` / `deletion.executed` events, and its
   * `values.resettled`, which give items again as those do (09-event-format §5.14).
   */
  readonly events: readonly StoredEvent[];
}

/**
 * Reads the slot's privacy deletions and their events. A whole slot's deletion of the slot is left
 * out, with its cancellation: it touches no row and restates nothing (09-event-format «Deleting a
 * whole slot»), and one the slot is there after was cancelled. `before`: as the log stood just
 * before that event, its deletion events only, each deletion's state the one they give it then.
 */
export async function priorDeletions(tx: ReadTx, slot: string, before?: Seq): Promise<PriorLog> {
  const all = await tx.query<{ seq: unknown; type: string; op: unknown; v: string }>(
    `SELECT e.seq, e.type, e.op, e.header::jsonb->>'v' AS v FROM log_events e WHERE e.slot = $1
       AND (${givesItemsAgain("e")} OR e.type = 'deletion.executed')
       ${before === undefined ? "" : "AND e.seq < $2"} ORDER BY e.seq`,
    before === undefined ? [slot] : [slot, before],
  );
  if (all.rows.length === 0) return { deletions: [], events: [] };
  const blocks = await tx.query<{ seq: unknown; path: string; body: string | null }>(
    `SELECT seq, path, body FROM ${rawContentOf("$1")} c WHERE body IS NOT NULL`,
    [all.rows.map((h) => Number(h.seq))] as never,
  );
  const by = new Map<number, Record<string, unknown>>();
  for (const b of blocks.rows) {
    const s = Number(b.seq);
    const m = by.get(s) ?? Object.create(null);
    m[b.path] = JSON.parse(b.body as string);
    by.set(s, m);
  }
  const whole = new Set(
    (
      await tx.query<{ id: string }>(
        "SELECT d.id FROM deletions d JOIN log_events e ON e.seq = d.confirmed_seq WHERE d.kind = 'slot' AND e.slot = $1",
        [slot],
      )
    ).rows.map((x) => x.id),
  );
  const heads = {
    rows: all.rows.filter(
      (h) =>
        !whole.has(
          (by.get(Number(h.seq))?.["target"] as { deletion?: string } | undefined)?.deletion ?? "",
        ),
    ),
  };
  if (heads.rows.length === 0) return { deletions: [], events: [] };
  const seqs = heads.rows.map((h) => Number(h.seq));
  const events: StoredEvent[] = heads.rows.map((h) => ({
    header: { type: h.type, seq: Number(h.seq) as Seq, op: Number(h.op) as never, v: Number(h.v) },
    blocks: by.get(Number(h.seq)) ?? {},
  }));
  const states = await tx.query<{ id: string; state: string; confirmed_seq: unknown }>(
    "SELECT id, state, confirmed_seq FROM deletions WHERE confirmed_seq = ANY($1)",
    [seqs] as never,
  );
  // As of `before`: cancelled or executed by an event before it, else pending.
  const ended = new Map<string, PriorDeletion["state"]>();
  for (const e of events) {
    const id = (e.blocks["target"] as { deletion?: string } | undefined)?.deletion;
    if (id === undefined) continue;
    if (e.header.type === "deletion.cancelled") ended.set(id, "cancelled");
    if (e.header.type === "deletion.executed") ended.set(id, "executed");
  }
  const deletions: PriorDeletion[] = [];
  for (const d of [...states.rows].sort(
    (a, b) => Number(a.confirmed_seq) - Number(b.confirmed_seq),
  )) {
    const seq = Number(d.confirmed_seq) as Seq;
    const state =
      before === undefined
        ? (d.state as PriorDeletion["state"])
        : (ended.get(d.id) ?? ("pending" as const));
    const deleted: ReadonlySet<string> =
      state === "pending" ? await takenBy(tx, slot, by.get(seq)) : new Set();
    deletions.push({ id: d.id, seq, state, deleted });
  }
  return { deletions, events };
}

/** The contributions the deletion with these blocks in its `deletion.confirmed` takes away. */
export async function takenBy(
  tx: ReadTx,
  slot: string,
  confirmed: Readonly<Record<string, unknown>> | undefined,
): Promise<ReadonlySet<string>> {
  const sources = ((confirmed?.["target"] as { sources?: Seq[] } | undefined)?.sources ??
    []) as Seq[];
  return takenAway(await readCitations(tx, slot, sources), new Set(sources));
}

/**
 * The event in whose version a write is judged on the content `e` restated (09 §5.9, §5.14
 * `restated/<k>`). With `v` 1 it is as the item's own event gave it: either no switch since then
 * rebuilt the table, or the event is a cancellation of a release that did not convert. A
 * `values.resettled` (`v` 5) gives it in its own version.
 */
export const givenIn = (e: StoredEvent, r: Restatement): Seq =>
  e.header.v === 1 ? r.item.event : e.header.seq;

/** The units of the row's items as `events` opened them, of those opened before `before`. */
function itemUnits(events: readonly StoredEvent[], before: Seq): ItemUnits {
  const units = new Map<string, readonly FieldId[]>();
  const candidates = new Map<string, readonly FieldId[]>();
  const awaiting = new Map<Seq, readonly FieldId[]>();
  for (const e of events) {
    if (e.header.seq >= before || !e.header.type.startsWith("item.")) continue;
    const t = e.blocks["target"] as
      | { item?: string; type?: string; unit?: string[]; origin_event?: number }
      | undefined;
    if (t?.item === undefined) continue;
    if (e.header.type === "item.created") {
      const unit = (t.unit ?? []).filter((f) => f !== "existence") as FieldId[];
      units.set(t.item, unit);
      if (t.type === "awaiting_confirmation") awaiting.set((t.origin_event ?? 0) as Seq, unit);
    }
    const unit = units.get(t.item);
    if (unit === undefined) continue;
    for (const key of candidateKeys(e)) candidates.set(key, unit);
  }
  return { candidates, awaiting };
}

/**
 * What the switch at `at` superseded on the row, by its `item.superseded` events: `events`, all the
 * row's, as a deletion or cancellation opens items too.
 */
function supersededBy(events: readonly StoredEvent[], at: Seq): SwitchSuperseded {
  const targetOf = (e: StoredEvent) =>
    (e.blocks["target"] ?? {}) as {
      item?: string;
      type?: string;
      reason?: string;
      by_event?: number;
      origin_event?: number;
    };
  const items = events.filter((e) => e.header.type.startsWith("item."));
  const gone = new Set(
    items
      .map(targetOf)
      .filter((t) => t.reason === "schema_switched" && t.by_event === at)
      .map((t) => t.item),
  );
  const candidates = new Set<string>();
  const awaiting = new Set<Seq>();
  for (const e of items) {
    const t = targetOf(e);
    if (e.header.seq >= at || !gone.has(t.item)) continue;
    if (e.header.type === "item.created" && t.type === "awaiting_confirmation")
      awaiting.add((t.origin_event ?? 0) as Seq);
    for (const key of candidateKeys(e)) candidates.add(key);
  }
  return { candidates, awaiting };
}

/** The contributions an item event gives as candidates, by `contributionKey`. */
function candidateKeys(e: StoredEvent): string[] {
  return Object.entries(e.blocks)
    .filter(([path]) => /^candidates\/\d+$/.test(path))
    .flatMap(([, b]) => {
      const c = b as { event: number; items?: { field?: FieldId }[] };
      return (c.items ?? []).map((y) => contributionKey(c.event as Seq, y.field ?? "existence"));
    });
}

/** Why a row with earlier deletions is not read in this version. */
export type PriorRefusal =
  | { readonly kind: "ops_after_deletion"; readonly op: number }
  | {
      readonly kind: "executed_deletion_on_row";
      readonly deletion: string;
      /** For a cancellation: what keeps it from being read beside that deletion. */
      readonly why?: InTheWay;
    };

/** The records that give a row's items again. */
type RowGiving = DeletionRecord | CancellationRecord | ResettlementRecord;

/** One row's inputs to the deletion replay, with earlier deletions on it. */
export interface RowInputs {
  readonly records: readonly OpRecord[];
  /** What the other deletions still pending take away from the row, and those carried out took. */
  readonly pendingBefore: ReadonlySet<string>;
  /** The blocks last given, with the other pending deletions (for the event). */
  readonly latest: LatestGiven;
  /** The blocks last given without the other pending deletions' (for the list of positions). */
  readonly latestAlone: LatestGiven;
  /** Kept in effect on the row by cancellations (`kept_effective/<k>`), by (event, target). */
  readonly keptEffective: ReadonlySet<string>;
  /** The deletion events that touched the row, and the `values.resettled` that list it. */
  readonly touchedBy: readonly Seq[];
  /**
   * With a deletion being cancelled (`rowInputs`' `cancelling`): its restatements and those of the
   * deletions cancelled before it, on the row (`onlyCancelledGave`), and the items whose last
   * interval block came from it (09 §5.9 rule 3: its restatements not as dropped, not restated
   * again by a later event in force).
   */
  readonly cancelling?: {
    readonly cancelledGave: readonly Restatement[];
    readonly fromCancelled: ReadonlySet<string>;
    /** The blocks the other pending deletions list, by `"<seq> <path>"`. */
    readonly listed: ReadonlySet<string>;
    /**
     * The items (`${event}/${target}/${k}`) the cancellation restates whatever their judgement (09
     * §5.9 «Which items are restated» item 1): items it brings back whose block last given in the log, their
     * block as written when no restatement counts, is one another pending deletion lists.
     */
    readonly returning: ReadonlySet<string>;
  };
}

/** The `deletion.executed` of each deletion carried out on the row of `events` (`rowEvents`). */
function executedAllOn(events: readonly StoredEvent[], prior: PriorLog): StoredEvent[] {
  const rowSeqs = new Set(events.map((e) => e.header.seq as number));
  return prior.events.filter((e) => {
    if (e.header.type !== "deletion.executed") return false;
    const positions = (e.blocks["positions"] ?? []) as { seq: number }[];
    return positions.some((p) => rowSeqs.has(p.seq));
  });
}

/** The first of them, if any. */
export const executedOn = (
  events: readonly StoredEvent[],
  prior: PriorLog,
): StoredEvent | undefined => executedAllOn(events, prior)[0];

/**
 * What the deletions carried out on the row cleared, together, where a cancellation can do without
 * it; else the deletion it is refused for (`firstInTheWay`).
 */
function clearedOn(
  ctx: RowContext,
  events: readonly StoredEvent[],
  prior: PriorLog,
  executed: readonly StoredEvent[],
): Clearing | { readonly refusedFor: string; readonly why: InTheWay } {
  const idOf = (e: StoredEvent | undefined) =>
    (e?.blocks["target"] as { deletion?: string } | undefined)?.deletion ?? "";
  const rowId = "row" in ctx.target ? ctx.target.row : ctx.target.entity;
  const confirmed = new Map(
    prior.events.filter((e) => e.header.type === "deletion.confirmed").map((e) => [idOf(e), e]),
  );
  const inOrder = executed.map((e) => {
    const of = confirmed.get(idOf(e));
    if (of === undefined) throw new Error(`no confirmation of the deletion ${idOf(e)} carried out`);
    return clearingOf(of.blocks);
  });
  const past = {
    switches: (ctx.crossings ?? []).map((x) => x.event),
    resettled: prior.events.some(
      (e) => e.header.type === "values.resettled" && settledAgain(e.blocks, rowId),
    ),
  };
  const first = firstInTheWay(events, past, inOrder);
  return first === undefined
    ? inOrder.reduce(clearingBoth)
    : { refusedFor: idOf(executed[first.at]), why: first.why };
}

/**
 * The deletion replay's inputs for one row: `events`, the row's own (`rowEvents`); `prior`, the
 * slot's deletions. Refused (`PriorRefusal`) where this version does not read the row.
 * `cancelling`: the ID of a pending deletion being cancelled: the inputs are then those of the log
 * without it (03-deletion «Cancelling a deletion»: the deletion cancelled no longer counts): not among the pending,
 * its blocks not counted (09 §5.7), with what `RowInputs.cancelling` gives besides.
 * `beside`: a row a deletion was carried out on is read too, where nothing a cancellation reads is
 * missing (`clearedOn`): what that deletion took away is then gone as what a pending one takes.
 * Only for the two replays of a cancellation; another reader would go on to what is not tried.
 */
export function rowInputs(
  ctx: RowContext,
  events: readonly StoredEvent[],
  prior: PriorLog,
  cancelling?: string,
  beside = false,
): RowInputs | PriorRefusal {
  // The item events a deletion or cancellation appended after its own event (same operation):
  // not the row's operations. An item.refreshed re-giving candidates is one of them.
  const deletionOps = new Set(prior.events.map((e) => e.header.seq as number));
  const own = events.filter((e) => !deletionOps.has(e.header.op ?? e.header.seq));
  const rowSeqs = new Set(events.map((e) => e.header.seq as number));
  // A deletion carried out on the row: refused before anything is decoded, as a block its
  // tombstone cleared can no longer be read.
  const executed = executedAllOn(events, prior);
  let erased: ReadonlySet<string> = new Set();
  if (executed.length > 0) {
    const cleared = beside ? clearedOn(ctx, events, prior, executed) : undefined;
    if (cleared === undefined || "refusedFor" in cleared) {
      const t = executed[0]?.blocks["target"] as { deletion?: string } | undefined;
      return {
        kind: "executed_deletion_on_row",
        deletion: cleared?.refusedFor ?? t?.deletion ?? "",
        ...(cleared === undefined ? {} : { why: cleared.why }),
      };
    }
    erased = new Set(
      [...takenBeside(events, cleared).values()].map((x) => contributionKey(x.event, x.target)),
    );
  }
  const crossings = (ctx.crossings ?? []).map((known) => {
    const x = {
      ...known,
      units: itemUnits(own, known.event),
      superseded: supersededBy(events, known.event),
    };
    if (x.fills === undefined || x.fills.length === 0) return x;
    const taken = (after: boolean) =>
      prior.deletions
        .filter((d) => d.state === "pending" && d.seq > x.event === after)
        .flatMap((d) => [...d.deleted]);
    const later = new Set([...taken(true), ...(ctx.deleting ?? [])]);
    return { ...x, spared: new Set(taken(false).filter((k) => !later.has(k))) };
  });
  const records = acrossSwitches(
    crossings,
    // An interval a deletion carried out cleared is not read by the replay (`unreadBeside`).
    decodeRecords(ctx, own, executed.length > 0 ? new Set() : undefined),
  );
  const eventAt = new Map(prior.events.map((e) => [e.header.seq as number, e]));
  // A value an event gave, as the tables have it: converted by every switch after that event. Where
  // a release that did not convert gave it (`givenIn`), it so differs from what the replay works
  // out, and a deletion that touches the row restates it (09 §5.9 «Which items are restated»).
  const since = (event: number, r: Restatement): Restatement =>
    r.content === undefined
      ? r
      : {
          ...r,
          content: crossings
            .filter((x) => x.event > event)
            .reduce((c, x) => x.convert(r.item.target, c), r.content),
        };
  const decoded = decodeDeletionRecords(ctx, prior.events)
    .filter(
      (r): r is RowGiving =>
        r.kind === "deletion" || r.kind === "cancellation" || r.kind === "resettlement",
    )
    .map((r) => ({ ...r, restated: r.restated.map((x) => since(r.event, x)) }));
  const onRow = (r: readonly Restatement[]) => r.filter((x) => rowSeqs.has(x.item.event));
  const rowId = "row" in ctx.target ? ctx.target.row : ctx.target.entity;
  const listsRow = (r: RowGiving) =>
    (r.kind === "resettlement" ? r.rows : r.results).some((x) => x.id === rowId) ||
    onRow(r.restated).length > 0 ||
    (r.kind === "deletion" && r.positions.some((p) => rowSeqs.has(p.seq)));
  const touching = decoded.filter(listsRow);
  const touchedBy = touching.map((r) => r.event);
  const deletions = touching.filter((r) => r.kind !== "resettlement").map((r) => r.event);
  const first = deletions.length === 0 ? undefined : Math.min(...deletions);
  if (first !== undefined) {
    const after = own.find(
      (e) =>
        (e.header.op ?? e.header.seq) > first &&
        // A schema switch closed the item (it dropped the table, or removed or changed a field the
        // item is on): no operation on the row.
        !(
          e.header.type === "item.superseded" &&
          (e.blocks["target"] as { reason?: string } | undefined)?.reason === "schema_switched"
        ),
    );
    if (after !== undefined) return { kind: "ops_after_deletion", op: after.header.op ?? 0 };
  }
  const byId = new Map(prior.deletions.map((d) => [d.id, d]));
  // The deletion being cancelled counts as cancelled already: its blocks are not counted.
  const stateOf = (d: PriorDeletion) => (d.id === cancelling ? "cancelled" : d.state);
  const pending = prior.deletions.filter((d) => stateOf(d) === "pending");
  // Of this row only: with none, the row needs no replay for deletions pending on other rows.
  const ofRow = (et: string) => rowSeqs.has(Number(et.slice(0, et.indexOf("/"))));
  const pendingBefore = new Set([
    ...pending.flatMap((d) => [...d.deleted].filter(ofRow)),
    ...erased,
  ]);
  const idOf = (r: DeletionRecord) => r.id;
  // With a deletion being cancelled, the restatements the other pending deletions list do not
  // become readable again (09 §5.9 `deletion.cancelled`): they are cleared when those are carried
  // out, so an item's last given block, which rule 1 compares with, is never one of them (and an
  // item coming back whose last given block is one of them is restated, `returning` below).
  const unreadable = new Set<string>();
  if (cancelling !== undefined) {
    const stillPending = new Set(pending.map((d) => d.id));
    for (const r of decoded) {
      if (r.kind !== "deletion" || !stillPending.has(idOf(r))) continue;
      for (const x of r.positions) unreadable.add(`${x.seq} ${x.path}`);
    }
  }
  // An event's restatements that can be read: decoded from its blocks with their `k`, the block
  // named by each, so that the filter goes by the block itself.
  // Left out, a listed block is no item's last given block, and rule 1 compares with the one
  // before it. An item that comes back with this cancellation (no other pending deletion takes it
  // away) whose block last given in the log, the cancelled
  // deletions' not counted, is one another pending deletion lists is restated whatever its
  // judgement (09 §5.9 «Which items are restated» item 1): the listed block is cleared when that deletion is
  // carried out. That block may be the item's as written: a deletion lists an interval block
  // through its deps, and does not restate an item away at its confirmation. Of the blocks the
  // seed below takes, only `span/<field>/<k>` and `span/existence/<k>` can be listed in such a
  // case of an item whose own source is deleted, on every kind of table. A write-back cites no
  // source of its own, but the deletion of the write it undoes drops it, and the cancellation brings
  // it back: its `fields` and `sources` blocks, or the restatement an earlier deletion gave it, are
  // listed by the deletion of what it carried (§3.5 rule 1), which had nothing to restate while the
  // write-back was gone. `existence/<k>` is a metadata block (§5.7), which no deletion lists.
  const returning = new Set<string>();
  const cancelled = cancelling === undefined ? undefined : byId.get(cancelling);
  if (cancelled !== undefined) {
    const lastBlock = new Map<string, Set<string>>();
    const written = (item: string, block: string) =>
      lastBlock.set(item, (lastBlock.get(item) ?? new Set()).add(block));
    for (const e of own) {
      if (e.header.type !== "write.base") continue;
      for (const path of Object.keys(e.blocks)) {
        const m =
          /^(?:fields|sources|span)\/([^/]+)\/(\d+)$/.exec(path) ??
          /^(existence)\/(\d+)$/.exec(path);
        if (m !== null) written(`${e.header.seq}/${m[1]}/${m[2]}`, `${e.header.seq} ${path}`);
      }
    }
    for (const r of [...decoded].sort((x, y) => x.event - y.event)) {
      if (r.kind === "deletion") {
        const d = byId.get(idOf(r));
        if (d === undefined || stateOf(d) === "cancelled") continue;
      }
      const e = eventAt.get(r.event);
      if (e === undefined) throw new Error(`no event ${r.event} for its own record`);
      for (const { k, restatement: x } of restatementBlocks(ctx, e.blocks)) {
        if (!rowSeqs.has(x.item.event)) continue;
        lastBlock.set(
          `${x.item.event}/${x.item.target}/${x.item.k}`,
          new Set([`${r.event} restated/${k}`]),
        );
      }
    }
    for (const [item, blocks] of lastBlock) {
      const et = item.slice(0, item.lastIndexOf("/"));
      if (![...blocks].some((b) => unreadable.has(b))) continue;
      if (pendingBefore.has(et)) continue;
      returning.add(item);
    }
  }
  const readable = (r: RowGiving): readonly Restatement[] => {
    if (unreadable.size === 0) return r.restated;
    const e = eventAt.get(r.event);
    if (e === undefined) throw new Error(`no event ${r.event} for its own record`);
    return restatementBlocks(ctx, e.blocks)
      .filter((x) => !unreadable.has(`${r.event} restated/${x.k}`))
      .map((x) => since(r.event, x.restatement));
  };
  const latestWith = (skipPending: boolean): LatestGiven => {
    const gone = skipPending ? new Set<string>() : pendingBefore;
    const reading = !skipPending && unreadable.size > 0;
    let m: Map<string, GivenBlock[]> = new Map(
      [...givenByRecords(records)].filter(([et]) => !gone.has(et)),
    );
    for (const r of decoded) {
      if (r.kind === "deletion") {
        const d = byId.get(idOf(r));
        // A cancelled deletion's blocks never count (09 §5.7); alone, nor the pending ones'.
        if (
          d === undefined ||
          stateOf(d) === "cancelled" ||
          (skipPending && stateOf(d) === "pending")
        )
          continue;
      }
      m = overlay(m, onRow(reading ? readable(r) : r.restated), gone, records);
    }
    return m;
  };
  const keptEffective = new Set(
    decoded.flatMap((r) =>
      r.kind === "cancellation"
        ? r.keptEffective.flatMap((k) => k.targets.map((t) => `${k.event}/${t}`)).filter(ofRow)
        : [],
    ),
  );
  return {
    records,
    pendingBefore,
    latest: latestWith(false),
    latestAlone: latestWith(true),
    keptEffective,
    touchedBy,
    ...(cancelling !== undefined
      ? {
          cancelling: {
            ...cancellingOf(decoded, byId, cancelling, onRow),
            listed: unreadable,
            returning,
          },
        }
      : {}),
  };
}

/**
 * Whether cancelling deletion `id` changes nothing of the row: the deletions carried out on it took
 * every contribution `id` takes away as well, and `id` gave none of its items the block it has now.
 * Such a row needs no replay, so one that is not read beside a deletion carried out (`rowInputs`)
 * does not keep `id` from being cancelled. `apply` holds to it: it refuses a row that changes unlisted.
 */
export function changesNothing(
  ctx: RowContext,
  events: readonly StoredEvent[],
  prior: PriorLog,
  id: string,
): boolean {
  const clearings = (of: (d: PriorDeletion) => boolean) =>
    prior.deletions
      .filter(of)
      .flatMap((d) => prior.events.filter((e) => e.header.seq === d.seq))
      .map((e) => clearingOf(e.blocks));
  const executed = clearings((d) => d.state === "executed");
  const [own] = clearings((d) => d.id === id);
  if (own === undefined || executed.length === 0) return false;
  const gone = takenBeside(events, executed.reduce(clearingBoth));
  if ([...takenBeside(events, own).keys()].some((k) => !gone.has(k))) return false;
  const rowSeqs = new Set(events.map((e) => e.header.seq as number));
  const { fromCancelled } = cancellingOf(
    decodeDeletionRecords(ctx, prior.events).filter(
      (r): r is RowGiving =>
        r.kind === "deletion" || r.kind === "cancellation" || r.kind === "resettlement",
    ),
    new Map(prior.deletions.map((d) => [d.id, d])),
    id,
    (r) => r.filter((x) => rowSeqs.has(x.item.event)),
  );
  return fromCancelled.size === 0;
}

/** See `RowInputs.cancelling`. */
function cancellingOf(
  decoded: readonly RowGiving[],
  byId: ReadonlyMap<string, PriorDeletion>,
  id: string,
  onRow: (r: readonly Restatement[]) => Restatement[],
): Omit<NonNullable<RowInputs["cancelling"]>, "listed" | "returning"> {
  const item = (r: Restatement) => `${r.item.event}/${r.item.target}/${r.item.k}`;
  const cancelledBefore = (r: DeletionRecord) =>
    r.id === id || byId.get(r.id)?.state === "cancelled";
  const cancelledGave = decoded.flatMap((r) =>
    r.kind === "deletion" && cancelledBefore(r) ? onRow(r.restated) : [],
  );
  const at = decoded.findIndex((r) => r.kind === "deletion" && r.id === id);
  // Restated again by a later event in force: a later confirmation not cancelled, or a
  // cancellation (its restatements count, 03-deletion «The authoritative definition of reverting» step 6).
  const later = new Set(
    decoded
      .slice(at + 1)
      .filter((r) => !(r.kind === "deletion" && cancelledBefore(r)))
      .flatMap((r) => onRow(r.restated).map(item)),
  );
  const own = at < 0 ? [] : onRow((decoded[at] as DeletionRecord).restated);
  const fromCancelled = new Set(
    own
      .filter((r) => r.status !== "dropped")
      .map(item)
      .filter((k) => !later.has(k)),
  );
  return { cancelledGave, fromCancelled };
}

/**
 * What the replay of a row needs for `other_writer` (decision record undo-of-another-writer-by-policy.md
 * §4): the undos and revokes a connection proposed under a policy version with `undo_revoke_others`
 * at `user_confirms`, every operation's actor, and the awaiting revokes whose item lists a referrer
 * now (high impact ②, by the item's current impact, not its cause). A cancellation's plan takes the
 * same (../ops/deletion-cancel.ts).
 */
export async function othersOf(
  tx: ReadTx,
  records: readonly OpRecord[],
  events: readonly StoredEvent[],
  row: string,
): Promise<ReplayOthers> {
  const proposals = records.filter((r) => r.kind === "undo" || r.kind === "revoke");
  const policies = await proposalPolicies(
    tx,
    proposals.map((r) => r.event),
  );
  const confirms = new Set(
    proposals
      .filter((r) => {
        const p = policies.get(r.event);
        return p?.confirmsOthers === true && isRestricted(p.actor);
      })
      .map((r) => r.event),
  );
  const actorOf =
    confirms.size === 0
      ? new Map<number, string>()
      : await actorsOf(tx, [...new Set(records.map((r) => r.op))]);
  const referenced = new Set<number>();
  if (confirms.size > 0) {
    const r = await tx.query<{ item_id: string }>(
      `SELECT DISTINCT e.item_id FROM pending_items i
       JOIN pending_entries e ON e.item_id = i.id
       JOIN ${READABLE_CONTENT} c ON c.seq = e.content_seq AND c.path = e.content_path
       WHERE i.target_row = $1 AND i.state = 'open' AND i.type = 'awaiting_confirmation'
         AND e.content_path LIKE 'impact/%' AND c.body IS NOT NULL
         AND (c.body::jsonb ->> 'kind') = 'referencing_row'`,
      [row],
    );
    const ids = new Set(r.rows.map((x) => x.item_id));
    for (const e of events) {
      if (e.header.type !== "item.created") continue;
      const t = e.blocks["target"] as { item?: string; origin_event?: number } | undefined;
      if (t?.item !== undefined && ids.has(t.item) && t.origin_event !== undefined) {
        referenced.add(t.origin_event);
      }
    }
  }
  return { confirms, actorOf, referenced };
}

/** Every compiled schema version the slot has had: whether a table may be referred to. */
export async function compiledVersions(tx: ReadTx, slot: string): Promise<CompiledSchema[]> {
  const r = await tx.query<{ body: string }>(
    `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE v.slot_id = $1 AND c.body IS NOT NULL`,
    [slot],
  );
  return r.rows.map((x) => JSON.parse(x.body) as CompiledSchema);
}
