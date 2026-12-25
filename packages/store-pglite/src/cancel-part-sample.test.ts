// Deletions release 0.5.4 left pending and could not cancel (#1534), as that release wrote them
// (cancel-part-sample-make.test.ts made packages/test-backend/fixtures/cancel-part/): this version
// cancels them within their grace period, the candidate whole again, with nothing already in the
// log rewritten, and the log replays from empty to the same tables. Fictional data.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  cancelDeletion,
  createOpsContext,
  importIntoStaging,
  pending,
  type ReadTx,
  reconcileLog,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
const SAMPLE = join(import.meta.dirname, "../../test-backend/fixtures/cancel-part/v0.5.4");
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let live: ReusableStore;
let scratch: ReusableStore;
let dir: string;
beforeAll(async () => {
  live = await openReusable("saveslot-cancel-part-sample-");
  scratch = await openReusable("saveslot-cancel-part-sample-scratch-");
  dir = mkdtempSync(join(tmpdir(), "saveslot-cancel-part-sample-anchor-"));
}, T);
afterAll(async () => {
  await live?.close();
  await scratch?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

it(
  "deletions 0.5.4 left pending are cancelled, and what they took comes back",
  async () => {
    // Within the grace period of each: the last was confirmed before 10:00, and lasts a day.
    let minute = 0;
    const now = () =>
      new Date(Date.parse("2026-11-10T20:00:00.000Z") + ++minute * 60_000).toISOString();
    const ctx = () =>
      createOpsContext({
        tenant: TENANT,
        actor: USER,
        trigger: null,
        task: "w",
        visibility: { kind: "all" },
        idempotency_window: 600_000,
        idempotency_key_window: 86_400_000,
        now: now(),
        confirmation: null,
      });
    const rows = async (q: string, params: unknown[] = []): Promise<Any[]> =>
      (await live.store.read((tx: ReadTx) => tx.query(q, params as never))).rows as Any[];
    const lines = gunzipSync(readFileSync(join(SAMPLE, "pending.ndjson.gz")))
      .toString("utf8")
      .split("\n")
      .filter((l) => l !== "");
    const s = await importIntoStaging({ staging: live.store, body: bodyOf(lines) });
    await appendImportEvent(live.store, {
      user: USER as never,
      tenant: TENANT as never,
      manifest: s.manifest,
      now: now() as never,
    });
    const end = (await rows("SELECT max(seq) AS s FROM log_events"))[0].s;
    const log = async () => ({
      events: await rows("SELECT seq, header FROM log_events WHERE seq <= $1 ORDER BY seq", [end]),
      blocks: await rows(
        "SELECT seq, path, body FROM log_content WHERE seq <= $1 ORDER BY seq, path",
        [end],
      ),
    });
    const before = await log();
    const anchor = openFileAnchorStore(join(dir, "anchor.json"));
    const sample = JSON.parse(readFileSync(join(SAMPLE, "rows.json"), "utf8")) as Any[];
    const shown = async (r: Any) => {
      const [i] = await rows(
        "SELECT id FROM pending_items WHERE state = 'open' AND type = 'conflict' AND target_row = $1",
        [r.row ?? r.entity],
      );
      return i === undefined
        ? undefined
        : ((await pending(live.store, ctx(), { id: i.id })) as Any).candidates;
    };
    for (const r of sample) {
      expect({ name: r.name, candidates: await shown(r) }).not.toEqual({
        name: r.name,
        candidates: r.candidates,
      });
      for (const id of r.deletions)
        await cancelDeletion(live.store, anchor, ctx(), {
          id,
          request: { content: JSON.stringify({ id, decision: "cancel" }) },
        });
      expect({ name: r.name, candidates: await shown(r) }).toEqual({
        name: r.name,
        candidates: r.candidates,
      });
    }
    expect(await log()).toEqual(before);
    const r = await reconcileLog({ live: live.store, scratch: scratch.store });
    expect(r.mismatches).toEqual([]);
  },
  T,
);
