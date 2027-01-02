// The check of testing/delete-log-check.fixture.ts with the stated days apart (state table).

import { scenario } from "@fluxvita/saveslot-kernel/testing";
import { enoughSamples, STATE } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  daysApart,
  LOOSE,
  RUNS,
  SEED,
  staleWrites,
  tableCheck,
  useStores,
} from "./testing/delete-log-check.fixture.ts";

useStores();

describe("state table", () => {
  // The same check of the days given, where it says the most: hardly any day stated twice.
  // On a table with no required field too, where any field's value makes the row exist.
  it.each([
    ["a field required", STATE],
    ["none required", LOOSE],
  ])(
    "with the stated days apart, %s: no read gives a day only deleted content states",
    async (_, table) => {
      const { seen, unknownPaths, checkSample } = tableCheck(table, true);
      await fc.assert(
        fc.asyncProperty(
          scenario(true),
          fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
          fc.nat(),
          staleWrites,
          async ({ ops, decisions }, picks, mask, stale) => {
            const [apart, later] = daysApart(ops, stale);
            const t0 = performance.now();
            const late = setTimeout(
              () =>
                process.stderr.write(
                  `ZZ a history past 20 s: ${JSON.stringify([apart, decisions, picks, mask, later])}\n`,
                ),
              20_000,
            );
            try {
              await checkSample(apart, decisions, picks, mask, later, true);
            } catch (e) {
              process.stderr.write(
                `ZZ failed: ${JSON.stringify([apart, decisions, picks, mask, later])}\n`,
              );
              throw e;
            } finally {
              clearTimeout(late);
              const ms = performance.now() - t0;
              if (ms > 20_000) process.stderr.write(`ZZ it took ${Math.round(ms)} ms\n`);
            }
          },
        ),
        {
          numRuns: Math.ceil(RUNS / 3),
          ...(SEED !== undefined ? { seed: SEED } : {}),
          endOnFailure: true,
          ...(process.env["PROP_PATH"]
            ? { path: process.env["PROP_PATH"], endOnFailure: true }
            : {}),
        },
      );
      // Every position listed is one the block model has, or is left out by name (`SKIPPED`).
      expect([...unknownPaths]).toEqual([]);
      if (enoughSamples({ check: "days and items checked", needs: 60, runs: RUNS }))
        expect({
          days: seen.daysChecked > 0,
          items: seen.itemDays > 0,
        }).toEqual({ days: true, items: true });
    },
  );
});
