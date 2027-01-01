// Why a value not deleted is read on fewer days (./now-shorter.ts), on states judged without a
// store: what a deletion of this version is refused for before it has a preview (a write back to
// waiting, 07-scope-v1 «Deletions refused whole in this version»), and what a resolution put back.

import type { Op } from "@fluxvita/saveslot-reference";
import { STATE } from "@fluxvita/saveslot-reference/testing";
import { expect, it } from "vitest";
import { replayDeletion } from "../judge/replay-deletion.ts";
import { deletedContributions, judged } from "../judge/scenarios.fixture.ts";
import { RowState } from "../judge/state.ts";
import { nowShorter } from "./now-shorter.ts";

const given = (value: string) => ({ mode: "given" as const, value });
const shorterWithout = (source: string, ops: readonly Any[]) => {
  const { table, steps } = judged(STATE, ops as readonly Op[], []);
  expect(steps).toHaveLength(ops.length);
  const records = steps.map((x) => x.judgement.record);
  const gone = deletedContributions(
    steps.map((x) => x.op),
    new Set([source]),
    true,
  );
  const after = replayDeletion(table, records, gone).state;
  return nowShorter(table.fields, new RowState(table, records), after, gone, []).map((x) => ({
    from: x.from,
    fields: Object.fromEntries(x.fields),
    after: x.after,
    lost: x.lost,
  }));
};
// biome-ignore lint/suspicious/noExplicitAny: operations written out
type Any = any;

it("a write that said again the value deleted, part of it waiting: it waits there too", () => {
  const write = (op: number, seen: number, from: string, value: string, source: string) => ({
    kind: "write",
    op,
    event: op + 1,
    seen,
    valid: { from: given(from), to: { mode: "open" } },
    fields: { f2: { value, sources: [source], explicit: true } },
  });
  expect(
    shorterWithout("S1", [
      write(10, 0, "2026-10-01", "9", "S1"),
      { ...write(40, 10, "2026-11-09", "2", "S2"), acknowledge: ["overwrite"] },
      {
        ...write(60, 20, "2026-11-07", "9", "S3"),
        valid: { from: given("2026-11-07"), to: { mode: "next_change" } },
      },
    ]),
  ).toEqual([
    {
      from: { seq: 61 },
      fields: { f2: "9" },
      after: [],
      lost: [{ valid: { from: "2026-11-07", to: "2026-11-09" }, reason: "undecided" }],
    },
  ]);
});

it("a value a resolution took, a revoke there in effect now: revoked, not waiting", () => {
  const days = { from: given("2026-11-07"), to: given("2026-11-09") };
  expect(
    shorterWithout("S1", [
      {
        kind: "write",
        op: 10,
        event: 11,
        seen: 0,
        valid: { from: given("2026-10-01"), to: { mode: "open" } },
        fields: { f2: { value: "1", sources: ["S1"] } },
        acknowledge: ["overwrite"],
      },
      {
        kind: "revoke",
        op: 20,
        event: 21,
        seen: 0,
        valid: { from: given("2026-11-03"), to: given("2026-11-09") },
        validSources: ["S5"],
      },
      {
        kind: "write",
        op: 30,
        event: 31,
        seen: 0,
        valid: days,
        fields: { f2: { value: "9", sources: ["S2"], explicit: true } },
      },
      {
        kind: "resolve",
        op: 35,
        event: 36,
        decision: "take_candidate",
        candidates: [31],
        unit: "f2",
        take: 31,
      },
    ]),
  ).toEqual([
    {
      from: { seq: 31 },
      fields: { f2: "9" },
      after: [],
      lost: [{ valid: { from: "2026-11-07", to: "2026-11-09" }, reason: "revoked" }],
    },
  ]);
});
