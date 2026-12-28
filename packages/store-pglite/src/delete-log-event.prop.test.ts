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
