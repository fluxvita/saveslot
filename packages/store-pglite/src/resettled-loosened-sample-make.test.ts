// Makes the samples resettled-loosened-field.test.ts reads: a row whose required quantity changed
// unit (kg to g) while a deletion of its writes was pending, cancelled after. A release
// up to 0.6.0 gives the row back in the old unit, and `values.repair` puts it right.
//
// Skipped unless SAVESLOT_RESETTLED_LOOSENED_OUT names the file to write. This file is copied into a
// worktree of the release's tag (v0.6.0) and run there unchanged:
//
//   SAVESLOT_RESETTLED_LOOSENED_OUT=<file> pnpm exec vitest run packages/store-pglite/src/resettled-loosened-sample-make.test.ts
//
// It writes, gzipped, by case: the export and the moment it was made. Fictional data.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  resolve,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { it } from "vitest";
import { PgliteBackend } from "./backend.ts";

const OUT = process.env["SAVESLOT_RESETTLED_LOOSENED_OUT"];
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Op = Record<string, unknown>;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const TIME = {
  state: { type: "state", granularity: "date" },
  event: { type: "event", field: "on" },
  none: { type: "none" },
} as const;

it.runIf(OUT !== undefined)(
  "writes the samples",
  async () => {
    const out: Record<string, { log: string[]; now: string }> = {};
    for (const kind of ["none", "event", "state"] as const)
      for (const from of kind === "state" ? ["2026-03-25", "2026-04-25"] : [undefined])
        for (const loosened of [false, true]) {
          const root = mkdtempSync(join(tmpdir(), "saveslot-resettled-loosened-make-"));
          const store = await new PgliteBackend().open(
            { kind: "pglite", dir: join(root, "tenant") },
            { create: true },
          );
          const anchor = openFileAnchorStore(join(root, "anchor.json"));
          let minute = 0;
          const now = () =>
            new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString();
          const ctx = (): Any =>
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
            } as never);
          const rows = async (sql: string): Promise<Any[]> =>
            ((await store.read((tx) => tx.query(sql))) as Any).rows;
          let sv: number | null = null;
          const draft = async (unit: string, required: boolean) => {
            const d: Any = await schemaDraft(store, ctx(), {
              document: {
                slot: "home",
                timezone: "UTC",
                base_version: sv,
                tables: [
                  {
                    name: "budget",
                    kind: "base",
                    description: "a budget",
                    time: TIME[kind],
                    fields: [
                      ...(kind === "event"
                        ? [{ name: "on", type: "date", required: true, description: "the day" }]
                        : []),
                      {
                        name: "amount",
                        type: "quantity",
                        scale: 3,
                        rounding: "half_up",
                        unit,
                        description: "amount",
                        ...(required ? { required } : {}),
                      },
                      { name: "note", type: "text", description: "note" },
                    ],
                  },
                ],
              },
            } as never);
            if (d.outcome === "pending")
              await resolve(store, ctx(), {
                id: d.item.id,
                item_ver: d.item.item_ver,
                decision: "confirm",
              } as never);
            const was = sv;
            sv = Number((await rows("SELECT current_sv FROM slots"))[0]?.current_sv);
            if (sv === was) throw new Error("the change did not take effect");
          };
          const say = (words: string, op: Op): Promise<Any> =>
            write(store, ctx(), {
              sv,
              evidence: [{ kind: "user_message", text: words }],
              ops: [{ table: "budget", ...op }],
            } as never);
          const day = kind === "event" ? { on: "2026-05-05" } : {};

          await createTenant(store, ctx());
          await draft("kg", true);
          const one = await say("said one", {
            intent: "insert",
            ...(from === undefined ? {} : { valid_from: "2026-03-25" }),
            set: { amount: { value: "5", unit: "kg" }, ...day },
          });
          await say("said two", {
            ...one.ops[0].target,
            ver: one.ops[0].ver,
            intent: "update",
            ...(from === undefined ? {} : { valid_from: from }),
            set: { note: "n2", ...day },
          });
          const said = await rows(
            `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE '%said %'`,
          );
          const p: Any = await previewDeletion(store, { sources: said.map((x) => x.id) } as never);
          const d: Any = await confirmDeletion(store, anchor, ctx(), {
            binding: p.binding,
            handle: "dc_1",
          } as never);
          await draft("g", true);
          const id = d.deletion.id;
          await cancelDeletion(store, anchor, ctx(), {
            id,
            request: { content: "cancel" },
          } as never);
          if (loosened) await draft("g", false);
          const log: string[] = [];
          await store.read((tx) =>
            writeExport(tx, { exportedAt: now() as never } as never, async (l) => {
              log.push(l.replace(/\n$/, ""));
            }),
          );
          out[[kind, from ?? "whole", loosened ? "optional" : "required"].join(" ")] = {
            log,
            now: now(),
          };
          await store.close();
          rmSync(root, { recursive: true, force: true });
        }
    writeFileSync(OUT as string, gzipSync(JSON.stringify(out)));
  },
  600_000,
);
