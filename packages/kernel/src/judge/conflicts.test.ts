// Which operations a write conflicts with (`conflictingOps`), and where an operation changed a field
// (`RowState.changedBy`), against how they were worked out before (conflicts-former.fixture.ts): the
// same whole judgement of every op of random histories, on the three kinds of table, and of their
// replays with a source deleted; and how much is looked up for a write that did not see many others.

import type { BizPoint, FieldId, FieldValue } from "@fluxvita/saveslot-contract-core";
import type { Op, TableSchema } from "@fluxvita/saveslot-reference";
import { DAYS, EVENT, propRuns, STATE } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formerChangedBy, formerConflictingOps } from "./conflicts-former.fixture.ts";
import { JudgeError } from "./errors.ts";
import { judgeOp } from "./judge.ts";
import type { ExternalChange } from "./model.ts";
import { replayDeletion } from "./replay-deletion.ts";
import { deletedContributions, judged, scenario, toInput } from "./scenarios.fixture.ts";
import { RowState } from "./state.ts";

vi.setConfig({ testTimeout: 120_000 });

/** Which of the two is asked, and what the conflict checks met. */
const asked = vi.hoisted(() => ({ former: false, checks: 0, conflicts: 0 }));
vi.mock("./conflicts.ts", async (actual) => {
  const real = await actual<typeof import("./conflicts.ts")>();
  return {
    ...real,
    conflictingOps: (...args: Parameters<typeof real.conflictingOps>) => {
      const out = asked.former ? formerConflictingOps(...args) : real.conflictingOps(...args);
      asked.checks++;
      if (out.ops.length > 0) asked.conflicts++;
      return out;
    },
  };
});

afterEach(() => {
  vi.restoreAllMocks();
  Object.assign(asked, { former: false, checks: 0, conflicts: 0 });
});

/** What `run` gives, or the refusal, with the present way and with the former one. */
function bothWays<T>(run: () => T): { now: unknown; former: unknown } {
  const once = () => {
    try {
      return run();
    } catch (e) {
      if (e instanceof JudgeError) return { refused: e.message, detail: e.detail };
      throw e;
    }
  };
  const now = once();
  asked.former = true;
  const spy = vi.spyOn(RowState.prototype, "changedBy").mockImplementation(function (
    this: RowState,
    m,
    f,
  ) {
    return formerChangedBy(this, m, f);
  });
  try {
    return { now, former: once() };
  } finally {
    spy.mockRestore();
    asked.former = false;
  }
}

const GROUP = [["f2", "f3"]] as unknown as TableSchema["groups"];
const TABLES: readonly (readonly [string, TableSchema])[] = [
  ["state", STATE],
  ["state, a field group", { ...STATE, groups: GROUP } as TableSchema],
  ["state, no required field", { ...STATE, required: [] }],
  ["event", EVENT],
  ["event, a field group", { ...EVENT, groups: GROUP } as TableSchema],
  ["timeless", { ...EVENT, kind: "timeless" } as TableSchema],
];

/** A deletion event that changed a field between two operations: where, or wholly. */
const external = fc.record({
  after: fc.nat({ max: 8 }),
  field: fc.constantFrom("f2" as FieldId, "f3" as FieldId),
  from: fc.nat({ max: DAYS.length - 2 }),
  length: fc.option(fc.integer({ min: 1, max: 3 }), { freq: 3 }),
  whole: fc.nat({ max: 3 }).map((n) => n === 0),
});

describe("what a write conflicts with, against the former way of finding it", () => {
  it.each(TABLES)("%s table, random histories", (_, schema) => {
    let replays = 0;
    let withExternal = 0;
    fc.assert(
      fc.property(
        scenario(schema.kind === "state"),
        fc.array(external, { maxLength: 2 }),
        fc.nat(),
        ({ ops, decisions }, changes, pick) => {
          // Judged as written: conflicts, corroborations, candidates, `deps`, warnings, all of it.
          const { now, former } = bothWays(() =>
            judged(schema, ops, decisions).steps.map((x) => x.judgement),
          );
          expect(now).toEqual(former);
          const { table, steps } = judged(schema, ops, decisions);
          // Each write and revoke again, deletion events among what it did not see.
          for (const x of steps) {
            if (x.op.kind !== "write" && x.op.kind !== "revoke") continue;
            const given = changes.map(({ after, field, from, length, whole }): ExternalChange => {
              const to = length === null ? null : (DAYS[from + length] ?? null);
              const valid = [{ from: DAYS[from] as BizPoint, to }];
              return {
                op: after * 10 + 7,
                changed: new Map([[field, whole ? ("whole" as const) : valid]]),
                changedEntity: true,
              };
            });
            if (given.length === 0) break;
            const again = bothWays(
              () => judgeOp(x.before, { ...toInput(x.op), external: given } as never).judgement,
            );
            expect(again.now).toEqual(again.former);
            withExternal++;
          }
          // Replayed with one of its sources deleted.
          const all = steps.map((x) => x.op);
          const sources = [
            ...new Set(
              all.flatMap((o) =>
                o.kind === "write" ? Object.values(o.fields).flatMap((x) => x?.sources ?? []) : [],
              ),
            ),
          ];
          if (sources.length === 0) return;
          const gone = deletedContributions(
            all,
            new Set([sources[pick % sources.length] as string]),
            true,
          );
          const replay = bothWays(() => {
            const { records, restated } = replayDeletion(
              table,
              steps.map((x) => x.judgement.record),
              gone,
            );
            return { records, restated };
          });
          expect(replay.now).toEqual(replay.former);
          replays++;
        },
      ),
      { numRuns: propRuns(200), seed: 1775 },
    );
    expect(replays).toBeGreaterThan(0);
    expect(withExternal).toBeGreaterThan(0);
    // Both answers met: a conflict, and none.
    expect(asked.conflicts).toBeGreaterThan(0);
    expect(asked.checks).toBeGreaterThan(asked.conflicts);
  });
});

describe("a write that did not see many others", () => {
  const day = (n: number) =>
    new Date(Date.UTC(2026, 9, 1) + n * 86_400_000).toISOString().slice(0, 10) as BizPoint;
  const write = (op: number, seen: number, from: number, fields: Record<string, FieldValue>): Op =>
    ({
      kind: "write",
      op,
      event: op + 1,
      seen,
      valid: { from: { mode: "given", value: day(from) }, to: { mode: "open" } },
      fields: Object.fromEntries(
        Object.entries(fields).map(([f, value]) => [f, { value, sources: [`S${op}`] }]),
      ),
    }) as Op;

  /**
   * Values looked up to judge it after `n` writes, each starting a day after the last: a value of
   * its own, or, met only at the end, the one all but the last of them gave. Only these are counted:
   * the row's items are still gone through for each operation, which costs far less.
   */
  const cost = (n: number, value: (i: number) => string, late: string) => {
    const ops = Array.from({ length: n + 1 }, (_, i) =>
      write((i + 1) * 10, i * 10, i, i === 0 ? { f2: "first", f3: "a" } : { f2: value(i) }),
    );
    const state = judged(STATE, ops, []).steps.at(-1)?.state as RowState;
    const input = toInput(write((n + 2) * 10, 10, 1, { f2: late }));
    const count = () => {
      const token = vi.spyOn(RowState.prototype, "token");
      const { judgement } = judgeOp(state, input);
      const looked = token.mock.calls.length;
      token.mockRestore();
      return { looked, with: judgement.conflicts[0]?.with.length ?? 0 };
    };
    return count();
  };

  it.each([
    ["each of another value", (i: number) => String(i), "late"],
    ["every second of the same value", (i: number) => (i % 2 === 0 ? "same" : String(i)), "same"],
  ] as const)("%s: as many looks as there are writes, not their square", (_, value, late) => {
    const [a, b] = [cost(40, value, late), cost(80, value, late)];
    expect(a.with).toBeGreaterThan(0);
    expect(b.with).toBeGreaterThan(a.with);
    expect(b.looked / a.looked).toBeLessThan(2.5);
    expect(b.looked).toBeLessThan(40 * 80);
  });
});
