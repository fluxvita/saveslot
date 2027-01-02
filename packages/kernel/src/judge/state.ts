// The state of one row or entity as `judge` reads it: items, values, change points and blocking
// points as of a position in the log (docs/zh-CN/spec/03-data-model/05-time.md «State of a state table»,
// «Writing state: parameters and defaults»; 03-deletion «Replay rules» «Existence of a row or entity»).
//
// Items are never removed: the state as of an earlier position is the items written up to it.

import type {
  BizPoint,
  FieldId,
  FieldValue,
  OpNumber,
  Seq,
} from "@fluxvita/saveslot-contract-core";
import { valueText } from "../delta/index.ts";
import { givenEnds } from "../time/given-ends.ts";
import {
  bounds,
  canonical,
  cut,
  cutPoints,
  holds,
  type Interval,
  type IntervalSet,
  meet,
  startOf,
  WHOLE,
  within,
} from "../time/index.ts";
import {
  contributionKey,
  type DecidedItem,
  type ItemContent,
  type ItemRef,
  type ItemStatus,
  type ItemUnits,
  type OpRecord,
  type SwitchSuperseded,
  type TableShape,
  type Target,
  type Unit,
} from "./model.ts";

/** An item with what the judgements read from the raw parameters of its write. */
export interface Item {
  readonly event: Seq;
  readonly target: Target;
  readonly k: number;
  readonly op: OpNumber;
  readonly index: number;
  readonly status: ItemStatus;
  readonly valid: IntervalSet;
  readonly content: ItemContent;
  readonly carried?: readonly ItemRef[];
  readonly deps: readonly ItemRef[];
  /** A field candidate in an item whose unit is existence. */
  readonly onExistence?: true;
  /**
   * A shadow (a deletion's replay only, never in `items`): a candidate a conflict resolution
   * recorded that is the same as its seen version in the replay with no evidence pointed at, so
   * no contribution; it still counts in the resolution's K (03-deletion «The authoritative definition of reverting» step 2).
   * Its `deps` are what cuts its interval.
   */
  readonly shadow?: true;
  /**
   * In a resolution's K in a replay: the days its interval was cut at because the write only
   * repeated the value beyond (./repeated.ts), each with who states it.
   */
  readonly cuts?: readonly { readonly at: BizPoint; readonly by: readonly ItemRef[] }[];
  /** Given by a write by external key (a sync contribution, ./sync.ts). */
  readonly sync?: true;
  /**
   * A schema switch's constant (`SwitchRecord`): never a change after a version seen, and a value
   * given back from it is a schema constant, not carried.
   */
  readonly schemaConst?: { readonly sv: number; readonly field: FieldId };
  /** A write-back whose value a schema switch's constant gives (`RecordedItem.constSource`). */
  readonly constSource?: { readonly sv: number; readonly field: FieldId };
  /**
   * The start and explicit end the caller gave that lie on the item's interval: its
   * corroboration endpoints when it is a corroboration (09 §5.7).
   */
  readonly explicitEnds: readonly BizPoint[];
  /**
   * Written with a default end: the conflict criterion's "default end point". The changed part of a
   * stale corroboration written to the next change is one too: it is judged as the write was
   * written (05-time «Writing with the same value»), merged or a candidate like any write.
   */
  readonly defaultEnd: boolean;
}

/**
 * A position in the log: everything up to operation `upTo`, plus the ops of request `request.op`
 * before index `request.below` (the earlier ops of the request being judged).
 */
export interface Limit {
  readonly upTo: OpNumber;
  readonly request?: { readonly op: OpNumber; readonly below: number };
}

export const EVERYTHING: Limit = { upTo: Number.MAX_SAFE_INTEGER };

export const refOf = (x: { event: Seq; target: Target; k: number }): ItemRef => ({
  event: x.event,
  target: x.target,
  k: x.k,
});

export const refKey = (r: ItemRef): string => `${r.event}/${r.target}/${r.k}`;

export const effective = (s: ItemStatus): boolean => s === "applied" || s === "corroborated";

/**
 * What of the write `event` is in effect: its own items, and those by which a decision put its item
 * in effect, carrying it: a `take_candidate` taking its candidate, a `confirm` of it awaiting (03-deletion
 * «First-creation mark (recomputed)»: what counts is that they are in effect after the replay). Not
 * a same-valued candidate the take carries along (01-objects, `take_candidate`: it does not take
 * effect), nor a value a take carries from the merge base, nor a write-back of a revert.
 */
function inEffectOf(state: RowState, event: Seq): Item[] {
  const decisions = new Map(
    state.records.flatMap((r) =>
      (r.kind === "take_candidate" && r.take === event) ||
      (r.kind === "confirm" && r.target === event)
        ? [[r.event, r] as const]
        : [],
    ),
  );
  const mine = (x: Item) =>
    x.event === event ||
    (decisions.has(x.event) && (x.carried ?? []).some((c) => c.event === event));
  return state.items.filter((x) => effective(x.status) && mine(x));
}

/**
 * Whether the write `event` gives (`inEffectOf`) the fields a first creation must: those that make
 * the row or entity have a value (`TableShape.valued`: the required ones without a constant
 * backfill, which a schema switch gave the rows already there, not the write that created them), or
 * else any field, one the schema has dropped since too.
 */
export function givesFirstCreation(state: RowState, event: Seq): boolean {
  const req = state.table.valued;
  const given = new Set<Target>(inEffectOf(state, event).map((x) => x.target));
  given.delete("existence");
  return req.length > 0 ? req.every((f) => given.has(f)) : given.size > 0;
}

let constantsNamed = false;
/**
 * Tests only: write what ends at a schema switch's constant as releases before 0.7.0 did. A block
 * names the constant itself where it names what ends on that field, not what it rests on; and where
 * the constant only gives the entity a value (`boundaryFields`), nothing.
 */
export function constantsNamedForTests(on: boolean): void {
  constantsNamed = on;
}
export const constantsNamedNow = (): boolean => constantsNamed;

/** A field's state on a stretch, as a token comparable for equality. */
export const NO_VALUE = "no_value";
/**
 * A value as the same-value judgement compares it: what is read. An empty value reads as no
 * contribution does, so the two are the same (10-types-and-units «Clearing a field», the same-value table
 * "empty and empty are the same").
 */
export const valueToken = (v: FieldValue): string => (v === null ? "none" : `v:${valueText(v)}`);

/** Each item's `valueToken`, kept: a replay compares the same values again for every write. */
const tokens = new WeakMap<Item, string>();
const tokenOf = (x: Item, v: FieldValue): string => {
  const known = tokens.get(x);
  if (known !== undefined) return known;
  const token = valueToken(v);
  tokens.set(x, token);
  return token;
};

export type FieldState =
  | { readonly kind: "value"; readonly value: FieldValue; readonly by: Item }
  | { readonly kind: "none" }
  | { readonly kind: "hole"; readonly by: Item };

/** The items of the records from the `start`th on. */
function itemsOf(records: readonly OpRecord[], start = 0): Item[] {
  const out: Item[] = [];
  for (const r of records.slice(start)) {
    if (r.kind === "reject" || r.kind === "keep_effective") continue;
    // A confirmation executes the awaiting write as proposed: for the conflict criterion its
    // items are written the way that write was (a default end or not). Write-backs of reverts
    // have no raw interval: no explicit ends, no default end.
    const written = r.kind === "write" || r.kind === "revoke";
    const proposal =
      r.kind === "confirm"
        ? records.find((y) => y.event === r.target && (y.kind === "write" || y.kind === "revoke"))
        : written
          ? r
          : undefined;
    const raw =
      proposal?.kind === "write" || proposal?.kind === "revoke" ? proposal.valid : undefined;
    const ends =
      (r.kind === "write" || r.kind === "revoke") && r.validGone !== true
        ? givenEnds(raw, r.now)
        : [];
    // An interval block not there to read (`validGone`): its writing is unknown, judged as an
    // explicit interval (09-references «Conflict criteria»): no default end.
    const gone =
      (proposal?.kind === "write" || proposal?.kind === "revoke") && proposal.validGone === true;
    const nextChange =
      proposal !== undefined &&
      !gone &&
      (raw === undefined || (raw !== "corrected_span" && raw.to.mode === "next_change"));
    for (const x of r.items) {
      out.push({
        event: r.event,
        target: x.target,
        k: x.k,
        op: r.op,
        index: r.index,
        status: x.status,
        valid: x.valid,
        content: x.content,
        ...(x.carried !== undefined ? { carried: x.carried } : {}),
        deps: x.deps,
        ...(x.onExistence ? { onExistence: true as const } : {}),
        ...(r.kind === "write" && r.byKey === true ? { sync: true as const } : {}),
        ...(x.schemaConst !== undefined ? { schemaConst: x.schemaConst } : {}),
        ...(x.constSource !== undefined ? { constSource: x.constSource } : {}),
        explicitEnds: ends.filter((p) => bounds(x.valid, p)),
        defaultEnd: nextChange && x.target !== "existence",
      });
    }
  }
  return out;
}

/** "Registered as reverted by operation `op` on `valid`" (03-deletion «The authoritative definition of reverting» step 5). */
export interface Registration {
  readonly op: OpNumber;
  readonly index: number;
  readonly valid: IntervalSet;
}

/** Step 3, "x supersedes r". */
export function supersedes(x: Item, r: Item): boolean {
  const xIsFieldValue = x.target !== "existence" && x.content.kind === "value";
  if (r.content.kind === "revoke") return x.content.kind === "restore" || xIsFieldValue;
  if (r.content.kind === "restore") return x.content.kind === "revoke";
  return (x.target === r.target && x.content.kind !== "uncovered") || x.content.kind === "revoke";
}

const etKey = (event: Seq, target: Target) => `${event}/${target}`;

/**
 * The registrations a revert in effect makes, from what its record holds (09 §5.7 `revert`, the
 * `apply` row): each item in effect of an entry is registered on its interval ∩ the union of the
 * revert's write-back intervals on its target; an item of an entry marked `later` only within
 * D(x), the items in effect of the undone operation's entries it supersedes.
 */
export function registrationsOf(
  items: readonly Item[],
  revert: {
    op: OpNumber;
    index: number;
    entries: readonly { event: Seq; target: Target; later?: true }[];
  },
  writeBacks: readonly Item[],
): { item: Item; reg: Registration }[] {
  const entries = new Map(revert.entries.map((e) => [etKey(e.event, e.target), e]));
  const before = (x: Item) => x.op < revert.op || (x.op === revert.op && x.index < revert.index);
  const inEffect = items.filter(
    (x) => entries.has(etKey(x.event, x.target)) && before(x) && effective(x.status),
  );
  const isLater = (x: Item) => entries.get(etKey(x.event, x.target))?.later === true;
  const out: { item: Item; reg: Registration }[] = [];
  for (const x of inEffect) {
    const t = canonical(writeBacks.filter((w) => w.target === x.target).flatMap((w) => w.valid));
    const domain = isLater(x)
      ? canonical(inEffect.filter((y) => !isLater(y) && supersedes(x, y)).flatMap((y) => y.valid))
      : [WHOLE];
    const valid = meet(meet(x.valid, t), domain);
    if (valid.length > 0) out.push({ item: x, reg: { op: revert.op, index: revert.index, valid } });
  }
  return out;
}

/** Orders items by when they were written: operation, place in the request, event. */
export function later(a: Item, b: Item): boolean {
  if (a.op !== b.op) return a.op > b.op;
  if (a.index !== b.index) return a.index > b.index;
  return a.event > b.event;
}

/**
 * How many items the states have gone through to find what gives a piece its value, and pieces to
 * find where a field changes, for the test that holds the cost of a replay (state-lookups.test.ts);
 * read by nothing else.
 */
export const work = { items: 0 };

/** The last item in effect (`RowState.best`) on each piece `points` cut the timeline into. */
interface LastOn {
  readonly points: readonly BizPoint[];
  /** One more than `points`. */
  readonly on: readonly (Item | undefined)[];
}

/**
 * What is worked out of a field as of a limit: by field, then by the limit (`RowState.limitKey`),
 * the ones asked for last at the end.
 */
type Kept<V> = Map<string, Map<string | number, V>>;

/** How many limits of a field a state hands on to the one made from it. */
const HANDED_ON = 12;

function find<V>(kept: Kept<V>, f: string, key: string | number): V | undefined {
  const of = kept.get(f);
  const v = of?.get(key);
  if (of !== undefined && v !== undefined) {
    of.delete(key);
    of.set(key, v);
  }
  return v;
}

function keep<V>(kept: Kept<V>, f: string, key: string | number, v: V): V {
  const of = kept.get(f);
  if (of === undefined) kept.set(f, new Map([[key, v]]));
  else of.set(key, v);
  return v;
}

/** Of a field, the one as of the most items, fewer than `n`. */
function before<V>(kept: Kept<V>, f: string, n: number): { n: number; v: V } | undefined {
  let out: { n: number; v: V } | undefined;
  for (const [m, v] of kept.get(f) ?? []) {
    if (typeof m === "number" && m < n && (out === undefined || m > out.n)) out = { n: m, v };
  }
  return out;
}

/** The sorted `points` with the ends of `v` among them. */
function withEnds(points: readonly BizPoint[], v: IntervalSet): readonly BizPoint[] {
  let out = points;
  for (const p of v.flatMap((x) => [x.from, x.to])) {
    if (p === null) continue;
    const n = upTo(out, p);
    if (out[n - 1] !== p) out = [...out.slice(0, n), p, ...out.slice(n)];
  }
  return out;
}

/** How many of the sorted `points` are at or before `p`. */
function upTo(points: readonly BizPoint[], p: BizPoint): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((points[mid] as BizPoint) <= p) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class RowState {
  readonly table: TableShape;
  readonly records: readonly OpRecord[];
  readonly items: readonly Item[];
  readonly isState: boolean;
  /** Each field's conflict unit. */
  readonly unitOf: ReadonlyMap<FieldId, readonly FieldId[]>;

  /**
   * The write marked as the first creation when the row was read (`row_origins`), and before it, on
   * a row marked twice, the one whose mark counts; a state made from this one has the same. Set by
   * who reads the row; not there in a replay.
   */
  marked: readonly Seq[] = [];

  /** Items not in the records: a tentative judgement being tried. */
  private readonly extra: readonly Item[];

  /** Registrations of reverts in effect, by item (refKey). */
  readonly regs: ReadonlyMap<string, readonly Registration[]>;
  /** Registrations of a tentative judgement being tried. */
  private readonly extraRegs: readonly { item: Item; reg: Registration }[];

  // A state never changes once made (a replay makes a new one for each operation), so what is
  // worked out from it is kept with it.
  /** What `best` finds, worked out for the whole timeline at once. */
  private readonly lastOns: Kept<LastOn> = new Map();
  /** `changePoints`, and `impactPoints` of a field that does not define "has a value". */
  private readonly changes: Kept<readonly BizPoint[]> = new Map();
  private readonly impacts: Kept<readonly BizPoint[]> = new Map();
  /**
   * Whether what holds as of the first n items differs from what held as of fewer only where the
   * items between lie. State tables, the items in the order written, with no registration of a
   * revert (it takes away an item written earlier, wherever that lies). A schema switch's constant
   * is seen by every limit, so what holds as of the first n items has it, wherever it is among
   * them; it is no difference between two limits. Which limits see the first so many: `limitKey`.
   */
  private readonly follows: boolean;
  private ownPoints: readonly BizPoint[] | undefined;
  private gone: readonly FieldId[] | undefined;
  /** The fields a schema switch's constant was filled in, whatever lies over it. */
  private filled: readonly FieldId[] | undefined;

  constructor(
    table: TableShape,
    records: readonly OpRecord[],
    extra: readonly Item[] = [],
    extraRegs: readonly { item: Item; reg: Registration }[] = [],
    /** A state of the same table whose records are the first of these, and with none tried. */
    from?: RowState,
  ) {
    this.table = table;
    this.records = records;
    this.marked = from?.marked ?? [];
    this.extra = extra;
    this.extraRegs = extraRegs;
    const base = from?.follows === true && from.extra.length === 0 ? from : undefined;
    this.items = [...(base?.items ?? []), ...itemsOf(records, base?.records.length ?? 0), ...extra];
    const regs = new Map<string, Registration[]>();
    const add = (x: { item: Item; reg: Registration }) =>
      regs.set(refKey(x.item), [...(regs.get(refKey(x.item)) ?? []), x.reg]);
    // `base` follows: its records register nothing.
    for (const r of records.slice(base?.records.length ?? 0)) {
      const revert =
        (r.kind === "undo" || r.kind === "take_previous") && r.status === "applied"
          ? r.revert
          : r.kind === "confirm"
            ? r.revert
            : undefined;
      if (revert === undefined) continue;
      const writeBacks = this.items.filter((x) => x.op === r.op && x.event === r.event);
      for (const x of registrationsOf(
        this.items,
        { op: r.op, index: r.index, entries: revert.entries },
        writeBacks,
      )) {
        add(x);
      }
    }
    for (const x of extraRegs) add(x);
    this.regs = regs;
    this.isState = table.kind === "state";
    const units = new Map<FieldId, readonly FieldId[]>();
    for (const g of table.groups) for (const f of g) units.set(f, [...g].sort());
    for (const f of table.fields) if (!units.has(f)) units.set(f, [f]);
    this.unitOf = units;
    this.follows =
      this.isState &&
      regs.size === 0 &&
      this.items.every((x, i) => {
        // Those of `base` are.
        if (base !== undefined && i < base.items.length) return true;
        const prev = this.items[i - 1];
        return prev === undefined || prev.op < x.op || (prev.op === x.op && prev.index <= x.index);
      });
    if (base === undefined || !this.follows) return;
    const added = this.items.slice(base.items.length);
    // What `base` worked out as of so many of its items holds here: they are the first of these.
    // What it did as of a limit by itself may not: the request may have one more op here. Nothing
    // does once a constant is added, which every limit sees.
    const hand = <V>(kept: Kept<V>, to: Kept<V>) => {
      for (const [f, of] of kept) {
        const counted = [...of].filter(([key]) => typeof key === "number");
        to.set(f, new Map(counted.slice(-HANDED_ON)));
      }
    };
    if (added.every((x) => x.schemaConst === undefined)) {
      hand(base.lastOns, this.lastOns);
      hand(base.changes, this.changes);
      hand(base.impacts, this.impacts);
    }
    if (base.ownPoints !== undefined) {
      this.ownPoints = withEnds(
        base.ownPoints,
        added.flatMap((x) => x.valid),
      );
    }
  }

  /**
   * The first creation, for whether an `undo` may take it back: the write marked, which a schema
   * change leaves as it was (03-deletion «First-creation mark (recomputed)»); of two, the first of
   * which anything is in effect, as a deletion may have taken the other. Without a mark, or where
   * nothing of a write marked is in effect (a deletion by a release before 0.7.2 could leave the
   * mark on a write it took), the earliest write that is one by the definition of now.
   */
  creation(): Seq | undefined {
    return (
      this.marked.find((event) => inEffectOf(this, event).length > 0) ??
      this.records.find((r) => r.kind === "write" && givesFirstCreation(this, r.event))?.event
    );
  }

  /** The state with one more record, going on from what this one worked out. */
  append(record: OpRecord): RowState {
    return new RowState(this.table, [...this.records, record], [], [], this);
  }

  /**
   * What stands for a limit in `Kept`: how many items it sees, where the state `follows` and they
   * are the first ones. Otherwise the limit itself: a later op of a request, on a version with
   * other operations since, sees the items up to that version and those of the request's earlier
   * ops, and none of those between (`Limit`).
   */
  private limitKey(at: Limit): string | number {
    const { upTo: version, request } = at;
    if (this.follows) {
      const n = this.count((x) => x.op <= version);
      if (request === undefined || request.op <= version) return n;
      const start = this.count((x) => x.op < request.op);
      const end = this.count(
        (x) => x.op < request.op || (x.op === request.op && x.index < request.below),
      );
      if (end === start) return n;
      if (start === n) return end;
    }
    return `${version} ${request?.op ?? ""} ${request?.below ?? ""}`;
  }

  /** How many items `first` holds of, where it holds of the first ones and of none after them. */
  private count(first: (x: Item) => boolean): number {
    let lo = 0;
    let hi = this.items.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (first(this.items[mid] as Item)) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** The same state with `extra` items written (a tentative judgement), and their registrations. */
  with(extra: readonly Item[], regs: readonly { item: Item; reg: Registration }[] = []): RowState {
    return new RowState(
      this.table,
      this.records,
      [...this.extra, ...extra],
      [...this.extraRegs, ...regs],
      this,
    );
  }

  sees(x: Item, at: Limit): boolean {
    if (x.op <= at.upTo) return true;
    // A schema switch's constant is no change: a fill does not change `ver` (01-objects «Encoding»;
    // 09-references-conflict-sync «②»; 07-schema-evolution «How deterministic conversions are replayed»). Read in the
    // current shape, the row at any version seen, a merge base before the switch included, has it.
    if (x.schemaConst !== undefined) return true;
    return at.request !== undefined && x.op === at.request.op && x.index < at.request.below;
  }

  /**
   * The schema constant the value of `x` is: a switch's own, or one an undo or a decision wrote back
   * (09-event-format §5.7), also where it says so only through what it carries, as releases before
   * 0.7.2 wrote it back a second time. Undefined: somebody said it.
   */
  constantOf(x: Item): Item["schemaConst"] {
    let y: Item | undefined = x;
    while (y !== undefined) {
      const own = y.schemaConst ?? y.constSource;
      if (own !== undefined) return own;
      const [c, ...more]: readonly ItemRef[] = y.carried ?? [];
      if (c === undefined || more.length > 0) return undefined;
      const of = refKey(c);
      const op: number = y.event;
      y = this.items.find((z) => z.event < op && refKey(refOf(z)) === of);
    }
    return undefined;
  }

  unitKey(u: Unit): string {
    return u === "existence" ? "existence" : [...u.fields].sort().join(",");
  }

  /** The pieces of the timeline on which every item, and `extra`, is constant. */
  pieces(extra: readonly IntervalSet[] = []): Interval[] {
    if (!this.isState) return [WHOLE];
    if (extra.length === 0) return cut(this.points());
    return cut(withEnds(this.points(), extra.flat()));
  }

  /** The ends of every item's interval, sorted. */
  private points(): readonly BizPoint[] {
    this.ownPoints ??= cutPoints(this.items.map((x) => x.valid));
    return this.ownPoints;
  }

  /** State tables: the pieces before and after `p`, with the timeline cut there. */
  private around(p: BizPoint): readonly [Interval, Interval] {
    const points = this.points();
    const n = upTo(points, p);
    const at = points[n - 1] === p ? n - 1 : n;
    return [
      { from: points[at - 1] ?? null, to: p },
      { from: p, to: points[n] ?? null },
    ];
  }

  /** The pieces lying inside `a`. */
  piecesIn(a: IntervalSet): Interval[] {
    if (!this.isState) return this.pieces([a]).filter((s) => within(s, a));
    const points = withEnds(this.points(), a);
    const out: Interval[] = [];
    for (const v of canonical(a)) {
      const first = v.from === null ? 0 : upTo(points, v.from);
      const last = v.to === null ? points.length : upTo(points, v.to) - 1;
      for (let i = first; i <= last; i++) {
        out.push({ from: points[i - 1] ?? null, to: points[i] ?? null });
      }
    }
    return out;
  }

  /**
   * The no_value write-back that leaves field `f` without a value on a piece, when it is the last
   * item in effect there (09 §5.7 `no_value`): the stretch's giver, though it gives no value.
   */
  noValueBy(f: FieldId, seg: Interval, at: Limit): Item | undefined {
    const best = this.best(f, seg, at);
    return best?.content.kind === "no_value" ? best : undefined;
  }

  /** The last item in effect on a piece among the field's value items and the revokes. */
  private best(f: FieldId, seg: Interval, at: Limit): Item | undefined {
    if (!this.isState) return this.scan(f, seg, at);
    const { points, on } = this.lastOn(f, at);
    const i = seg.from === null ? 0 : upTo(points, seg.from);
    const end = points[i];
    const inOne =
      (seg.from === null || seg.to === null || seg.from < seg.to) &&
      (end === undefined || (seg.to !== null && seg.to <= end));
    // Over more than one of the pieces: an item has to cover it all.
    return inOne ? on[i] : this.scan(f, seg, at);
  }

  /**
   * State tables: `best` on every piece at once. The items are taken from the last written back, each
   * giving the pieces it covers, and is not registered on, that none after it gave; so a field is
   * gone through once for each limit, and not once for each piece.
   */
  private lastOn(f: FieldId, at: Limit): LastOn {
    const key = this.limitKey(at);
    const known = find(this.lastOns, f, key);
    if (known !== undefined) return known;
    const earlier = typeof key === "number" ? before(this.lastOns, f, key) : undefined;
    if (earlier !== undefined) {
      const since = this.items.slice(earlier.n, key as number);
      return keep(this.lastOns, f, key, this.laidOver(f, earlier.v, since));
    }
    const found: { x: Item; regs: readonly Registration[] }[] = [];
    for (const x of this.items) {
      work.items++;
      if (this.gives(x, f) && this.sees(x, at)) found.push({ x, regs: this.registrations(x, at) });
    }
    const points = cutPoints(
      found.flatMap(({ x, regs }) => [x.valid, ...regs.map((r) => r.valid)]),
    );
    const on = new Array<Item | undefined>(points.length + 1).fill(undefined);
    // The next piece from each on that nothing gave yet, followed and shortened as it is read.
    const next = Array.from({ length: points.length + 2 }, (_, i) => i);
    const free = (i: number): number => {
      let k = i;
      while (next[k] !== k) {
        next[k] = next[next[k] as number] as number;
        k = next[k] as number;
      }
      return k;
    };
    // Of two written at one place, the one listed first, as `scan` finds it (the sort is stable).
    const latest = [...found].sort((a, b) => (later(a.x, b.x) ? -1 : later(b.x, a.x) ? 1 : 0));
    for (const { x, regs } of latest) {
      for (const v of x.valid) {
        const from = v.from === null ? 0 : upTo(points, v.from);
        const to = v.to === null ? points.length + 1 : upTo(points, v.to);
        for (let i = free(from); i < to; i = free(i + 1)) {
          work.items++;
          const piece = { from: points[i - 1] ?? null, to: points[i] ?? null };
          if (regs.some((r) => within(piece, r.valid))) continue;
          on[i] = x;
          next[i] = i + 1;
        }
      }
    }
    return keep(this.lastOns, f, key, { points, on });
  }

  /**
   * `lastOn` with the items written `since`: each that counts gives every piece it covers, but
   * those a schema switch's constant written after it gives. A constant is in `was` already.
   */
  private laidOver(f: FieldId, was: LastOn, since: readonly Item[]): LastOn {
    let { points, on } = was;
    const constant = this.items.findLast((x) => x.schemaConst !== undefined && x.target === f);
    for (const x of since) {
      work.items++;
      if (!this.gives(x, f) || x.schemaConst !== undefined) continue;
      if (constant !== undefined && later(constant, x)) {
        const cutHere = withEnds(points, x.valid);
        const had = { points, on };
        on = Array.from({ length: cutHere.length + 1 }, (_, i) => {
          work.items++;
          const from = cutHere[i - 1] ?? null;
          const by = had.on[from === null ? 0 : upTo(had.points, from)];
          const over = by === undefined || later(x, by);
          return over && within({ from, to: cutHere[i] ?? null }, x.valid) ? x : by;
        });
        points = cutHere;
        continue;
      }
      for (const v of x.valid) {
        // The points and pieces before its start and after its end stay, cut there.
        const head = v.from === null ? 0 : upTo(points, v.from);
        const tail = v.to === null ? points.length : upTo(points, v.to);
        const starts = v.from !== null && points[head - 1] === v.from;
        points = [
          ...points.slice(0, starts ? head - 1 : head),
          ...(v.from === null ? [] : [v.from]),
          ...(v.to === null ? [] : [v.to]),
          ...points.slice(tail),
        ];
        on = [
          ...(v.from === null ? [] : on.slice(0, starts ? head : head + 1)),
          x,
          ...(v.to === null ? [] : on.slice(tail)),
        ];
      }
    }
    return { points, on };
  }

  /** Whether an item, where nothing after it counts, is what `best` finds. */
  private gives(x: Item, f: FieldId): boolean {
    return (
      x.status === "applied" &&
      ((x.target === f && (x.content.kind === "value" || x.content.kind === "no_value")) ||
        x.content.kind === "revoke")
    );
  }

  /** `best`, item by item: what `lastOn` is worked out to be the same as. */
  private scan(f: FieldId, seg: Interval, at: Limit): Item | undefined {
    // Write-backs that only register (`uncovered`) give nothing and cover nothing; restores only
    // cancel revokes, which the same revert registers (03-deletion «The authoritative definition of reverting» step 6).
    let best: Item | undefined;
    for (const x of this.items) {
      work.items++;
      if (x.status !== "applied" || !this.sees(x, at) || !within(seg, x.valid)) continue;
      const counts =
        (x.target === f && (x.content.kind === "value" || x.content.kind === "no_value")) ||
        x.content.kind === "revoke";
      if (!counts || this.registeredOn(x, seg, at)) continue;
      if (x.content.kind === "revoke" && this.restoredSince(x, seg, at)) continue;
      if (best === undefined || later(x, best)) best = x;
    }
    return best;
  }

  /**
   * A field on a piece: the last item in effect covering it among the field's value items and the
   * revokes (03-deletion «Replay rules», the value of a field).
   */
  fieldState(f: FieldId, seg: Interval, at: Limit): FieldState {
    const best = this.best(f, seg, at);
    if (best === undefined) return { kind: "none" };
    if (best.content.kind === "revoke") return { kind: "hole", by: best };
    if (best.content.kind === "value")
      return { kind: "value", value: best.content.value, by: best };
    return { kind: "none" };
  }

  /** A field's value on a piece with the revokes set aside: the last of its own items, if a value. */
  private givenAside(f: FieldId, seg: Interval, at: Limit): Item | undefined {
    let best: Item | undefined;
    for (const x of this.items)
      if (
        x.target === f &&
        x.status === "applied" &&
        (x.content.kind === "value" || x.content.kind === "no_value") &&
        this.sees(x, at) &&
        within(seg, x.valid) &&
        !this.registeredOn(x, seg, at) &&
        (best === undefined || later(x, best))
      )
        best = x;
    return best?.content.kind === "value" ? best : undefined;
  }

  /**
   * The required fields (those that decide "has a value") with a value, on a state table on any day,
   * the revokes set aside (04-write-and-read «What write n is», a required field left empty).
   */
  requiredGiven(at: Limit): ReadonlySet<FieldId> {
    const pieces = this.isState ? this.pieces() : [WHOLE];
    return new Set(
      this.table.valued.filter((f) => pieces.some((p) => this.givenAside(f, p, at) !== undefined)),
    );
  }

  /** State tables: `hasValue` with the revokes set aside. */
  hasValueAside(seg: Interval, at: Limit): boolean {
    const given = (f: FieldId) => this.givenAside(f, seg, at);
    if (this.table.fields.some((f) => given(f)?.schemaConst !== undefined)) return true;
    const req = this.table.valued;
    return req.length > 0
      ? req.every((f) => given(f) !== undefined)
      : this.decidingFields().some((f) => given(f) !== undefined);
  }

  /** State tables: whether the piece has no value, with a revoke over it. */
  revokedOn(seg: Interval, at: Limit): boolean {
    if (this.hasValue(seg, at)) return false;
    return this.decidingFields().some((f) => this.fieldState(f, seg, at).kind === "hole");
  }

  /** Registrations of an item visible at `at`. */
  registrations(x: Item, at: Limit): Registration[] {
    return (this.regs.get(refKey(x)) ?? []).filter(
      (r) =>
        r.op <= at.upTo ||
        (at.request !== undefined && r.op === at.request.op && r.index < at.request.below),
    );
  }

  /** Whether the item is registered as reverted on the whole piece, as of `at`. */
  registeredOn(x: Item, seg: Interval, at: Limit): boolean {
    return this.registrations(x, at).some((r) => within(seg, r.valid));
  }

  /** Whether a registration of the item reaches point `p`, its ends included. */
  registeredAtEnd(x: Item, p: BizPoint, at: Limit): boolean {
    return this.registrations(x, at).some((r) =>
      r.valid.some((v) => (v.from === null || v.from <= p) && (v.to === null || p <= v.to)),
    );
  }

  /** Where the item is registered as reverted, as of `at`. */
  registeredSet(x: Item, at: Limit): IntervalSet {
    return canonical(this.registrations(x, at).flatMap((r) => r.valid));
  }

  /** State tables: a point has a value when every required field has one (05-time «Intervals without a value»). */
  hasValue(seg: Interval, at: Limit): boolean {
    const req = this.table.valued;
    // A schema switch's constant gives its stretch a value whether or not the entity had one
    // there (09 §5.5; apply/settle.ts, a state table's constant).
    if (this.constantFields([seg], at).length > 0) return true;
    if (req.length > 0) return req.every((f) => this.fieldState(f, seg, at).kind === "value");
    // With no field required, any field with a value, a field a schema switch dropped included:
    // a switch does not recompute existence (09 §5.5; apply/settle.ts `SettleTable.gone`).
    return [...this.table.fields, ...this.goneFields()].some(
      (f) => this.fieldState(f, seg, at).kind === "value",
    );
  }

  /**
   * State tables: the fields whose state on a stretch decides whether it has a value (`hasValue`):
   * the required ones without a constant, or with none, every field, one a schema switch dropped
   * included. What cuts or leaves a gap is found on these.
   */
  decidingFields(): readonly FieldId[] {
    return this.table.valued.length > 0
      ? this.table.valued
      : [...this.table.fields, ...this.goneFields()];
  }

  /**
   * The fields whose value on one of the stretches is a schema switch's constant. Such a constant
   * gives the stretch a value (`hasValue`) as far as nothing lies over it on its field, so what does
   * lie there gives a boundary between a value and none as well.
   */
  constantFields(segs: readonly Interval[], at: Limit): readonly FieldId[] {
    this.filled ??= this.table.fields.filter((f) =>
      this.items.some((x) => x.schemaConst !== undefined && x.target === f),
    );
    return this.filled.filter((f) =>
      segs.some((seg) => {
        const s = this.fieldState(f, seg, at);
        return s.kind === "value" && s.by.schemaConst !== undefined;
      }),
    );
  }

  /**
   * The fields that a boundary between a value and none (`hasValueBoundary`) can come from, `sides`
   * the stretches on its two sides: those that decide "has a value", and those a constant shows on.
   * The one answer for whoever names what gives such a day.
   */
  boundaryFields(sides: readonly Interval[], at: Limit): readonly FieldId[] {
    return [...new Set([...this.decidingFields(), ...this.constantFields(sides, at)])];
  }

  /** Fields the row has items on that the table no longer has (a schema switch dropped them). */
  goneFields(): readonly FieldId[] {
    if (this.gone !== undefined) return this.gone;
    const own = new Set<string>(this.table.fields);
    this.gone = [
      ...new Set(
        this.items.flatMap((x) =>
          x.target === "existence" || own.has(x.target) ? [] : [x.target as FieldId],
        ),
      ),
    ];
    return this.gone;
  }

  /**
   * A field's value as the judgements compare it, which is also its result as a reader sees it
   * (the impact compares these, judge/result.ts). State tables: the value, or "no value" wherever
   * the entity has none, whether a revoke or a gap leaves it so (05-time «Revoking on state tables»: a
   * revoke is a write of "no value here", with no revoked state of its own; reads give the two the
   * same), so a revoke on a state table is never a result of its own. Event and timeless tables:
   * the value, or "hole" where the row is revoked, a state of the row.
   */
  token(f: FieldId, seg: Interval, at: Limit): string {
    if (this.isState && !this.hasValue(seg, at)) return NO_VALUE;
    const s = this.fieldState(f, seg, at);
    // Where the entity has a value, a field the filling writes did not give is empty, not a hole
    // (05-time «Intervals without a value»: "An optional field that is not carried is empty").
    if (this.isState && s.kind === "hole") return "none";
    return s.kind === "value" ? tokenOf(s.by, s.value) : s.kind;
  }

  /** Value change points of a field, value ↔ no value included (05-time «State of a state table»). */
  changePoints(f: FieldId, at: Limit): readonly BizPoint[] {
    return this.changing(this.changes, f, at, (a, b) => a !== b);
  }

  /**
   * The change points high impact ① protects (05-time «High-impact writes»): a value ↔ no value boundary
   * counts only on the fields that define "has a value" (the required ones; every field when none
   * is required); other fields are compared only between points where the entity has a value.
   */
  impactPoints(f: FieldId, at: Limit): readonly BizPoint[] {
    if (this.defines(f)) return this.changePoints(f, at);
    return this.changing(
      this.impacts,
      f,
      at,
      (a, b) => a !== b && a !== NO_VALUE && b !== NO_VALUE,
    );
  }

  /**
   * The points where the field's tokens on the two sides `differ`. Where the state `follows`, from
   * those as of fewer items, looked at again only where the items since lie, their ends included.
   */
  private changing(
    kept: Kept<readonly BizPoint[]>,
    f: FieldId,
    at: Limit,
    differ: (a: string, b: string) => boolean,
  ): readonly BizPoint[] {
    if (!this.isState) return [];
    const key = this.limitKey(at);
    const known = find(kept, f, key);
    if (known !== undefined) return known;
    const points = this.points();
    /** Those among the points from the `from`th on, before the `to`th. */
    const among = (from: number, to: number): BizPoint[] => {
      const out: BizPoint[] = [];
      let a: string | undefined;
      for (let i = from; i < to; i++) {
        work.items++;
        const p = points[i] as BizPoint;
        a ??= this.token(f, { from: points[i - 1] ?? null, to: p }, at);
        const b = this.token(f, { from: p, to: points[i + 1] ?? null }, at);
        if (differ(a, b)) out.push(p);
        a = b;
      }
      return out;
    };
    const earlier = typeof key === "number" ? before(kept, f, key) : undefined;
    if (earlier === undefined) return keep(kept, f, key, among(0, points.length));
    let out = earlier.v;
    const since = this.items.slice(earlier.n, key as number);
    for (const v of canonical(since.flatMap((x) => x.valid))) {
      /** How many of `ps` are before the start, and at or before the end. */
      const span = (ps: readonly BizPoint[]): [number, number] => {
        const n = v.from === null ? 0 : upTo(ps, v.from);
        return [
          v.from !== null && ps[n - 1] === v.from ? n - 1 : n,
          v.to === null ? ps.length : upTo(ps, v.to),
        ];
      };
      const [head, tail] = span(out);
      out = [...out.slice(0, head), ...among(...span(points)), ...out.slice(tail)];
    }
    return keep(kept, f, key, out);
  }

  /**
   * Corroboration endpoints of a field that still count: not covered over by a later item in
   * effect on the field or a revoke (05-time «Writing with the same value»).
   */
  corroborationEnds(f: FieldId, at: Limit): BizPoint[] {
    const out: BizPoint[] = [];
    for (const c of this.items) {
      if (c.status !== "corroborated" || c.target !== f || !this.sees(c, at)) continue;
      for (const p of c.explicitEnds) {
        // Reverted by an undo or take_previous: the endpoint no longer counts. An end endpoint
        // belongs to the stretch just before it, so the registration is read as closed here.
        if (this.registeredAtEnd(c, p, at)) continue;
        const coveredOver = this.items.some(
          (x) =>
            x.status === "applied" &&
            this.sees(x, at) &&
            later(x, c) &&
            ((x.target === f && x.content.kind !== "uncovered") || x.content.kind === "revoke") &&
            holds(x.valid, p) &&
            !holds(this.registeredSet(x, at), p),
        );
        if (!coveredOver) out.push(p);
      }
    }
    return out;
  }

  /** Blocking points of a field, or of any field (05-time «State of a state table»). */
  blockingPoints(f: FieldId | "any", at: Limit): BizPoint[] {
    const fs = f === "any" ? this.table.fields : [f];
    const ps = new Set<BizPoint>();
    for (const g of fs) {
      for (const p of this.changePoints(g, at)) ps.add(p);
      for (const p of this.corroborationEnds(g, at)) ps.add(p);
    }
    return [...ps].sort();
  }

  /**
   * The contributions giving a blocking point (05-time «Contributions that give a stop point»): every item in effect up
   * to `at` on the field (any field for "any") or on existence whose interval has the point as an
   * end, both sides, covered or not.
   */
  givers(p: BizPoint, f: FieldId | "any", at: Limit): ItemRef[] {
    // At a value ↔ no value boundary the items of the fields defining "has a value" give it too, and a
    // schema switch's constants, which give their stretch a value (`hasValue`), and what lies over
    // one and ends it there (`boundaryFields`).
    const boundary = this.isState && this.hasValueBoundary(p, at);
    const deciding = new Set<Target>(
      !boundary
        ? []
        : constantsNamed
          ? this.decidingFields()
          : this.boundaryFields(this.around(p), at),
    );
    return this.items
      .filter(
        (x) =>
          effective(x.status) &&
          this.sees(x, at) &&
          (f === "any" ||
            x.target === f ||
            x.target === "existence" ||
            (boundary &&
              (deciding.has(x.target) || (x.schemaConst !== undefined && !constantsNamed)))) &&
          bounds(x.valid, p),
      )
      .map(refOf);
  }

  /** Whether `f` is one of the fields that define "has a value" (every field when none is). */
  defines(f: FieldId | "existence"): boolean {
    if (f === "existence") return false;
    return this.table.valued.length === 0 || this.table.valued.includes(f);
  }

  /** Whether the entity has a value on one side of `p` and none on the other. */
  hasValueBoundary(p: BizPoint, at: Limit): boolean {
    if (!this.isState) return false;
    const [before, after] = this.around(p);
    return this.hasValue(before, at) !== this.hasValue(after, at);
  }

  /**
   * Whether the entity still changes at `p` on the fields that define "has a value" (05-time
   * «High-impact writes»): some one of them differs across it, "no value" a value of its own. A value ↔ no
   * value boundary is a change of all of them together: it is gone only when none differs.
   */
  definingChangeAt(p: BizPoint, at: Limit): boolean {
    if (!this.isState) return false;
    const [before, after] = this.around(p);
    return this.table.fields
      .filter((f) => this.defines(f))
      .some((f) => this.token(f, before, at) !== this.token(f, after, at));
  }

  /**
   * Of `before`, the change points of `f` this state had as of `at` (`impactPoints`), those that
   * are no longer change points in `after` as of `afterAt` (high impact ①, 05-time «High-impact writes»):
   * a value ↔ no value boundary of a field defining "has a value" is gone only when no such field
   * differs across it any more; any other change point is the field's own.
   */
  erasedOf(
    f: FieldId,
    before: readonly BizPoint[],
    at: Limit,
    after: RowState,
    afterAt: Limit,
  ): BizPoint[] {
    const now = new Set(after.impactPoints(f, afterAt));
    // Where `f` still changes, nothing is gone: defining "has a value", it is such a field itself.
    return before.filter(
      (p) =>
        !now.has(p) &&
        !(this.defines(f) && this.hasValueBoundary(p, at) && after.definingChangeAt(p, afterAt)),
    );
  }

  /** Event and timeless tables: the row has a revoke in effect. */
  revoked(at: Limit): boolean {
    return this.revokedBy(at).length > 0;
  }

  /** Event and timeless tables: the operations whose revokes are in effect. */
  revokedBy(at: Limit): OpNumber[] {
    const live = (x: Item) =>
      x.status === "applied" &&
      x.content.kind === "revoke" &&
      this.sees(x, at) &&
      !this.registeredOn(x, WHOLE, at) &&
      !this.restoredSince(x, WHOLE, at);
    // A revoke a take_candidate wrote later supersedes an earlier one (as in an undo's range):
    // the revoke to undo first is the later one, so the earlier one is not listed.
    const takenLater = (x: Item) =>
      this.items.some(
        (y) =>
          y.op > x.op &&
          live(y) &&
          this.records.some((o) => o.kind === "take_candidate" && o.event === y.event),
      );
    // A revoke a revert wrote back (an undo, a take_previous, a confirmed undo) is "back to before
    // that operation": undoing it redoes what it took back, not the way to bring the row back. It
    // is listed only when no other revoke is in effect.
    const writtenBack = (x: Item) =>
      this.records.some(
        (o) =>
          o.event === x.event &&
          (o.kind === "undo" ||
            o.kind === "take_previous" ||
            (o.kind === "confirm" && o.revert !== undefined)),
      );
    const all = this.items.filter((x) => live(x) && !takenLater(x));
    const own = all.filter((x) => !writtenBack(x));
    return (own.length > 0 ? own : all).map((x) => x.op);
  }

  /**
   * Event and timeless tables: a restore in effect, not registered as reverted, after revoke `r`
   * covers the piece, so `r` no longer counts (03-deletion «Replay rules», the value of a field). Any
   * restore does: a take_candidate's, which registers no revoke, or a revert's over a revoke the
   * revert did not register. State tables: never (a take there writes no restore).
   */
  restoredSince(r: Item, seg: Interval, at: Limit): boolean {
    if (this.isState) return false;
    return this.items.some(
      (y) =>
        y.content.kind === "restore" &&
        y.status === "applied" &&
        later(y, r) &&
        this.sees(y, at) &&
        within(seg, y.valid) &&
        !this.registeredOn(y, seg, at),
    );
  }

  /** Operations after `seen` and before `n` (other requests) with an item in effect. */
  opsBetween(seen: OpNumber, n: OpNumber): OpNumber[] {
    const ops = new Set<OpNumber>();
    // A schema switch's constants are no change after a version seen (`SwitchRecord`).
    for (const x of this.items)
      if (x.op > seen && x.op < n && x.status === "applied" && x.schemaConst === undefined)
        ops.add(x.op);
    return [...ops].sort((a, b) => a - b);
  }

  /**
   * Where operation `m` changed field `f` (state tables), or whether it did (others: WHOLE). State
   * tables: looked at only where `m` has an item, nothing else of it being seen (what a revert
   * registers lies within its write-backs, `registrationsOf`); and there on the pieces the fields'
   * last items as of the two limits lie on, a token being the same all over one. Not on every piece
   * of the timeline, which has as many as there are writes: a judgement asks this of every
   * operation it did not see.
   */
  changedBy(m: OpNumber, f: FieldId): IntervalSet {
    const before: Limit = { upTo: m - 1 };
    const after: Limit = { upTo: m };
    const differs = (s: Interval) => this.token(f, s, before) !== this.token(f, s, after);
    if (!this.isState) return canonical(this.pieces().filter(differs));
    const touched = canonical(this.items.filter((x) => x.op === m).flatMap((x) => x.valid));
    if (touched.length === 0) return touched;
    const read = [...new Set([f, ...this.table.fields, ...this.goneFields()])];
    const ends = read.flatMap((g) => [before, after].map((at) => this.lastOn(g, at).points));
    const out: Interval[] = [];
    for (const v of touched) {
      const inside = new Set<BizPoint>();
      for (const ps of ends) {
        const to = v.to === null ? ps.length : upTo(ps, v.to);
        for (let i = v.from === null ? 0 : upTo(ps, v.from); i < to; i++)
          if (ps[i] !== v.to) inside.add(ps[i] as BizPoint);
      }
      let from = v.from;
      for (const to of [...[...inside].sort(), v.to]) {
        work.items++;
        if (differs({ from, to })) out.push({ from, to });
        from = to;
      }
    }
    return canonical(out);
  }

  /**
   * Whether a conflict resolution closed the candidate of write `event` on `target`: one the
   * resolution recorded among the candidates it decided (`decided`, by (event, target)), as
   * recorded (03-deletion deviation one; 01-objects «An item is not reopened after handling»), whichever unit the
   * candidate meets in a replay. A record without `decided`: by its unit and candidates.
   */
  closedCandidate(event: Seq, target: Target): boolean {
    return this.records.some((r) => {
      if (
        (r.kind === "keep_effective" ||
          r.kind === "take_candidate" ||
          r.kind === "take_previous" ||
          r.kind === "schema_switch") &&
        r.decided !== undefined
      ) {
        return r.decided.some((d) => d.event === event && d.target === target);
      }
      const item =
        r.kind === "keep_effective" || r.kind === "take_candidate"
          ? { unit: r.unit, candidates: r.candidates }
          : r.kind === "take_previous"
            ? { unit: r.revert.unit, candidates: r.revert.candidates ?? [] }
            : undefined;
      if (item === undefined || item.unit === undefined || !item.candidates.includes(event)) {
        return false;
      }
      return this.inUnit({ event, target }, item.unit);
    });
  }

  /**
   * Whether the candidates of (event, target) belong to an item on `unit`: existence takes the
   * revoke and the field candidates that met a revoke; a field unit the others on its fields.
   */
  inUnit(x: { event: Seq; target: Target }, unit: Unit): boolean {
    const onExistence =
      x.target === "existence" ||
      this.items.some(
        (y) => y.event === x.event && y.target === x.target && y.onExistence === true,
      );
    return unit === "existence"
      ? onExistence
      : !onExistence && x.target !== "existence" && unit.fields.includes(x.target);
  }

  resolvedAwaiting(event: Seq): boolean {
    return this.records.some(
      (r) =>
        ((r.kind === "confirm" || r.kind === "reject") && r.target === event) ||
        (r.kind === "schema_switch" && r.closedAwaiting?.some((x) => x.event === event) === true),
    );
  }

  /**
   * The candidates and the awaiting items open on a unit with one of `fields`: what a switch that
   * removes or incompatibly changes them supersedes (09 §6.6 `schema_switched`). An item on
   * existence is on no field. `units`: of those that have an item in the log, the unit it was opened
   * with, by which the switch itself chose; one with none is on the unit it has now.
   */
  openOn(
    fields: ReadonlySet<FieldId>,
    units?: ItemUnits,
  ): {
    readonly decided: readonly DecidedItem[];
    readonly closedAwaiting: readonly DecidedItem[];
  } {
    if (fields.size === 0) return { decided: [], closedAwaiting: [] };
    const on = (unit: readonly FieldId[]) => unit.some((f) => fields.has(f));
    const unitNow = (t: Target) => (t === "existence" ? [] : (this.unitOf.get(t) ?? [t]));
    // Pending of the other kind in this replay, a contribution still goes by the item it has.
    const conflictOf = (x: Item) => units?.candidates.get(contributionKey(x.event, x.target));
    const decided = this.items.filter(
      (x) =>
        x.status === "candidate" &&
        on(conflictOf(x) ?? units?.awaiting.get(x.event) ?? unitNow(x.target)) &&
        !this.inUnit(x, "existence") &&
        !this.closedCandidate(x.event, x.target),
    );
    const waiting = this.items.filter(
      (x) => x.status === "awaiting" && !this.resolvedAwaiting(x.event),
    );
    // One item for the whole write: on existence, or on the fields it gave and no others.
    const proposed = (event: Seq) => {
      const its = waiting.filter((x) => x.event === event);
      return its.some((x) => x.target === "existence")
        ? []
        : its.flatMap((x) => conflictOf(x) ?? [x.target as FieldId]);
    };
    const closing = new Set(
      waiting
        .map((x) => x.event)
        .filter((event) => on(units?.awaiting.get(event) ?? proposed(event))),
    );
    const only = (x: Item): DecidedItem => ({ event: x.event, target: x.target });
    return {
      decided: decided.map(only),
      closedAwaiting: waiting.filter((x) => closing.has(x.event)).map(only),
    };
  }

  /** The candidates and the writes awaiting of the items a switch superseded, as the log has them. */
  supersededBy(x: SwitchSuperseded): ReturnType<RowState["openOn"]> {
    const only = (y: Item): DecidedItem => ({ event: y.event, target: y.target });
    return {
      decided: this.items
        .filter(
          (y) => y.status === "candidate" && x.candidates.has(contributionKey(y.event, y.target)),
        )
        .map(only),
      closedAwaiting: this.items
        .filter((y) => y.status === "awaiting" && x.awaiting.has(y.event))
        .map(only),
    };
  }

  /** Where the items of a set lie, as one set. */
  span(xs: readonly Item[]): IntervalSet {
    return canonical(xs.flatMap((x) => x.valid));
  }

  /** The start of a set (the earliest point), or null. */
  start(a: IntervalSet): BizPoint | null {
    return startOf(a);
  }

  meet(a: IntervalSet, b: IntervalSet): IntervalSet {
    return meet(a, b);
  }
}

/** What a deletion's replay knows of the writes older than a person's decision (03-deletion «Carried values»). */
export interface OlderWrites {
  /**
   * The days of `x` it spoke of itself, the only ones on which it covers the decision
   * (`Repeated.spoken`).
   */
  spoken(x: Item): IntervalSet;
  /** Who states day `p` on `target`: the items, in effect or not, that begin or end there. */
  stating(target: Target, p: BizPoint): readonly ItemRef[];
}
