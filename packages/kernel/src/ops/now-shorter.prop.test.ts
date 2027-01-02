// Which values not deleted are read on fewer days, whose they are and why (./now-shorter.ts),
// against the same worked out day by day from the reference evaluator: its items and gaps before
// and after the deletion, and the operations. Nothing of the kernel's states is asked, and the
// reasons are told by 03-deletion «What the preview and the receipt must state» as it is written.
// Random histories, with two shapes put in that these seldom make: a value said twice, a later one
// on part of it undone; and an undo that waits and takes effect with the deletion. Not here: the
// constants of schema switches, which these histories have none of.

import type { BizPoint, FieldId } from "@fluxvita/saveslot-contract-core";
import {
  type Evaluation,
  evaluateLog,
  type ItemResult,
  type Op,
} from "@fluxvita/saveslot-reference";
import {
  citedSources,
  DAYS,
  enoughSamples,
  propRuns,
  STATE,
} from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { expect, it, vi } from "vitest";
import { replayDeletion } from "../judge/replay-deletion.ts";
import {
  type Decision,
  deletedContributions,
  judged,
  scenario,
} from "../judge/scenarios.fixture.ts";
import { RowState } from "../judge/state.ts";
import { nowShorter } from "./now-shorter.ts";

vi.setConfig({ testTimeout: 260_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 240_000, markInterruptAsFailure: true });
const SEED = process.env["PROP_SEED"] === undefined ? undefined : Number(process.env["PROP_SEED"]);
const RUNS = propRuns(600);
const REPLAY = {
  numRuns: RUNS,
  ...(SEED !== undefined ? { seed: SEED } : {}),
  ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
};

type Day = string | null;
type Spans = readonly { readonly from: string | null; readonly to: string | null }[];
const on = (v: Spans, day: Day): boolean =>
  v.some((x) =>
    day === null
      ? x.from === null
      : (x.from === null || x.from <= day) && (x.to === null || day < x.to),
  );
const inEffect = (x: ItemResult): boolean => x.status === "applied" || x.status === "corroborated";
const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * What lies on a field on a day: the last item applied there and not taken back. One that only said
 * the value again gives nothing. A revoke is lifted on these tables only by being taken back
 * itself, not by another one's restore.
 */
function lying(ev: Evaluation, f: FieldId, day: Day): ItemResult | undefined {
  const there = ev.items
    .filter(
      (x) =>
        x.status === "applied" &&
        on(x.valid, day) &&
        !x.registrations.some((r) => on(r.valid, day)),
    )
    .toSorted((a, b) => b.op - a.op || b.event - a.event);
  return there.find(
    (x) =>
      (x.target === f && (x.content.kind === "value" || x.content.kind === "noValue")) ||
      x.content.kind === "revoke",
  );
}
const valueGiven = (x: ItemResult | undefined): unknown =>
  x?.content.kind === "value" && x.content.value !== null ? x.content.value : undefined;

/** An item, and those its value was carried from, the one that said it last. */
function route(ev: Evaluation, x: ItemResult): ItemResult[] {
  const from = x.carried?.[0];
  const next = ev.items.find(
    (y) => y.event === from?.event && y.target === from.target && y.k === from.k,
  );
  return next === undefined ? [x] : [x, ...route(ev, next)];
}

interface Lost {
  readonly by: number;
  readonly reason: string;
}
/** Who loses the value of a field on a day, and why. */
function lostOn(
  ops: readonly Op[],
  before: Evaluation,
  after: Evaluation,
  gone: ReadonlySet<string>,
  f: FieldId,
  day: Day,
): Lost[] {
  const gap = (ev: Evaluation) => on(ev.gaps, day);
  const was = gap(before) ? undefined : lying(before, f, day);
  const value = valueGiven(was);
  if (was === undefined || value === undefined) return [];
  const top = lying(after, f, day);
  const kept = sameValue(valueGiven(top), value);
  if (kept && !gap(after)) return [];
  const isGone = (x: ItemResult) => gone.has(`${x.event}/${x.target}`);
  const way = route(before, was);
  const first = way.at(-1) as ItemResult;
  const ways = !way.some(isGone)
    ? [way]
    : before.items
        .filter(
          (x) =>
            x.status === "corroborated" &&
            x.target === f &&
            x.event > first.event &&
            sameValue(valueGiven(x), value) &&
            on(x.valid, day) &&
            !x.registrations.some((r) => on(r.valid, day)) &&
            !isGone(x),
        )
        .map((x) => [x]);
  return ways.map((steps) => {
    const said = steps.at(-1) as ItemResult;
    const own = after.items.filter((x) => x.event === said.event && x.target === said.target);
    const stands = own.some((x) => inEffect(x) && on(x.valid, day));
    const reason = (): string => {
      if (kept) return "no_required_value";
      if (stands || steps.length > 1) {
        if (top?.content.kind === "revoke") return "revoked";
        if (top?.content.kind === "value") return "covered";
        if (stands || (top !== undefined && !steps.some((x) => x.event === top.event)))
          return "undone";
      }
      const waits = own.filter((x) => !inEffect(x) && x.status !== "dropped" && on(x.valid, day));
      if (waits.length > 0) return waits.every((x) => x.closed) ? "closed_with_item" : "undecided";
      const noEnd = steps.some((x) => {
        const o = ops.find((y) => y.event === x.event);
        return (
          o?.kind === "write" &&
          (o.valid === undefined ||
            o.valid === "corrected_span" ||
            o.valid.to.mode === "next_change")
        );
      });
      const elsewhere = after.items.some(
        (x) => inEffect(x) && steps.some((y) => y.event === x.event && y.target === x.target),
      );
      return noEnd && elsewhere ? "end_recomputed" : "judged_again";
    };
    return { by: said.event, reason: reason() };
  });
}

const given = (value: BizPoint) => ({ mode: "given" as const, value });
const writing = (n: number, f: FieldId, value: string, from: number, to?: number): Op =>
  ({
    kind: "write",
    op: n * 10,
    event: n * 10 + 1,
    seen: (n - 1) * 10,
    valid: {
      from: given(DAYS[from] as BizPoint),
      to: to === undefined ? { mode: "next_change" } : given(DAYS[to] as BizPoint),
    },
    fields: { [f]: { value, sources: [`S${n}`], explicit: true } },
    acknowledge: ["overwrite"],
  }) as unknown as Op;
const undoing = (n: number, of: number, acknowledge: boolean): Op =>
  ({
    kind: "undo",
    op: n * 10,
    event: n * 10 + 1,
    seen: (n - 1) * 10,
    target: of * 10,
    ...(acknowledge ? { acknowledge: ["overwrite"] } : {}),
  }) as unknown as Op;
const day = fc.nat({ max: 3 });
/** S1 says a value, S3 says it again, S4 another on part of it, undone; S2 writes the other field. */
const saidAgain = fc
  .tuple(day, day, day, day)
  .map(([a, b, c, d]) => [
    writing(1, "f2" as FieldId, "1", a),
    writing(2, "f3" as FieldId, "1", b),
    writing(3, "f2" as FieldId, "1", c),
    writing(4, "f2" as FieldId, "2", d, d + 1),
    undoing(5, 4, true),
  ]);
/** S3 writes a field under two values of the other; the undo of it waits, or not. */
const waiting = fc
  .tuple(day, day, day, fc.boolean())
  .map(([a, b, c, ack]) => [
    writing(1, "f2" as FieldId, "1", a),
    writing(2, "f2" as FieldId, "2", b),
    writing(3, "f3" as FieldId, "1", c),
    undoing(4, 3, ack),
  ]);

/** Days lost, by reason. */
const seen: Record<string, number> = {};
const check = (
  ops: readonly Op[],
  decisions: readonly Decision[],
  pick: number,
  required: boolean,
  only?: readonly string[],
) => {
  const schema = required ? STATE : { ...STATE, required: [] };
  const { table, steps } = judged(schema, ops, decisions);
  const kept = steps.map((x) => x.op);
  const cited = citedSources(kept);
  fc.pre(cited.length > 0);
  const deleted = new Set(
    only !== undefined
      ? only
      : [
          cited[pick % cited.length] as string,
          cited[Math.floor(pick / 7) % cited.length] as string,
        ],
  );
  const last = Math.max(...kept.map((o) => Math.max(o.op, o.event)));
  const before = evaluateLog(schema, kept).final;
  const after = evaluateLog(schema, [
    ...kept,
    { kind: "deletion", op: last + 1, id: "pi_x", sources: [...deleted] },
  ]).final;
  const records = steps.map((x) => x.judgement.record);
  const gone = deletedContributions(kept, deleted, true);
  const list = nowShorter(
    table.fields,
    new RowState(table, records),
    replayDeletion(table, records, gone).state,
    gone,
    [],
  );
  const days: Day[] = [
    null,
    ...new Set(
      [before, after]
        .flatMap((ev) => [
          ...ev.gaps,
          ...ev.items.flatMap((x) => [...x.valid, ...x.registrations.flatMap((r) => r.valid)]),
        ])
        .flatMap((v) => [v.from, v.to])
        .filter((d) => d !== null),
    ),
  ];
  const byWrite = (a: Lost, b: Lost) => a.by - b.by;
  for (const f of table.fields)
    for (const d of days) {
      const want = lostOn(kept, before, after, gone, f, d).sort(byWrite);
      const got = list
        .filter((e) => e.fields.has(f))
        .flatMap((e) =>
          e.lost
            .filter((l) => on([l.valid], d))
            .map((l) => ({ by: "seq" in e.from ? e.from.seq : -1, reason: l.reason })),
        )
        .sort(byWrite);
      expect({ f, d, lost: got }).toEqual({ f, d, lost: want });
      for (const x of want) seen[x.reason] = (seen[x.reason] ?? 0) + 1;
    }
};

it("random histories: the same days, writes and reasons", () => {
  fc.assert(
    fc.property(scenario(true), fc.nat(), fc.boolean(), ({ ops, decisions }, pick, required) => {
      check(ops, decisions, pick, required);
    }),
    REPLAY,
  );
});

// Found at seed 394241216: one revoke written back twice, by the undo of its undo, once with the
// deletion. The second undo restores what it took back itself; the other write-back still covers.
it("a revoke two undos brought back: covered by the one left", () => {
  const revoke = (n: number, to: number, source: string): Op =>
    ({
      kind: "revoke",
      op: n * 10,
      event: n * 10 + 1,
      seen: (n - 1) * 10,
      valid: { from: given(DAYS[0] as BizPoint), to: given(DAYS[to] as BizPoint) },
      validSources: [source],
    }) as unknown as Op;
  const f2 = "f2" as FieldId;
  const ops = [
    {
      ...writing(1, f2, "1", 0),
      valid: { from: given("2026-10-01" as BizPoint), to: { mode: "open" } },
    } as unknown as Op,
    revoke(2, 3, "S2"),
    writing(3, f2, "5", 1, 2),
    undoing(4, 3, true),
    undoing(5, 2, true),
    writing(6, f2, "6", 0, 1),
    undoing(7, 5, false),
    revoke(8, 1, "S8"),
    undoing(9, 2, false),
  ];
  for (const required of [true, false]) {
    const met = seen["revoked"] ?? 0;
    check(ops, [], 0, required, ["S3", "S6"]);
    expect(seen["revoked"]).toBeGreaterThan(met);
  }
});

// Found at seed -1315350640: the fourth write says the first one's value again between two others,
// its ends taken from candidates. In between, the value is the first one's.
it("a value said again between what a decision put in effect: lost as the one that gives it", () => {
  const f2 = "f2" as FieldId;
  const from = (o: Op, start: string, more: object = {}): Op =>
    ({
      ...o,
      valid: { from: given(start as BizPoint), to: { mode: "open" } },
      ...more,
    }) as unknown as Op;
  const ops = [
    from(writing(1, f2, "1", 0), "2026-10-01"),
    writing(2, f2, "2", 0, 1),
    writing(3, f2, "2", 3, 4),
    { ...writing(4, f2, "1", 0, 4), seen: 10, acknowledge: undefined } as unknown as Op,
    {
      kind: "resolve",
      op: 50,
      event: 51,
      decision: "take_candidate",
      candidates: [41],
      take: 41,
      unit: f2,
    } as unknown as Op,
    from(writing(6, f2, "9", 1), DAYS[1] as string, { seen: 20, acknowledge: undefined }),
  ];
  const met = seen["covered"] ?? 0;
  check(ops, [], 0, false, ["S3"]);
  expect(seen["covered"]).toBeGreaterThan(met);
});

it("a value said again, a later one on part of it undone", () => {
  fc.assert(
    fc.property(saidAgain, fc.boolean(), (ops, required) => check(ops, [], 0, required, ["S1"])),
    REPLAY,
  );
});

it("an undo that waits, and takes effect with the deletion", () => {
  fc.assert(
    fc.property(waiting, fc.boolean(), (ops, required) => check(ops, [], 0, required, ["S1"])),
    REPLAY,
  );
  // The two shapes above reach these, whatever the random histories do.
  if (!enoughSamples({ check: "the reasons the shapes reach", needs: 200, runs: RUNS })) return;
  for (const reason of ["no_required_value", "end_recomputed", "covered", "undone"])
    expect({ reason, met: (seen[reason] ?? 0) > 0 }).toEqual({ reason, met: true });
});
