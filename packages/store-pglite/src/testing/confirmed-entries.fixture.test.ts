// What the reference for the `confirmation` blocks a deletion lists (confirmed-entries.fixture.ts)
// says when a list lacks one or has one too many, on the two logs of a sample 0.7.2 wrote.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { importIntoStaging, type ReadTx } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, expect, it } from "vitest";
import { confirmationsOver } from "./confirmed-entries.fixture.ts";
import { listedOf } from "./delete-log-check.fixture.ts";
import { bodyOf } from "./export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./reusable-store.fixture.ts";

const SAMPLES = join(import.meta.dirname, "../../../test-backend/fixtures/older-then-newer/v0.7.2");
let s: ReusableStore;
beforeAll(async () => {
  s = await openReusable("saveslot-confirmed-entries-");
}, 120_000);
afterAll(() => s?.close(), 120_000);

async function load(name: string): Promise<void> {
  await s.reset();
  const lines = gunzipSync(readFileSync(join(SAMPLES, `${name}.ndjson.gz`)))
    .toString("utf8")
    .split("\n")
    .filter((l) => l !== "");
  await importIntoStaging({ staging: s.store, body: bodyOf(lines) });
}
const one = async (sql: string) =>
  (await s.store.read((tx: ReadTx) => tx.query<{ seq: number; path: string }>(sql))).rows[0] as {
    seq: number;
    path: string;
  };
const DECISION = "SELECT seq::int AS seq, path FROM log_content WHERE path = 'confirmation'";

it("due with an entry it was made over, and not with any other block", async () => {
  await load("confirmation-before");
  const decision = await one(DECISION);
  const entry = await one(
    "SELECT seq::int AS seq, path FROM log_content WHERE path LIKE 'candidates/%' ORDER BY seq LIMIT 1",
  );
  const word = await one(
    "SELECT seq::int AS seq, path FROM log_content WHERE path = 'text' ORDER BY seq LIMIT 1",
  );
  const over = (list: readonly { seq: number; path: string }[]) =>
    s.store.read((tx: ReadTx) => confirmationsOver(tx, list));
  // A list with the entry that lacks the hash differs from this, and so does one with the hash alone.
  expect(await over([entry])).toEqual([`${decision.seq} confirmation`]);
  expect(await over([word])).toEqual([]);
  expect(await over([decision])).toEqual([]);
}, 120_000);

it("an entry cleared and the hash over it left, as 0.7.2 did: no set of entries gives the hash", async () => {
  await load("confirmation-after");
  const confirmed = await one(
    "SELECT seq::int AS seq, type AS path FROM log_events WHERE type = 'deletion.confirmed'",
  );
  await expect(
    s.store.read((tx: ReadTx) => listedOf(tx, confirmed.seq, new Map())),
  ).rejects.toThrow("gives the hash");
}, 120_000);
