// Rows whose insertion 0.6.1 let be undone after a schema change filled a required field with a
// constant (04-write-and-read «Undoing a write (undo)»), as its log has them
// (undone-creation-sample-make.test.ts made packages/test-backend/fixtures/undone-creation/): what
// was written stays as recorded, and undoing that undo gives the values back.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { appendImportEvent, importIntoStaging } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";
import { clock, type Row, send, shown, TENANT, USER } from "./testing/undone-creation.fixture.ts";

const T = 240_000;
const SAMPLE = join(import.meta.dirname, "../../test-backend/fixtures/undone-creation/v0.6.1");
const NOW = "2026-11-10T10:00:00.000Z";

let stores: ReusableStore[] = [];
beforeAll(async () => {
  for (const n of ["live", "scratch", "spare"])
    stores.push(await openReusable(`saveslot-undone-creation-${n}-`));
}, T);
afterAll(async () => {
  for (const s of stores) await s.close();
  stores = [];
}, T);

it(
  "the undo stays as recorded, the values come back by undoing it, and the insertion is refused",
  async () => {
    const [live, a, b] = stores as [ReusableStore, ReusableStore, ReusableStore];
    const { rows, before, after } = JSON.parse(
      readFileSync(join(SAMPLE, "rows.json"), "utf8"),
    ) as Record<"before" | "after", Record<string, unknown>> & { rows: Row[] };
    const lines = gunzipSync(readFileSync(join(SAMPLE, "log.ndjson.gz")))
      .toString("utf8")
      .split("\n")
      .filter((l) => l !== "");
    const s = await importIntoStaging({ staging: live.store, body: bodyOf(lines) });
    await appendImportEvent(live.store, {
      user: USER as never,
      tenant: TENANT as never,
      manifest: s.manifest,
      now: NOW as never,
    });
    const now = clock(NOW);
    // As the release showed them, the emptied rows too; and a replay from empty gives the same.
    expect(await shown(live.store, now)).toEqual(after);
    await replaysAsLive(live.store, a, b, { exportedAt: now() });

    const undo = (r: Row, op: number) =>
      send(live.store, now, 2, r.kind, { ...r.on, revert: { undo: op } });
    for (const r of rows) if (r.undone !== undefined) await undo(r, r.undone);
    expect(await shown(live.store, now)).toEqual(before);
    for (const r of rows)
      await expect(undo(r, r.inserted)).rejects.toMatchObject({
        code: "invalid_argument",
        detail: { reason: "undo_target" },
      });
    // The later write that 0.6.1 took for the creation can be undone.
    for (const r of rows)
      if (r.again !== undefined) expect((await undo(r, r.again)).ops[0].undo.of).toBe(r.again);
    await replaysAsLive(live.store, a, b, { exportedAt: now() });
  },
  T,
);
