// Rows a deletion took away whole and that 0.6.1 then let be written to by their ID (03-deletion
// «Writes after the deletion is carried out»), as its log has them (gone-row-sample-make.test.ts
// made packages/test-backend/fixtures/gone-row/, `v0.6.1` and `v0.6.1-pending`): what was written stays as recorded and replays to
// what that release showed; from now on such a write is refused.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { appendImportEvent, history, importIntoStaging } from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import {
  type Accepted,
  clock,
  contextOf,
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
const SAMPLES = join(import.meta.dirname, "../../test-backend/fixtures/gone-row");
/**
 * When each is imported: `v0.6.1-pending` within the grace period of its deletion, and soon enough
 * for its last writes, sent again, to be repeats.
 */
const NOW = {
  "v0.6.1": "2026-11-13T10:00:00.000Z",
  "v0.6.1-pending": "2026-11-10T08:05:00.000Z",
} as const;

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

/** The sample `name` imported into the live store: its rows, and what the release showed. */
async function imported(name: string) {
  const live = stores[0] as ReusableStore;
  await live.reset();
  const { rows, shown } = JSON.parse(readFileSync(join(SAMPLES, name, "rows.json"), "utf8")) as {
    rows: Accepted[];
    shown: Record<string, { values: unknown }[]>;
  };
  const lines = gunzipSync(readFileSync(join(SAMPLES, name, "log.ndjson.gz")))
    .toString("utf8")
    .split("\n")
    .filter((l) => l !== "");
  const s = await importIntoStaging({ staging: live.store, body: bodyOf(lines) });
  await appendImportEvent(live.store, {
    user: USER as never,
    tenant: TENANT as never,
    manifest: s.manifest,
    now: NOW[name as keyof typeof NOW] as never,
  });
  const now = clock(NOW[name as keyof typeof NOW]);
  const t = tenantOf(live.store, openFileAnchorStore(join(dir, `anchor-${name}.json`)), now);
  const values = async () =>
    Object.fromEntries(
      await Promise.all(KINDS.map(async (k) => [k, (await t.shown(k)).map((x) => x.values)])),
    );
  const asReleased = Object.fromEntries(
    Object.entries(shown).map(([k, xs]) => [k, xs.map((x) => x.values)]),
  );
  return { rows, now, t, values, asReleased };
}

it(
  "the writes stay as recorded and replay the same; a row they did not bring back takes no more",
  async () => {
    const [live, a, b] = stores as [ReusableStore, ReusableStore, ReusableStore];
    const { rows, now, t, values, asReleased } = await imported("v0.6.1");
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

it(
  "the writes accepted in the grace period on revoked rows whose content was deleted stay as recorded, before and after the deletion is carried out; no more are taken",
  async () => {
    const [live, a, b] = stores as [ReusableStore, ReusableStore, ReusableStore];
    const { rows, now, t, values, asReleased } = await imported("v0.6.1-pending");
    // Only the `correct` on a state table, giving every required field, brought its row back.
    expect(Object.values(asReleased).map((x) => x.length)).toEqual([1, 0, 0]);
    const gone = async () => {
      for (const r of rows.filter((x) => !x.back))
        await expect(writeOn(t, r, "correct")).rejects.toMatchObject({ code: "not_found" });
    };
    // The undo of the revoke in the row's history: from revoked to absent, given as the revoke it
    // wrote back as far as anyone can read, not as an insertion.
    const undone = async () => {
      for (const r of rows.filter((x) => !x.back)) {
        const { changes } = (await history(live.store, contextOf(now()), {
          table: `meals_${r.kind}`,
          ...r.on,
          mode: "changes",
          since: r.seq - 1,
        } as never)) as unknown as { changes: { seq: number; intent: string; fields: unknown }[] };
        const absent = { before: false };
        expect(changes).toMatchObject([
          { seq: r.seq, intent: "revoke", fields: { "*": r.kind === "state" ? [absent] : absent } },
        ]);
        expect([(changes[0] as { fields: Record<string, unknown> }).fields["*"]].flat()).toEqual([
          expect.not.objectContaining({ after: expect.anything() }),
        ]);
      }
    };
    // Sent again, the undo is a repeat: its receipt, whose version is not taken for the undo's own,
    // which left the row nothing.
    for (const r of rows.filter((x) => !x.back)) {
      // The revoke was the write after B: its words, its head, its write.
      const op = { ...r.on, revert: { undo: r.b + 3 } };
      const again = await t.send(`meals_${r.kind}`, op, r.acceptedWords);
      expect([r.kind, again.seq]).toEqual([r.kind, r.seq]);
      expect(again.op.ver).not.toBe(`v${r.seq}.0`);
    }
    expect(await values()).toEqual(asReleased);
    await replaysAsLive(live.store, a, b, { exportedAt: now() });
    await undone();
    await gone();
    expect(await t.carryOut()).toHaveLength(1);
    expect(await values()).toEqual(asReleased);
    await undone();
    await gone();
    await replaysAsLive(live.store, a, b, { exportedAt: now() });
  },
  T,
);
