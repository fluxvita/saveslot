// What a decision puts into effect (01-objects «Execution semantics of each decision», 05-time
// «Intervals without a value»), by the kernel and by the reference evaluator: only what became a
// candidate is taken, and where the entity has no value the required fields have to come with it,
// day by day. Fictional data.

import type { BizPoint } from "@fluxvita/saveslot-contract-core";
import { evaluateLog, type Op, type TableSchema } from "@fluxvita/saveslot-reference";
import { describe, expect, it } from "vitest";
import { judgeOp } from "./judge.ts";
import { replayDeletion } from "./replay-deletion.ts";
import { deletedContributions, judged, toInput } from "./scenarios.fixture.ts";

const STATE: TableSchema = { kind: "state", required: ["f2"] };
const GROUP: TableSchema = { ...STATE, groups: [["f2", "f3"]] };
const EVENT_GROUP: TableSchema = { kind: "event", required: ["f2"], groups: [["f2", "f3"]] };

const point = (md: string) => ({ mode: "given" as const, value: `2026-${md}` as BizPoint });
const span = (from: string, to: string) => ({
  from: point(from),
  to:
    to === "open"
      ? { mode: "open" as const }
      : to === "next"
        ? { mode: "next_change" as const }
        : point(to),
});
type Days = readonly [from: string, to: string];
const write = (
  op: number,
  seen: number,
  days: Days | null,
  fields: Record<string, string>,
  ack = true,
): Op =>
  ({
    kind: "write",
    op,
    event: op + 1,
    seen,
    ...(days === null ? {} : { valid: span(...days) }),
    fields: Object.fromEntries(
      Object.entries(fields).map(([f, value]) => [
        f,
        { value, sources: [`S${op}`], explicit: true },
      ]),
    ),
    ...(ack ? { acknowledge: ["overwrite"] } : {}),
  }) as unknown as Op;
const revoke = (op: number, seen: number, days: Days, ack = true): Op =>
  ({
    kind: "revoke",
    op,
    event: op + 1,
    seen,
    valid: span(...days),
    ...(ack ? { acknowledge: ["overwrite"] } : {}),
  }) as unknown as Op;
const decide = (op: number, decision: string, take: number, unit = "f3"): Op =>
  ({
    kind: "resolve",
    op,
    event: op + 1,
    decision,
    candidates: [take + 1],
    unit,
    ...(decision === "take_candidate" ? { take: take + 1 } : {}),
  }) as unknown as Op;
const take = (op: number, of: number, unit?: string) => decide(op, "take_candidate", of, unit);
const confirm = (op: number, of: number): Op =>
  ({ kind: "confirm", op, event: op + 1, target: of + 1 }) as Op;

/** The items of the last operation, `target value days`, by each side; `refused` where it is. */
function last(schema: TableSchema, ops: readonly Op[]) {
  const { steps, refused } = judged(schema, ops, []);
  const op = ops.at(-1) as Op;
  const days = (x: readonly { from: unknown; to: unknown }[]) =>
    x.map((v) => `${String(v.from).slice(5)}..${v.to === null ? "" : String(v.to).slice(5)}`);
  const said = (
    xs: readonly { event: number; target: string; content: unknown; valid: unknown }[],
  ) =>
    xs
      .filter((x) => x.event === (op as { event: number }).event)
      .map((x) =>
        [
          x.target,
          (x.content as { value?: unknown }).value ?? (x.content as { kind: string }).kind,
          ...(schema.kind === "state" ? days(x.valid as never) : []),
        ].join(" "),
      )
      .sort();
  const no = refused.find((r) => r.op.op === op.op);
  const log = [...(no?.before ?? steps.slice(0, -1).map((x) => x.op))];
  const entered = no?.op ?? (steps.at(-1)?.op as Op);
  const theirs = evaluateLog(schema, [...log, entered]).steps.at(-1);
  return {
    // Every operation before it entered, or the history is not the one meant.
    entered: log.length === ops.length - 1,
    kernel:
      no !== undefined ? `refused ${no.reason}` : said((steps.at(-1)?.state.items ?? []) as never),
    reference:
      theirs?.refused === true
        ? `refused ${theirs.rejected}`
        : said((theirs?.state.items ?? []) as never),
    gaps: () => {
      const state = judged(schema, ops.slice(0, -1), []).steps.at(-1)?.state;
      try {
        judgeOp(state as never, toInput(entered));
      } catch (e) {
        const { gaps } = (e as { detail: { gaps: { field: string; valid: never }[] } }).detail;
        return gaps.map((g) => [g.field, ...days(g.valid)].join(" "));
      }
      return [];
    },
  };
}
/** Refused by both: by the reference evaluator for `why`, which the kernel's code does not tell. */
const refusedFor = (why: "missing_required" | "required_in_gap") => ({
  entered: true,
  kernel: "refused validation_failed",
  reference: `refused ${why}`,
});
const both = (items: string[]) => ({ entered: true, kernel: items, reference: items });

describe("what a candidate's taking puts into effect: only what became a candidate", () => {
  const five = [
    write(10, 0, null, { f2: "1", f3: "c" }),
    write(15, 10, null, { f2: "3" }),
    write(20, 10, null, { f2: "1", f3: "c" }, false),
    write(25, 20, null, { f3: "a" }),
    write(30, 20, null, { f2: "1", f3: "c" }),
  ];
  it.each([
    ["with another candidate of the same value open", five],
    ["without one", five.slice(0, 4)],
  ])("an event table's group, a field it only corroborated: %s", (_, ops) => {
    expect(last(EVENT_GROUP, [...ops, take(35, 20, "f2")])).toMatchObject(both(["f2 1"]));
  });

  it("a state table's group: the days it only corroborated", () => {
    const ops = [
      write(10, 0, ["10-01", "open"], { f2: "4", f3: "d" }),
      write(15, 10, ["10-15", "10-20"], { f2: "4", f3: "a" }),
      write(20, 10, ["10-15", "10-20"], { f2: "4", f3: "c" }, false),
      write(25, 20, ["10-05", "10-10"], { f2: "1" }),
      write(30, 20, ["10-05", "open"], { f2: "4", f3: "a" }),
      take(35, 20),
    ];
    expect(last(GROUP, ops)).toMatchObject(both(["f3 c 10-15..10-20"]));
  });
});

describe("a default end against a default end, on a group: judged at the start given", () => {
  it("a value still the same at first and changed later is a candidate from there", () => {
    const ops = [
      write(10, 0, ["10-01", "open"], { f2: "3", f3: "d" }),
      write(15, 10, ["10-15", "10-20"], { f3: "a" }),
      write(20, 15, ["10-05", "next"], { f3: "a" }),
      write(25, 20, ["10-20", "next"], { f2: "1" }),
      write(30, 10, ["10-05", "next"], { f2: "3" }, false),
    ];
    expect(last(GROUP, ops)).toMatchObject(both(["f2 3 10-05..10-20", "f2 3 10-20.."]));
  });
});

describe("a decision where the entity has no value: the required fields come with it, day by day", () => {
  const base = write(10, 0, ["10-01", "open"], { f2: "3", f3: "a" });
  const hole = revoke(30, 25, ["10-20", "10-25"]);

  it("a candidate of a group whose required field was only corroborated there", () => {
    const x = last(GROUP, [
      base,
      write(15, 10, ["10-15", "10-20"], { f2: "1" }),
      write(20, 10, ["10-15", "open"], { f2: "3", f3: "d" }, false),
      write(25, 20, ["10-05", "open"], { f2: "3" }),
      hole,
      take(35, 20),
    ]);
    expect(x).toMatchObject(refusedFor("missing_required"));
    expect(x.gaps()).toEqual(["f2 10-20..10-25"]);
  });

  it("a required field it writes on other days only", () => {
    const x = last(GROUP, [
      base,
      write(15, 10, ["10-15", "10-20"], { f2: "1" }),
      write(20, 10, ["10-15", "open"], { f2: "3", f3: "d" }, false),
      revoke(30, 20, ["10-20", "10-25"]),
      take(35, 20),
    ]);
    expect(x).toMatchObject(refusedFor("missing_required"));
    expect(x.gaps()).toEqual(["f2 10-20..10-25"]);
  });

  const b = write(15, 10, ["10-15", "open"], { f3: "x" });
  it("a write awaiting confirmation, the days revoked since", () => {
    const x = last(STATE, [
      base,
      b,
      write(20, 15, ["10-05", "open"], { f3: "z" }, false),
      revoke(30, 15, ["10-20", "10-25"]),
      confirm(35, 20),
    ]);
    expect(x).toMatchObject(refusedFor("required_in_gap"));
    expect(x.gaps()).toEqual(["f2 10-20..10-25"]);
  });

  it("not revoked, the same write is confirmed", () => {
    const ops = [base, b, write(20, 15, ["10-05", "open"], { f3: "z" }, false), confirm(35, 20)];
    expect(last(STATE, ops)).toMatchObject(both(["f3 z 10-05.."]));
  });

  it("a proposal that gives the required field there is confirmed", () => {
    const ops = [
      base,
      b,
      write(20, 15, ["10-05", "open"], { f2: "5", f3: "z" }, false),
      revoke(30, 15, ["10-20", "10-25"]),
      confirm(35, 20),
    ];
    expect(last(STATE, ops)).toMatchObject(both(["f2 5 10-05..", "f3 z 10-05.."]));
  });

  describe("on existence", () => {
    const taken = write(20, 10, ["10-15", "open"], { f2: "3", f3: "d" }, false);
    it("a required field given on no day is carried from the merge base", () => {
      const ops = [
        base,
        revoke(15, 10, ["10-20", "10-25"]),
        write(20, 10, ["10-15", "open"], { f3: "d" }, false),
        take(35, 20, "existence"),
      ];
      expect(last(GROUP, ops)).toMatchObject(both(["f2 3 10-20..10-25", "f3 d 10-15.."]));
    });

    it("given on some of the days without a value: missing on the others", () => {
      const x = last(GROUP, [
        base,
        revoke(15, 10, ["10-20", "10-25"]),
        taken,
        revoke(30, 15, ["10-25", "10-30"]),
        take(35, 20, "existence"),
      ]);
      expect(x).toMatchObject(refusedFor("required_in_gap"));
      expect(x.gaps()).toEqual(["f2 10-25..10-30"]);
    });

    it("a revoke is taken where there is no value already", () => {
      const ops = [
        base,
        b,
        revoke(20, 10, ["10-15", "10-30"], false),
        revoke(30, 15, ["10-20", "10-25"]),
        take(35, 20, "existence"),
      ];
      expect(last(STATE, ops)).toMatchObject(both(["existence revoke 10-15..10-30"]));
    });
  });

  it("going back to the previous value leaves such days out", () => {
    const ops = [
      base,
      b,
      write(20, 10, ["10-15", "open"], { f3: "d" }, false),
      revoke(30, 15, ["10-20", "10-25"]),
      decide(35, "take_previous", 20),
    ];
    const x = last(STATE, ops);
    expect(x.entered).toBe(true);
    expect(x.kernel).toEqual(["f3 a 10-15..10-20", "f3 a 10-25.."]);
  });
});

describe("a recorded confirmation in a deletion's replay", () => {
  it("is executed as recorded where the deletion took the required field from under it", () => {
    const ops = [
      write(10, 0, ["10-01", "10-10"], { f2: "1", f3: "a" }),
      write(20, 10, ["10-10", "open"], { f2: "2", f3: "a" }),
      write(30, 20, ["10-15", "open"], { f3: "x" }),
      write(40, 30, ["10-05", "open"], { f3: "z" }, false),
      confirm(50, 40),
    ];
    const { table, steps, refused } = judged(STATE, ops, []);
    expect(refused).toEqual([]);
    const gone = deletedContributions(ops, new Set(["S10"]), true);
    const { state } = replayDeletion(
      table,
      steps.map((x) => x.judgement.record),
      gone,
    );
    const theirs = evaluateLog(STATE, [
      ...ops,
      { kind: "deletion", op: 60, id: "pi_x", sources: ["S10"] },
    ]).final;
    const decided = (xs: readonly { event: number; target: string; valid: unknown }[]) =>
      xs.filter((x) => x.event === 51).map((x) => [x.target, x.valid]);
    expect(decided(state.items)).toEqual([["f3", [{ from: "2026-10-05", to: null }]]]);
    expect(decided(theirs.items as never)).toEqual(decided(state.items));
    // The days left without f2 have no value; from 10-10 on the confirmed value is there.
    expect(theirs.gaps).toEqual([{ from: null, to: "2026-10-10" }]);
  });
});
