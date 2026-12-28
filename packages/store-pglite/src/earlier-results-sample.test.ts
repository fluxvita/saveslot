// Logs 0.6.1 wrote with an earlier deletion on the row, pending or cancelled, whose blocks keep the
// value a write-back took from another write (earlier-results-sample-make.test.ts made
// packages/test-backend/fixtures/earlier-results/v0.6.1/): a deletion of that write made from now
// on leaves the value nowhere, and its cancellation puts everything back.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { appendImportEvent, importIntoStaging, writeExport } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import {
  type Any,
  cancel,
  carryOut,
  holding,
  KINDS,
  now,
  pendingDeletion,
  readsGiving,
  remove,
  replaysTheSame,
  restart,
  store,
  TENANT,
  USER,
  useStores,
} from "./testing/carried-value.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";

const SAMPLES = join(import.meta.dirname, "../../test-backend/fixtures/earlier-results/v0.6.1");
useStores();

/** The sample imported into the emptied store, ten minutes after it began. */
async function imported(name: string): Promise<{ on: Any; from: number }> {
  await restart(600);
  const lines = gunzipSync(readFileSync(join(SAMPLES, `${name}.ndjson.gz`)))
    .toString("utf8")
    .split("\n")
    .filter((l) => l !== "");
  const { manifest } = await importIntoStaging({ staging: store(), body: bodyOf(lines) });
  await appendImportEvent(store(), {
    user: USER as never,
    tenant: TENANT as never,
    manifest,
    now: now() as never,
  });
  return JSON.parse(readFileSync(join(SAMPLES, "rows.json"), "utf8"))[name];
}
const exported = async (): Promise<string> => {
  const out: string[] = [];
  await store().read((tx) =>
    writeExport(tx, { includePendingDeletion: true, exportedAt: now() as never }, async (l) => {
      out.push(l);
    }),
  );
  return out.join("");
};

describe.each(KINDS)("a log of 0.6.1, a table of kind %s", (kind) => {
  it.each(["pending", "cancelled"])(
    "the earlier deletion %s",
    async (state) => {
      const { on, from } = await imported(`${kind}-${state}`);
      const held = (await holding("quince")).map((x) => x.at);
      expect(held.some((at: string) => at.startsWith("deletion.confirmed results/"))).toBe(true);
      const before = await readsGiving(on, "quince");
      const earlier = state === "pending" ? [await pendingDeletion()] : [];
      const first = await remove(from);
      expect(await readsGiving(on, "quince")).toEqual([]);
      await cancel(first);
      expect(await readsGiving(on, "quince")).toEqual(before);
      await replaysTheSame();
      const last = await remove(from);
      // The deletion 0.6.1 confirmed leaves copies of its own word ("medlar"): it listed fewer blocks.
      for (const id of [...earlier, last])
        await carryOut(id, state === "pending" ? "earlier" : undefined);
      expect(await holding("quince")).toEqual([]);
      expect(await readsGiving(on, "quince")).toEqual([]);
      expect(await exported()).not.toContain("quince");
      await replaysTheSame();
    },
    240_000,
  );
});
