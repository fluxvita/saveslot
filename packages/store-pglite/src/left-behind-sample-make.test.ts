// Makes the samples left-behind-sample.test.ts reads: logs of a slot whose derived table reads a
// field a schema change filled a constant into, a write on the base table deleted, written by an
// earlier release's own kernel and exported by it (#2096).
//
// Skipped unless SAVESLOT_LEFT_BEHIND_OUT names the output directory. The file is copied into a
// worktree of the release's tag and run there unchanged:
//
//   SAVESLOT_LEFT_BEHIND_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/left-behind-sample-make.test.ts
//
// For each history it writes `<name>.ndjson.gz` (the export), and into `tally.json` the derived rows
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
  resolve,
  schemaDraft,
  type TenantStore,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { expect, it } from "vitest";
import { PgliteBackend } from "./backend.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";

const OUT = process.env["SAVESLOT_LEFT_BEHIND_OUT"];
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const BY_OWNER = "SELECT owner AS k, count(*) AS n FROM budget GROUP BY owner";
const HAVING = "SELECT note AS k, count(*) AS n FROM budget GROUP BY note HAVING count(owner) = 0";
/**
 * Two rows, `owner` given to the first alone; the constant filled into the second. `moved`: then
 * the first is given another owner. The first's first write is deleted.
 */
const HISTORIES = [
  { name: "by-owner", sql: BY_OWNER, moved: false, carriedOut: true },
  { name: "by-owner-pending", sql: BY_OWNER, moved: false, carriedOut: false },
  { name: "by-owner-moved", sql: BY_OWNER, moved: true, carriedOut: true },
  { name: "having-moved", sql: HAVING, moved: true, carriedOut: true },
] as const;

const tallyOf = async (store: TenantStore): Promise<Any[]> =>
  (
    await store.read((tx: ReadTx) =>
      tx.query<Any>(
        `SELECT p.group_key, d.f_f2::text AS n FROM d_t2_v1 d JOIN partitions p USING (partition_id)
         ORDER BY p.group_key`,
      ),
    )
  ).rows as Any[];

it.runIf(OUT !== undefined)(
  "writes the samples",
  async () => {
    const out = OUT as string;
    mkdirSync(out, { recursive: true });
    const root = mkdtempSync(join(tmpdir(), "saveslot-left-behind-make-"));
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
        const draft = async (base: number | null, owner: Record<string, unknown>) => {
          const d: Any = await schemaDraft(store, ctx(), {
            document: {
              slot: "home",
              base_version: base,
              timezone: "UTC",
              tables: [
                {
                  name: "budget",
                  kind: "base",
                  description: "a budget",
                  time: { type: "none" },
                  fields: [
                    { name: "amount", type: "text", required: true, description: "how much" },
                    { name: "owner", type: "text", description: "whose", ...owner },
                    { name: "note", type: "text", description: "a note" },
                  ],
                },
                {
                  name: "tally",
                  kind: "derived",
                  description: "how many",
                  rule: { sql: h.sql, time_dependency: "none" },
                  fields: [
                    { name: "k", description: "the group" },
                    { name: "n", description: "how many" },
                  ],
                },
              ],
            },
          } as never);
          if (d.outcome === "pending")
            await resolve(store, ctx(), {
              id: d.item.id,
              decision: "confirm",
              item_ver: d.item.item_ver,
            } as never);
        };
        let sv = 1;
        let n = 0;
        const w = async (op: Record<string, unknown>): Promise<Any> => {
          const r: Any = await write(store, ctx(), {
            sv,
            evidence: [{ kind: "user_message", text: `said ${++n}` }],
            idempotency_key: `k-${n}`,
            ops: [{ table: "budget", ...op }],
          } as never);
          return { seq: r.seq, row: r.ops[0].target.row };
        };
        await draft(null, {});
        const first = await w({ intent: "insert", set: { amount: "a", note: "x", owner: "ann" } });
        await w({ intent: "insert", set: { amount: "b", note: "x" } });
        await w({ intent: "insert", set: { amount: "c", note: "y" } });
        await draft(1, { required: true, backfill: { const: "unset" } });
        sv = 2;
        if (h.moved)
          await w({ intent: "correct", row: first.row, set: { owner: "zed", note: "z" } });
        const source = await store.read((tx: ReadTx) =>
          tx.query<{ id: string }>(
            "SELECT s.source_id AS id FROM sources s JOIN log_events e ON e.seq = s.seq WHERE e.op = $1",
            [first.seq],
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
          () => tallyOf(copy),
          (e: Error) => e.message,
        );
        writeFileSync(
          join(out, `${h.name}.ndjson.gz`),
          gzipSync(`${lines.join("\n")}\n`, { level: 9 }),
        );
        said[h.name] = { tally: await tallyOf(store), release_imported: imported };
        await copy.close();
        await store.close();
      }
      writeFileSync(join(out, "tally.json"), `${JSON.stringify(said, null, 2)}\n`);
      for (const x of Object.values(said))
        expect(x).toMatchObject({ release_imported: "apply stopped at this event" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  600_000,
);
