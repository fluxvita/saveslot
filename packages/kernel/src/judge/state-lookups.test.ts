// What a state looks up for a whole timeline at once (`RowState`): the same as going through every
// item for each piece, on fixed histories of each shape and on random ones; a state gone on from the
// one before: the same as the state made anew; and how much a
// deletion's replay goes through on a row written many times, counted, not timed.

import type { BizPoint, FieldId } from "@fluxvita/saveslot-contract-core";
import type { Op } from "@fluxvita/saveslot-reference";
import { EVENT, propRuns, STATE } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { type Interval, within } from "../time/index.ts";
import { JudgeError } from "./errors.ts";
import type { OpRecord, TableShape } from "./model.ts";
import { contributionKey, replayDeletion } from "./replay-deletion.ts";
import { type Decision, deletedContributions, judged, scenario } from "./scenarios.fixture.ts";
import { EVERYTHING, type Item, type Limit, later, NO_VALUE, RowState, work } from "./state.ts";

vi.setConfig({ testTimeout: 120_000 });

const FIELDS = ["f2", "f3"] as FieldId[];

/** The last item in effect on a piece, found by going through every item. */
function lastOf(s: RowState, f: FieldId, seg: Interval, at: Limit): Item | undefined {
  return s.items
    .filter(
      (x) =>
        x.status === "applied" &&
        s.sees(x, at) &&
        within(seg, x.valid) &&
        (x.content.kind === "revoke" ||
          (x.target === f && (x.content.kind === "value" || x.content.kind === "no_value"))) &&
        !s.registeredOn(x, seg, at) &&
        !(x.content.kind === "revoke" && s.restoredSince(x, seg, at)),
    )
    .reduce<Item | undefined>((a, x) => (a === undefined || later(x, a) ? x : a), undefined);
}

/** Every field, on every piece and every two pieces next to each other, as of every operation. */
function holdsEverywhere(s: RowState): number {
  const ops = [...new Set(s.records.map((r) => r.op))];
  const limits: Limit[] = [
    EVERYTHING,
    ...ops.map((op) => ({ upTo: op })),
    ...ops.map((op) => ({ upTo: op - 1, request: { op, below: 1 } })),
  ];
  const pieces = s.pieces();
  const segs = [
    ...pieces,
    ...pieces.slice(1).map((p, i) => ({ from: (pieces[i] as Interval).from, to: p.to })),
  ];
  let found = 0;
  for (const at of limits) {
    for (const f of FIELDS) {
      for (const seg of segs) {
        const by = lastOf(s, f, seg, at);
        const got = s.fieldState(f, seg, at);
        if (by !== undefined) found++;
        const kind =
          by?.content.kind === "revoke" ? "hole" : by?.content.kind === "value" ? "value" : "none";
        expect(got.kind).toBe(kind);
        if (got.kind !== "none") expect(got.by).toBe(by);
        expect(s.noValueBy(f, seg, at)).toBe(by?.content.kind === "no_value" ? by : undefined);
      }
    }
  }
  return found;
}

const day = (n: number) =>
  new Date(Date.UTC(2026, 9, 1) + n * 86_400_000).toISOString().slice(0, 10) as BizPoint;

const days = (from: number, to: number | null) => ({
  from: { mode: "given", value: day(from) },
  to: to === null ? { mode: "open" } : { mode: "given", value: day(to) },
});

const write = (
  op: number,
  seen: number,
  from: number,
  to: number | null,
  values: Record<string, string>,
): Op =>
  ({
    kind: "write",
    op,
    event: op + 1,
    seen,
    valid: days(from, to),
    fields: Object.fromEntries(
      Object.entries(values).map(([f, value]) => [f, { value, sources: [`S${op}`] }]),
    ),
  }) as Op;

const decide = (after: number, kind: Decision["kind"], flag = 0): Decision => ({
  after,
  pick: 0,
  kind,
  flag,
  focus: false,
});

/** Each state of a history, and the ones a deletion of each of its sources leaves. */
function everyState(schema: Parameters<typeof judged>[0], ops: Op[], decisions: Decision[] = []) {
  const { table, steps } = judged(schema, ops, decisions);
  const records = steps.map((x) => x.judgement.record);
  const given = steps.map((x) => x.op);
  const deleted = (sources: string[]) =>
    replayDeletion(table, records, deletedContributions(given, new Set(sources), true)).state;
  return { states: steps.map((x) => x.state), last: steps.at(-1)?.state as RowState, deleted };
}

describe("what gives a piece its value, looked up for the whole timeline", () => {
  const three = [
    write(10, 0, 0, null, { f2: "1", f3: "a" }),
    write(20, 10, 5, null, { f2: "2" }),
    write(30, 20, 9, 12, { f2: "3", f3: "b" }),
  ];

  it("with two deletions pending, and with either cancelled", () => {
    const { deleted } = everyState(STATE, three);
    for (const gone of [["S20", "S30"], ["S30"], ["S20"]])
      expect(holdsEverywhere(deleted(gone))).toBeGreaterThan(0);
  });

  it("with a conflict's candidate open, and taken", () => {
    const ops = [...three.slice(0, 2), write(30, 10, 3, 8, { f2: "9" })];
    const open = everyState(STATE, ops);
    expect(open.last.items.some((x) => x.status === "candidate")).toBe(true);
    const taken = everyState(STATE, ops, [decide(2, "take")]);
    expect(taken.last.records.some((r) => r.kind === "take_candidate")).toBe(true);
    for (const s of [...open.states, ...taken.states]) holdsEverywhere(s);
  });

  it("on a field group", () => {
    const schema = { ...STATE, groups: [["f2", "f3"]] as const };
    const { states, deleted } = everyState(schema, three);
    for (const s of [...states, deleted(["S20"])]) holdsEverywhere(s);
  });

  it("after an undo, confirmed, and an undo of that", () => {
    const undo = (op: number, target: number) =>
      ({ kind: "undo", op, event: op + 1, target, includeLater: false }) as Op;
    const confirm = { kind: "confirm", op: 50, event: 51, target: 41 } as Op;
    const { states, last } = everyState(STATE, [...three, undo(40, 30), confirm, undo(60, 50)]);
    expect(last.records.map((r) => r.kind).slice(3)).toEqual(["undo", "confirm", "undo"]);
    expect(last.items.some((x) => last.registrations(x, EVERYTHING).length > 0)).toBe(true);
    for (const s of states) holdsEverywhere(s);
  });

  it("where only a registration takes a value away (a property counterexample)", () => {
    const ops = [
      {
        kind: "write",
        op: 10,
        event: 11,
        seen: 0,
        valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
        fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
        acknowledge: ["overwrite"],
      },
      {
        kind: "write",
        op: 20,
        event: 21,
        seen: 10,
        valid: { from: { mode: "given", value: "2026-11-09" }, to: { mode: "open" } },
        fields: { f2: { value: "7", sources: ["S12"] } },
        acknowledge: ["overwrite"],
      },
      {
        kind: "write",
        op: 30,
        event: 31,
        seen: 20,
        valid: {
          from: { mode: "given", value: "2026-11-03" },
          to: { mode: "given", value: "2026-11-05" },
        },
        fields: { f2: { value: "2", sources: ["S20"] } },
        acknowledge: ["overwrite"],
      },
      {
        kind: "revoke",
        op: 40,
        event: 41,
        seen: 30,
        valid: { from: { mode: "given", value: "2026-11-11" }, to: { mode: "open" } },
        validSources: ["S30"],
      },
      {
        kind: "write",
        op: 50,
        event: 51,
        seen: 20,
        valid: { from: { mode: "given", value: "2026-11-03" }, to: { mode: "next_change" } },
        fields: { f2: { value: "5", sources: ["S40"] }, f3: { value: "b", sources: ["S40"] } },
      },
      {
        kind: "undo",
        op: 60,
        event: 61,
        target: 50,
        includeLater: false,
        seen: 50,
        acknowledge: ["overwrite"],
      },
    ] as Op[];
    const decisions = [
      { after: 199395826, pick: 770275611, kind: "previous", flag: 0, focus: false },
    ] as Decision[];
    for (const s of everyState(STATE, ops, decisions).states) holdsEverywhere(s);
  });

  it("with no required field", () => {
    const { states, deleted } = everyState({ ...STATE, required: [] }, three);
    for (const s of [...states, deleted(["S10"])]) holdsEverywhere(s);
  });

  it.each([
    ["state", STATE, true],
    ["state, no required field", { ...STATE, required: [] }, true],
    ["event", EVENT, false],
  ] as const)("%s table, random histories", (_, schema, isState) => {
    let found = 0;
    fc.assert(
      fc.property(scenario(isState), ({ ops, decisions }) => {
        const s = judged(schema, ops, decisions).steps.at(-1)?.state;
        if (s !== undefined) found += holdsEverywhere(s);
      }),
      { numRuns: propRuns(150), seed: 1577 },
    );
    expect(found).toBeGreaterThan(0);
  });
});

/**
 * A state gone on from the one before (`append`), and one with a judgement tried on it (`with`),
 * against the state made anew from the same records: the same items, and as of every limit the same
 * pieces, givers, tokens and change points. The change points are also what the tokens say.
 */
function sameAsAnew(on: RowState, anew: RowState): void {
  expect(on.items).toEqual(anew.items);
  expect([...on.regs]).toEqual([...anew.regs]);
  const ops = [...new Set(anew.items.map((x) => x.op))];
  const pieces = anew.pieces();
  expect(on.pieces()).toEqual(pieces);
  for (const x of anew.items) {
    expect(on.piecesIn(x.valid)).toEqual(pieces.filter((s) => within(s, x.valid)));
  }
  const limits: Limit[] = [
    ...ops.map((op) => ({ upTo: op })),
    ...ops.map((op) => ({ upTo: op - 1, request: { op, below: 1 } })),
    EVERYTHING,
  ];
  for (const at of limits) {
    for (const f of FIELDS) {
      const tokens = pieces.map((s) => anew.token(f, s, at));
      expect(pieces.map((s) => on.token(f, s, at))).toEqual(tokens);
      const starts = (differ: (a: string, b: string) => boolean) =>
        pieces
          .filter((_, i) => i > 0 && differ(tokens[i - 1] as string, tokens[i] as string))
          .map((s) => s.from);
      const changes = anew.isState ? starts((a, b) => a !== b) : [];
      const impacts =
        !anew.isState || anew.defines(f)
          ? changes
          : starts((a, b) => a !== b && a !== NO_VALUE && b !== NO_VALUE);
      for (const s of [on, anew]) {
        expect(s.changePoints(f, at)).toEqual(changes);
        expect(s.impactPoints(f, at)).toEqual(impacts);
      }
    }
  }
}

/** Every state of the records, each gone on from the one before after `ask` asked it something. */
function goneOn(
  table: TableShape,
  records: readonly OpRecord[],
  ask: (s: RowState, i: number) => void,
): RowState {
  let on = new RowState(table, []);
  records.forEach((record, i) => {
    ask(on, i);
    on = on.append(record);
    const anew = new RowState(table, records.slice(0, i + 1));
    // The last write tried again on the state, later: the same as made with it anew.
    const last = anew.items.at(-1);
    if (last !== undefined) {
      const tried = [{ ...last, op: record.op + 1, index: 0, status: "applied" as const }];
      sameAsAnew(on.with(tried), new RowState(table, records.slice(0, i + 1), tried));
    }
    sameAsAnew(on, anew);
  });
  return on;
}

const askAll = (s: RowState) => {
  for (const f of FIELDS) {
    s.changePoints(f, EVERYTHING);
    s.impactPoints(f, EVERYTHING);
  }
};

const isFollowing = (s: RowState) => (s as unknown as { follows: boolean }).follows;

/** The constant a schema switch gives `f3` on a stretch. */
const switched = (op: number, from: number, to: number | null): OpRecord =>
  ({
    kind: "schema_switch",
    op,
    index: 0,
    event: op,
    ruleset: 1,
    items: [
      {
        target: "f3",
        k: 0,
        status: "applied",
        valid: [{ from: day(from), to: to === null ? null : day(to) }],
        content: { kind: "value", value: "c" },
        schemaConst: { sv: 2, field: "f3" },
        deps: [],
      },
    ],
  }) as unknown as OpRecord;

/**
 * What `run` gives with every state made anew from its records, and the points a write takes away
 * (`erasedOf`) found as they are defined: each looked at, none passed over as still changing.
 */
function anewEach<T>(run: () => T): { result: T; made: number } {
  let made = 0;
  const spies = [
    vi.spyOn(RowState.prototype, "append").mockImplementation(function (this: RowState, r) {
      made++;
      return new RowState(this.table, [...this.records, r]);
    }),
    vi.spyOn(RowState.prototype, "with").mockImplementation(function (this: RowState, extra, regs) {
      made++;
      return new RowState(this.table, this.records, extra, regs);
    }),
    vi.spyOn(RowState.prototype, "erasedOf").mockImplementation(function (
      this: RowState,
      f,
      before,
      at,
      after,
      afterAt,
    ) {
      const now = after.impactPoints(f, afterAt);
      return before.filter((p) =>
        this.defines(f) && this.hasValueBoundary(p, at)
          ? !after.definingChangeAt(p, afterAt)
          : !now.includes(p),
      );
    }),
  ];
  try {
    return { result: run(), made };
  } finally {
    for (const x of spies) x.mockRestore();
  }
}

describe("a state gone on from the one before, against the state made anew", () => {
  const recordsOf = (ops: Op[], decisions: Decision[] = []) => {
    const { table, steps } = judged(STATE, ops, decisions);
    return { table, records: steps.map((x) => x.judgement.record) };
  };
  const two = [write(10, 0, 0, null, { f2: "1", f3: "a" }), write(20, 10, 5, 9, { f2: "2" })];

  it("goes on over writes, a revoke and a value given again", () => {
    const { table, records } = recordsOf([
      ...two,
      { kind: "revoke", op: 30, event: 31, seen: 20, valid: days(5, 9) } as Op,
      write(40, 30, 7, 12, { f2: "1", f3: "b" }),
      write(50, 40, 0, null, { f2: "4" }),
    ]);
    expect(records).toHaveLength(5);
    expect(isFollowing(goneOn(table, records, askAll))).toBe(true);
  });

  it("starts over with a registration of a revert", () => {
    const undo = {
      kind: "undo",
      op: 30,
      event: 31,
      target: 20,
      includeLater: false,
      seen: 20,
      acknowledge: ["overwrite"],
    } as Op;
    const { table, records } = recordsOf([...two, undo, write(40, 30, 6, 8, { f2: "5" })]);
    const last = goneOn(table, records, askAll);
    expect(last.regs.size).toBeGreaterThan(0);
    expect(isFollowing(last)).toBe(false);
  });

  it("starts over with a registration only tried", () => {
    const { table, records } = recordsOf(two);
    const on = goneOn(table, records, askAll);
    askAll(on);
    const item = on.items.find((x) => x.op === 20) as Item;
    const back = { ...item, op: 30, event: 31, content: { kind: "no_value" } } as Item;
    const regs = [{ item, reg: { op: 30, index: 0, valid: item.valid } }];
    const tried = on.with([back], regs);
    expect(isFollowing(tried)).toBe(false);
    sameAsAnew(tried, new RowState(table, records, [back], regs));
  });

  it("starts over with a schema switch's constant", () => {
    const { table, records } = recordsOf([...two, write(40, 20, 6, 8, { f2: "5" })]);
    const last = goneOn(
      table,
      [...records.slice(0, 2), switched(30, 2, null), ...records.slice(2)],
      askAll,
    );
    expect(isFollowing(last)).toBe(false);
    // Seen by a limit before the switch too.
    expect(last.token("f3" as FieldId, { from: day(6), to: day(8) }, { upTo: 10 })).toBe('v:"c"');
  });

  it("starts over with items not in the order written", () => {
    const { table, records } = recordsOf([...two, write(40, 20, 6, 8, { f2: "5" })]);
    const [a, b, c] = records as [OpRecord, OpRecord, OpRecord];
    expect(isFollowing(goneOn(table, [a, c, b], askAll))).toBe(false);
  });

  it("does not go on from a state with a judgement tried", () => {
    const { table, records } = recordsOf(two);
    const on = goneOn(table, records, askAll);
    const item = on.items.find((x) => x.op === 20) as Item;
    const on30 = (n: number): Item => ({
      ...item,
      op: 30,
      event: 30 + n,
      valid: [{ from: day(n), to: day(n + 6) }],
    });
    const [x, y] = [on30(7), on30(8)];
    const tried = on.with([x]);
    askAll(tried);
    sameAsAnew(tried.with([y]), new RowState(table, records, [x, y]));
  });

  it("never goes on for a table without business time", () => {
    const { table, steps } = judged(
      EVENT,
      [
        { ...write(10, 0, 0, null, { f2: "1", f3: "a" }), valid: undefined } as unknown as Op,
        { ...write(20, 10, 0, null, { f2: "2" }), valid: undefined } as unknown as Op,
      ],
      [],
    );
    expect(steps).toHaveLength(2);
    const last = goneOn(
      table,
      steps.map((x) => x.judgement.record),
      askAll,
    );
    expect(isFollowing(last)).toBe(false);
  });

  it.each([
    ["state", STATE, true],
    ["state, no required field", { ...STATE, required: [] }, true],
    ["state, a field group", { ...STATE, groups: [["f2", "f3"]] as const }, true],
    ["event", EVENT, false],
  ] as const)("%s table, random histories, at every step", (_, schema, isState) => {
    const seen = new Map<string, number>();
    const count = (k: string) => seen.set(k, (seen.get(k) ?? 0) + 1);
    fc.assert(
      fc.property(
        scenario(isState),
        fc.array(fc.nat({ max: 9 }), { minLength: 1, maxLength: 6 }),
        fc.option(fc.record({ after: fc.nat({ max: 9 }), from: fc.nat({ max: 12 }) }), {
          freq: 4,
          nil: undefined,
        }),
        ({ ops, decisions }, asks, change) => {
          // Some writes as corrections, whose interval is read from the state.
          const given = ops.map((o, i) =>
            isState && o.kind === "write" && i > 0 && asks[i % asks.length] === 9
              ? ({ ...o, valid: "corrected_span" } as Op)
              : o,
          );
          const { table, steps } = judged(schema, given, decisions);
          const records = steps.map((x) => x.judgement.record);
          for (const x of steps) {
            count(x.judgement.record.kind);
            if (x.op.kind === "write" && x.op.valid === "corrected_span") count("corrected_span");
          }
          if (isState && change !== undefined && records.length > 0) {
            const i = change.after % records.length;
            records.splice(
              i + 1,
              0,
              switched((records[i] as OpRecord).op, change.from, change.from + 4),
            );
            count("schema_switch");
          }
          // Asked as of one limit or another before each step, or nothing: gone on from more or
          // fewer items back.
          const last = goneOn(table, records, (s, i) => {
            const n = asks[i % asks.length] as number;
            if (n < 3) return;
            const at = { upTo: records[Math.max(0, i - (n % 4))]?.op ?? 0 };
            for (const f of n < 6 ? FIELDS.slice(0, 1) : FIELDS) {
              s.changePoints(f, at);
              s.impactPoints(f, at);
            }
          });
          count(isFollowing(last) ? "follows" : "starts over");
        },
      ),
      { numRuns: propRuns(150), seed: 1577 },
    );
    for (const k of isState
      ? [
          "write",
          "revoke",
          "undo",
          "take_candidate",
          "take_previous",
          "corrected_span",
          "schema_switch",
          "follows",
          "starts over",
        ]
      : ["write", "revoke", "undo", "starts over"])
      expect(seen.get(k) ?? 0, k).toBeGreaterThan(0);
  });

  // Whether a person is asked to confirm a write rests on this.
  it.each([
    ["with a required field", STATE],
    ["with no required field", { ...STATE, required: [] }],
    ["with a field group", { ...STATE, groups: [["f2", "f3"]] as const }],
  ] as const)("judges each write as it arrives the same, its high impact too, %s", (_, schema) => {
    const seen = { awaiting: 0, acknowledged: 0, none: 0, made: 0 };
    fc.assert(
      fc.property(scenario(true), fc.nat({ max: 7 }), ({ ops, decisions }, quiet) => {
        // Some writes without the acknowledgement they came with, so that they are asked about.
        const given = ops.map((o, i) => {
          if (o.kind !== "write" || ((quiet >> (i % 3)) & 1) === 0) return o;
          const { acknowledge: _, ...rest } = o;
          return rest as Op;
        });
        const run = () => {
          const { steps, refused } = judged(schema, given, decisions);
          return { judgements: steps.map((x) => x.judgement), refused };
        };
        const on = run();
        const old = anewEach(run);
        expect(on).toEqual(old.result);
        seen.made += old.made;
        for (const { record, erased } of on.judgements) {
          if (record.kind !== "write") continue;
          if (erased.length === 0) seen.none++;
          else if (record.items.some((x) => x.status === "awaiting")) seen.awaiting++;
          else seen.acknowledged++;
        }
      }),
      { numRuns: propRuns(300), seed: 1577 },
    );
    for (const [k, n] of Object.entries(seen)) expect(n, k).toBeGreaterThan(0);
  });

  it("gives a deletion's replay the same records and restatements", () => {
    let replayed = 0;
    let anew = 0;
    fc.assert(
      fc.property(scenario(true), fc.nat({ max: 5 }), ({ ops, decisions }, pick) => {
        const { table, steps } = judged(STATE, ops, decisions);
        const records = steps.map((x) => x.judgement.record);
        const given = steps.map((x) => x.op);
        const sources = [
          ...new Set(
            given.flatMap((o) =>
              o.kind === "write" ? Object.values(o.fields).flatMap((x) => x?.sources ?? []) : [],
            ),
          ),
        ];
        if (sources.length === 0) return;
        const gone = deletedContributions(
          given,
          new Set([sources[pick % sources.length] as string]),
          true,
        );
        const run = () => {
          try {
            const { records: out, restated } = replayDeletion(table, records, gone);
            return { out, restated };
          } catch (e) {
            if (e instanceof JudgeError) return { refused: e.message };
            throw e;
          }
        };
        const on = run();
        const old = anewEach(run);
        expect(on).toEqual(old.result);
        anew += old.made;
        if (!("refused" in on)) replayed++;
      }),
      { numRuns: propRuns(150), seed: 1577 },
    );
    expect(replayed).toBeGreaterThan(0);
    expect(anew).toBeGreaterThan(0);
  });
});

describe("a deletion's replay on a row written many times", () => {
  /** Items and pieces gone through when the last write is deleted, each write starting a day after the last. */
  const cost = (n: number): number => {
    const ops = Array.from({ length: n }, (_, i) =>
      write((i + 1) * 10, i * 10, i, null, { f2: String(i) }),
    );
    const { table, steps } = judged(STATE, ops, []);
    const records = steps.map((x) => x.judgement.record);
    expect(records).toHaveLength(n);
    const before = work.items;
    replayDeletion(table, records, new Set([contributionKey(n * 10 + 1, "f2" as FieldId)]));
    return work.items - before;
  };

  it("goes through items and pieces in proportion to the writes, not their square", () => {
    const [a, b] = [cost(40), cost(80)];
    expect(a).toBeGreaterThan(0);
    // Twice the writes: twice as many, where the square is four times.
    expect(b / a).toBeLessThan(2.5);
    expect(b).toBeLessThan(40 * 80);
  });
});
