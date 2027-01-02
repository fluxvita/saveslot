// What a state looks up for a whole timeline at once (`RowState`): the same as going through every
// item for each piece, on fixed histories of each shape and on random ones; a state gone on from the
// one before: the same as the state made anew; and how much a
// deletion's replay goes through on a row written many times, counted, not timed.

import type { BizPoint, FieldId } from "@fluxvita/saveslot-contract-core";
import type { Op } from "@fluxvita/saveslot-reference";
import { EVENT, propRuns, STATE } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { canonical, type Interval, within } from "../time/index.ts";
import { acrossSwitches } from "./across.ts";
import { JudgeError } from "./errors.ts";
import { advance } from "./fates.fixture.ts";
import { itemsByRecords } from "./fates.ts";
import { judgeOp } from "./judge.ts";
import type {
  FillItem,
  Judgement,
  OpRecord,
  RowCrossing,
  SwitchRecord,
  TableShape,
} from "./model.ts";
import {
  cancellationResult,
  contributionKey,
  type DeletionResult,
  deletionResult,
  replayDeletion,
} from "./replay-deletion.ts";
import { givenByRecords, onlyCancelledGave } from "./restate.ts";
import {
  type Decision,
  deletedContributions,
  judged,
  scenario,
  shape,
  toInput,
} from "./scenarios.fixture.ts";
import { EVERYTHING, type Item, type Limit, later, NO_VALUE, RowState, work } from "./state.ts";

vi.setConfig({ testTimeout: 120_000 });

const FIELDS = ["f2", "f3"] as FieldId[];

/**
 * Every limit a judgement may ask as of: up to each operation, and as an op of each request sees
 * it, on every version before the request, after any number of the request's earlier ops.
 */
function limitsOf(xs: readonly { readonly op: number; readonly index: number }[]): Limit[] {
  const ops = [...new Set(xs.map((x) => x.op))];
  return [
    EVERYTHING,
    ...[0, ...ops].map((op) => ({ upTo: op })),
    ...ops.flatMap((op) => {
      const last = Math.max(...xs.filter((x) => x.op === op).map((x) => x.index));
      const versions = [0, op - 1, ...ops.filter((v) => v < op)];
      return versions.flatMap((v) =>
        Array.from({ length: last + 2 }, (_, below) => ({ upTo: v, request: { op, below } })),
      );
    }),
  ];
}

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
  const limits = limitsOf(s.records);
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

/** What a state looks up by, private to it: here to have one that shares nothing between limits. */
const keys = RowState.prototype as unknown as { limitKey(at: Limit): string | number };
const wholeLimit = (at: Limit) => JSON.stringify([at.upTo, at.request?.op, at.request?.below]);

/**
 * A state made from its records alone, each limit worked out by itself from every item: neither
 * gone on from another, nor taking two limits as one.
 */
function apart(...made: ConstructorParameters<typeof RowState>): RowState {
  return Object.assign(new RowState(...made), { limitKey: wholeLimit });
}

/**
 * A state gone on from the one before (`append`), and one with a judgement tried on it (`with`),
 * against the state made anew from the same records: the same items, and as of every limit the same
 * pieces, givers, tokens and change points. The change points are also what the tokens say.
 */
function sameAsAnew(on: RowState, anew: RowState): void {
  expect(on.items).toEqual(anew.items);
  expect([...on.regs]).toEqual([...anew.regs]);
  const pieces = anew.pieces();
  expect(on.pieces()).toEqual(pieces);
  for (const x of anew.items) {
    expect(on.piecesIn(x.valid)).toEqual(pieces.filter((s) => within(s, x.valid)));
  }
  // What each operation changed: on every piece, the tokens before it against those after.
  for (const m of new Set(anew.records.map((r) => r.op))) {
    for (const f of FIELDS) {
      const changed = canonical(
        pieces.filter((s) => anew.token(f, s, { upTo: m - 1 }) !== anew.token(f, s, { upTo: m })),
      );
      expect(on.changedBy(m, f)).toEqual(changed);
      expect(anew.changedBy(m, f)).toEqual(changed);
    }
  }
  const limits = limitsOf(anew.items);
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
    const anew = apart(table, records.slice(0, i + 1));
    // The last write tried again on the state, later: the same as made with it anew.
    const last = anew.items.at(-1);
    if (last !== undefined) {
      const tried = [{ ...last, op: record.op + 1, index: 0, status: "applied" as const }];
      sameAsAnew(on.with(tried), apart(table, records.slice(0, i + 1), tried));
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

it("a stretch only a constant has a value on: still one with the revoke over it set aside", () => {
  const table = shape(STATE);
  const seg = { from: day(2), to: day(3) };
  const at = (records: OpRecord[]) => {
    const { state } = judgeOp(
      new RowState(table, records),
      toInput({ kind: "revoke", op: 20, event: 21, seen: 10 }),
    );
    return [
      new RowState(table, records).hasValue(seg, EVERYTHING),
      state.hasValue(seg, EVERYTHING),
      state.hasValueAside(seg, EVERYTHING),
    ];
  };
  expect(at([switched(10, 1, null)])).toEqual([true, false, true]);
  expect(at([])).toEqual([false, false, false]);
});

/**
 * The ops judged as `judged` does, some of them (`joins`) as one more op of the request before:
 * each on the version it had, which may leave other operations between that one and its request.
 */
function inRequests(
  schema: Parameters<typeof judged>[0],
  ops: readonly Op[],
  joins: readonly boolean[],
) {
  const table: TableShape = { ...judged(schema, [], []).table, referable: false };
  let state = new RowState(table, []);
  const steps: { op: Op; judgement: Judgement }[] = [];
  const refused: { op: Op; reason: string }[] = [];
  /** The operation each op went to. */
  const went = new Map<number, number>();
  let gaps = 0;
  let [op, index] = [0, 0];
  for (const [i, o] of ops.entries()) {
    if (o.kind !== "write" && o.kind !== "revoke" && o.kind !== "undo") continue;
    if (op > 0 && joins[i % joins.length] === true) index++;
    else [op, index] = [o.op, 0];
    went.set(o.op, op);
    const before = [...new Set(went.values())].filter((v) => v < op);
    const seen = Math.min(went.get(o.seen ?? 0) ?? 0, before.at(-1) ?? 0);
    if (o.kind === "undo" && !before.includes(went.get(o.target) ?? 0)) continue;
    const given = {
      ...o,
      op,
      seen,
      ...(o.kind === "undo" ? { target: went.get(o.target) } : {}),
    } as Op;
    const has = (which: (x: Item) => boolean) => state.items.some(which);
    if (has((x) => x.op > seen && x.op < op) && has((x) => x.op === op)) gaps++;
    try {
      const r = judgeOp(state, { ...toInput(given), index });
      steps.push({ op: given, judgement: r.judgement });
      state = r.state;
    } catch (e) {
      if (!(e instanceof JudgeError)) throw e;
      refused.push({ op: given, reason: e.reason });
    }
  }
  return { table, steps, refused, gaps };
}

/**
 * Histories of requests of several ops, each op on any version before its request: writes and
 * revokes over stretches near each other. Undefined: a history of `scenario` instead, an op a
 * request, with decisions between.
 */
const requests = fc.option(
  fc.record({
    steps: fc.array(
      fc.record({
        revoke: fc.integer({ min: 0, max: 3 }).map((n) => n === 0),
        back: fc.nat({ max: 4 }),
        from: fc.nat({ max: 9 }),
        length: fc.constantFrom(2, 4, 7, null, "next" as const),
        value: fc.constantFrom("1", "2", "3"),
        other: fc.boolean(),
        acknowledge: fc.boolean(),
      }),
      { minLength: 3, maxLength: 7 },
    ),
    joins: fc.array(fc.boolean(), { minLength: 1, maxLength: 5 }),
  }),
  { freq: 3, nil: undefined },
);
type Requests = typeof requests extends fc.Arbitrary<infer T> ? T : never;

function judgedAs(
  schema: Parameters<typeof judged>[0],
  ops: readonly Op[],
  decisions: readonly Decision[],
  as: Requests,
) {
  if (as === undefined) return { ...judged(schema, ops, decisions), gaps: 0 };
  const first = write(10, 0, 0, null, { f2: "0", f3: "a" });
  const given = as.steps.map((x, i): Op => {
    const op = (i + 2) * 10;
    const seen = Math.max(10, op - 10 * (x.back + 1));
    const valid =
      x.length === "next"
        ? { from: { mode: "given", value: day(x.from) }, to: { mode: "next_change" } }
        : days(x.from, x.length === null ? null : x.from + x.length);
    const made = x.revoke
      ? { kind: "revoke", op, event: op + 1, seen, validSources: [`S${op}`] }
      : write(op, seen, 0, null, { f2: x.value, ...(x.other ? { f3: x.value } : {}) });
    return {
      ...made,
      valid: schema.kind === "state" ? valid : undefined,
      ...(x.acknowledge ? { acknowledge: ["overwrite"] } : {}),
    } as unknown as Op;
  });
  const history =
    schema.kind === "state" ? first : ({ ...first, valid: undefined } as unknown as Op);
  return inRequests(schema, [history, ...given], [false, ...as.joins]);
}

/**
 * What `run` gives with every state made anew from its records and each limit worked out by itself, and the points a write takes away
 * (`erasedOf`) found as they are defined: each looked at, none passed over as still changing.
 */
function anewEach<T>(run: () => T): { result: T; made: number } {
  let made = 0;
  const spies = [
    vi.spyOn(keys, "limitKey").mockImplementation(wholeLimit),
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

  it("keeps a candidate the later op of a request on a version before another operation", () => {
    const revoke = (op: number, seen: number, to: number) =>
      ({ kind: "revoke", op, event: op + 1, seen, valid: days(80, to) }) as Op;
    const ops = [
      write(10, 0, 0, null, { f2: "a", f3: "b" }),
      revoke(20, 10, 130),
      revoke(30, 20, 140),
      write(40, 10, 100, 120, { f2: "v0", f3: "w0" }),
    ];
    const run = () => inRequests(STATE, ops, [false, false, false, true]);
    const { steps, gaps, table } = run();
    expect(gaps).toBe(1);
    const last = steps.at(-1)?.judgement.record as OpRecord & { items: { status: string }[] };
    expect([last.op, last.index]).toEqual([30, 1]);
    expect(last.items.map((x) => x.status)).toEqual(["candidate", "candidate"]);
    expect(steps).toEqual(anewEach(run).result.steps);
    goneOn(
      table,
      steps.map((x) => x.judgement.record),
      askAll,
    );
  });

  it("asks again as of a request with one more op than when it was asked", () => {
    const { table, steps } = inRequests(
      STATE,
      [
        write(10, 0, 0, null, { f2: "1", f3: "a" }),
        write(20, 10, 3, 8, { f2: "2" }),
        write(30, 20, 9, 12, { f2: "3" }),
        write(40, 20, 14, 16, { f2: "4" }),
      ],
      [false, false, false, true],
    );
    const at = { upTo: 10, request: { op: 30, below: 2 } };
    const last = goneOn(
      table,
      steps.map((x) => x.judgement.record),
      (s) => {
        for (const f of FIELDS) s.changePoints(f, at);
      },
    );
    expect(last.changePoints("f2" as FieldId, at)).toEqual([0, 9, 12, 14, 16].map(day));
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
    sameAsAnew(tried, apart(table, records, [back], regs));
  });

  it("goes on over a schema switch's constant, which a write before the switch does not cover", () => {
    const { table, records } = recordsOf([...two, write(40, 20, 6, 8, { f2: "5" })]);
    const last = goneOn(
      table,
      [...records.slice(0, 2), switched(30, 2, null), ...records.slice(2)],
      askAll,
    );
    expect(isFollowing(last)).toBe(true);
    // Seen by a limit before the switch too, over what was written before it.
    expect(last.token("f3" as FieldId, { from: day(6), to: day(8) }, { upTo: 10 })).toBe('v:"c"');
    // As of fewer items first, and then as of more, the constant among those since or after them.
    const on = new RowState(table, last.records);
    for (const upTo of [0, 10, 20, 30, 40]) {
      on.changePoints("f3" as FieldId, { upTo });
      const anew = new RowState(table, last.records);
      for (const f of FIELDS)
        expect(on.changePoints(f, { upTo }), `${f} ${upTo}`).toEqual(
          anew.changePoints(f, { upTo }),
        );
    }
    const over = goneOn(
      table,
      [
        ...records.slice(0, 2),
        switched(30, 2, 9),
        ...recordsOf([write(40, 20, 4, 6, { f2: "1", f3: "z" })]).records,
      ],
      askAll,
    );
    expect(over.token("f3" as FieldId, { from: day(4), to: day(6) }, EVERYTHING)).toBe('v:"z"');
    expect(over.token("f3" as FieldId, { from: day(6), to: day(9) }, EVERYTHING)).toBe('v:"c"');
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
    sameAsAnew(tried.with([y]), apart(table, records, [x, y]));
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
        requests,
        ({ ops, decisions }, asks, change, as) => {
          // Some writes as corrections, whose interval is read from the state.
          const given = ops.map((o, i) =>
            isState && o.kind === "write" && i > 0 && asks[i % asks.length] === 9
              ? ({ ...o, valid: "corrected_span" } as Op)
              : o,
          );
          const { table, steps, gaps } = judgedAs(schema, given, decisions, as);
          if (gaps > 0) count("a gap");
          const records = steps.map((x) => x.judgement.record);
          for (const x of steps) {
            count(x.judgement.record.kind);
            if (x.op.kind === "write" && x.op.valid === "corrected_span") count("corrected_span");
          }
          if (isState && change !== undefined && records.length > 0) {
            let i = change.after % records.length;
            while (records[i + 1]?.op === records[i]?.op) i++;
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
      { numRuns: propRuns(200), seed: 1577 },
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
          "a gap",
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
    const seen = { awaiting: 0, acknowledged: 0, none: 0, made: 0, gaps: 0 };
    fc.assert(
      fc.property(scenario(true), fc.nat({ max: 7 }), requests, ({ ops, decisions }, quiet, as) => {
        // Some writes without the acknowledgement they came with, so that they are asked about.
        const given = ops.map((o, i) => {
          if (o.kind !== "write" || ((quiet >> (i % 3)) & 1) === 0) return o;
          const { acknowledge: _, ...rest } = o;
          return rest as Op;
        });
        const run = () => {
          const { steps, refused, gaps } = judgedAs(schema, given, decisions, as);
          return { judgements: steps.map((x) => x.judgement), refused, gaps };
        };
        const on = run();
        const old = anewEach(run);
        expect(on).toEqual(old.result);
        seen.made += old.made;
        seen.gaps += on.gaps;
        for (const { record, erased } of on.judgements) {
          if (record.kind !== "write") continue;
          if (erased.length === 0) seen.none++;
          else if (record.items.some((x) => x.status === "awaiting")) seen.awaiting++;
          else seen.acknowledged++;
        }
      }),
      { numRuns: propRuns(1500), seed: 1577 },
    );
    for (const [k, n] of Object.entries(seen)) expect(n, k).toBeGreaterThan(0);
  });

  it("gives a deletion's replay the same records and restatements", () => {
    let replayed = 0;
    let anew = 0;
    let gapped = 0;
    fc.assert(
      fc.property(scenario(true), fc.nat({ max: 5 }), requests, ({ ops, decisions }, pick, as) => {
        const { table, steps, gaps } = judgedAs(STATE, ops, decisions, as);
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
        if (!("refused" in on)) {
          replayed++;
          gapped += gaps;
        }
      }),
      { numRuns: propRuns(150), seed: 1577 },
    );
    expect(replayed).toBeGreaterThan(0);
    expect(anew).toBeGreaterThan(0);
    expect(gapped).toBeGreaterThan(0);
  });
});

// Writes, revokes and undos on either side of a schema switch that fills a constant in, then the
// deletion of a source and its cancellation: each judged and replayed going on from the state before,
// and with every state made anew.
it("gives a row a switch filled a constant into the same, written, deleted from and cancelled", () => {
  const F3 = "f3" as FieldId;
  const from: TableShape = { ...shape({ ...STATE, required: ["f2"] }), referable: false };
  const to: TableShape = { ...shape({ ...STATE, required: ["f2", "f3"] }), referable: false };
  const step = fc.record({
    kind: fc.constantFrom("write", "write", "write", "write", "revoke", "undo"),
    back: fc.constantFrom(0, 0, 0, 1, 2),
    from: fc.nat({ max: 12 }),
    length: fc.constantFrom(2, 4, 7, null),
    sets: fc.constantFrom(["f2"], ["f3"], ["f2", "f3"]),
    value: fc.constantFrom("1", "2", "3"),
  });
  // One for both runs: the records compared hold it.
  const convert: RowCrossing["convert"] = (_, c) => c;
  const seen = new Map<string, number>();
  const count = (k: string, when = true) => when && seen.set(k, (seen.get(k) ?? 0) + 1);
  fc.assert(
    fc.property(
      fc.array(step, { minLength: 1, maxLength: 5 }),
      fc.array(step, { maxLength: 5 }),
      fc.nat({ max: 9 }),
      (before, after, pick) => {
        const run = () => {
          const ops: Op[] = [];
          const kinds: string[] = [];
          let state = new RowState(from, []);
          let onFilled = 0;
          const say = (o: Op) => {
            try {
              state = judgeOp(state, toInput(o)).state;
            } catch (e) {
              if (e instanceof JudgeError) return;
              throw e;
            }
            ops.push(o);
            kinds.push(`${state.records.some((r) => r.kind === "schema_switch")} ${o.kind}`);
            if (isFollowing(state) && state.items.some((x) => x.schemaConst !== undefined))
              onFilled++;
          };
          const take = (x: (typeof before)[number], op: number) => {
            const was = ops[Math.max(0, ops.length - 1 - x.back)] as Op;
            const common = { op, event: op + 1, seen: was.op };
            if (x.kind === "undo")
              return say({
                kind: "undo",
                ...common,
                target: was.op,
                includeLater: false,
                acknowledge: ["overwrite"],
              } as Op);
            const valid = days(x.from, x.length === null ? null : x.from + x.length);
            if (x.kind === "revoke")
              return say({
                kind: "revoke",
                ...common,
                valid,
                validSources: [`S${op}`],
                acknowledge: ["overwrite"],
              } as unknown as Op);
            say({
              ...write(op, was.op, 0, null, Object.fromEntries(x.sets.map((f) => [f, x.value]))),
              valid,
              acknowledge: ["overwrite"],
            } as unknown as Op);
          };
          say(write(10, 0, 3, null, { f2: "0" }));
          before.forEach((x, i) => {
            take(x, 20 + i * 10);
          });
          // What the switch fills: wherever the row has a value and the field none.
          const bare = state
            .pieces()
            .filter(
              (p) =>
                state.hasValue(p, EVERYTHING) &&
                state.fieldState(F3, p, EVERYTHING).kind !== "value",
            );
          const fills = canonical(bare).map(
            (v, k): FillItem => ({
              target: F3,
              k,
              status: "applied",
              valid: [v],
              content: { kind: "value", value: "unset" },
              deps: [],
              schemaConst: { sv: 2, field: F3 },
            }),
          );
          const crossing = {
            op: 100,
            event: 101,
            from,
            to,
            convert,
            closes: new Set(),
            fills,
          } as RowCrossing;
          state = new RowState(to, acrossSwitches([crossing], state.records));
          after.forEach((x, i) => {
            take(x, 110 + i * 10);
          });
          const { records } = state;
          const written = ops.filter((o) => o.kind !== "undo");
          const gone = deletedContributions(
            ops,
            new Set([`S${(written[pick % written.length] as Op).op}`]),
            true,
          );
          const given = itemsByRecords(new RowState(to, records));
          const refused = (e: unknown) => {
            if (e instanceof JudgeError) return { refused: e.message };
            throw e;
          };
          const shown = (d: DeletionResult) => ({
            records: d.replay.records,
            restated: d.replay.restated,
            result: d.result,
          });
          const out = { records, kinds, onFilled, fills: fills.length };
          try {
            const deleted = deletionResult(to, records, gone, new Set(), given, () => []);
            const back = cancellationResult(
              to,
              records,
              new Set(),
              gone,
              advance(given, deleted.items),
              onlyCancelledGave(givenByRecords(records), deleted.replay.restated),
              new Set(
                deleted.replay.restated
                  .filter((x) => x.status !== "dropped")
                  .map((x) => `${x.item.event}/${x.item.target}/${x.item.k}`),
              ),
              () => [],
              {
                cancelledOp: Number.MAX_SAFE_INTEGER,
                coveredSince: Number.MAX_SAFE_INTEGER,
                keptEffective: new Set<string>(),
                effectiveSince: () => 0,
              },
            );
            return { ...out, deleted: shown(deleted), back: shown(back) };
          } catch (e) {
            return { ...out, ...refused(e) };
          }
        };
        const { onFilled, ...on } = run();
        const { onFilled: _, ...anew } = anewEach(run).result;
        expect(on).toEqual(anew);
        if (on.fills === 0) return;
        for (const k of new Set(on.kinds)) count(k);
        count("gone on over a constant", onFilled > 0);
        count("deleted and cancelled", "back" in on);
        const left =
          "deleted" in on ? on.deleted.records.find((x) => x.kind === "schema_switch") : undefined;
        count(
          "a constant taken away",
          left !== undefined && (left as SwitchRecord).items.length < on.fills,
        );
        count(
          "an undo in what is replayed",
          "back" in on && on.kinds.some((k) => k.endsWith("undo")),
        );
      },
    ),
    { numRuns: propRuns(400), seed: 908 },
  );
  for (const k of [
    ...["write", "revoke", "undo"].flatMap((x) => [`false ${x}`, `true ${x}`]),
    "gone on over a constant",
    "deleted and cancelled",
    "a constant taken away",
    "an undo in what is replayed",
  ])
    expect(seen.get(k) ?? 0, k).toBeGreaterThan(20);
}, 260_000);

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

  it("the same going on over a constant a schema switch filled in, where each write is judged", () => {
    const over = (n: number): number => {
      const ops = Array.from({ length: n }, (_, i) =>
        write((i + 1) * 10, i * 10, i, null, { f2: String(i) }),
      );
      const { table, steps } = judged(STATE, ops, []);
      const records = steps.map((x) => x.judgement.record);
      records.splice(2, 0, switched(20, 3, 6));
      const before = work.items;
      let s = new RowState(table, []);
      for (const r of records) {
        s = s.append(r);
        askAll(s);
      }
      return work.items - before;
    };
    const [a, b] = [over(40), over(80)];
    expect(a).toBeGreaterThan(0);
    expect(b / a).toBeLessThan(2.5);
    expect(b).toBeLessThan(40 * 80);
  });
});
