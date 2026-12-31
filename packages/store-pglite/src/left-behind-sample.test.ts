// Exports release 0.7.1 made of a slot whose derived table a schema change had left behind, a write
// on its base table deleted (left-behind-sample-make.test.ts made
// packages/test-backend/fixtures/left-behind/): that release refuses to import them (#2096). This
// version imports them without the groups left behind, and says which those were. What the release's
// switch did not compute stays missing, as it was in the release's store, until `values.repair`
// puts it right. Fictional data.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  importIntoStaging,
  loadRsql,
  type PassedGroup,
  type ReadTx,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
const SAMPLES = join(import.meta.dirname, "../../test-backend/fixtures/left-behind/v0.7.1");

let copy: ReusableStore;
beforeAll(async () => {
  await loadRsql();
  copy = await openReusable("saveslot-left-behind-sample-");
}, T);
afterAll(() => copy?.close(), T);

/** The groups the release's store had, each left behind: none of them has a row. */
const SAID = {
  "by-owner": ["[null]"],
  "by-owner-pending": ["[null]"],
  "by-owner-moved": ["[null]"],
  "having-moved": ['["y"]'],
} as const;

it.each(Object.entries(SAID))(
  "%s: imported past the groups left behind, and no other",
  async (name, left) => {
    await copy.reset();
    const said = JSON.parse(readFileSync(join(SAMPLES, "tally.json"), "utf8"))[name];
    expect(said.release_imported).toBe("apply stopped at this event");
    const lines = gunzipSync(readFileSync(join(SAMPLES, `${name}.ndjson.gz`)))
      .toString("utf8")
      .split("\n")
      .filter((l) => l !== "");
    const passed: PassedGroup[] = [];
    await importIntoStaging({
      staging: copy.store,
      body: bodyOf(lines),
      onPassed: (x) => passed.push(x),
    });
    const tally = await copy.store.read((tx: ReadTx) =>
      tx.query<{ group_key: string }>(
        "SELECT p.group_key FROM d_t2_v1 d JOIN partitions p USING (partition_id) ORDER BY p.group_key",
      ),
    );
    expect(tally.rows).toEqual([]);
    const keys = await copy.store.read((tx: ReadTx) =>
      tx.query<{ group_key: string }>(
        "SELECT group_key FROM partitions WHERE partition_id = ANY($1) ORDER BY group_key",
        [passed.map((x) => x.partition)] as never,
      ),
    );
    expect(keys.rows.map((x) => x.group_key)).toEqual(left);
    // What was deleted held a field the rule reads.
    expect(new Set(passed.map((x) => x.reason))).toEqual(new Set(["cannot_tell"]));
    expect(said.tally.map((x: { group_key: string }) => x.group_key)).toEqual(left);
  },
  T,
);
