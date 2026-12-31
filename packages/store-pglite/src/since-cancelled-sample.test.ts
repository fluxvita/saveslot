// A premise 0.7.0-rc.0 declared with a mark since a deletion cancelled by then, which is not
// written any more (09-event-format §5.7 `since`; since-cancelled-sample-make.test.ts made
// packages/test-backend/fixtures/since-cancelled/): it is read and replayed as it is, and a deletion
// of the row after it can be confirmed and cancelled.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  importIntoStaging,
  previewDeletion,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const SAMPLE = join(import.meta.dirname, "../../test-backend/fixtures/since-cancelled/v0.7.0-rc.0");
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"4".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let stores: ReusableStore[] = [];
beforeAll(async () => {
  for (const n of ["live", "scratch", "spare"])
    stores.push(await openReusable(`saveslot-since-cancelled-${n}-`));
}, T);
afterAll(async () => {
  for (const s of stores) await s.close();
  stores = [];
}, T);

it(
  "stays as recorded, and is since what still counts once a later deletion is cancelled",
  async () => {
    const [live, a, b] = stores as [ReusableStore, ReusableStore, ReusableStore];
    const dir = mkdtempSync(join(tmpdir(), "saveslot-since-cancelled-"));
    try {
      const made = JSON.parse(readFileSync(join(SAMPLE, "made.json"), "utf8"));
      const lines = gunzipSync(readFileSync(join(SAMPLE, "log.ndjson.gz")))
        .toString("utf8")
        .split("\n")
        .filter((l) => l !== "");
      let clock = Date.UTC(2026, 10, 5, 9);
      const now = () => new Date(clock).toISOString();
      const ctx = () => {
        clock += 60_000;
        return createOpsContext({
          tenant: TENANT,
          actor: USER,
          trigger: null,
          task: null,
          visibility: { kind: "all" },
          idempotency_key_window: 86_400_000,
          idempotency_window: 600_000,
          now: now(),
          confirmation: null,
        });
      };
      const { manifest } = await importIntoStaging({ staging: live.store, body: bodyOf(lines) });
      await appendImportEvent(live.store, {
        user: USER as never,
        tenant: TENANT as never,
        manifest,
        now: now() as never,
      });
      const mark = () =>
        live.store.read(
          async (tx) =>
            (
              await tx.query("SELECT state, reason, since::int FROM premise_decls WHERE op = $1", [
                made.declared,
              ])
            ).rows[0],
        );
      const since = (op: number) => ({ state: "changed", reason: "deleted", since: op });
      expect(await mark()).toEqual(since(made.cancelled_deletion));
      await replaysAsLive(live.store, a, b, { exportedAt: now() });

      const anchor = openFileAnchorStore(join(dir, "anchor.json"));
      const { binding } = (await previewDeletion(live.store, {
        sources: [made.last_source],
      } as never)) as Any;
      const d: Any = await confirmDeletion(live.store, anchor, ctx(), {
        binding,
        handle: "dc_1",
      } as never);
      expect(await mark()).toEqual(since(d.seq));
      await cancelDeletion(live.store, anchor, ctx(), {
        id: d.deletion.id,
        request: { content: JSON.stringify({ id: d.deletion.id, decision: "cancel" }) },
      } as never);
      // Not since the one cancelled before: nothing is written with such a mark again.
      expect(await mark()).toEqual(since(made.pending_deletion));
      await replaysAsLive(live.store, a, b, { exportedAt: now() });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  T,
);
