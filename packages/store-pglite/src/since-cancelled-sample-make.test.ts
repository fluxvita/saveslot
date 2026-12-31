// Makes the sample since-cancelled-sample.test.ts reads: a premise a release declared with a mark
// since a deletion cancelled by then, exported as that release exports.
//
// Skipped unless SAVESLOT_SINCE_CANCELLED_OUT names the output directory. This file is copied into a
// worktree of the release's tag and run there unchanged:
//
//   SAVESLOT_SINCE_CANCELLED_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/since-cancelled-sample-make.test.ts
//
// It writes `log.ndjson.gz` (the export) and `made.json` (the operations, and the source of the last
// write of the row). Fictional text.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { it } from "vitest";
import { PgliteBackend } from "./backend.ts";

const OUT = process.env["SAVESLOT_SINCE_CANCELLED_OUT"];
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

it.runIf(OUT !== undefined)(
  "writes the sample",
  async () => {
    const out = OUT as string;
    mkdirSync(out, { recursive: true });
    const root = mkdtempSync(join(tmpdir(), "saveslot-since-cancelled-make-"));
    const store = await new PgliteBackend().open(
      { kind: "pglite", dir: join(root, "tenant") },
      { create: true },
    );
    try {
      const anchor = openFileAnchorStore(join(root, "anchor.json"));
      let clock = Date.UTC(2026, 10, 5, 8);
      const now = () => new Date(clock).toISOString();
      const ctx = () => {
        clock += 60_000;
        return createOpsContext({
          tenant: `tn_${"3".repeat(26)}`,
          actor: `u_${"4".repeat(26)}`,
          trigger: null,
          task: null,
          visibility: { kind: "all" },
          idempotency_key_window: 86_400_000,
          idempotency_window: 600_000,
          now: now(),
          confirmation: null,
        });
      };
      const text = (name: string, required = false) => ({
        name,
        type: "text",
        description: name,
        ...(required ? { required } : {}),
      });
      const table = (name: string, fields: string[]) => ({
        name,
        kind: "base",
        description: name,
        time: { type: "none" },
        fields: [text("title", true), ...fields.map((x) => text(x))],
      });
      await createTenant(store, ctx());
      await schemaDraft(store, ctx(), {
        document: {
          slot: "home",
          base_version: null,
          timezone: "UTC",
          tables: [table("items", ["word", "note", "memo"]), table("plans", [])],
        },
      } as never);
      let n = 0;
      const send = async (op: Any) => {
        const r: Any = await write(store, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text: `said ${++n}` }],
          ops: [op],
        } as never);
        const source = await store.read(
          async (tx) =>
            (
              await tx.query<{ id: string }>(
                "SELECT s.source_id AS id FROM sources s JOIN log_events e ON e.seq = s.seq WHERE e.op = $1",
                [r.seq],
              )
            ).rows[0]?.id as string,
        );
        return { op: r.seq as number, ver: r.ops[0].ver as string, on: r.ops[0].target, source };
      };
      const remove = async (source: string): Promise<Any> => {
        const { binding } = (await previewDeletion(store, { sources: [source] } as never)) as Any;
        return confirmDeletion(store, anchor, ctx(), { binding, handle: `dc_${++n}` } as never);
      };
      const row = await send({ table: "items", intent: "insert", set: { title: "t" } });
      const on = { table: "items", row: row.on.row };
      const change = (ver: string, set: Any) => send({ ...on, ver, intent: "update", set });
      const word = await change(row.ver, { word: "a" });
      const note = await change(word.ver, { note: "b" });
      const memo = await change(note.ver, { memo: "c" });
      const first = await remove(word.source);
      const second = await remove(note.source);
      await cancelDeletion(store, anchor, ctx(), {
        id: first.deletion.id,
        request: { content: JSON.stringify({ id: first.deletion.id, decision: "cancel" }) },
      } as never);
      const plan = await send({
        table: "plans",
        intent: "insert",
        set: { title: "p" },
        premises: [{ ...on, ver: memo.ver, fields: ["word", "note", "memo"] }],
      });
      const lines: string[] = [];
      await store.read((tx) =>
        writeExport(tx, { includePendingDeletion: true, exportedAt: now() as never }, async (l) => {
          lines.push(l.replace(/\n$/, ""));
        }),
      );
      writeFileSync(join(out, "log.ndjson.gz"), gzipSync(`${lines.join("\n")}\n`, { level: 9 }));
      const made = {
        declared: plan.op,
        cancelled_deletion: first.seq,
        pending_deletion: second.seq,
        last_source: memo.source,
      };
      writeFileSync(join(out, "made.json"), `${JSON.stringify(made, null, 2)}\n`);
    } finally {
      await store.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
  600_000,
);
