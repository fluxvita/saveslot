// Makes the samples derived-replay-sample.test.ts reads: logs of a slot with a derived table in
// which what the table read was deleted, written by an earlier release's own kernel and exported by
// it (#1634).
//
// Skipped unless SAVESLOT_DERIVED_REPLAY_OUT names the output directory. The file is copied into a
// worktree of the release's tag and run there unchanged:
//
//   SAVESLOT_DERIVED_REPLAY_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/derived-replay-sample-make.test.ts
//
// For each history it writes `<name>.ndjson.gz` (the export), and into `daily.json` the derived rows
// the store had, and what the release's own import of the file came to. Fictional data.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  importIntoStaging,
  previewDeletion,
  type ReadTx,
  schemaDraft,
  type TenantStore,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { expect, it } from "vitest";
import { PgliteBackend } from "./backend.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";

const OUT = process.env["SAVESLOT_DERIVED_REPLAY_OUT"];
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

/** Rows by day and energy; the first is then moved along `days`; then a write's source is deleted. */
const HISTORIES = [
  // The day's first entry deleted, the second still there.
  { name: "refused", rows: [100, 7], days: [], deleted: 0, carriedOut: true },
  // The write that moved an entry on, which had left a day with another entry in it.
  {
    name: "wrong",
    rows: [100, 7],
    days: ["2026-01-05", "2026-01-06"],
    deleted: 2,
    carriedOut: true,
  },
  // The same, the deletion still pending: the default export leaves its content out.
  {
    name: "pending",
    rows: [100, 7],
    days: ["2026-01-05", "2026-01-06"],
    deleted: 2,
    carriedOut: false,
  },
] as const;

const dailyOf = async (store: TenantStore): Promise<Any[]> =>
  (
    await store.read((tx: ReadTx) =>
      tx.query<Any>(
        `SELECT p.group_key, d.f_f2::text AS total, d.ver::text AS ver
         FROM d_t2_v1 d JOIN partitions p USING (partition_id) ORDER BY p.group_key`,
      ),
    )
  ).rows as Any[];

it.runIf(OUT !== undefined)(
  "writes the samples",
  async () => {
    const out = OUT as string;
    mkdirSync(out, { recursive: true });
    const root = mkdtempSync(join(tmpdir(), "saveslot-derived-replay-make-"));
    const open = (name: string) =>
      new PgliteBackend().open({ kind: "pglite", dir: join(root, name) }, { create: true });
    const said: Record<string, unknown> = {};
    try {
      for (const h of HISTORIES) {
        const store = await open(h.name);
        const anchor = openFileAnchorStore(join(root, `${h.name}-anchor.json`));
        let minute = 0;
        const now = () =>
          new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString();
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
        await createTenant(store, ctx());
        await schemaDraft(store, ctx(), {
          document: {
            slot: "home",
            base_version: null,
            timezone: "UTC",
            tables: [
              {
                name: "plans",
                kind: "base",
                description: "a plan for a day",
                time: { type: "event", field: "date" },
                fields: [
                  { name: "date", type: "date", required: true, description: "the day" },
                  { name: "kcal", type: "integer", required: true, description: "energy" },
                ],
              },
              {
                name: "daily",
                kind: "derived",
                description: "energy by day",
                rule: {
                  sql: "SELECT date, sum(kcal) AS total FROM plans GROUP BY date",
                  time_dependency: "bucketed",
                },
                fields: [
                  { name: "date", description: "the day" },
                  { name: "total", description: "energy that day" },
                ],
              },
            ],
          },
        } as never);
        let n = 0;
        const w = (op: Record<string, unknown>): Promise<Any> =>
          write(store, ctx(), {
            sv: 1,
            evidence: [{ kind: "user_message", text: `said ${++n}` }],
            idempotency_key: `k-${n}`,
            ops: [{ table: "plans", ...op }],
          } as never);
        const writes: Any[] = [];
        for (const kcal of h.rows)
          writes.push(await w({ intent: "insert", set: { date: "2026-01-04", kcal } }));
        for (const date of h.days)
          writes.push(
            await w({ intent: "correct", row: writes[0].ops[0].target.row, set: { date } }),
          );
        const source = await store.read((tx: ReadTx) =>
          tx.query<{ id: string }>(
            "SELECT s.source_id AS id FROM sources s JOIN log_events e ON e.seq = s.seq WHERE e.op = $1",
            [writes[h.deleted].seq],
          ),
        );
        const { binding } = await previewDeletion(store, {
          sources: [source.rows[0]?.id as string],
        });
        const d: Any = await confirmDeletion(store, anchor, ctx(), { binding, handle: "dc_1" });
        if (h.carriedOut)
          await executeDeletion(store, anchor, {
            tenant: TENANT as never,
            id: d.deletion.id,
            now: now() as never,
          });
        const lines: string[] = [];
        await store.read((tx) =>
          writeExport(
            tx,
            { includePendingDeletion: false, exportedAt: now() as never },
            async (l) => {
              lines.push(l.replace(/\n$/, ""));
            },
          ),
        );
        const copy = await open(`${h.name}-copy`);
        const imported = await importIntoStaging({ staging: copy, body: bodyOf(lines) }).then(
          () => dailyOf(copy),
          (e: Error) => e.message,
        );
        writeFileSync(
          join(out, `${h.name}.ndjson.gz`),
          gzipSync(`${lines.join("\n")}\n`, { level: 9 }),
        );
        const daily = await dailyOf(store);
        said[h.name] = { daily, release_imported: imported };
        expect(imported).not.toEqual(daily);
        await copy.close();
        await store.close();
      }
      writeFileSync(join(out, "daily.json"), `${JSON.stringify(said, null, 2)}\n`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  600_000,
);
