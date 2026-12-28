// Logs 0.6.1 wrote of a value taken back several times (carried-value-sample-make.test.ts made
// packages/test-backend/fixtures/carried-value/v0.6.1/): a deletion made from now on leaves the
// value nowhere, and its cancellation puts everything back. One confirmed by that release and not
// yet carried out clears what it listed then; cancelled and made again, it leaves nothing.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  history,
  importIntoStaging,
  query,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import {
  type Any,
  cancel,
  carryOut,
  ctx,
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

const T = 240_000;
const SAMPLES = join(import.meta.dirname, "../../test-backend/fixtures/carried-value/v0.6.1");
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
/** What the row and its timeline read as. */
const shown = async (on: Any) => {
  const { rows } = (await query(store(), ctx(), { table: "t", ...on } as never)) as Any;
  const past = (await history(store(), ctx(), {
    table: "t",
    ...on,
    mode: "timeline",
  } as never)) as Any;
  return { values: rows.map((x: Any) => x.values), timeline: past.entries };
};
const nothingLeft = async (on: Any) => {
  expect(await holding("quince")).toEqual([]);
  expect(await readsGiving(on, "quince")).toEqual([]);
  expect(await exported()).not.toContain("quince");
  await replaysTheSame();
};

describe.each(KINDS)("a log of 0.6.1, a table of kind %s", (kind) => {
  it(
    "deleted now: nothing left; cancelled: as before",
    async () => {
      const { on, from } = await imported(kind);
      const before = await shown(on);
      expect(before.values).toMatchObject([{ word: "quince" }]);
      expect(await readsGiving(on, "quince")).toEqual(
        expect.arrayContaining(["query", "timeline", "changes"]),
      );
      const first = await remove(from);
      expect(await readsGiving(on, "quince")).toEqual([]);
      await cancel(first);
      expect(await shown(on)).toEqual(before);
      await replaysTheSame();
      await carryOut(await remove(from));
      await nothingLeft(on);
    },
    T,
  );

  it(
    "deleted by 0.6.1, still pending: carried out, it clears what it listed; cancelled and made again, everything",
    async () => {
      const { on, from } = await imported(`${kind}-pending`);
      await carryOut(await pendingDeletion(), "earlier");
      // The copies it did not list stay in the log. No read gives one: it gave each of those items
      // again, with no value, and the timeline shows an item as given last.
      expect(await holding("quince")).not.toEqual([]);
      expect(await readsGiving(on, "quince")).toEqual([]);
      await replaysTheSame();

      await imported(`${kind}-pending`);
      await cancel(await pendingDeletion());
      await carryOut(await remove(from));
      await nothingLeft(on);
    },
    T,
  );
});
