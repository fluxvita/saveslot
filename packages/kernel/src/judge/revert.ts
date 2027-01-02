// Reverting: `undo` and `take_previous` at write time (docs/zh-CN/spec/03-data-model/03-deletion.md
// «The authoritative definition of reverting», the pseudocode; 04-write-and-read «Reverting to a version»; 05-time «High-impact writes» ④;
// 09-event-format §5.7 `revert`).
//
// One implementation of the pseudocode, steps 1–8, with C the items of the row now. The
// registrations (step 5) are not stored: the state derives them from the record and the
// write-back items, as `apply` does.

import type { BizPoint, FieldId, OpNumber, Seq } from "@fluxvita/saveslot-contract-core";
import {
  bounds,
  canonical,
  type Interval,
  type IntervalSet,
  isNothing,
  meet,
  minus,
  NOTHING,
  unionOf,
  WHOLE,
  within,
} from "../time/index.ts";
import { endsOf, withoutConstants } from "./ends.ts";
import { JudgeError, type Lost, LostError } from "./errors.ts";
import type {
  CoveredCorroboration,
  ItemContent,
  ItemRef,
  OpRecord,
  Overwritten,
  RecordedItem,
  RevertEntry,
  TableShape,
  TakePreviousInput,
  Target,
  UndoInput,
  Unit,
} from "./model.ts";
import { uniqueRefs } from "./resolve.ts";
import {
  effective,
  type Item,
  type Limit,
  later,
  type OlderWrites,
  RowState,
  refOf,
  registrationsOf,
  supersedes,
  valueToken,
} from "./state.ts";
import { asItems, type Draft, numbered, overwrittenBy, withOwnEnds } from "./write.ts";

const etKey = (event: Seq, target: Target) => `${event}/${target}`;

/** Where the values are taken from: before an operation (`undo`), or as of one (`take_previous`). */
type Position = { readonly before: OpNumber } | { readonly asOf: OpNumber };

export interface RevertOutcome {
  readonly status: "applied" | "awaiting";
  readonly entries: readonly RevertEntry[];
  readonly skipped: readonly (RevertEntry & { readonly byOp: OpNumber })[];
  readonly items: readonly RecordedItem[];
  readonly erased: readonly { readonly field: FieldId; readonly at: readonly string[] }[];
  readonly overwritten: readonly Overwritten[];
  readonly acknowledged: boolean;
  readonly warnings: readonly CoveredCorroboration[];
  readonly takesBack: readonly OpNumber[];
  readonly hides: readonly ItemRef[];
}

interface Revert {
  readonly n: OpNumber;
  readonly index: number;
  readonly event: Seq;
  readonly entries: readonly RevertEntry[];
  readonly pos: Position;
  /** `take_previous`: the candidate items of the pending item (K). */
  readonly k: readonly Item[] | null;
  /** `take_previous` in a deletion's replay. */
  readonly older?: OlderWrites | undefined;
}

/**
 * An undo's write-backs applied, from its record (the op, its entries and the undone operation):
 * the row before it (at `at`) and after it (at `afterAt`), for what a reader would see once it
 * takes effect. The record's own entries, not judged again.
 */
export function undoResult(
  state: RowState,
  r: { readonly op: OpNumber; readonly index: number; readonly event: Seq },
  revert: { readonly entries: readonly RevertEntry[]; readonly before: OpNumber },
): { readonly after: RowState; readonly at: Limit; readonly afterAt: Limit } {
  const c = compute(state, {
    n: r.op,
    index: r.index,
    event: r.event,
    entries: revert.entries,
    pos: { before: revert.before },
    k: null,
  });
  return {
    after: state.with(c.asWritten, c.regs),
    at: c.cur,
    afterAt: { upTo: r.op - 1, request: { op: r.op, below: r.index + 1 } },
  };
}

/**
 * Steps 1–3 of the revert pseudocode on the state as `cur` sees it: the entries' items in effect
 * (`zai`), each one's domain, and what covers each. Shared by the revert itself and by what an
 * undo proposal's scope rests on (`scopeSources`, 09 §5.8), so the two cannot drift.
 */
export function coverageOf(
  state: RowState,
  revertEntries: readonly RevertEntry[],
  cur: Limit,
  k: Revert["k"] = null,
  older: Revert["older"] = undefined,
) {
  const entries = new Map(revertEntries.map((e) => [etKey(e.event, e.target), e]));
  const inR = (x: Item) => entries.has(etKey(x.event, x.target));
  const isLater = (x: Item) => entries.get(etKey(x.event, x.target))?.later === true;
  const now = state.items.filter((x) => state.sees(x, cur));

  // Step 1: R' and the items of it in effect.
  const zai = now.filter((x) => inR(x) && effective(x.status));

  // Step 2: the domain.
  const kDomain: IntervalSet = k === null ? [WHOLE] : canonical(k.flatMap((c) => c.valid));
  const domainOf = (x: Item): IntervalSet =>
    k === null && isLater(x)
      ? canonical(zai.filter((y) => !isLater(y) && supersedes(x, y)).flatMap((y) => y.valid))
      : kDomain;

  // Step 3: what covers each item, and its range. A revoke a take_candidate wrote supersedes an
  // earlier revoke where it lies: a person's decision on the item, written even where there was
  // no value (03-deletion «Replay rules · Human decisions»), so undoing the earlier revoke does not bring the
  // row back under it.
  const takenRevoke = (x: Item) =>
    x.content.kind === "revoke" &&
    state.records.some((o) => o.kind === "take_candidate" && o.event === x.event);
  /** What `x` still covers: its interval (its own days) less where it is registered as reverted. */
  const coverOf = (x: Item): IntervalSet =>
    minus(older === undefined ? x.valid : older.spoken(x), state.registeredSet(x, cur));
  /** The later writes that would cover `y`, whether or not their registrations leave any cover. */
  const overOf = (y: Item) =>
    now.filter(
      (x) =>
        x.status === "applied" &&
        !inR(x) &&
        later(x, y) &&
        x.content.kind !== "uncovered" &&
        (supersedes(x, y) || (y.content.kind === "revoke" && takenRevoke(x))),
    );
  const coveringOf = (y: Item) => overOf(y).filter((x) => !isNothing(meet(coverOf(x), y.valid)));
  /**
   * Where `x` is registered as reverted on a part of `over`: the write-backs, on x's target, of the
   * reverts that registered it. They bound what x still covers (09 §5.7, §5.8).
   */
  const registrarsOf = (x: Item, over: IntervalSet): Item[] =>
    state
      .registrations(x, cur)
      .filter((r) => !isNothing(meet(meet(r.valid, x.valid), over)))
      .flatMap((r) =>
        state.items.filter((h) => h.op === r.op && h.index === r.index && h.target === x.target),
      );
  return { inR, isLater, zai, domainOf, coverOf, overOf, coveringOf, registrarsOf };
}

/** The pseudocode's steps 1–3 and 5–8 on the state now; step 4 is the caller's. */
function compute(state: RowState, r: Revert) {
  const cur: Limit = { upTo: r.n - 1, request: { op: r.n, below: r.index } };
  const { inR, isLater, zai, domainOf, coverOf, overOf, coveringOf, registrarsOf } = coverageOf(
    state,
    r.entries,
    cur,
    r.k,
    r.older,
  );
  const scope = new Map<Item, IntervalSet>();
  for (const y of zai) {
    const covered = unionOf(...coveringOf(y).map((x) => meet(coverOf(x), y.valid)));
    scope.set(y, meet(minus(y.valid, covered), domainOf(y)));
  }
  const posAt: Limit = "before" in r.pos ? { upTo: r.pos.before - 1 } : { upTo: r.pos.asOf };
  /**
   * `take_previous` in a replay: where a write older than it, not in R, runs on over the value put
   * back only because of the deletion, with nobody's own word there. Only where there is a value to
   * put back.
   */
  const ranOver = (t: Target): IntervalSet => {
    const { k, older, pos } = r;
    if (k === null || older === undefined || t === "existence" || !("asOf" in pos)) return NOTHING;
    const over = state.items.filter(
      (x) =>
        state.sees(x, cur) &&
        x.status === "applied" &&
        !inR(x) &&
        x.op > pos.asOf &&
        x.schemaConst === undefined &&
        ((x.target === t && x.content.kind !== "uncovered") || x.content.kind === "revoke"),
    );
    const reached = canonical(
      over.flatMap((x) => minus(minus(x.valid, older.spoken(x)), state.registeredSet(x, cur))),
    );
    const there = minus(
      meet(reached, canonical(k.flatMap((c) => c.valid))),
      canonical(over.flatMap(coverOf)),
    );
    if (isNothing(there)) return NOTHING;
    return canonical(
      state.piecesIn(there).filter((s) => stateAt(state, t, s, posAt).content.kind === "value"),
    );
  };
  const targets = [
    ...new Set([
      ...zai.map((y) => y.target),
      ...(r.older === undefined ? [] : r.entries.map((e) => e.target)),
    ]),
  ].sort();
  const tOf = (t: Target) =>
    unionOf(...zai.filter((y) => y.target === t).map((y) => scope.get(y) ?? []), ranOver(t));
  const rests = [...zai, ...(r.k ?? [])];

  // Step 6: the write-backs, from the state at the value position.
  const drafts: Draft[] = [];
  for (const t of targets) {
    const T = tOf(t);
    if (isNothing(T)) continue;
    let run:
      | {
          valid: Interval[];
          content: ItemContent;
          giver: Item | undefined;
          by: Item[];
          key: string;
        }
      | undefined;
    const flush = () => {
      if (run === undefined) return;
      const valid = canonical(run.valid);
      const giver = run.giver;
      const constant = giver === undefined ? undefined : state.constantOf(giver);
      drafts.push({
        target: t,
        status: "applied",
        valid,
        content: run.content,
        // A value a schema switch's constant gives is written back as that constant, never
        // carried (09-event-format §5.7: "值落回 schema 切换的补值时，来源写 `schema_const` 条目").
        ...(run.content.kind === "value" && giver !== undefined
          ? constant !== undefined
            ? { constSource: constant }
            : { carried: [refOf(giver)] }
          : {}),
        deps: withoutConstants(
          state,
          uniqueRefs([
            ...writeBackDeps(state, t, valid, run.by, zai, posAt, r.k, (y) => [
              ...coveringOf(y),
              ...(writeBackRegistrarsOff
                ? []
                : overOf(y).flatMap((x) => registrarsOf(x, meet(y.valid, valid)))),
            ]),
            // Where it begins or ends because an older write's own days do: who states the day.
            ...(r.older === undefined
              ? []
              : endsOf(valid)
                  .filter((p) => p !== null && !rests.some((x) => bounds(x.valid, p)))
                  .flatMap((p) => r.older?.stating(t, p as BizPoint) ?? [])),
          ]),
        ),
      });
      run = undefined;
    };
    for (const s of state.piecesIn(T)) {
      const { content, giver, by } = stateAt(state, t, s, posAt);
      const key = `${content.kind === "value" ? valueToken(content.value) : content.kind}|${giver ? `${giver.event}/${giver.target}/${giver.k}` : ""}`;
      const last = run?.valid[run.valid.length - 1];
      if (run !== undefined && run.key === key && last !== undefined && last.to === s.from) {
        run.valid.push(s);
        run.by.push(...by);
      } else {
        flush();
        run = { valid: [s], content, giver, by: [...by], key };
      }
    }
    flush();
  }
  const items = numbered(drafts);
  const asWritten = asItems(items, { op: r.n, index: r.index, event: r.event });

  // Step 5: the registrations, as the state derives them from the record.
  const regs = registrationsOf(
    state.items,
    { op: r.n, index: r.index, entries: r.entries },
    asWritten,
  );

  // Step 7 is implied: with nothing in effect in R or every range empty there are no write-backs.
  return { cur, zai, scope, isLater, coveringOf, items, asWritten, regs, inR };
}

/**
 * Step 6: the state S of a target on a piece at the value position; `giver` is the item a value or
 * an `uncovered` write-back comes from (pieces join only with the same giver), `by` the items
 * giving S (step 8): that item, or on existence the revokes the piece is inside.
 */
function stateAt(
  state: RowState,
  t: Target,
  s: Interval,
  at: Limit,
): { content: ItemContent; giver: Item | undefined; by: readonly Item[] } {
  if (t === "existence") {
    const by = revokesOver(state, s, at);
    return { content: { kind: by.length > 0 ? "revoke" : "restore" }, giver: undefined, by };
  }
  const st = state.fieldState(t, s, at);
  if (st.kind === "value") {
    return { content: { kind: "value", value: st.value }, giver: st.by, by: [st.by] };
  }
  if (st.kind === "hole") return { content: { kind: "uncovered" }, giver: st.by, by: [st.by] };
  return { content: { kind: "no_value" }, giver: undefined, by: [] };
}

/**
 * Whether `x` gives a value that brings a revoked row or stretch back, as of `at`. A schema switch's
 * constant is seen at every position (`RowState.sees`), but it can hold a stretch only from its
 * switch on, and only on a state table: on the others it makes no row exist by itself.
 */
const fillsAt = (state: RowState, x: Item, at: Limit): boolean =>
  x.target !== "existence" &&
  x.content.kind === "value" &&
  (x.schemaConst === undefined || (state.isState && x.op <= at.upTo));

/**
 * The revokes a piece is inside at the position: in effect, not registered there, and not restored
 * or filled since. None: the piece exists.
 */
function revokesOver(state: RowState, s: Interval, at: Limit): Item[] {
  const live = (x: Item) =>
    x.status === "applied" &&
    state.sees(x, at) &&
    within(s, x.valid) &&
    !state.registeredOn(x, s, at);
  return state.items.filter(
    (r) =>
      r.content.kind === "revoke" &&
      live(r) &&
      !state.items.some(
        (x) => later(x, r) && live(x) && (x.content.kind === "restore" || fillsAt(state, x, at)),
      ),
  );
}

/**
 * What else a revert's write-back on `target` over `valid` rests on, past the writes covering the
 * items it takes back: where such a write is registered as reverted on the write-back's stretch,
 * the write-backs of the reverts that registered it (step 8). The same on the write side and in a
 * deletion's compatibility with logs written before 0.5.1, which did not name them.
 */
export function writeBackRegistrars(
  state: RowState,
  r: { readonly op: OpNumber; readonly index: number },
  entries: readonly RevertEntry[],
  target: Target,
  valid: IntervalSet,
): Item[] {
  const cur: Limit = { upTo: r.op - 1, request: { op: r.op, below: r.index } };
  const { zai, overOf, registrarsOf } = coverageOf(state, entries, cur);
  return zai
    .filter((y) => y.target === target)
    .flatMap((y) => overOf(y).flatMap((x) => registrarsOf(x, meet(y.valid, valid))));
}

/**
 * What makes `x` stop giving the state of `t` at `p` (`x` was in effect there on one side only): `x`
 * itself, where its interval ends there; else what took it out of effect on the one side, where
 * that ends at `p`: the write-backs of a revert that registered it, and, for existence, what
 * `revokesOver` reads a revoke as over by, the writes in its hole and the restores. Each is followed
 * the same way (one of them can be registered in turn).
 */
function endedBy(state: RowState, t: Target, x: Item, p: BizPoint, at: Limit): Item[] {
  if (bounds(x.valid, p)) return [x];
  const over = state.items.filter(
    (y) =>
      later(y, x) &&
      state.sees(y, at) &&
      y.status === "applied" &&
      ((y.target === x.target &&
        state.registrations(x, at).some((r) => r.op === y.op && r.index === y.index)) ||
        (t === "existence" &&
          x.content.kind === "revoke" &&
          (y.content.kind === "restore" || fillsAt(state, y, at)))) &&
      y.valid.some((v) => (v.from === null || v.from <= p) && (v.to === null || p <= v.to)),
  );
  return over.flatMap((y) => endedBy(state, t, y, p, at));
}

/**
 * What gives the ends of a revert's write-back of `t` over `valid` (step 8): at each, the givers of
 * the state on both sides at the value position, and where one of them does not end there itself,
 * what makes it stop (`endedBy`). The same on the write side and in a deletion's compatibility with
 * logs that name the givers only.
 */
export function writeBackEnds(
  state: RowState,
  t: Target,
  valid: IntervalSet,
  posAt: Limit,
  giversOnly = false,
): Item[] {
  const out: Item[] = [];
  for (const p of endsOf(valid)) {
    if (p === null) continue;
    const segs = state.pieces([[{ from: p, to: null }]]);
    const i = segs.findIndex((s) => s.from === p);
    for (const s of [segs[i - 1], segs[i]]) {
      if (s === undefined) continue;
      for (const x of stateAt(state, t, s, posAt).by)
        out.push(x, ...(giversOnly ? [] : endedBy(state, t, x, p, posAt)));
    }
  }
  return out;
}

/**
 * `records` with what a revert's write-backs written by an earlier version leave out of their
 * `deps`: the write-backs of the reverts that bound a covering write's reach (before 0.5.1,
 * `writeBackRegistrars`) and what makes a giver stop at an end (before 0.6.1, `writeBackEnds`).
 * For a deletion's compatibility only, on the records as written; the replay works its own out. On
 * this version's records it adds nothing.
 */
export function withWriteBackSources(
  table: TableShape,
  records: readonly OpRecord[],
): readonly OpRecord[] {
  if (table.kind !== "state" || !records.some((r) => "revert" in r && r.revert !== undefined))
    return records;
  // Without the switches after it: a constant is seen at every position (`RowState.sees`), and
  // when the revert was written a later one filled nothing yet.
  const states = new Map<number, RowState>();
  const asOf = (op: number): RowState => {
    const kept = records.filter((y) => y.kind !== "schema_switch" || y.op < op);
    const known = states.get(kept.length) ?? new RowState(table, kept);
    states.set(kept.length, known);
    return known;
  };
  return records.map((r) => {
    if (r.kind !== "undo" && r.kind !== "take_previous" && r.kind !== "confirm") return r;
    const { revert } = r;
    if (revert === undefined) return r;
    const state = asOf(r.op);
    const upTo = revert.before !== undefined ? revert.before - 1 : revert.mergeBase;
    const missing = (x: RecordedItem) => [
      ...writeBackRegistrars(state, r, revert.entries, x.target, x.valid),
      ...(upTo === undefined
        ? []
        : writeBackEnds(state, x.target, x.valid, { upTo: upTo as OpNumber })),
    ];
    return {
      ...r,
      items: r.items.map((x) => ({
        ...x,
        deps: uniqueRefs([...x.deps, ...withoutConstants(state, missing(x).map(refOf))]),
      })),
    };
  });
}

let writeBackRegistrarsOff = false;
/**
 * Tests only: write a revert's write-backs as releases before 0.5.1 did, without the write-backs
 * that bound a covering write's reach.
 */
export function writeBackRegistrarsOffForTests(on: boolean): void {
  writeBackRegistrarsOff = on;
}

let writeBackGiversOnly = false;
/**
 * Tests only: write a revert's write-backs as releases before 0.6.1 did, naming at each end the
 * givers of the states on both sides and not what makes one of them stop there.
 */
export function writeBackGiversOnlyForTests(on: boolean): void {
  writeBackGiversOnly = on;
}

/**
 * Step 8: the contributions a write-back depends on: the items in effect of R, the ones giving its
 * state S (a value, or the revoke it is inside), the ones covering the items of R on its target and,
 * where such a write is registered as reverted on the write-back's stretch, the write-backs that
 * registered it (`kept`: they bound what it still covers), the candidates (take_previous), and at
 * each end of its interval the givers of the states on both sides at the value position, with what
 * makes them stop there (`writeBackEnds`).
 */
function writeBackDeps(
  state: RowState,
  t: Target,
  valid: IntervalSet,
  by: readonly Item[],
  zai: readonly Item[],
  posAt: Limit,
  k: readonly Item[] | null,
  kept: (y: Item) => Item[],
): ItemRef[] {
  return uniqueRefs([
    ...zai.map(refOf),
    ...by.map(refOf),
    ...zai.filter((y) => y.target === t).flatMap((y) => kept(y).map(refOf)),
    // A shadow in K: the interval it gives the domain rests on what cuts it (09 §3.5).
    ...(k ?? []).flatMap((c) => [refOf(c), ...(c.shadow === true ? c.deps : [])]),
    // One cut where it only repeated the value beside: who states that day.
    ...(k ?? []).flatMap((c) =>
      (c.cuts ?? []).filter((x) => bounds(valid, x.at)).flatMap((x) => x.by),
    ),
    ...writeBackEnds(state, t, valid, posAt, writeBackGiversOnly).map(refOf),
  ]);
}

// ---------------------------------------------------------------------------------------------
// undo

/**
 * `entries` for a revert written now: without those on a field a schema switch dropped, which has
 * nothing to be written back to (04-write-and-read «Undoing a write (undo)»). For the write side only: a
 * revert recorded before the switch keeps its entries, and a deletion reads them as they were.
 */
export function onFieldsNow(state: RowState, entries: readonly RevertEntry[]): RevertEntry[] {
  const gone = new Set<Target>(state.goneFields());
  return entries.filter((e) => !gone.has(e.target));
}

/** The fields whose items are no change an undo takes back: the row's key, and those dropped since. */
const notTakenBack = (state: RowState): ReadonlySet<Target> =>
  new Set<Target>([...(state.table.keyFields ?? []), ...state.goneFields()]);

/**
 * The record of an `undo` of operation `m` (03-deletion «The authoritative definition of reverting» ①; 04-write-and-read
 * «Undoing a write (undo)»): every (event, target) of m's base writes on this row as written,
 * whatever their status then; when m is itself a revert, every target of its own record on m's
 * event; when m confirms a write, every target of that write as written, on m's event; with `include_later`, each later item in effect that supersedes an item in effect of m
 * and meets it (marked `later`).
 */
export function undoEntries(
  state: RowState,
  m: OpNumber,
  includeLater: boolean,
  n: OpNumber,
  index: number,
): RevertEntry[] {
  const out = new Map<string, RevertEntry>();
  // Key fields are in no revert record: an undo never takes a row's key back.
  const keyFields: readonly string[] = state.table.keyFields ?? [];
  const add = (e: RevertEntry) => {
    if (keyFields.includes(e.target)) return;
    const key = etKey(e.event, e.target);
    if (!out.has(key)) out.set(key, e);
  };
  for (const rec of state.records.filter((x) => x.op === m)) {
    const own =
      rec.kind === "undo" || rec.kind === "take_previous" || rec.kind === "confirm"
        ? rec.revert
        : undefined;
    if (own !== undefined) {
      for (const t of [...new Set(own.entries.map((e) => e.target))].sort()) {
        add({ event: rec.event, target: t });
      }
    } else if (rec.kind === "confirm") {
      // A confirmation of a write: its event on every target of the confirmed write as written,
      // whatever was awaiting at the confirmation, not only what it put into effect then (09 §5.7
      // «What entries the revert record lists»). A target a deletion later puts into effect through the
      // confirmation is undone with it.
      const confirmed = state.records.flatMap((x) =>
        x.event === rec.target && "items" in x ? x.items : [],
      );
      for (const t of [...new Set(confirmed.map((i) => i.target))].sort()) {
        add({ event: rec.event, target: t });
      }
    } else if (rec.kind === "write" || rec.kind === "revoke" || rec.kind === "take_candidate") {
      for (const t of [...new Set(rec.items.map((x) => x.target))].sort()) {
        add({ event: rec.event, target: t });
      }
    }
  }
  if (includeLater) {
    const cur: Limit = { upTo: n - 1, request: { op: n, below: index } };
    const own = state.items.filter((x) => x.op === m && effective(x.status));
    for (const x of state.items) {
      if (x.op <= m || !state.sees(x, cur) || x.status !== "applied") continue;
      if (own.some((y) => supersedes(x, y) && !isNothing(meet(x.valid, y.valid)))) {
        add({ event: x.event, target: x.target, later: true });
      }
    }
  }
  return [...out.values()];
}

/**
 * The operation an undo of `m` takes back (09-event-format §5.7 «What entries the revert record lists»): `m`, or,
 * when nothing of `m` on this row is applied and `m` has exactly one awaiting revert on it that a
 * confirmation put into effect, that confirmation: its base write and revert record are the ones
 * taken, not the proposal's. With an applied item of its own, `m`'s own change is undone; the
 * confirmed revert is undone by the confirming operation.
 */
export function undoneOp(state: RowState, m: OpNumber): OpNumber {
  // An item on a field no undo takes back is not one of the operation's changes in effect, as in
  // `judgeUndo`.
  const left = notTakenBack(state);
  if (state.items.some((x) => x.op === m && x.status === "applied" && !left.has(x.target)))
    return m;
  const confirmations = state.records
    .filter((x) => x.op === m && x.kind === "undo" && x.status === "awaiting")
    .flatMap((p) =>
      state.records.filter(
        (x) => x.kind === "confirm" && x.target === p.event && x.revert !== undefined,
      ),
    );
  const only = confirmations.length === 1 ? confirmations[0] : undefined;
  return only?.op ?? m;
}

/** Whether operation `m` cannot be undone as it made the first creation (04-write-and-read «What write n is»). */
export function undoesFirstCreation(state: RowState, m: OpNumber): boolean {
  const creation = state.creation();
  return creation !== undefined && state.records.some((x) => x.op === m && x.event === creation);
}

/**
 * The first creation cannot be undone: revoke instead. Asked of an `undo` when it is written and of
 * the confirmation of one that waited: a deletion may have made its target the first creation since.
 */
export function refuseFirstCreation(state: RowState, m: OpNumber): void {
  if (undoesFirstCreation(state, m))
    throw new JudgeError("invalid_argument", "the first creation cannot be undone; revoke it", {
      reason: "undo_target",
      param: "revert/undo",
    });
}

export function judgeUndo(state: RowState, u: UndoInput): RevertOutcome & { before: OpNumber } {
  const m = undoneOp(state, u.target);
  const targets = state.records.filter((x) => x.op === m);
  if (targets.length === 0) {
    throw new JudgeError("invalid_argument", "not a write of this row", {
      reason: "not_this_target",
      param: "revert/undo",
    });
  }
  // A schema switch's operation: its constant backfill is in the row's records (`SwitchRecord`,
  // write/switched.ts), but a migration is not a write to take back (04-contract `undo_target`).
  if (targets.every((x) => x.kind === "schema_switch")) {
    throw new JudgeError(
      "invalid_argument",
      "a schema switch is not a write to undo; submit a new schema draft instead",
      {
        reason: "undo_target",
        param: "revert/undo",
      },
    );
  }
  refuseFirstCreation(state, m);
  // Nothing applied on this row (a candidate, an awaiting write, only corroborations or no-ops,
  // a revert with no write-back, only the row's key added, only fields dropped since): no change to
  // undo.
  const left = notTakenBack(state);
  if (!state.items.some((x) => x.op === m && x.status === "applied" && !left.has(x.target))) {
    // Its changes were on fields dropped since: said, with the fields.
    const gone = new Set<Target>(state.goneFields());
    const dropped = state.items.flatMap((x) =>
      x.op === m && x.status === "applied" && gone.has(x.target) ? [x.target] : [],
    );
    throw new JudgeError(
      "invalid_argument",
      dropped.length > 0
        ? "the fields this write changed were dropped from the schema since; there is nothing to write back"
        : "no change to undo",
      {
        reason: "undo_target",
        param: "revert/undo",
        ...(dropped.length > 0 ? { dropped: [...new Set(dropped)] } : {}),
      },
    );
  }
  const entries = onFieldsNow(state, undoEntries(state, m, u.includeLater === true, u.op, u.index));
  const out = judgeRevertOf(state, u, entries, { before: m }, null, true);
  refuseLost(
    state,
    u,
    { entries: out.entries, pos: { before: m }, k: null },
    {
      param: "revert/undo",
      instead:
        "write the value it should have first and then undo (without include_later), or revoke the row or entity",
    },
  );
  return { ...out, before: m };
}

/**
 * What going back would take from the row or entity (04-write-and-read «What write n is»): that it
 * stands, or the last value of a required field. One rule for `undo`, its confirmation and
 * `take_previous`, by the result and not by what is taken back.
 */
export function lostBy(
  state: RowState,
  r: { readonly op: OpNumber; readonly index: number; readonly event: Seq },
  revert: {
    readonly entries: readonly RevertEntry[];
    readonly pos: Position;
    readonly k: readonly Item[] | null;
  },
): Lost | undefined {
  const c = compute(state, { n: r.op, index: r.index, event: r.event, ...revert });
  const after = state.with(c.asWritten, c.regs);
  const at = c.cur;
  const afterAt: Limit = { upTo: r.op - 1, request: { op: r.op, below: r.index + 1 } };
  if (state.isState) {
    // `after` has every item of `state`, so its pieces cut both.
    const pieces = after.pieces();
    // A day a revoke takes only by this operation still counts: undoing that brings it back. For a
    // `take_previous` any day under a revoke does: the days in conflict may have had no value
    // before it, and the entity is then a revoked one.
    const aside = (p: Interval) => "asOf" in revert.pos || !state.revokedOn(p, at);
    const left = (p: Interval) =>
      after.hasValue(p, afterAt) || (after.hasValueAside(p, afterAt) && aside(p));
    if (pieces.some((p) => state.hasValue(p, at)) && !pieces.some(left))
      return { reason: "row_left_absent" };
  }
  const given = after.requiredGiven(afterAt);
  const fields = [...state.requiredGiven(at)].filter((f) => !given.has(f));
  return fields.length > 0 ? { reason: "required_left_empty", fields } : undefined;
}

/** Tests only: go back unasked, as releases before the two rules did (the log of one is replayed). */
let unasked = false;
export function goBackUnaskedForTests(on: boolean): void {
  unasked = on;
}

/** The first creation stays, and what stood stays: both asked when a person decides, once. */
export const asksGoingBack = (input: { readonly recorded?: true }) =>
  input.recorded !== true && !unasked;

/** Refuses what `lostBy` finds; what the log has is not asked again. */
export function refuseLost(
  state: RowState,
  input: Parameters<typeof lostBy>[1] & { readonly recorded?: true },
  revert: Parameters<typeof lostBy>[2],
  say: { readonly param: string; readonly instead: string },
): void {
  if (!asksGoingBack(input)) return;
  const lost = lostBy(state, input, revert);
  if (lost !== undefined) throw new LostError(lost, say.param, say.instead);
}

/**
 * A revert's outcome; `judged` says whether high impact applies (an undo when written), or it
 * takes effect as it is (a take_previous; a confirmed undo).
 */
export function judgeRevertOf(
  state: RowState,
  o: {
    op: OpNumber;
    index: number;
    event: Seq;
    seen?: OpNumber;
    seenExplicit?: boolean;
    seenCurrent?: true;
    seenStale?: true;
    acknowledge?: boolean;
    /** `other_writer` (UndoInput): awaits whatever else holds; `acknowledge` does not skip it. */
    hold?: true;
  },
  entries: readonly RevertEntry[],
  pos: Position,
  k: readonly Item[] | null,
  judged: boolean,
  /**
   * Whether a revoked row refuses it (an undo when written). A deletion's replay judges an
   * awaiting undo's high impact again without it: the refusal is the request's, made once.
   */
  refuseRevoked: boolean = judged,
  older: Revert["older"] = undefined,
): RevertOutcome {
  const c = compute(state, { n: o.op, index: o.index, event: o.event, entries, pos, k, older });
  const lower = "before" in pos ? pos.before : pos.asOf;
  const afterAt: Limit = { upTo: o.op - 1, request: { op: o.op, below: o.index + 1 } };

  // Event and timeless tables: an undo of a revoked row is `revoked` when the row is still revoked
  // once it is written (04-write-and-read «Undoing a write (undo)»). An undo of the revoke itself, or
  // one taking it back with `include_later` (④, awaiting), leaves the row existing. An undo of a
  // revoke in effect now (an item of it not covered, step 3) is accepted even when another revoke
  // keeps the row revoked: it registers what it takes back, so that revoke can be undone in turn.
  // Its own items only: a revoke an include_later takes back with it is not the target.
  const currentRevoke = c.zai.some(
    (y) =>
      !c.isLater(y) &&
      y.target === "existence" &&
      y.content.kind === "revoke" &&
      !isNothing(c.scope.get(y) ?? []),
  );
  if (refuseRevoked && !state.isState && !currentRevoke && state.revoked(c.cur)) {
    const after = state.with(c.asWritten, c.regs);
    if (after.revoked(afterAt)) {
      throw new JudgeError("revoked", "the row is revoked", { ops: after.revokedBy(afterAt) });
    }
  }

  // Skipped entries (undo only): an own entry an item of which later writes cover now.
  const skipped: (RevertEntry & { byOp: OpNumber })[] = [];
  if ("before" in pos) {
    for (const y of c.zai) {
      if (c.isLater(y)) continue;
      for (const op of new Set(c.coveringOf(y).map((x) => x.op))) {
        if (!skipped.some((s) => s.event === y.event && s.target === y.target && s.byOp === op)) {
          skipped.push({ event: y.event, target: y.target, byOp: op });
        }
      }
    }
  }

  // High impact ④: a `later` entry with a non-empty range; a later field write in effect that the
  // write-backs hide (a hidden corroboration is a warning). They hide it where they write a revoke
  // back over it (undo only: a take_previous lists the same stretch's writes of its unit), or where
  // they leave the entity without a value it had (05-time «Intervals without a value»; a required field written back
  // without one): its value goes with the stretch's, though it is not in the record.
  const takesBack = [
    ...new Set(
      c.zai.filter((y) => c.isLater(y) && !isNothing(c.scope.get(y) ?? [])).map((y) => y.op),
    ),
  ].sort((a, b) => a - b);
  const written = state.isState ? state.with(c.asWritten, c.regs) : undefined;
  /**
   * Where `x`, beyond what earlier reverts registered, has a value before and none after. Only an
   * item that gives a value (a clear included) loses one: a no-value item gives none to lose.
   */
  const losesValue = (x: Item) =>
    written !== undefined &&
    x.content.kind === "value" &&
    written
      .piecesIn(minus(x.valid, state.registeredSet(x, c.cur)))
      .some((seg) => state.hasValue(seg, c.cur) && !written.hasValue(seg, afterAt));
  const hidden = (status: "applied" | "corroborated") =>
    state.items.filter(
      (x) =>
        state.sees(x, c.cur) &&
        x.target !== "existence" &&
        x.status === status &&
        (x.content.kind === "value" || x.content.kind === "no_value") &&
        !c.inR(x) &&
        // A schema switch's constants are never listed in a revert (07 «How deterministic conversions are replayed»).
        x.schemaConst === undefined &&
        x.op > lower &&
        (("before" in pos &&
          c.asWritten.some(
            (w) =>
              w.target === "existence" &&
              w.content.kind === "revoke" &&
              !isNothing(minus(meet(w.valid, x.valid), state.registeredSet(x, c.cur))),
          )) ||
          losesValue(x)),
    );
  const hides = hidden("applied").map(refOf);

  let status: "applied" | "awaiting" = "applied";
  let erased: { field: FieldId; at: string[] }[] = [];
  let overwritten: Overwritten[] = [];
  let acknowledged = false;
  if (judged) {
    if (o.hold === true || takesBack.length > 0 || hides.length > 0) status = "awaiting";
    else {
      const ack =
        o.acknowledge === true &&
        o.seenExplicit === true &&
        o.seenStale !== true &&
        o.seen !== undefined &&
        !state.items.some(
          (x) =>
            x.op > (o.seenCurrent === true ? o.op - 1 : (o.seen as number)) &&
            x.op < o.op &&
            x.status === "applied" &&
            x.schemaConst === undefined,
        );
      // Undoing a revoke restores what it took away: not ① (05-time «High-impact writes»).
      const onlyRevokes = c.zai.every((y) => y.content.kind === "revoke");
      if (!onlyRevokes) {
        const after = state.with(c.asWritten, c.regs);
        erased = state.table.fields
          .map((f) => ({
            field: f,
            at: state.erasedOf(f, state.impactPoints(f, c.cur), c.cur, after, afterAt),
          }))
          .filter((x) => x.at.length > 0);
        if (erased.length > 0) {
          overwritten = c.items.flatMap((d) => overwrittenBy(state, d, c.cur));
          if (ack) acknowledged = true;
          else status = "awaiting";
        }
      }
    }
  }
  const items: RecordedItem[] =
    status === "awaiting" ? c.items.map((x) => ({ ...x, status: "awaiting" })) : c.items;
  const warnings: CoveredCorroboration[] =
    status === "applied"
      ? hidden("corroborated").map((x) => ({
          field: x.target as FieldId,
          valid: x.valid,
          corroboration: refOf(x),
        }))
      : [];
  return {
    status,
    entries,
    skipped,
    items,
    erased,
    overwritten: withOwnEnds(state, overwritten, asItems(items, o), true),
    acknowledged,
    warnings,
    takesBack,
    hides,
  };
}

// ---------------------------------------------------------------------------------------------
// take_previous

/**
 * The candidate items of a pending item (K): of `candidates`, still candidates, belonging to an
 * item on `unit` (09 §5.8 `candidates/<k>`: by event and the item's unit, not by index).
 */
export function candidatesOf(state: RowState, unit: Unit, candidates: readonly Seq[]): Item[] {
  return state.items.filter(
    (x) => candidates.includes(x.event) && x.status === "candidate" && state.inUnit(x, unit),
  );
}

/**
 * The merge base: the earliest version the candidates carried (01-objects «Execution semantics of each decision»).
 * A candidate of a write by external key carried its baseline position, the earliest over the
 * fields of `unit` it wrote (09-references-conflict-sync «Conflict criteria»): not the write's `seen`, the
 * earliest over all its fields.
 */
export function mergeBaseOf(state: RowState, candidates: readonly Seq[], unit: Unit): OpNumber {
  return Math.min(
    ...candidates.map((e) => {
      const r = state.records.find((x) => x.event === e);
      if (r === undefined || (r.kind !== "write" && r.kind !== "revoke")) return r?.op ?? 0;
      if (r.kind === "write" && r.baseline !== undefined && unit !== "existence") {
        const at = unit.fields.flatMap((f) => {
          const n = r.baseline?.[f];
          return n === undefined ? [] : [n];
        });
        if (at.length > 0) return Math.min(...at);
      }
      return r.seen;
    }),
  );
}

/**
 * The (event, target)s with an item in effect after the merge base and before this resolution, in
 * the item's unit and interval: take_previous's revert record (03-deletion «The authoritative definition of reverting» ①), and
 * take_candidate's covered writes (09 §5.8 `take`). On existence every target counts.
 */
export function coveredSince(
  state: RowState,
  r: { op: OpNumber; index: number; unit: Unit },
  mergeBase: OpNumber,
  k: readonly Item[],
): RevertEntry[] {
  const cur: Limit = { upTo: r.op - 1, request: { op: r.op, below: r.index } };
  const domain = canonical(k.flatMap((c) => c.valid));
  const entries = new Map<string, RevertEntry>();
  for (const x of state.items) {
    if (
      x.op > mergeBase &&
      x.schemaConst === undefined &&
      state.sees(x, cur) &&
      effective(x.status) &&
      (r.unit === "existence" || (x.target !== "existence" && r.unit.fields.includes(x.target))) &&
      !isNothing(meet(x.valid, domain))
    ) {
      const key = etKey(x.event, x.target);
      if (!entries.has(key)) entries.set(key, { event: x.event, target: x.target });
    }
  }
  return [...entries.values()];
}

export function judgeTakePrevious(
  state: RowState,
  t: TakePreviousInput,
): RevertOutcome & { mergeBase: OpNumber } {
  const k = candidatesOf(state, t.unit, t.candidates);
  const mergeBase = mergeBaseOf(state, t.candidates, t.unit);
  const entries = onFieldsNow(state, coveredSince(state, t, mergeBase, k));
  const out = judgeRevertOf(state, t, entries, { asOf: mergeBase }, k, false);
  refuseLost(
    state,
    t,
    { entries: out.entries, pos: { asOf: mergeBase }, k },
    { param: "decision", instead: "choose another decision" },
  );
  return { ...out, mergeBase };
}
