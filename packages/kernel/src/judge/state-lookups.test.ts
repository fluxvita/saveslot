// What a state looks up for a whole timeline at once (`RowState`): the same as going through every
// item for each piece, on fixed histories of each shape and on random ones; and how much a
// deletion's replay goes through on a row written many times, counted, not timed.

import type { BizPoint, FieldId } from "@fluxvita/saveslot-contract-core";
import type { Op } from "@fluxvita/saveslot-reference";
import { EVENT, propRuns, STATE } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { type Interval, within } from "../time/index.ts";
import { contributionKey, replayDeletion } from "./replay-deletion.ts";
import { type Decision, deletedContributions, judged, scenario } from "./scenarios.fixture.ts";
import { EVERYTHING, type Item, type Limit, later, type RowState, work } from "./state.ts";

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
    valid: {
      from: { mode: "given", value: day(from) },
      to: to === null ? { mode: "open" } : { mode: "given", value: day(to) },
    },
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

describe("a deletion's replay on a row written many times", () => {
  /** Items gone through when the last write is deleted, each write starting a day after the last. */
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

  it("goes through items in proportion to the square of the writes, not the cube", () => {
    const [a, b] = [cost(40), cost(80)];
    // Twice the writes: four times the square, eight times the cube.
    expect(b / a).toBeLessThan(5);
    expect(b).toBeLessThan(5 * 80 * 80);
  });
});
