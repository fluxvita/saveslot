// Random histories on a slot with a derived table, their deletions carried out (#1634;
// 09-event-format §5.7 `write.derived`, `apply`): rows inserted, moved between days, corrected,
// revoked, writes undone, the rule changed, an optional field added, sources deleted, deletions cancelled and carried out.
// The log then replays from empty, and its export imports in both modes, to the derived rows the
// store has, `ver` included; again once every deletion is carried out. The shapes known to have
// failed are fixed cases in derived-replay.test.ts. Fictional data.

import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { DerivedHistory, type Step, type Value } from "./testing/derived-history.fixture.ts";

vi.setConfig({ testTimeout: 1_800_000 });

const RUNS = propRuns(40);
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261226
      : undefined;

const day = fc.nat(2);
const kcal = fc.integer({ min: 1, max: 300 });
const row = fc.nat(99);
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ do: fc.constant("insert" as const), day, kcal }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("correct" as const), row, day }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("correct" as const), row, kcal }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("correct" as const), row, day, kcal }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("revoke" as const), row }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("undo" as const), write: row }) },
  { weight: 1, arbitrary: fc.constant({ do: "switch" as const }) },
  { weight: 1, arbitrary: fc.constant({ do: "addField" as const }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("delete" as const), write: row }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("cancel" as const), pending: row }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("carryOut" as const), pending: row }) },
);
const history = fc.tuple(
  fc.constantFrom<Value>("sum", "max"),
  fc.tuple(day, kcal),
  fc.array(step, { minLength: 4, maxLength: 10 }),
  row,
);

let h: DerivedHistory;
beforeAll(async () => {
  h = await DerivedHistory.open();
}, 240_000);
afterAll(async () => {
  await h?.close();
}, 240_000);

it("the log replays and imports to the store's derived rows", async () => {
  let carriedOut = 0;
  let samples = 0;
  await fc.assert(
    fc.asyncProperty(history, async ([value, first, steps, last]) => {
      await h.run(
        [{ do: "insert", day: first[0], kcal: first[1] }, ...steps, { do: "delete", write: last }],
        value,
        true,
      );
      expect(await h.checkCopies()).toEqual([]);
      const deletions = h.pending + (h.done.get("carryOut") ?? 0);
      if (h.pending > 0) {
        await h.carryOutAll();
        expect(await h.checkCopies()).toEqual([]);
      }
      samples++;
      if (deletions > 0) carriedOut++;
    }),
    { numRuns: RUNS, ...(SEED !== undefined ? { seed: SEED } : {}) },
  );
  // Most histories have a deletion carried out: the generator still reaches what this is about.
  expect(carriedOut).toBeGreaterThan(samples / 2);
});
