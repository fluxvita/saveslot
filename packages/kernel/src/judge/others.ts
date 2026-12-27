// What a connection's undo or revoke would remove, and who wrote it (decision record
// undo-of-another-writer-by-policy.md §2): the stretches in effect now that the operation would
// take away, each with the operation that wrote it. The caller compares those operations' actors
// with the proposer (`other_writer`, §2.1: an actor is the head event's, which the judge does not
// see, so it returns operations and the write path reads their actors).
//
// - A revoke: the field values in effect in its range (a whole row on an event table or a table
//   without time; on a state table only the stretches inside the revoked interval).
// - An undo of `n`: what of `n` is still in effect (its values; where `n` is a revoke, what it keeps
//   revoked, a gap), and the later writes whose result a reader would see change (by the result,
//   not by ④: §2 "后来的写入按结果比"), as `awaitingImpact` lists them.
//
// A schema switch's constant (`schemaConst`) is no principal's contribution: never listed (§2.1).

import type { BizPoint, OpNumber } from "@fluxvita/saveslot-contract-core";
import { bounds, canonical, type Interval, type IntervalSet, WHOLE } from "../time/index.ts";
import { edgeSources, endOrigins, endSources } from "./ends.ts";
import { awaitingImpact, type ImpactEntry, scopeSources, uniq } from "./items.ts";
import type { ItemRef, JudgeInput, Judgement, OpRecord } from "./model.ts";
import { undoResult } from "./revert.ts";
import { effective, type Item, type Limit, type RowState, refKey, refOf } from "./state.ts";

/**
 * Tests only: write removal entries, an undo proposal's `scope_valid`, and the stretches a
 * high-impact write would overwrite, as releases before 0.5.1 did, without the contributions that
 * cut them or the proposal's items at its edges.
 */
let removalOwnDepsOnly = false;
export function removalOwnDepsOnlyForTests(on: boolean): void {
  removalOwnDepsOnly = on;
}
/** Whether entries are written as releases before 0.5.1 wrote them (tests only). */
export const removalOwnDepsOnlyNow = (): boolean => removalOwnDepsOnly;

function withEnds(
  state: RowState,
  at: Limit,
  e: ImpactEntry,
  revoke: { readonly area: IntervalSet; readonly items: readonly ItemRef[] } | null,
): ImpactEntry {
  if (removalOwnDepsOnly) return e;
  if (e.kind !== "overwritten_segment" || e.valid === undefined || e.field === "existence")
    return e;
  if (e.op === undefined) return e;
  const from = endSources(
    state,
    at,
    { field: e.field, valid: e.valid, op: e.op, gap: e.gap === true },
    revoke,
  );
  return { ...e, deps: uniq([...e.deps, ...from]) };
}

/** Adjacent entries of one writer on one field, merged (the stretches a reader sees as one). */
function merged(es: readonly ImpactEntry[]): ImpactEntry[] {
  const out: ImpactEntry[] = [];
  for (const e of es) {
    const last = out.at(-1);
    if (
      e.kind === "overwritten_segment" &&
      last?.kind === "overwritten_segment" &&
      last.field === e.field &&
      last.op === e.op &&
      last.gap === e.gap &&
      last.valid !== undefined &&
      e.valid !== undefined &&
      last.valid.to === e.valid.from
    ) {
      out[out.length - 1] = { ...last, valid: { from: last.valid.from, to: e.valid.to } };
      continue;
    }
    out.push(e);
  }
  return out;
}

/** The stretches a field shows in `valid` at `at` that `keep` selects, merged where adjacent. */
function shown(
  state: RowState,
  valid: IntervalSet,
  at: Limit,
  keep: (by: Item) => boolean,
  edge: { readonly area: IntervalSet; readonly items: readonly ItemRef[] } | null = null,
): ImpactEntry[] {
  const out: ImpactEntry[] = [];
  for (const f of state.table.fields) {
    for (const seg of state.piecesIn(valid)) {
      const s = state.fieldState(f, seg, at);
      if (s.kind !== "value" || s.by.schemaConst !== undefined || !keep(s.by)) continue;
      const last = out[out.length - 1];
      if (
        state.isState &&
        last?.kind === "overwritten_segment" &&
        last.field === f &&
        last.op === s.by.op &&
        last.valid !== undefined &&
        last.valid.to === seg.from
      ) {
        out[out.length - 1] = { ...last, valid: { from: last.valid.from, to: seg.to } };
        continue;
      }
      out.push({
        kind: "overwritten_segment",
        field: f,
        ...(state.isState ? { valid: seg } : {}),
        value: s.by.content.kind === "value" ? s.by.content.value : null,
        op: s.by.op,
        deps: [refOf(s.by)],
      });
    }
  }
  return out.map((e) => withEnds(state, at, e, edge));
}

/** What a revoke over `valid` (the whole row when not on a state table) would remove at `at`. */
export function removedByRevoke(
  state: RowState,
  valid: IntervalSet,
  at: Limit,
  revoke: readonly ItemRef[] = [],
): ImpactEntry[] {
  return shown(state, valid, at, () => true, { area: valid, items: revoke });
}

/**
 * The operations whose stretches are `n`'s for an undo of `n`: `n`, and the confirmations that put
 * an awaiting `n` in effect (decision record §2.1). Selected by the proposing write; the writer of a
 * stretch is still the operation that put it in effect, so a confirmed write is the confirmer's.
 */
export function opsOf(state: RowState, n: OpNumber): ReadonlySet<OpNumber> {
  const events = new Set(state.records.filter((r) => r.op === n).map((r) => r.event));
  const ops = new Set<OpNumber>([n]);
  for (const r of state.records) if (r.kind === "confirm" && events.has(r.target)) ops.add(r.op);
  return ops;
}

/**
 * What an undo of `n` judged as `j` would remove: `n`'s stretches still in effect (values, and the
 * gaps a revoke `n` keeps), then the later writes whose result changes. `n`'s stretches include
 * those a confirmation of `n` put in effect (`opsOf`), each listed with that confirmation as writer.
 *
 * On a state table a gap is all the revoke holds on a field: whose revoke it is does not depend on
 * what comes back. The item shows only where the field gets a value back (`shows`; 09 §5.8), so
 * one that gets none has no entry, and each starts where the value does, though the revoke of a
 * whole entity has no start.
 */
export function removedByUndo(
  state: RowState,
  j: Pick<Judgement, "record">,
  n: OpNumber,
  at: Limit,
  shows = false,
): ImpactEntry[] {
  const ops = opsOf(state, n);
  const own = state.items.filter((x) => ops.has(x.op) && effective(x.status) && state.sees(x, at));
  const valid = own.flatMap((x) => x.valid as IntervalSet);
  const values = shown(state, valid, at, (by) => ops.has(by.op), null);
  const gaps: ImpactEntry[] = [];
  for (const x of own) {
    if (x.target !== "existence" || x.content.kind !== "revoke") continue;
    if (!state.isState) {
      if (state.revokedBy(at).includes(x.op))
        gaps.push({
          kind: "overwritten_segment",
          field: "existence",
          value: null,
          gap: true,
          op: x.op,
          deps: [refOf(x)],
        });
      continue;
    }
    // A state table: each field's stretch without a value that `n` left (09 §5.8 `gap`).
    for (const f of state.table.fields) {
      for (const seg of state.piecesIn(x.valid)) {
        const s = state.fieldState(f, seg, at);
        if (s.kind !== "hole" || s.by.op !== x.op) continue;
        gaps.push({
          kind: "overwritten_segment",
          field: f,
          valid: seg,
          value: null,
          gap: true,
          op: x.op,
          deps: [refOf(x)],
        });
      }
    }
  }
  // Written piece by piece before 0.5.1 (the old-format switch keeps that, for tests).
  const ended = removalOwnDepsOnly
    ? gaps
    : shows && state.isState
      ? merged(gaps).flatMap((e) => givenBack(state, j.record, e, at))
      : merged(gaps).map((e) => withEnds(state, at, e, null));
  // Only the later writes are taken from `awaitingImpact`: they are read from the record alone.
  const later = awaitingImpact(state, { record: j.record, overwritten: [] }).filter(
    (e) => e.kind === "reverted_write",
  );
  return [...values, ...ended, ...later];
}

/**
 * Of a gap `e` an undo (`record`) would fill, the stretches its field gets a value back on, cleared
 * to null included. An end that is the gap's own comes from what `withEnds` says. One inside it is
 * where a value begins or ends once the undo is in effect: it comes from the contributions in
 * effect then on either side that have the day as an end, and from those that keep a part of what
 * is taken back out (`scopeSources`), each followed to the write that stated it.
 */
function givenBack(state: RowState, record: OpRecord, e: ImpactEntry, at: Limit): ImpactEntry[] {
  if (e.kind !== "overwritten_segment" || e.valid === undefined || e.field === "existence")
    return [e];
  if (record.kind !== "undo" || record.revert.before === undefined) return [];
  const { field, valid: gap } = e;
  const { entries, before } = record.revert;
  const { after, afterAt } = undoResult(state, record, { entries, before });
  const shownBy = (seg: Interval): Item | undefined => {
    const s = after.fieldState(field, seg, afterAt);
    return s.kind === "none" ? after.noValueBy(field, seg, afterAt) : s.by;
  };
  const back = canonical(
    after.piecesIn([gap]).filter((s) => after.fieldState(field, s, afterAt).kind === "value"),
  );
  // A write that fills a part of the gap keeps every field's old value out of it, its own or not.
  const keepers = scopeSources(state, entries, back, at);
  const kept = (points: readonly Interval["from"][]) => edgeSources(state, back, keepers, points);
  return back.map((v) => {
    const own = { from: v.from === gap.from ? v.from : null, to: v.to === gap.to ? v.to : null };
    const named = withEnds(state, at, { ...e, valid: own }, null);
    const inner = [v.from, v.to].filter((p) => p !== null && !bounds([own], p));
    const givers = inner.flatMap((p) =>
      after
        .pieces()
        .filter((s) => bounds([s], p as BizPoint))
        .map(shownBy)
        .filter((x): x is Item => x !== undefined && bounds(x.valid, p as BizPoint)),
    );
    // The undo's own write-backs are in no event yet: what gave them the day is named besides.
    const ends = endOrigins(after, [...givers.map(refOf), ...kept(inner)], inner).filter(
      (r) => r.event !== record.event,
    );
    return { ...e, valid: v, deps: uniq([...(named.deps ?? []), ...ends]) };
  });
}

/** The operations whose stretches `removed` lists (gaps by the revoke that left them). */
export const writersOf = (removed: readonly ImpactEntry[]): OpNumber[] =>
  [...new Set(removed.flatMap((e) => (e.op !== undefined ? [e.op] : [])))].sort((a, b) => a - b);

/**
 * The stretches in effect at `at` on the places `removed` lists where an earlier op of the request
 * (`cur`) has changed them, whoever wrote them: each field's values and the gaps revokes leave
 * there, and on an event table or a table without time the revokes keeping the row revoked. A later
 * write (`reverted_write`) counts on its items' places.
 */
function inEffectWhere(
  state: RowState,
  removed: readonly ImpactEntry[],
  at: Limit,
  cur: Limit,
): ImpactEntry[] {
  const places: { target: Item["target"]; valid: IntervalSet }[] = [];
  for (const e of removed) {
    if (e.kind === "overwritten_segment") {
      places.push({ target: e.field, valid: e.valid !== undefined ? [e.valid] : [WHOLE] });
      continue;
    }
    const keys = new Set(e.deps.map(refKey));
    for (const x of state.items)
      if (keys.has(refKey(refOf(x)))) places.push({ target: x.target, valid: x.valid });
  }
  const out: ImpactEntry[] = [];
  for (const p of places) {
    if (p.target === "existence" && !state.isState) {
      const still = new Set(state.revokedBy(cur));
      for (const op of state.revokedBy(at))
        if (!still.has(op))
          out.push({
            kind: "overwritten_segment",
            field: "existence",
            value: null,
            gap: true,
            op,
            deps: [],
          });
      continue;
    }
    const fields = p.target === "existence" ? state.table.fields : [p.target];
    for (const f of fields) {
      for (const seg of state.piecesIn(state.isState ? p.valid : [WHOLE])) {
        const s = state.fieldState(f, seg, at);
        if (s.kind === "none" || s.by.schemaConst !== undefined) continue;
        const c = state.fieldState(f, seg, cur);
        if (c.kind !== "none" && refKey(refOf(c.by)) === refKey(refOf(s.by))) continue;
        out.push({
          kind: "overwritten_segment",
          field: f,
          ...(state.isState ? { valid: seg } : {}),
          value: null,
          ...(s.kind === "hole" ? { gap: true as const } : {}),
          op: s.by.op,
          deps: [refOf(s.by)],
        });
      }
    }
  }
  return out;
}

/**
 * What the undo or revoke `input`, judged as `j`, would remove, for `other_writer`: nothing when it
 * takes effect nowhere (a candidate, a no-op).
 *
 * - `removes`: the stretches it takes away where it runs (what the item's impact lists), then
 *   those in effect on the same places when the request began (§2 "同一次请求里前面的 op": an
 *   undo and a revoke alike, so a request cannot first overwrite another's values and then undo or
 *   revoke what took their place).
 * - `judgeOnly`: an undo of a revert `n` whose registrations are still in effect (§2 "n 是一次回掉
 *   时，它写回的项，含只做登记的"): `n` itself, as the writer of what it only registered. Counted in
 *   the judgement, not listed in the impact (§3: registrations have no value to list). What a
 *   confirmation of `n` registered counts with that confirmation as writer (`opsOf`).
 */
export function removedBy(
  state: RowState,
  j: Pick<Judgement, "record">,
  input: Pick<JudgeInput, "kind" | "op" | "index"> & { readonly target?: unknown },
): { readonly removes: ImpactEntry[]; readonly judgeOnly: OpNumber[] } {
  const none = { removes: [], judgeOnly: [] };
  if (input.kind !== "undo" && input.kind !== "revoke") return none;
  const r = j.record;
  if (r.kind !== "undo" && r.kind !== "revoke") return none;
  const live = r.items.filter((x) => x.status === "applied" || x.status === "awaiting");
  if (live.length === 0) return none;
  const curAt: Limit = { upTo: input.op - 1, request: { op: input.op, below: input.index } };
  const startAt: Limit = { upTo: input.op - 1 };
  let now: ImpactEntry[];
  let before: ImpactEntry[];
  const judgeOnly: OpNumber[] = [];
  if (input.kind === "undo") {
    const n = input.target as OpNumber;
    now = removedByUndo(state, j, n, curAt);
    before = [...removedByUndo(state, j, n, startAt), ...inEffectWhere(state, now, startAt, curAt)];
    const ops = opsOf(state, n);
    for (const at of [curAt, startAt])
      for (const x of state.items)
        for (const g of state.registrations(x, at))
          if (ops.has(g.op) && !judgeOnly.includes(g.op)) judgeOnly.push(g.op);
    judgeOnly.sort((a, b) => a - b);
  } else {
    const valid = live.flatMap((x) => x.valid as IntervalSet);
    now = removedByRevoke(state, valid, curAt);
    before = removedByRevoke(state, valid, startAt);
  }
  const key = (e: ImpactEntry) =>
    JSON.stringify([e.kind, e.op, "field" in e ? e.field : "", "valid" in e ? e.valid : ""]);
  const seen = new Set(now.map(key));
  const extra: ImpactEntry[] = [];
  for (const e of before) {
    if (seen.has(key(e))) continue;
    seen.add(key(e));
    extra.push(e);
  }
  return { removes: [...now, ...extra], judgeOnly };
}

/**
 * What one of the four resolutions takes away (§2, the rows for `take_candidate`, `take_previous` and
 * a flagged item's `revoke`), by comparing the row before (`before` at `atBefore`) with the row after
 * the resolution (`after` at `atAfter`): the operations whose stretches in effect before are gone
 * after. A value counts when `values` says so and it is no longer shown by the same item: a
 * candidate that is a modification only overwrites values, an ordinary change of value (§2 "采纳修改
 * 候选"). A revoke in effect counts when `lifts` says so and it is no longer in effect (a gap that has
 * a value again, a row that exists again). A schema switch's constant is no one's.
 */
export function removedByChange(
  before: RowState,
  after: RowState,
  atBefore: Limit,
  atAfter: Limit,
  o: { readonly values: "any_change" | "to_no_value"; readonly lifts: boolean },
): OpNumber[] {
  const out = new Set<OpNumber>();
  const same = (x: Item, y: Item) => x.event === y.event && x.target === y.target && x.k === y.k;
  for (const f of before.table.fields) {
    for (const piece of before.piecesIn([WHOLE])) {
      for (const seg of after.piecesIn([piece])) {
        const b = before.fieldState(f, seg, atBefore);
        const a = after.fieldState(f, seg, atAfter);
        if (b.kind === "value" && b.by.schemaConst === undefined) {
          const kept = a.kind === "value" && same(a.by, b.by);
          const counts = o.values === "any_change" ? !kept : a.kind !== "value";
          if (counts) out.add(b.by.op);
        } else if (b.kind === "hole" && o.lifts && !(a.kind === "hole" && same(a.by, b.by))) {
          out.add(b.by.op);
        }
      }
    }
  }
  if (!before.isState && o.lifts) {
    const still = new Set(after.revokedBy(atAfter));
    for (const r of before.revokedBy(atBefore)) if (!still.has(r)) out.add(r);
  }
  return [...out].sort((x, y) => x - y);
}

/**
 * What the undo or revoke `record` would remove where it stands in `state` (the state before it), as
 * `removedBy` judges it when written: for a deletion's replay, which judges `other_writer` again on
 * the state after the deletion (decision record undo-of-another-writer-by-policy.md §4).
 */
export function removedByRecord(
  state: RowState,
  record: OpRecord,
): { readonly removes: ImpactEntry[]; readonly judgeOnly: OpNumber[] } {
  if (record.kind === "revoke") return removedBy(state, { record }, record);
  if (record.kind !== "undo" || record.revert.before === undefined)
    return { removes: [], judgeOnly: [] };
  return removedBy(state, { record }, { ...record, target: record.revert.before });
}
