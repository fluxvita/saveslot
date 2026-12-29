// The item layer of a privacy deletion's confirmation (docs/zh-CN/spec/03-data-model/03-deletion.md
// «Definition of the result of a deletion» deviation two, «What the preview and the receipt must state»; 09-event-format §4.4, §5.8, §5.9
// `superseded_items`, §6.6): which pending item each (event, target) of an affected row is in, read
// from the row's item events, and the item events the deletion writes after its own, from judge's
// item layer (judge/fates.ts `itemsResult`).
//
// An (event, target)'s original item is the first one it was in, the one it is in now the last
// (`itemsFromLog`). A confirmation writes no event that puts members back into an item; a
// cancellation's item events are `cancellationItemEventsOf`.

import {
  canonicalize,
  type FieldId,
  type FieldValue,
  type JsonValue,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import { oldPlanNow } from "../delete/positions.ts";
import { candidateSources, withoutConstants } from "../judge/ends.ts";
import type { ItemStanding, ItemsGiven, ItemsResult, PendingKind } from "../judge/fates.ts";
import type { ItemRef, OpRecord, RowCrossing, Target, Unit } from "../judge/index.ts";
import { view } from "../judge/judge.ts";
import { contributionKey } from "../judge/model.ts";
import { type Item, type Limit, type RowState, refOf } from "../judge/state.ts";
import type { NewEvent } from "../log/build.ts";
import { contentBlocks } from "../pending/index.ts";
import { type IntervalSet, WHOLE } from "../time/index.ts";
import { WriteError } from "../write/errors.ts";
import {
  itemContents,
  scopeFor,
  type TrackedItem,
  trackedItems,
  withProposals,
} from "../write/pipeline.ts";
import { refIn, type StoredEvent } from "../write/record.ts";

/** A pending item of the row, as its events say. */
export interface LogItem {
  readonly id: string;
  readonly type: "conflict" | "awaiting_confirmation";
  readonly unit: Unit;
  readonly origin: Seq;
  /** Conflict items: each candidate's block by its index (`candidates/<k>`), as last given. */
  readonly candidates: ReadonlyMap<number, Readonly<Record<string, unknown>>>;
  /**
   * By candidate index: every target the item's events gave that candidate, not only those its
   * last block has: a deletion that took some of them gives the candidate again without them, and
   * its cancellation puts them back.
   */
  readonly candidateHad: ReadonlyMap<number, ReadonlySet<Target>>;
  /** The event each candidate's block is in, by its index. */
  readonly candidateAt: ReadonlyMap<number, Seq>;
  /** Conflict items: the candidates a refresh dropped and none put back since, by index. */
  readonly dropped: ReadonlySet<number>;
  /** The operations that refreshed it (`item.refreshed`). */
  readonly refreshedBy: ReadonlySet<number>;
  readonly standing: ItemStanding;
  /** The operation of its latest event: its version (`item_ver`). */
  readonly versionOp: number;
}

const unitIn = (u: readonly string[] | undefined): Unit =>
  u === undefined || u[0] === "existence" ? "existence" : { fields: u as FieldId[] };

/** The item events that give an item's groups of entries (all but its candidates), each whole. */
const GIVES_GROUPS: ReadonlySet<string> = new Set([
  "item.created",
  "item.merged",
  "item.refreshed",
]);

/**
 * The entry blocks item `id` uses now, by `"<seq> <path>"`: its candidates, each by its index as
 * last given (not those a refresh dropped); and its interval, previous, current and proposed values
 * and impact, each group as the latest event giving it gave it. Those groups are given whole every time, zero
 * blocks an empty group (09-event-format «item.refreshed»), so a block an earlier event gave and a
 * later one did not is no longer in use.
 */
export function entryBlocksInUse(
  id: string,
  events: readonly StoredEvent[],
  dropped: ReadonlySet<number>,
): string[] {
  const candidates = new Map<string, Seq>();
  const groups = new Map<string, string[]>();
  for (const e of events) {
    if (!e.header.type.startsWith("item.")) continue;
    if ((e.blocks["target"] as { item?: string } | undefined)?.item !== id) continue;
    const given = new Map<string, string[]>();
    for (const p of Object.keys(e.blocks)) {
      const m = /^(candidates|previous|current|proposed|impact|scope_valid)(?:\/(\d+))?$/.exec(p);
      if (m === null) continue;
      if (m[1] === "candidates") {
        if (!dropped.has(Number(m[2]))) candidates.set(p, e.header.seq);
        continue;
      }
      given.set(m[1] as string, [...(given.get(m[1] as string) ?? []), `${e.header.seq} ${p}`]);
    }
    if (GIVES_GROUPS.has(e.header.type))
      for (const g of ["previous", "current", "proposed", "impact", "scope_valid"]) {
        // A merge gives no `proposed`, and an older one may give no `current`: the earlier stay.
        const kept = e.header.type === "item.merged" && (g === "proposed" || g === "current");
        if (!kept || given.has(g)) groups.set(g, given.get(g) ?? []);
      }
  }
  return [...[...candidates].map(([p, seq]) => `${seq} ${p}`), ...[...groups.values()].flat()];
}

/** The targets a candidate block names: a field, or existence. */
export function candidateTargets(block: Readonly<Record<string, unknown>>): Target[] {
  const items = (block["items"] as { field?: FieldId; existence?: number }[] | undefined) ?? [];
  return [...new Set(items.map((y): Target => (y.field !== undefined ? y.field : "existence")))];
}

/**
 * The row's conflict and awaiting items from its events (`rowEvents`: its `item.created`, and the
 * `item.merged`, `item.refreshed`, `item.resolved`, `item.superseded` of its items), and which item
 * each (event, target) is in: a conflict item's candidates; an awaiting item's proposal (the
 * awaiting items of the write that opened it, in `state`). Flagged items are no (event, target)'s.
 */
export function itemsFromLog(
  events: readonly StoredEvent[],
  state: RowState,
  /**
   * The records' own state, when `state` has other pending deletions replayed: an awaiting item
   * opened when written (one such a deletion superseded since included) has its proposal there.
   */
  written?: RowState,
  /**
   * The slot's deletion events (../write/deletion-row.ts `PriorLog.events`): a `deletion.cancelled` puts
   * the items of its `restored_items` back undecided (09 §5.9), which no `item.*` event of the row
   * says; its operation is their version, as apply records it.
   */
  deletionEvents: readonly StoredEvent[] = [],
  /** The switches the row crosses: a candidate given before one has its values in that version. */
  crossings: readonly RowCrossing[] = [],
): {
  readonly given: ItemsGiven;
  readonly items: ReadonlyMap<string, LogItem>;
  /**
   * The (event, target)s a write awaiting in no item may be, as the log has them: of a conflict
   * item another write of which has an awaiting successor a deletion opened for it alone.
   */
  readonly orphans: ReadonlySet<string>;
} {
  type Mutable = {
    id: string;
    type: LogItem["type"];
    unit: Unit;
    origin: Seq;
    candidates: Map<number, Readonly<Record<string, unknown>>>;
    candidateHad: Map<number, Set<Target>>;
    candidateAt: Map<number, Seq>;
    dropped: Set<number>;
    refreshedBy: Set<number>;
    standing: ItemStanding;
    versionOp: number;
  };
  const items = new Map<string, Mutable>();
  /** Awaiting items a deletion opened where a conflict was cleared (09 §5.8 `item.created`). */
  const clearedConflict = new Set<string>();
  const cancellations = deletionEvents.filter((e) => e.header.type === "deletion.cancelled");
  const asWritten = new Set(
    cancellations.filter((e) => e.header.v === 1).map((e) => e.header.op ?? e.header.seq),
  );
  for (const e of [...events, ...cancellations].sort((a, b) => a.header.seq - b.header.seq)) {
    if (e.header.type === "deletion.cancelled") {
      const op = e.header.op ?? e.header.seq;
      for (const id of (e.blocks["restored_items"] as string[] | undefined) ?? []) {
        const x = items.get(id);
        if (x === undefined) continue;
        x.standing = { kind: "open" };
        x.versionOp = Math.max(x.versionOp, op);
      }
      continue;
    }
    const t = e.blocks["target"] as
      | { item?: string; type?: string; unit?: string[]; origin_event?: number; reason?: string }
      | undefined;
    if (t?.item === undefined) continue;
    const op = e.header.op ?? e.header.seq;
    if (e.header.type === "item.created") {
      if (t.type !== "conflict" && t.type !== "awaiting_confirmation") continue;
      items.set(t.item, {
        id: t.item,
        type: t.type,
        unit: unitIn(t.unit),
        origin: (t.origin_event ?? 0) as Seq,
        candidates: new Map(),
        candidateHad: new Map(),
        candidateAt: new Map(),
        dropped: new Set(),
        refreshedBy: new Set(),
        standing: { kind: "open" },
        versionOp: op,
      });
      if (t.type === "awaiting_confirmation" && t.reason === "conflict_cleared_by_deletion")
        clearedConflict.add(t.item);
    }
    const x = items.get(t.item);
    if (x === undefined) continue;
    x.versionOp = Math.max(x.versionOp, op);
    for (const [p, b] of Object.entries(e.blocks)) {
      const m = /^candidates\/(\d+)$/.exec(p);
      if (m !== null) {
        const k = Number(m[1]);
        // As a release that did not convert gave it (`givenIn`), a candidate is as its write has it.
        const at = asWritten.has(op) ? (b as { event: Seq }).event : e.header.seq;
        const block = crossings
          .filter((c) => c.event > at)
          .reduce(candidateThrough, b as Record<string, unknown>);
        // Another write's candidate under the same index (logs from before 0.5.0) starts anew.
        const same = x.candidates.get(k)?.["event"] === block["event"];
        const had = same ? x.candidateHad.get(k) : undefined;
        x.candidateHad.set(k, new Set([...(had ?? []), ...candidateTargets(block)]));
        x.candidates.set(k, block);
        x.candidateAt.set(Number(m[1]), e.header.seq);
      }
    }
    if (e.header.type === "item.refreshed") {
      x.refreshedBy.add(op);
      const r = t as { dropped_candidates?: number[]; restored_candidates?: number[] };
      for (const k of r.restored_candidates ?? []) x.dropped.delete(k);
      for (const k of r.dropped_candidates ?? []) x.dropped.add(k);
    }
    if (e.header.type === "item.resolved") x.standing = { kind: "resolved" };
    if (e.header.type === "item.superseded") {
      x.standing = { kind: "superseded", reason: t.reason ?? "" };
    }
  }
  // Whether awaiting item `x` holds `target` of the write that opened it. A write with candidates in
  // several conflict items has a successor for each, of that item's unit; one on existence holds the
  // fields that none of the others does.
  const holds = (x: Mutable, target: string): boolean => {
    const names = (u: Unit) =>
      u !== "existence" && (u.fields as readonly string[]).includes(target);
    if (x.unit !== "existence") return names(x.unit);
    return ![...items.values()].some(
      (y) => y.type === "awaiting_confirmation" && y.origin === x.origin && names(y.unit),
    );
  };
  // By the items' creation order: the first item an (event, target) is in is its original one (the
  // one it was in when written); the last, the one it is in now (a successor a deletion opened).
  const of = new Map<string, string>();
  const original = new Map<string, string>();
  const put = (key: string, id: string) => {
    if (!original.has(key)) original.set(key, id);
    of.set(key, id);
  };
  for (const x of items.values()) {
    if (x.type === "conflict") {
      for (const [k, b] of x.candidates) {
        const event = (b as { event: number }).event;
        for (const target of x.candidateHad.get(k) ?? []) put(contributionKey(event, target), x.id);
      }
    } else {
      for (const y of [...(written?.items ?? []), ...state.items]) {
        if (y.event === x.origin && y.status === "awaiting" && holds(x, y.target)) {
          put(contributionKey(y.event, y.target), x.id);
        }
      }
    }
  }
  // The awaiting item a deletion opened for a write's candidates (`clearedConflict`), by the
  // (event, target)s of its write in its unit whose original item is a conflict item: by the log's
  // item events, not by a state (where a later deletion may have put the write in effect or deleted
  // it, superseding that item). The latest one; one a cancellation superseded is not counted (the
  // write went back to its conflict item then).
  const successor = new Map<string, string>();
  for (const x of items.values()) {
    if (!clearedConflict.has(x.id)) continue;
    if (x.standing.kind === "superseded" && x.standing.reason === "deletion_cancelled") continue;
    for (const [key, id] of original) {
      if (items.get(id)?.type !== "conflict") continue;
      const at = key.indexOf("/");
      if (Number(key.slice(0, at)) !== x.origin) continue;
      if (holds(x, key.slice(at + 1))) successor.set(key, x.id);
    }
  }
  // The (event, target)s left awaiting in no item by a deletion that turned the candidates of a
  // conflict item awaiting and opened an item for one write only (logs written before each write had
  // a successor of its own): the original item a conflict item, of which another write has a
  // successor such a deletion opened (`clearedConflict`, one a cancellation superseded not counted).
  const grouped = new Map<string, Set<number>>();
  for (const x of items.values()) {
    if (!clearedConflict.has(x.id)) continue;
    if (x.standing.kind === "superseded" && x.standing.reason === "deletion_cancelled") continue;
    for (const [key, id] of original) {
      if (items.get(id)?.type !== "conflict") continue;
      if (Number(key.slice(0, key.indexOf("/"))) !== x.origin) continue;
      grouped.set(id, (grouped.get(id) ?? new Set()).add(x.origin));
    }
  }
  const orphans = new Set<string>();
  for (const [key, id] of original) {
    const origins = grouped.get(id);
    if (origins === undefined) continue;
    const event = Number(key.slice(0, key.indexOf("/")));
    if ([...origins].some((o) => o !== event)) orphans.add(key);
  }
  const kindOf = (t: LogItem["type"]): PendingKind => (t === "conflict" ? "conflict" : "awaiting");
  return {
    given: {
      original,
      of,
      successor,
      items: new Map(
        [...items.values()].map((x) => [
          x.id,
          { kind: kindOf(x.type), unit: x.unit, standing: x.standing },
        ]),
      ),
    },
    items,
    orphans,
  };
}

// --- the item events ---------------------------------------------------------------------------

/** An item a deletion opens, as the receipt lists it. */
export interface OpenedOut {
  readonly id: string;
  readonly succeeds: string;
  readonly type: LogItem["type"];
  readonly origin: Seq;
  readonly members: readonly string[];
}

export interface ItemEventsOut {
  /** `item.created`, then `item.superseded`, then `item.refreshed` (09 §4.4). */
  readonly events: readonly NewEvent[];
  /** `superseded_items` of the deletion event. */
  readonly superseded: readonly string[];
  readonly opened: readonly OpenedOut[];
}

/** All of business time, one interval with no ends (as write/record.ts writes a candidate's span). */
const isWhole = (v: IntervalSet) => v.length === 1 && v[0]?.from === null && v[0]?.to === null;

const unitOut = (u: Unit): string[] => (u === "existence" ? ["existence"] : [...u.fields].sort());

const endsOut = (v: IntervalSet): { from?: string; to?: string } => {
  const [x] = v;
  return x === undefined
    ? {}
    : { ...(x.from !== null ? { from: x.from } : {}), ...(x.to !== null ? { to: x.to } : {}) };
};

const refOut = (r: ItemRef) =>
  r.target === "existence"
    ? { event: r.event, existence: r.k }
    : { event: r.event, field: r.target, k: r.k };

/**
 * What an entry says, as text to compare. `deps` names what the intervals come from, as a set: the
 * order it was worked out in on another state of the row says nothing. A switch's constant, which
 * releases before 0.7.0 named itself, is what it rests on in `state`.
 */
const said = (x: Readonly<Record<string, unknown>>, state: RowState): string =>
  canonicalJson({
    ...x,
    deps: withoutConstants(state, ((x["deps"] as readonly unknown[] | undefined) ?? []).map(refIn))
      .map((d) => canonicalJson(refOut(d)))
      .sort(),
  });

/** Whether two candidate's blocks say the same. */
const sameCandidate = (
  a: Readonly<Record<string, unknown>>,
  b: Readonly<Record<string, unknown>>,
  state: RowState,
): boolean => said(a, state) === said(b, state);

/** Whether two sets of content blocks, by path, say the same. */
const sameEntries = (
  a: Readonly<Record<string, unknown>>,
  b: Readonly<Record<string, unknown>>,
  state: RowState,
): boolean => {
  const all = (x: Readonly<Record<string, unknown>>) =>
    canonicalJson(
      Object.fromEntries(
        Object.entries(x).map(([p, y]) => [p, said(y as Record<string, unknown>, state)]),
      ),
    );
  return all(a) === all(b);
};

/** Content blocks by path without their `deps`: what they show, not what it comes from. */
const withoutDeps = (x: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(x).map(([p, y]) => {
      const { deps: _, ...rest } = y as Record<string, unknown>;
      return [p, rest];
    }),
  );

/**
 * Whether the row reads the same before and after where item `t` is: what `pending` shows as in
 * effect there, read as of the item's version (04-contract-types `ConflictDetail.effective`,
 * `AwaitingDetail.current`), and a conflict's merge base (`previous`), which `take_previous` writes
 * back. An item on existence shows every field, and its blocks give none of them.
 */
function showsTheSame(before: RowState, after: RowState, t: TrackedItem, at: Limit): boolean {
  // A log written as releases before 0.5.0 did has no version for this.
  if (oldPlanNow()) return true;
  const scope = scopeFor(after, t);
  const fields = t.unit === "existence" ? after.table.fields : t.unit.fields;
  // By stretch, neighbours that read the same joined: a cut that another field makes, or that only
  // what a value comes from makes, is not shown.
  const shown = (state: RowState, as: Limit, by: (x: Item) => unknown) => {
    // Without valid time: now, whether there is a row; at the merge base, its cells of then.
    const there = as === at ? view(state).exists : !state.revoked(as);
    const out: { from: unknown; to: unknown; reads: string }[] = [];
    for (const seg of state.isState ? state.piecesIn(scope) : [WHOLE]) {
      const exists = state.isState ? state.hasValue(seg, as) : there;
      const reads = canonicalJson([
        exists,
        ...(exists ? fields : []).map((f) => {
          const x = state.fieldState(f, seg, as);
          return x.kind === "value" ? [x.value, by(x.by)] : [null];
        }),
      ] as JsonValue);
      const last = out.at(-1);
      if (last !== undefined && last.to === seg.from && last.reads === reads) last.to = seg.to;
      else out.push({ from: seg.from, to: seg.to, reads });
    }
    return canonicalJson(out);
  };
  const same = (as: Limit, by: (x: Item) => unknown) =>
    shown(before, as, by) === shown(after, as, by);
  if (!same(at, (x) => x.op)) return false;
  // The merge base is read from its own cells, less those a deletion removed: the same value given
  // by another item is left out there too.
  return t.type !== "conflict" || same({ upTo: t.mergeBase }, (x) => [x.event, x.target, x.k]);
}

const hadOf = (x: LogItem, k: number): ReadonlySet<Target> => x.candidateHad.get(k) ?? new Set();

/** A candidate's block with its values as a switch converts them. */
function candidateThrough(
  block: Readonly<Record<string, unknown>>,
  x: RowCrossing,
): Record<string, unknown> {
  const items = (block["items"] ?? []) as readonly { field?: FieldId; value?: FieldValue }[];
  return {
    ...block,
    items: items.map((i) => {
      if (i.field === undefined || i.value === undefined || i.value === null) return i;
      const c = x.convert(i.field, { kind: "value", value: i.value });
      return c.kind === "value" ? { ...i, value: c.value } : i;
    }),
  };
}

/**
 * A candidate's block re-given on the state after: its items there on `targets` (every one the
 * candidate had, `LogItem.candidateHad`), what their intervals come from.
 */
function candidateAfter(
  block: Readonly<Record<string, unknown>>,
  state: RowState,
  targets: ReadonlySet<Target>,
): Record<string, unknown> | undefined {
  const event = (block as { event: number }).event;
  const mine = state.items.filter(
    (x) => x.event === event && targets.has(x.target) && x.status === "candidate",
  );
  if (mine.length === 0) return undefined;
  return {
    ...block,
    items: mine.map((x) => {
      const valid = state.isState && !isWhole(x.valid) ? { valid: endsOut(x.valid) } : {};
      return x.target === "existence"
        ? { existence: x.k, ...valid }
        : {
            field: x.target,
            k: x.k,
            value: x.content.kind === "value" ? x.content.value : null,
            ...valid,
          };
    }),
    deps: candidateSources(state, mine).map(refOut),
  };
}

/**
 * The item events of one affected row (09 §4.4, §5.8) from judge's item layer `layer`, worked out
 * on the state after the deletion (`after`). `listed`: the positions the deletion lists, by
 * `"<seq> <path>"`; `self`: the deletion event's seq (`by_event`, the contents' operation).
 */
export function itemEventsOf(input: {
  readonly slot: string;
  readonly table: string;
  readonly target: { readonly row: string } | { readonly entity: string };
  readonly events: readonly StoredEvent[];
  readonly items: ReadonlyMap<string, LogItem>;
  readonly layer: ItemsResult;
  /** The state before the deletion. */
  readonly before: RowState;
  readonly after: RowState;
  readonly records: readonly OpRecord[];
  readonly listed: ReadonlySet<string>;
  readonly self: Seq;
  readonly newId: () => string;
  /** The slot's policy version now, recorded by each item created (09 §5.8). */
  readonly policyVersion: number;
  /**
   * The events of the undos and revokes whose items list what they would remove (decision record
   * undo-of-another-writer-by-policy.md §3): a connection's, under `user_confirms`.
   */
  readonly removes?: ReadonlySet<number>;
}): ItemEventsOut {
  const { layer, after, self } = input;
  // Members or candidates going back to their original item, one an earlier deletion superseded
  // (`restored`) or one still open (`back` of a refresh: an earlier deletion dropped them, this
  // one makes them pending again): the item events that put them back (`item.refreshed`
  // `restored_candidates`, 09 §5.8) are not made yet. Refused, both alike.
  // A candidate or an awaiting write the replay leaves in an item an earlier cancellation
  // superseded (`unheld`): it would have to go back to that item, which this version does not
  // put back (07-scope «Deletions refused whole in this version»). Refused alike.
  if (layer.unheld.length > 0) {
    throw new WriteError("internal", "a deletion leaving a pending write in no open item", {
      reason: "not_implemented",
      kind: "items_restored",
      members: layer.unheld,
    });
  }
  if (layer.restored.length > 0 || layer.refreshed.some((r) => r.back.length > 0)) {
    throw new WriteError(
      "internal",
      "a deletion putting members back into an item is not implemented",
      {
        reason: "not_implemented",
        kind: "items_restored",
      },
    );
  }
  const at = { upTo: self as never };
  const open = new Map(
    [...input.items.values()]
      .filter((x) => x.standing.kind === "open")
      .map((x) => [x.id, x.versionOp as never]),
  );
  const tracked = new Map(
    withProposals(after, trackedItems(input.events, open)).map((t) => [t.item as string, t]),
  );
  for (const t of tracked.values()) {
    if (t.type === "awaiting_confirmation" && input.removes?.has(t.origin) === true)
      t.removes = true;
  }
  const contentsOf = (t: TrackedItem) => contentBlocks(itemContents(after, t, at));
  const created: NewEvent[] = [];
  const opened: OpenedOut[] = [];
  for (const o of layer.opened) {
    if (o.kind !== "awaiting") {
      throw new WriteError("internal", "a deletion opening a conflict item is not implemented", {
        reason: "not_implemented",
        kind: "succeeded_as_conflict",
      });
    }
    // Its write: an awaiting item is opened for each write turning awaiting (../judge/fates.ts).
    const writes = new Set(o.members.map((k) => Number(k.split("/")[0])));
    if (writes.size !== 1) {
      throw new WriteError("internal", "an awaiting item opened for more than one write", {
        reason: "inconsistent",
      });
    }
    const origin = [...writes][0] as Seq;
    // The awaiting item's impact is made from the state after (overwritten segments, filled
    // gaps); a revert's proposal also takes back later writes (`impact.reverted`) and a revoke's
    // has referrers (high impact ②), neither of which this works out: refused.
    const proposer = input.records.find((r) => r.event === origin);
    if (proposer === undefined || proposer.kind !== "write") {
      throw new WriteError(
        "internal",
        "a deletion opening an awaiting item for a revert or a revoke is not implemented",
        { reason: "not_implemented", kind: "awaiting_not_a_write" },
      );
    }
    const id = input.newId();
    const t: TrackedItem = {
      item: id as never,
      type: "awaiting_confirmation",
      unit: o.unit,
      candidates: 0,
      cands: [],
      mergeBase: 0 as never,
      refs: [],
      origin,
      versionOp: self as never,
      here: true,
      mergedHere: false,
      stored: {},
      reverted: [],
      fills: [],
    };
    withProposals(after, [t]);
    created.push({
      type: "item.created",
      slot: input.slot as never,
      blocks: {
        target: {
          item: id,
          type: "awaiting_confirmation",
          reason: o.reason,
          table: input.table,
          ...input.target,
          unit: unitOut(o.unit),
          origin_event: origin,
          ruleset_version: 1,
          policy_version: input.policyVersion,
        },
        ...contentsOf(t),
      } as never,
    });
    opened.push({
      id,
      succeeds: o.succeeds,
      type: "awaiting_confirmation",
      origin,
      members: o.members,
    });
  }
  const supersededEvents: NewEvent[] = layer.superseded.map((item) => ({
    type: "item.superseded",
    slot: input.slot as never,
    blocks: { target: { item, reason: "deleted", by_event: self } } as never,
  }));
  // What an open item's entries show on a state of the row. Worked out on both, not taken from the
  // log for the one before: an earlier version may have written the same otherwise.
  const showing = (state: RowState, x: LogItem, t: TrackedItem) => {
    const members = new Set(
      [...x.candidates]
        .filter(([k]) => !x.dropped.has(k))
        .flatMap(([k, b]) =>
          [...hadOf(x, k)].map((g) => contributionKey((b as { event: number }).event, g)),
        ),
    );
    const status = x.type === "conflict" ? "candidate" : "awaiting";
    const refs = state.items
      .filter(
        (y) =>
          y.status === status &&
          (x.type === "conflict"
            ? members.has(contributionKey(y.event, y.target))
            : y.event === t.origin),
      )
      .map(refOf);
    return withoutDeps(contentBlocks(itemContents(state, { ...t, refs }, at)));
  };
  // Refreshed: judge's (members leaving), and every other open item an entry of which is listed.
  const gone = new Set(layer.superseded);
  const refreshed = new Map(layer.refreshed.map((r) => [r.item, r]));
  for (const x of input.items.values()) {
    if (x.standing.kind !== "open" || gone.has(x.id) || refreshed.has(x.id)) continue;
    const t = tracked.get(x.id);
    const candidateListed = [...x.candidateAt].some(([k, seq]) =>
      input.listed.has(`${seq} candidates/${k}`),
    );
    // The entries as last given: listed when the block of one of them is, where it was last given
    // (an earlier block of the same path, given whole again since, is not an entry any more).
    const entryListed = Object.entries(t?.storedAt ?? {}).some(([p, seq]) =>
      input.listed.has(`${seq} ${p}`),
    );
    if (candidateListed || entryListed) {
      refreshed.set(x.id, { item: x.id, cause: "entries_deleted", left: [], back: [] });
      continue;
    }
    // Or what it shows is another on the state after: what the deletion puts in effect or gives
    // back on the row need not be named by any of its entries.
    if (
      t !== undefined &&
      !oldPlanNow() &&
      !(
        showsTheSame(input.before, after, t, at) &&
        sameEntries(showing(input.before, x, t), showing(after, x, t), after)
      )
    )
      refreshed.set(x.id, { item: x.id, cause: "entries_deleted", left: [], back: [] });
  }
  const refreshEvents: NewEvent[] = [];
  for (const r of [...refreshed.values()].sort((a, b) => (a.item < b.item ? -1 : 1))) {
    const x = input.items.get(r.item);
    const t = tracked.get(r.item);
    if (x === undefined || t === undefined) {
      throw new WriteError("internal", "a deletion refreshing an item the row does not hold", {
        reason: "inconsistent",
      });
    }
    const left = new Set(r.left);
    const dropped: number[] = [];
    const regiven: Record<string, unknown> = {};
    for (const [k, block] of [...x.candidates].sort(([a], [b]) => a - b)) {
      const event = (block as { event: number }).event;
      const keys = [...hadOf(x, k)].map((g) => contributionKey(event, g));
      const again = candidateAfter(block, after, hadOf(x, k));
      if (keys.every((key) => left.has(key)) || again === undefined) {
        dropped.push(k);
        continue;
      }
      const seq = x.candidateAt.get(k);
      const listedHere = seq !== undefined && input.listed.has(`${seq} candidates/${k}`);
      if (keys.some((key) => left.has(key)) || listedHere) regiven[`candidates/${k}`] = again;
    }
    // The item's members after: its candidates' or proposal's items on the state after.
    const remaining = new Set(
      [...x.candidates]
        .filter(([k]) => !dropped.includes(k))
        .flatMap(([k, b]) =>
          [...hadOf(x, k)].map((g) => contributionKey((b as { event: number }).event, g)),
        ),
    );
    const refs =
      x.type === "conflict"
        ? after.items
            .filter(
              (y) => y.status === "candidate" && remaining.has(contributionKey(y.event, y.target)),
            )
            .map(refOf)
        : t.refs;
    refreshEvents.push({
      type: "item.refreshed",
      slot: input.slot as never,
      blocks: {
        target: {
          item: r.item,
          cause: "entries_deleted",
          ...(dropped.length > 0 ? { dropped_candidates: dropped } : {}),
        },
        ...contentsOf({ ...t, refs, dropped: new Set([...x.dropped, ...dropped]) }),
        ...regiven,
      } as never,
    });
  }
  return {
    events: [...created, ...supersededEvents, ...refreshEvents],
    superseded: [...layer.superseded],
    opened,
  };
}

// --- a cancellation's item events --------------------------------------------------------------

/** What a cancellation's item events give (09 §5.9 `deletion.cancelled`, §5.8). */
export interface CancellationItemsOut {
  /** `item.superseded` (reason `deletion_cancelled`), then `item.refreshed` (09 §4.4). */
  readonly events: readonly NewEvent[];
  /** The items it supersedes. */
  readonly superseded: readonly string[];
  /** `restored_items`: the items a deletion superseded that are undecided again. */
  readonly restored: readonly string[];
}

const notCancelled = (message: string, detail: Record<string, unknown> = {}) =>
  new WriteError("internal", `a cancellation ${message} is not implemented`, {
    reason: "not_implemented",
    ...detail,
  });

/**
 * The item events of one row a cancellation touches (03-deletion «Cancelling a deletion and the grace period»; 09 §5.8, §5.9),
 * from judge's item layer of the cancellation (`layer`, before: with the deletion cancelled; after:
 * without it), worked out on the state after (`after`):
 *
 * - an item every pending member of which leaves (an awaiting item the deletion opened) is
 *   superseded, reason `deletion_cancelled`;
 * - an item a deletion superseded whose members are pending again is put back (`restored_items`);
 *   a candidate dropped whole that is a candidate after is put back with it (`restored_candidates`);
 * - an open item members of which come back is refreshed, `entries_restored` (`entries_deleted`
 *   when some leave too), the candidates dropped whole put back (`restored_candidates`);
 * - of an item open after (open now, or put back), a candidate is given again by its index where it
 *   comes back, whole or in part, where its block last given is the deletion cancelled's or says
 *   something else than the state after, whichever event gave it, and where another pending deletion
 *   lists that block; one that has more of its fields again than its block, whole;
 * - an open item the deletion cancelled refreshed only because an entry of it was on its list of
 *   positions (`cancelled`: the deletion's operation) is given again on the state after, with
 *   `entries_restored` and no `restored_candidates`: its contents read the cancelled deletion's
 *   blocks no more;
 * - any other item open after (open now, or restored) whose contents worked out on the state after
 *   differ from those it was last given, or are listed by another pending deletion, is given again
 *   the same way: they were worked out on another state, with a deletion of the row pending that is
 *   cancelled now or before, or without one confirmed since.
 *
 * A cancellation opens no item: a member whose kind after differs from its original item's, with no
 * successor of that kind, is refused (`cancellation_opens_item`).
 */
export function cancellationItemEventsOf(input: {
  readonly slot: string;
  readonly events: readonly StoredEvent[];
  readonly items: ReadonlyMap<string, LogItem>;
  readonly layer: ItemsResult;
  /** The state before the cancellation. */
  readonly before: RowState;
  readonly after: RowState;
  /** The cancellation event's seq (`by_event`, the contents' operation). */
  readonly self: Seq;
  /** The operation of the deletion cancelled. */
  readonly cancelled: number;
  /** The operation an event of the row's log is in. */
  readonly opOf: (seq: Seq) => number | undefined;
  /** As `itemEventsOf`'s: the undos and revokes whose items list what they would remove. */
  readonly removes?: ReadonlySet<number>;
  /** The blocks the other pending deletions list, by `"<seq> <path>"`. */
  readonly listed?: ReadonlySet<string>;
  /**
   * The deletion cancelled is the last of the deletions confirmed that touched the row, and none
   * confirmed before it was cancelled after its confirmation: the state after is the one it was
   * confirmed on (no operation on the row after it, `rowInputs`).
   */
  readonly lastOnRow?: boolean;
  /** `itemsFromLog`'s `orphans`: the (event, target)s a write awaiting in no item may be. */
  readonly orphans?: ReadonlySet<string>;
}): CancellationItemsOut {
  const { layer, after, self } = input;
  // The last deletion on the row cancelled: each write pending after was pending so before it, in
  // the item it goes back to (`destination`), or in none where the log has it so (a deletion that
  // turned the candidates of one conflict item awaiting opened an item for the earliest write
  // only: `orphans`). Such a write stays pending in no item, as before the deletion: nothing is
  // opened. Any other member an item would be opened for is refused.
  const leftInNoItem =
    input.lastOnRow === true &&
    layer.opened.every(
      (o) => o.kind === "awaiting" && o.members.every((m) => input.orphans?.has(m) === true),
    );
  if (layer.opened.length > 0 && !leftInNoItem) {
    throw notCancelled("opening an item", {
      kind: "cancellation_opens_item",
      // Each original item once, though it has one successor for each of its writes.
      items: [...new Set(layer.opened.map((o) => o.succeeds))],
    });
  }
  for (const id of layer.restored) {
    if (!input.items.has(id)) {
      throw new WriteError("internal", "a cancellation restoring an item the row does not hold", {
        reason: "inconsistent",
      });
    }
  }
  const at = { upTo: self as never };
  const restoredNow = new Set(layer.restored);
  // The items open after: those open now, and those restored (open again from the cancellation's
  // event on, 09 §5.9 `restored_items`).
  const open = new Map(
    [...input.items.values()]
      .filter((x) => x.standing.kind === "open" || restoredNow.has(x.id))
      .map((x) => [x.id, x.versionOp as never]),
  );
  const tracked = new Map(
    withProposals(after, trackedItems(input.events, open)).map((t) => [t.item as string, t]),
  );
  for (const t of tracked.values()) {
    if (t.type === "awaiting_confirmation" && input.removes?.has(t.origin) === true)
      t.removes = true;
  }
  // Whether another pending deletion lists a block: the item gives what it uses of these again, so
  // that the deletion, carried out, does not take it from an open item. An item a deletion
  // superseded was not refreshed for the deletions confirmed after it.
  const listed = (at: Seq | undefined, path: string): boolean =>
    at !== undefined && input.listed?.has(`${at} ${path}`) === true;
  const supersededEvents: NewEvent[] = layer.superseded.map((item) => ({
    type: "item.superseded",
    slot: input.slot as never,
    blocks: { target: { item, reason: "deletion_cancelled", by_event: self } } as never,
  }));
  const gone = new Set(layer.superseded);
  const refreshed = new Map(layer.refreshed.map((r) => [r.item, r]));
  // Refreshed by the deletion cancelled, not otherwise changed now: given again.
  for (const x of input.items.values()) {
    if (x.standing.kind !== "open" || gone.has(x.id) || refreshed.has(x.id)) continue;
    if (x.refreshedBy.has(input.cancelled)) {
      refreshed.set(x.id, { item: x.id, cause: "entries_restored", left: [], back: [] });
    }
  }
  // Every other item open after: given again only where its contents on the state after differ
  // from those it was last given (09 §5.8: the groups are given whole each time), or what it shows
  // of the row from what it showed before.
  const unlessSame = new Set<string>();
  for (const id of open.keys()) {
    if (gone.has(id) || refreshed.has(id)) continue;
    refreshed.set(id, { item: id, cause: "entries_restored", left: [], back: [] });
    unlessSame.add(id);
  }
  const refreshEvents: NewEvent[] = [];
  for (const r of [...refreshed.values()].sort((a, b) => (a.item < b.item ? -1 : 1))) {
    const x = input.items.get(r.item);
    const t = tracked.get(r.item);
    if (x === undefined || t === undefined) {
      throw new WriteError("internal", "a cancellation refreshing an item the row does not hold", {
        reason: "inconsistent",
      });
    }
    const left = new Set(r.left);
    const back = new Set(r.back);
    const dropped: number[] = [];
    const restored: number[] = [];
    const regiven: Record<string, unknown> = {};
    for (const [k, block] of [...x.candidates].sort(([a], [b]) => a - b)) {
      const event = (block as { event: number }).event;
      const keys = [...hadOf(x, k)].map((g) => contributionKey(event, g));
      const again = candidateAfter(block, after, hadOf(x, k));
      const wasDropped = x.dropped.has(k);
      if (wasDropped) {
        // Dropped whole earlier: put back when its members come back. Into an item restored, when it
        // is a candidate after: what took it may have been cancelled while the item was superseded,
        // so that its members are not among those coming back now.
        const comesBack = restoredNow.has(r.item) || keys.some((key) => back.has(key));
        if (comesBack && again !== undefined) {
          restored.push(k);
          regiven[`candidates/${k}`] = again;
        }
        continue;
      }
      if (keys.every((key) => left.has(key)) || again === undefined) {
        dropped.push(k);
        continue;
      }
      // Given again on the state after where the block last given is the deletion cancelled's (its
      // refresh cut the candidate), where part of it comes back, where the block says something else
      // than the state after (another deletion or an earlier cancellation gave it on a state that is
      // no more), or where another pending deletion lists it. Otherwise the block as given stands
      // (09 §5.8: a refresh gives again only the candidates it names).
      const at = x.candidateAt.get(k);
      const byCancelled = at !== undefined && input.opOf(at) === input.cancelled;
      if (
        byCancelled ||
        keys.some((key) => back.has(key) || left.has(key)) ||
        !sameCandidate(again, block, after) ||
        listed(at, `candidates/${k}`)
      ) {
        regiven[`candidates/${k}`] = again;
      }
    }
    const remaining = new Set(
      [...x.candidates]
        .filter(([k]) => !dropped.includes(k) && (!x.dropped.has(k) || restored.includes(k)))
        .flatMap(([k, b]) =>
          [...hadOf(x, k)].map((g) => contributionKey((b as { event: number }).event, g)),
        ),
    );
    const refs =
      x.type === "conflict"
        ? after.items
            .filter(
              (y) => y.status === "candidate" && remaining.has(contributionKey(y.event, y.target)),
            )
            .map(refOf)
        : t.refs;
    const stillDropped = new Set(
      [...x.dropped].filter((k) => !restored.includes(k)).concat(dropped),
    );
    const cause = dropped.length > 0 ? "entries_deleted" : "entries_restored";
    const contents = contentBlocks(itemContents(after, { ...t, refs, dropped: stillDropped }, at));
    if (
      unlessSame.has(r.item) &&
      !entryBlocksInUse(r.item, input.events, x.dropped).some((b) => input.listed?.has(b)) &&
      dropped.length === 0 &&
      restored.length === 0 &&
      Object.keys(regiven).length === 0 &&
      sameEntries(contents, contentsGiven(r.item, input.events), after) &&
      // One put back has the cancellation's version already.
      (restoredNow.has(r.item) || showsTheSame(input.before, after, t, at))
    )
      continue;
    refreshEvents.push({
      type: "item.refreshed",
      slot: input.slot as never,
      blocks: {
        target: {
          item: r.item,
          cause,
          ...(dropped.length > 0 ? { dropped_candidates: dropped } : {}),
          ...(restored.length > 0 ? { restored_candidates: restored } : {}),
        },
        ...contents,
        ...regiven,
      } as never,
    });
  }
  return {
    events: [...supersededEvents, ...refreshEvents],
    superseded: [...layer.superseded],
    restored: [...layer.restored],
  };
}

/** A JSON value's canonical text, for comparing blocks. */
const canonicalJson = (v: unknown): string => canonicalize(v as JsonValue);

/** The content blocks `contentBlocks` gives, by path. */
const CONTENT_PATH = /^(scope_valid|(current|previous|proposed|impact)\/\d+)$/;

/**
 * The contents item `id` was last given: the content blocks of the latest of its events that give
 * them (`GIVES_GROUPS`), each given whole every time (09-event-format «item.refreshed»).
 */
function contentsGiven(id: string, events: readonly StoredEvent[]): Record<string, unknown> {
  let last: StoredEvent | undefined;
  for (const e of events) {
    if (!GIVES_GROUPS.has(e.header.type)) continue;
    if ((e.blocks["target"] as { item?: string } | undefined)?.item !== id) continue;
    if (last === undefined || e.header.seq > last.header.seq) last = e;
  }
  return Object.fromEntries(
    Object.entries(last?.blocks ?? {}).filter(([p]) => CONTENT_PATH.test(p)),
  );
}
