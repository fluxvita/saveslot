// Makes the sample cancel-part-sample.test.ts reads: deletions release 0.5 left pending and could
// not cancel, having taken some of the fields of a conflict's candidate (#1534), written by that
// release's own kernel and exported by it with the content of pending deletions included.
//
// Skipped unless SAVESLOT_CANCEL_PART_OUT names the output directory. The file is copied into a
// worktree of the release's tag and run there unchanged:
//
//   SAVESLOT_CANCEL_PART_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/cancel-part-sample-make.test.ts
//
// It writes `pending.ndjson.gz` (the export) and `rows.json` (each row, its candidate before the
// deletions, the deletion left pending, and what the release answered to cancelling it).
// Fictional data.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  pending,
  previewDeletion,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { expect, it } from "vitest";
import { PgliteBackend } from "./backend.ts";

const OUT = process.env["SAVESLOT_CANCEL_PART_OUT"];
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

it.runIf(OUT !== undefined)(
  "writes the sample",
  async () => {
    const out = OUT as string;
    mkdirSync(out, { recursive: true });
    const root = mkdtempSync(join(tmpdir(), "saveslot-cancel-part-make-"));
    const store = await new PgliteBackend().open(
      { kind: "pglite", dir: join(root, "tenant") },
      { create: true },
    );
    const anchor = openFileAnchorStore(join(root, "anchor.json"));
    let minute = 0;
    let n = 0;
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
    const w = (op: Record<string, unknown>, ...texts: string[]): Promise<Any> =>
      write(store, ctx(), {
        sv: 1,
        evidence: texts.map((text) => ({ kind: "user_message", text })),
        ops: [op],
      } as never);
    const remove = async (text: string): Promise<string> => {
      const r = await store.read((tx) =>
        tx.query<{ id: string }>(
          `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%${JSON.stringify(text)}%`],
        ),
      );
      const { binding } = await previewDeletion(store, { sources: [r.rows[0]?.id as string] });
      const d: Any = await confirmDeletion(store, anchor, ctx(), { binding, handle: `dc_${++n}` });
      return d.deletion.id;
    };
    /** 45 / home; 35 / hill seen it; 30 / coast seen the first only, each field from its own words. */
    const row = async (table: "trips" | "plans", name: string, ...taken: string[]) => {
      const isState = table === "plans";
      const from = isState ? { valid_from: "2026-10-01" } : {};
      const a = await w(
        { intent: "insert", table, ...from, set: { amount: "45", place: "home" } },
        `${name}: 45 for home`,
      );
      const { row: id, entity } = a.ops[0].target;
      const by = {
        intent: "update",
        table,
        ...(isState ? { entity } : { row: id }),
        ver: a.ops[0].ver,
        ...(isState ? { ...from, valid_to: "2026-12-01" } : {}),
      };
      await w({ ...by, set: { amount: "35", place: "hill" } }, `${name}: 35 for the hill`);
      await w(
        {
          ...by,
          set: { amount: "30", place: "coast" },
          evidence_by_field: { amount: [0], place: [1], ...(isState ? { valid: [2] } : {}) },
        },
        `${name}: it was 30`,
        `${name}: to the coast`,
        `${name}: until december`,
      );
      const open = await store.read((tx) =>
        tx.query<{ id: string }>(
          "SELECT id FROM pending_items WHERE state = 'open' AND type = 'conflict' AND target_row = $1",
          [isState ? entity : id] as never,
        ),
      );
      const item: Any = await pending(store, ctx(), { id: open.rows[0]?.id as string });
      const deletions: string[] = [];
      for (const t of taken) deletions.push(await remove(`${name}: ${t}`));
      return {
        name,
        table,
        ...(isState ? { entity } : { row: id }),
        candidates: item.candidates,
        deletions,
      };
    };
    try {
      await createTenant(store, ctx());
      const table = (name: string, time: unknown) => ({
        name,
        kind: "base",
        description: "a price and what it is for, changed together",
        time,
        fields: [
          { name: "amount", type: "text", required: true, description: "what it cost" },
          { name: "place", type: "text", description: "where to" },
        ],
        together: [["amount", "place"]],
      });
      await schemaDraft(store, ctx(), {
        document: {
          slot: "home",
          base_version: null,
          timezone: "UTC",
          tables: [
            table("trips", { type: "none" }),
            table("plans", { type: "state", granularity: "date" }),
          ],
        },
      } as never);
      const rows: Any[] = [
        await row("trips", "one", "to the coast"),
        await row("trips", "two", "to the coast", "it was 30"),
        await row("plans", "three", "to the coast"),
        await row("plans", "four", "it was 30", "to the coast"),
      ];
      const cancel = (id: string) =>
        cancelDeletion(store, anchor, ctx(), {
          id,
          request: { content: JSON.stringify({ id, decision: "cancel" }) },
        });
      for (const r of rows) {
        // Of two, the release cancels the later; the first is left with a candidate to complete.
        for (const id of r.deletions.splice(1).reverse()) await cancel(id);
        r.release = await cancel(r.deletions[0]).then(
          () => "cancelled",
          (e: Error) => e.message.replace(/ [0-9]+\/.*$/, ""),
        );
      }
      expect(rows.map((r) => r.release)).toEqual(rows.map(() => "no item given for the pending"));
      const lines: string[] = [];
      await store.read((tx) =>
        writeExport(tx, { includePendingDeletion: true, exportedAt: now() as never }, async (l) => {
          lines.push(l.replace(/\n$/, ""));
        }),
      );
      writeFileSync(
        join(out, "pending.ndjson.gz"),
        gzipSync(`${lines.join("\n")}\n`, { level: 9 }),
      );
      writeFileSync(join(out, "rows.json"), `${JSON.stringify(rows, null, 2)}\n`);
    } finally {
      await store.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
  600_000,
);
