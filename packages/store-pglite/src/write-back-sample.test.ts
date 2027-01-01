// Logs 0.7.2 wrote with three deletions pending on a row whose value was put back
// (write-back-sample-make.test.ts made packages/test-backend/fixtures/write-back/v0.7.2/): the
// deletion of the write undone, which 0.7.2 cannot cancel, is cancelled from now on.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { appendImportEvent, importIntoStaging, query } from "@fluxvita/saveslot-kernel";
import { expect, it } from "vitest";
import {
  type Any,
  cancel,
  ctx,
  KINDS,
  now,
  replaysTheSame,
  restart,
  store,
  TENANT,
  USER,
  useStores,
} from "./testing/carried-value.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";

const SAMPLES = join(import.meta.dirname, "../../test-backend/fixtures/write-back/v0.7.2");
useStores();

it.each(KINDS)(
  "a log of 0.7.2, a table of kind %s: cancelled, pending since before",
  async (kind) => {
    await restart(600);
    const lines = gunzipSync(readFileSync(join(SAMPLES, `${kind}.ndjson.gz`)))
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
    const { on, cancelled } = JSON.parse(readFileSync(join(SAMPLES, "rows.json"), "utf8"))[kind];
    await cancel(cancelled);
    const { rows }: Any = await query(store(), ctx(), { table: "t", ...on } as never);
    expect(rows[0].values.word).toBe("quince");
    await replaysTheSame();
  },
  240_000,
);
