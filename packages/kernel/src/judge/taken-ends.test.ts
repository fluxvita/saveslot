// Who states a day a write was cut at, and where a value taken lands once a source is deleted
// (09-event-format §3.5, §5.7; 03-deletion «Carried values»), by the kernel and by the reference
// evaluator. Fictional data.

import { evaluateLog, type Op, type TableSchema } from "@fluxvita/saveslot-reference";
import { describe, expect, it } from "vitest";
import { emptyState, judgeOp } from "./judge.ts";
import type { OpRecord } from "./model.ts";
import { replayDeletion } from "./replay-deletion.ts";
import { deletedContributions, shape, toInput } from "./scenarios.fixture.ts";

const STATE: TableSchema = { kind: "state", required: [] };

const day = (md: string) => ({ mode: "given" as const, value: `2026-${md}` });
/** `field` = `value` by the source `S<op>`; without `days` a correction, made on `now`. */
const write = (
  op: number,
  seen: number,
  value: string,
  days: readonly [string, string?] | { readonly now: string },
  ack = false,
  field = "f2",
): Op =>
  ({
    kind: "write",
    op,
    event: op + 1,
    seen,
    ...("now" in days
      ? { valid: "corrected_span", now: `2026-${days.now}` }
      : {
          valid: {
            from: day(days[0]),
            to: days[1] === undefined ? { mode: "open" } : day(days[1]),
          },
        }),
    fields: { [field]: { value, sources: [`S${op}`], explicit: true } },
    ...(ack ? { acknowledge: ["overwrite"] } : {}),
  }) as unknown as Op;
const undo = (op: number, target: number): Op =>
  ({
    kind: "undo",
    op,
    event: op + 1,
    target,
    seen: op - 1,
    acknowledge: ["overwrite"],
  }) as unknown as Op;
const take = (op: number, of: number): Op =>
  ({
    kind: "resolve",
    op,
    event: op + 1,
    decision: "take_candidate",
    candidates: [of + 1],
    unit: "f2",
    take: of + 1,
  }) as unknown as Op;

function kernel(ops: readonly Op[]) {
  const table = shape(STATE);
  let state = emptyState(table);
  const records: OpRecord[] = [];
  for (const o of ops) {
    const r = judgeOp(state, toInput(o));
    records.push(r.judgement.record);
    state = r.state;
  }
  return { table, records, state };
}

describe("the writes that cut a write into several items, in its `deps`", () => {
  // 3 over a part of the 2s cuts the correction to 2. The write of #30 says 2 where it is 2 already,
  // made without having seen that, so it is in effect beside it and corroborates nothing.
  const named = (seen: number) => {
    const { state } = kernel([
      write(10, 0, "1", ["10-01"], true),
      write(20, 10, "2", ["11-01", "11-13"], true),
      write(30, 10, "2", ["11-05", "11-07"]),
      write(40, 30, "3", ["11-05", "11-09"], true),
      write(50, seen, "2", { now: "11-06" }),
    ]);
    expect(state.items.find((x) => x.event === 31)?.status).toBe("applied");
    const mine = state.items.filter((x) => x.event === 51);
    expect(mine.some((x) => x.status === "candidate")).toBe(true);
    return mine.map((x) => [...new Set(x.deps.map((d) => d.event))].sort());
  };

  it("one in effect since the version seen is named, also with the value that was there already", () => {
    for (const deps of named(20)) expect(deps).toContain(31);
  });

  it("one the version seen already had is not, though it ends on the same day", () => {
    for (const deps of named(30)) {
      expect(deps).toContain(41);
      expect(deps).not.toContain(31);
    }
  });
});

// An undo put back what was there before #20, over the days of #20. The write of #40 has a day in
// common with those but was made after #20: it does not give the state the undo went back to, so it
// states no day of what the undo wrote back (09-event-format §5.7, the `deps` row). With S20 deleted
// nobody states that day any more, and the value taken runs on.
describe.each([
  {
    name: "begins",
    undone: ["11-09", "11-13"],
    beside: ["11-07", "11-09"],
    now: "11-10",
    over: ["11-03", "11-13"],
  },
  {
    name: "ends",
    undone: ["11-01", "11-11"],
    beside: ["11-11", "11-13"],
    now: "11-04",
    over: ["11-05", "11-13"],
  },
] as const)("a later write meeting an undone one on the day that $name", (x) => {
  const ops = [
    write(10, 0, "1", ["10-01"], true),
    write(20, 10, "2", x.undone, true),
    write(40, 10, "2", x.beside),
    undo(50, 20),
    write(80, 30, "2", { now: x.now }),
    write(90, 80, "5", x.over, true),
    take(110, 80),
  ];
  const landed = (items: readonly { event: number; status: string; valid: unknown }[]) =>
    items.filter((y) => y.event === 111 && y.status === "applied").flatMap((y) => y.valid);

  it("the value taken lands on all of it", () => {
    const { table, records } = kernel(ops);
    const { state } = replayDeletion(
      table,
      records,
      deletedContributions(ops, new Set(["S20"]), true),
    );
    expect(landed(state.items)).toEqual([{ from: "2026-10-01", to: null }]);
  });

  // Known: the evaluator takes every write before the undo for a giver. Remove `fails` with its fix.
  it.fails("the reference evaluator has the same", () => {
    const { final } = evaluateLog(STATE, [
      ...ops,
      { kind: "deletion", op: 120, id: "d", sources: ["S20"] },
    ]);
    expect(landed(final.items)).toEqual([{ from: "2026-10-01", to: null }]);
  });
});

// The write of #60 is on another field and was made after the version the correction of #90 saw: a
// correction names the writes since that version on its own field or on existence only
// (09-event-format §5.7), so #60, where the entity begins to have a value, states no day of it. With
// S40 deleted nobody states 11-07, and the value taken lands from where the write over it begins.
it("a write on another field since the version seen states no day of a correction", () => {
  const ops = [
    write(10, 0, "1", ["11-03"], true),
    write(20, 10, "3", { now: "11-10" }, true),
    write(40, 20, "1", ["11-07", "11-09"], true),
    write(60, 40, "1", ["11-03", "11-07"], true, "f3"),
    write(90, 20, "3", { now: "11-06" }),
    write(100, 90, "6", ["11-05", "11-09"], true),
    take(120, 90),
  ];
  const landed = (items: readonly { event: number; status: string; valid: unknown }[]) =>
    items.filter((y) => y.event === 121 && y.status === "applied").flatMap((y) => y.valid);
  const on = [{ from: "2026-11-05", to: "2026-11-09" }];
  const { table, records } = kernel(ops);
  const { state } = replayDeletion(
    table,
    records,
    deletedContributions(ops, new Set(["S40"]), true),
  );
  expect(landed(state.items)).toEqual(on);
  const last = evaluateLog(STATE, [
    ...ops,
    { kind: "deletion", op: 130, id: "d", sources: ["S40"] },
  ]).final;
  expect(landed(last.items)).toEqual(on);
});
