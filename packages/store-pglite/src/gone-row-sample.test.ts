// Rows a deletion took away whole and that 0.6.1 then let be written to by their ID (03-deletion
// «Writes after the deletion is carried out»), as its log has them (gone-row-sample-make.test.ts
// made packages/test-backend/fixtures/gone-row/): what was written stays as recorded and replays to
// what that release showed; from now on such a write is refused.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { appendImportEvent, importIntoStaging } from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import {
  type Accepted,
  clock,
  KINDS,
  TENANT,
  tenantOf,
  USER,
  undoOn,
  writeOn,
} from "./testing/gone-row.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
const SAMPLE = join(import.meta.dirname, "../../test-backend/fixtures/gone-row/v0.6.1");
const NOW = "2026-11-13T10:00:00.000Z";

let stores: ReusableStore[] = [];
let dir: string;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-gone-row-sample-"));
  for (const n of ["live", "scratch", "spare"])
    stores.push(await openReusable(`saveslot-gone-row-sample-${n}-`));
}, T);
afterAll(async () => {
  for (const s of stores) await s.close();
  stores = [];
  rmSync(dir, { recursive: true, force: true });
}, T);

it(
  "the writes stay as recorded and replay the same; a row they did not bring back takes no more",
  async () => {
    const [live, a, b] = stores as [ReusableStore, ReusableStore, ReusableStore];
    const { rows, shown } = JSON.parse(readFileSync(join(SAMPLE, "rows.json"), "utf8")) as {
      rows: Accepted[];
      shown: Record<string, { values: unknown }[]>;
    };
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
    const t = tenantOf(live.store, openFileAnchorStore(join(dir, "anchor.json")), now);
    const values = async () =>
      Object.fromEntries(
        await Promise.all(KINDS.map(async (k) => [k, (await t.shown(k)).map((x) => x.values)])),
      );
    const asReleased = Object.fromEntries(
      Object.entries(shown).map(([k, xs]) => [k, xs.map((x) => x.values)]),
    );
    expect(Object.values(asReleased).map((x) => x.length)).toEqual([1, 1, 1]);
    expect(await values()).toEqual(asReleased);
    await replaysAsLive(live.store, a, b, { exportedAt: now() });

    // Brought back: a row like any other. The others stay away, the revoked ones too: undoing the
    // revoke would not bring them back.
    for (const r of rows) {
      if (r.back) continue;
      await expect(writeOn(t, r, "update")).rejects.toMatchObject({ code: "not_found" });
      await expect(undoOn(t, r, r.seq)).rejects.toMatchObject({ code: "not_found" });
    }
    // The words of the accepted writes deleted in turn: carried out, except on a row brought back,
    // whose values rest on a row a deletion carried out touched, which this version refuses.
    for (const r of rows) {
      if (r.back)
        await expect(t.remove(r.acceptedWords)).rejects.toMatchObject({
          detail: { reason: "not_implemented", kind: "executed_deletion_on_row" },
        });
      else await t.remove(r.acceptedWords);
    }
    expect(await t.carryOut()).toHaveLength(rows.filter((r) => !r.back).length);
    expect(await values()).toEqual(asReleased);
    await replaysAsLive(live.store, a, b, { exportedAt: now() });
  },
  T,
);
