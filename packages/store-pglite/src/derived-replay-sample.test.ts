// Exports releases 0.5.4 and 0.6.0 made of a slot with a derived table, what it read deleted
// (derived-replay-sample-make.test.ts made packages/test-backend/fixtures/derived-replay/): those
// releases refuse to import them, or import them with wrong derived values (#1634). This version
// imports them to the rows the store had, `ver` included, and replays the log to the same.
// Fictional data.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  importIntoStaging,
  type ReadTx,
  reconcileLog,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
const SAMPLES = join(import.meta.dirname, "../../test-backend/fixtures/derived-replay");

let copy: ReusableStore;
let scratch: ReusableStore;
beforeAll(async () => {
  copy = await openReusable("saveslot-derived-sample-");
  scratch = await openReusable("saveslot-derived-sample-scratch-");
}, T);
afterAll(async () => {
  await copy?.close();
  await scratch?.close();
}, T);

it.each(
  ["v0.5.4", "v0.6.0"].flatMap((v) => ["refused", "wrong", "pending"].map((name) => ({ v, name }))),
)(
  "$v, $name: imports to the rows the store had",
  async ({ v, name }) => {
    await copy.reset();
    await scratch.reset();
    const said = JSON.parse(readFileSync(join(SAMPLES, v, "daily.json"), "utf8"))[name];
    const lines = gunzipSync(readFileSync(join(SAMPLES, v, `${name}.ndjson.gz`)))
      .toString("utf8")
      .split("\n")
      .filter((l) => l !== "");
    const s = await importIntoStaging({ staging: copy.store, body: bodyOf(lines) });
    // The import finished: what a pending deletion lists, left out of the file, is a tombstone's.
    await appendImportEvent(copy.store, {
      user: `u_${"1".repeat(26)}` as never,
      tenant: `tn_${"7".repeat(26)}` as never,
      manifest: s.manifest,
      placeholders: s.placeholders,
      now: "2026-11-11T08:00:00.000Z" as never,
    });
    const daily = await copy.store.read((tx: ReadTx) =>
      tx.query(
        `SELECT p.group_key, d.f_f2::text AS total, d.ver::text AS ver
         FROM d_t2_v1 d JOIN partitions p USING (partition_id) ORDER BY p.group_key`,
      ),
    );
    expect(daily.rows).toEqual(said.daily);
    expect(said.release_imported).not.toEqual(said.daily);
    const r = await reconcileLog({ live: copy.store, scratch: scratch.store });
    expect(r.mismatches).toEqual([]);
  },
  T,
);
