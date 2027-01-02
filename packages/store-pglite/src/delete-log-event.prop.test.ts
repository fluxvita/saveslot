// A deletion written into the log and read back, three ways, on the event table: random histories
// (testing/delete-log-check.fixture.ts).

import { EVENT, type Step, toOps } from "@fluxvita/saveslot-reference/testing";
import { describe, it } from "vitest";
import { agreesThreeWays, tableCheck, useStores } from "./testing/delete-log-check.fixture.ts";

useStores();

describe("event table", () => {
  agreesThreeWays(EVENT, false);
});

describe("event table, fixed: a value carried from an item itself carried", () => {
  // The value written, then three times another one and back by an undo: the later undos carry the
  // one before (the seeds came on it once the kernel listed those blocks and the model did not).
  const { checkSample } = tableCheck(EVENT, false);
  const write = (v: string): Step => ({
    t: "write",
    f: "f2",
    v,
    src: ["S1"],
    from: 0,
    to: "open",
    lag: 0,
    explicit: true,
    ack: true,
  });
  const undo: Step = { t: "undo", back: 0, later: false, ack: true };
  const ops = toOps([write("1"), write("2"), undo, write("3"), undo, write("2"), undo], false);
  it.each([0, 1, 2, 3, 4, 5, 6])(
    "the deletion of source %i",
    async (pick) => {
      await checkSample(ops, [], [pick], 0, [], true);
    },
    180_000,
  );
});

describe("event table, fixed: a value a cancelled deletion restated, carried from an item itself carried", () => {
  // A source deleted, which restates an item and the one that carries it, and the deletion
  // cancelled; then the source the restated value came from is deleted. Both restatements hold what
  // it said, and both are listed (09 §3.5).
  const { checkSample } = tableCheck(EVENT, false);
  type Sample = Parameters<typeof checkSample>;
  const SAMPLES: Readonly<
    Record<string, readonly [Sample[0], Sample[1], Sample[2], Sample[3], Sample[4]]>
  > = {
    "the last write undone": [
      [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          fields: { f2: { value: "1", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 20,
          event: 21,
          seen: 10,
          fields: { f2: { value: "2", sources: ["S20"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 30,
          event: 31,
          seen: 20,
          fields: { f2: { value: "3", sources: ["S30"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 40,
          event: 41,
          seen: 10,
          fields: { f2: { value: "4", sources: ["S40"] } },
        },
        {
          kind: "write",
          op: 50,
          event: 51,
          seen: 20,
          fields: { f2: { value: "5", sources: ["S50"] } },
        },
        {
          kind: "resolve",
          op: 60,
          event: 61,
          decision: "take_previous",
          candidates: [41, 51],
          unit: "f2",
        },
        { kind: "undo", op: 70, event: 71, target: 60 },
        {
          kind: "undo",
          op: 80,
          event: 81,
          target: 50,
          includeLater: false,
          seen: 70,
          acknowledge: ["overwrite"],
        },
      ],
      [
        { after: 1646818999, pick: 167187068, kind: "undo", flag: 0, focus: true },
        { after: 1516761254, pick: 327220401, kind: "undo", flag: 1, focus: true },
      ],
      [2147483642, 489262905],
      1109997759,
      [
        {
          ver: 28,
          fields: ["f3"],
          value: "x",
          revoke: "interval",
          from: "2026-10-01",
          to: "2026-11-05",
          acknowledge: true,
        },
      ],
    ],
    "two more writes, one of them stale": [
      [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          fields: { f2: { value: "1", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 20,
          event: 21,
          seen: 10,
          fields: { f2: { value: "2", sources: ["S20"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 30,
          event: 31,
          seen: 20,
          fields: { f2: { value: "3", sources: ["S30"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 40,
          event: 41,
          seen: 10,
          fields: { f2: { value: "4", sources: ["S40"] } },
        },
        {
          kind: "write",
          op: 50,
          event: 51,
          seen: 20,
          fields: { f2: { value: "5", sources: ["S50"] } },
        },
        {
          kind: "resolve",
          op: 60,
          event: 61,
          decision: "take_previous",
          candidates: [41, 51],
          unit: "f2",
        },
        { kind: "undo", op: 70, event: 71, target: 60 },
        {
          kind: "write",
          op: 80,
          event: 81,
          seen: 70,
          fields: { f2: { value: "1", sources: ["S4"], explicit: false } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 90,
          event: 91,
          seen: 50,
          fields: { f2: { value: "9", sources: ["S6"], explicit: false } },
        },
      ],
      [{ after: 761567285, pick: 85146647, kind: "undo", flag: 0, focus: false }],
      [21127226, 186772542, 897110257],
      1226774930,
      [
        {
          ver: 2147483624,
          fields: ["f2", "f3"],
          value: "1",
          revoke: "whole",
          from: "2026-11-11",
          to: "2027-01-01",
        },
      ],
    ],
  };
  it.each(Object.entries(SAMPLES))(
    "%s",
    async (_, [ops, decisions, picks, mask, stale]) => {
      await checkSample(ops, decisions, picks, mask, stale, true);
    },
    180_000,
  );
});
