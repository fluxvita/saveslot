// `settle` of a state table goes along the timeline once; here it is held to the rule written out
// piece by piece, each asking every item (`pieceByPiece`, which shares nothing with it but the
// types and the interval helpers), on random items: the same rows and cells, in the same order.
// And its cost: in proportion to the items, not to their square.

import type { BizPoint, FieldId } from "@fluxvita/saveslot-contract-core";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import {
  canonical,
  cut,
  cutPoints,
  type Interval,
  type IntervalSet,
  interval,
  within,
} from "../time/index.ts";
import {
  type BusinessRow,
  type Cell,
  type ItemKey,
  type Settled,
  type SettleItem,
  type SettleTable,
  settle,
} from "./settle.ts";

vi.setConfig({ testTimeout: 60_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 50_000, markInterruptAsFailure: true });

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const keyOf = (x: SettleItem): ItemKey => ({ event: x.event, target: x.target, k: x.k });

/** The rule of settle.ts's head, asked of every item on every piece. */
function pieceByPiece(table: SettleTable, items: readonly SettleItem[]): Settled {
  const giving = (f: FieldId, piece: Interval): SettleItem | undefined => {
    let best: SettleItem | undefined;
    for (const x of items) {
      const gives =
        x.content.kind === "revoke" ||
        (x.target === f && (x.content.kind === "value" || x.content.kind === "no_value"));
      if (x.status !== "applied" || !gives || !within(piece, x.valid)) continue;
      if (x.reverted.some((r) => within(piece, r.valid))) continue;
      if (best === undefined || x.event > best.event) best = x;
    }
    return best;
  };
  const rows: BusinessRow[] = [];
  const cells: Cell[] = [];
  const push = (c: Cell & { valid: Interval }) => {
    const i = cells.findLastIndex((x) => x.field === c.field);
    const { valid, ...what } = cells[i] ?? {};
    const { valid: _, ...now } = c;
    if (valid !== undefined && valid.to === c.valid.from && same(what, now)) {
      cells[i] = { ...c, valid: { from: valid.from, to: c.valid.to } };
    } else cells.push(c);
  };
  const ends = items.flatMap((x) => [x.valid, ...x.reverted.map((r) => r.valid)]);
  for (const piece of cut(cutPoints(ends))) {
    const by = table.fields.map((f) => [f, giving(f, piece)] as const);
    const valued = (x: SettleItem | undefined) => x?.content.kind === "value";
    const of = (f: FieldId) => by.find(([g]) => g === f)?.[1];
    const has =
      by.some(([, x]) => valued(x) && x?.constant === true) ||
      (table.required.length > 0
        ? table.required.every((f) => valued(of(f)))
        : by.some(([, x]) => valued(x)) ||
          (table.gone ?? []).some((f) => valued(giving(f, piece))));
    if (has) {
      const values: Record<FieldId, BusinessRow["values"][FieldId]> = {};
      for (const [f, x] of by) {
        const value = x?.content.kind === "value" ? x.content.value : null;
        values[f] = value;
        const giver = x !== undefined && x.content.kind !== "revoke" ? keyOf(x) : null;
        push({ field: f, valid: piece, value, by: giver });
      }
      const last = rows.at(-1);
      if (last?.valid !== undefined && last.valid.to === piece.from && same(last.values, values)) {
        rows[rows.length - 1] = { ...last, valid: { from: last.valid.from, to: piece.to } };
      } else rows.push({ valid: piece, revoked: false, values });
      continue;
    }
    let revoke: SettleItem | undefined;
    for (const f of table.required.length > 0 ? table.required : table.fields) {
      const x = of(f);
      if (x?.content.kind === "no_value")
        push({ field: f, valid: piece, value: null, noValue: true, by: keyOf(x) });
      if (x?.content.kind === "revoke" && (revoke === undefined || x.event > revoke.event))
        revoke = x;
    }
    if (
      revoke !== undefined &&
      items.some((x) => x.target !== "existence" && within(piece, x.valid))
    )
      push({ field: "existence", valid: piece, value: null, revoked: true, by: keyOf(revoke) });
  }
  return { rows, cells };
}

const day = (n: number) =>
  new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10) as BizPoint;
const F = ["f1", "f2", "f3"] as FieldId[];

const span: fc.Arbitrary<Interval> = fc
  .record({
    from: fc.option(fc.integer({ min: 0, max: 12 }), { freq: 6 }),
    days: fc.option(fc.integer({ min: 1, max: 6 }), { freq: 3 }),
  })
  .map(({ from, days }) => ({
    from: from === null ? null : day(from),
    to: days === null ? null : day((from ?? 0) + days),
  }));
const set = (min: number, max: number): fc.Arbitrary<IntervalSet> =>
  fc.array(span, { minLength: min, maxLength: max }).map(canonical);

/** Not only what a log can hold: ties of an event, items with no interval, several registrations. */
const item: fc.Arbitrary<SettleItem> = fc
  .record({
    event: fc.integer({ min: 1, max: 14 }),
    target: fc.constantFrom(...F, "gone" as FieldId),
    k: fc.integer({ min: 0, max: 2 }),
    status: fc.constantFrom("applied" as const, "applied" as const, "corroborated" as const),
    valid: fc.oneof({ weight: 8, arbitrary: set(1, 1) }, { weight: 2, arbitrary: set(0, 3) }),
    kind: fc.constantFrom("value", "value", "value", "no_value", "uncovered", "revoke", "restore"),
    value: fc.constantFrom("a", "b", null),
    constant: fc.integer({ min: 0, max: 9 }),
    reverted: fc.oneof(
      { weight: 3, arbitrary: fc.constant<IntervalSet[]>([]) },
      { weight: 1, arbitrary: fc.array(set(1, 2), { minLength: 1, maxLength: 2 }) },
    ),
  })
  .map(({ kind, value, constant, reverted, target, ...x }) => ({
    ...x,
    target: kind === "revoke" || kind === "restore" ? ("existence" as const) : target,
    content: (kind === "value" ? { kind, value } : { kind }) as SettleItem["content"],
    reverted: reverted.map((valid, i) => ({ op: (20 + i) as SettleItem["event"], valid })),
    ...(kind === "value" && constant === 0 ? { constant: true as const } : {}),
  })) as fc.Arbitrary<SettleItem>;

const TABLES: readonly (readonly [string, SettleTable])[] = [
  ["one required field", { kind: "state", fields: F, required: [F[1] as FieldId] }],
  ["two required fields", { kind: "state", fields: F, required: F.slice(0, 2) }],
  ["no required field", { kind: "state", fields: F, required: [] }],
  [
    "no required field, one dropped",
    { kind: "state", fields: F, required: [], gone: ["gone" as FieldId] },
  ],
];

describe("settle goes along a state table's timeline", () => {
  it.each(TABLES)("the same rows and cells as piece by piece: %s", (_, table) => {
    const seen = { samples: 0, gap: 0, reverted: 0, revoked: 0, joined: 0 };
    fc.assert(
      fc.property(fc.array(item, { maxLength: 24, size: "max" }), (items) => {
        const s = settle(table, items);
        expect(s).toEqual(pieceByPiece(table, items));
        seen.samples++;
        if (s.rows.some((r, i) => i > 0 && s.rows[i - 1]?.valid?.to !== r.valid?.from)) seen.gap++;
        if (s.cells.some((c) => c.revoked === true)) seen.revoked++;
        if (s.rows.length < s.cells.filter((c) => c.field === F[1]).length) seen.joined++;
        const giver = new Set(s.cells.map((c) => JSON.stringify(c.by)));
        if (items.some((x) => x.reverted.length > 0 && giver.has(JSON.stringify(keyOf(x)))))
          seen.reverted++;
      }),
      { numRuns: propRuns(1500) },
    );
    if (process.env["JUDGE_STATS"]) console.log(JSON.stringify(seen));
    for (const k of ["gap", "reverted", "revoked", "joined"] as const)
      expect(seen[k] / seen.samples, k).toBeGreaterThan(0.02);
  });

  /** How often an item's interval is asked for, with `n` writes each starting a day after the last. */
  const asked = (n: number, of: (t: SettleTable, items: readonly SettleItem[]) => Settled) => {
    let reads = 0;
    const items = Array.from({ length: n }, (_, i) => {
      const valid = interval(day(i));
      return {
        event: i + 1,
        target: F[1],
        k: 0,
        status: "applied",
        content: { kind: "value", value: String(i) },
        reverted: i === 3 ? [{ op: 5, valid: interval(day(3), day(4)) }] : [],
        get valid() {
          reads++;
          return valid;
        },
      } as SettleItem;
    });
    const table = { kind: "state", fields: F, required: [F[1] as FieldId] } as const;
    // The write reverted on its only day gives no row.
    expect(of(table, items).rows).toHaveLength(n - 1);
    return reads;
  };

  it("asks for the items' intervals in proportion to the items, not their square", () => {
    const [a, b] = [asked(100, settle), asked(200, settle)];
    expect(a).toBeGreaterThan(0);
    expect(b / a).toBeLessThan(2.2);
    // The count tells the two apart: piece by piece it is four times as many.
    expect(asked(200, pieceByPiece) / asked(100, pieceByPiece)).toBeGreaterThan(3.5);
  });
});
