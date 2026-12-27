// The check of testing/delete-log-check.fixture.ts where a switch adds the table an optional field
// before one of the deletions.

import { appendFileSync } from "node:fs";
import { scenario } from "@fluxvita/saveslot-kernel/testing";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { both, RUNS, SEED, tableCheck, useStores } from "./testing/delete-log-check.fixture.ts";

useStores();

describe.each(both)("%s table", (_, schema, isState) => {
  const { seen, refused, unknownPaths, checkSample } = tableCheck(schema, isState);

  it("the three ways agree, the tables given an optional field before one of the deletions", async () => {
    const runs = Math.ceil(RUNS / 2);
    await fc.assert(
      fc.asyncProperty(
        scenario(isState),
        fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
        fc.nat(),
        fc.nat(),
        async ({ ops, decisions }, picks, mask, at) => {
          await checkSample(ops, decisions, picks, mask, [], true, at % picks.length);
        },
      ),
      {
        numRuns: runs,
        ...(SEED !== undefined ? { seed: SEED } : {}),
        ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
      },
    );
    const counts = JSON.stringify({ ...seen, refused });
    if (process.env["DELETE_LOG_STATS"])
      appendFileSync(process.env["DELETE_LOG_STATS"], `${schema.kind} switched ${counts}\n`);
    expect({ unknownPaths: [...unknownPaths], counts }).toEqual({ unknownPaths: [], counts });
    // None refused for the switch, and enough of them compared with one.
    expect({ refused: refused["schema_switch"] ?? 0, counts }).toEqual({ refused: 0, counts });
    expect({ switched: seen.switched >= Math.ceil(runs / 4), counts }).toEqual({
      switched: true,
      counts,
    });
  });
});
