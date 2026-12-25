// Makes the sample registered-actor.test.ts reads: a log written through release 0.6's kernel
// package alone, without the service, by a connection and a user the tenant never registered
// (09-event-format §5.3 «The actor was registered»), which that release took.
//
// Skipped unless SAVESLOT_ACTOR_OUT names the output directory. The file is copied into a worktree
// of the release's tag and run there unchanged:
//
//   SAVESLOT_ACTOR_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/registered-actor-sample-make.test.ts
//
// It writes `log.ndjson.gz` (the export) and `made.json` (the row, the item and the operations by
// who wrote them). Fictional data.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  createOpsContext,
  createTenant,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { expect, it } from "vitest";
import { PgliteBackend } from "./backend.ts";

const OUT = process.env["SAVESLOT_ACTOR_OUT"];
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
/** Never registered. */
const CONNECTION = `ci_${"2".repeat(26)}`;
const OTHER_USER = `u_${"3".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

it.runIf(OUT !== undefined)(
  "writes the sample",
  async () => {
    const out = OUT as string;
    mkdirSync(out, { recursive: true });
    const root = mkdtempSync(join(tmpdir(), "saveslot-actor-make-"));
    const store = await new PgliteBackend().open(
      { kind: "pglite", dir: join(root, "tenant") },
      { create: true },
    );
    let minute = 0;
    const now = () =>
      new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString();
    const ctx = (actor: string) =>
      createOpsContext({
        tenant: TENANT,
        actor,
        trigger: null,
        task: "w",
        visibility: { kind: "all" },
        idempotency_window: 600_000,
        idempotency_key_window: 86_400_000,
        now: now(),
        confirmation: null,
      });
    const w = (actor: string, text: string, op: Record<string, unknown>): Promise<Any> =>
      write(store, ctx(actor), {
        sv: 1,
        evidence: [{ kind: "user_message", text }],
        ops: [{ table: "trips", ...op }],
      } as never);
    try {
      await createTenant(store, ctx(USER));
      // The slot too: who created it is read from its first event.
      await schemaDraft(store, ctx(CONNECTION), {
        document: {
          slot: "home",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "trips",
              kind: "base",
              description: "a trip and what it cost",
              time: { type: "none" },
              fields: [
                { name: "place", type: "text", required: true, description: "where to" },
                { name: "cost", type: "text", description: "what it cost" },
              ],
            },
          ],
        },
      } as never);
      const first = await w(CONNECTION, "to the coast, 30", {
        intent: "insert",
        set: { place: "coast", cost: "30" },
      });
      const { row } = first.ops[0].target;
      const at = first.ops[0].ver;
      await w(OTHER_USER, "it was 35", { intent: "correct", row, ver: at, set: { cost: "35" } });
      // On the first version only: a candidate, and an item it opened.
      const stale = await w(CONNECTION, "no, 40", {
        intent: "correct",
        row,
        ver: at,
        set: { cost: "40" },
      });
      expect(stale.pending).toHaveLength(1);
      const lines: string[] = [];
      await store.read((tx) =>
        writeExport(tx, { includePendingDeletion: true, exportedAt: now() as never }, async (l) => {
          lines.push(l.replace(/\n$/, ""));
        }),
      );
      const by = await store.read((tx) =>
        tx.query<{ actor: string; n: number }>(
          "SELECT actor, count(*)::int AS n FROM log_events GROUP BY actor ORDER BY actor",
        ),
      );
      writeFileSync(join(out, "log.ndjson.gz"), gzipSync(`${lines.join("\n")}\n`, { level: 9 }));
      writeFileSync(
        join(out, "made.json"),
        `${JSON.stringify({ row, item: stale.pending[0].id, ver: at, events: by.rows }, null, 2)}\n`,
      );
    } finally {
      await store.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
  600_000,
);
