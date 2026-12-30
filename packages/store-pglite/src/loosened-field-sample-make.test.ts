// Makes the samples delete-loosened-field.test.ts reads: tables whose required field was made
// optional and which were rebuilt since, then a deletion of the write that gave the field, written by
// a release's own kernel and exported as it exports. A release up to 0.7.0-rc.0 cannot import such a log.
//
// Skipped unless SAVESLOT_LOOSENED_OUT names the file to write. This file is copied into a worktree
// of the release's tag and run there unchanged:
//
//   SAVESLOT_LOOSENED_OUT=<file> pnpm exec vitest run packages/store-pglite/src/loosened-field-sample-make.test.ts
//
// With SAVESLOT_LOOSENED_IN_ONE=1, the two changes of the schema in one switch as well (0.7.0-rc.0).
// With SAVESLOT_LOOSENED_UNDO=1, an undo instead that waited for a person when the field was made
// optional, and that the deletion of another request put in effect (fixtures/undo-in-effect/).
// The content of a pending deletion is exported with it then, so that it can still be cancelled:
// its day is that of the test's clock, within the grace period.
// It writes, gzipped, by case: the export, and the table's rows as the release read them. Fictional data.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  resolve,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { it } from "vitest";
import { PgliteBackend } from "./backend.ts";

const OUT = process.env["SAVESLOT_LOOSENED_OUT"];
const UNDO = process.env["SAVESLOT_LOOSENED_UNDO"] === "1";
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
const text = (name: string, more: Op = {}) => ({ name, type: "text", description: name, ...more });

it.runIf(OUT !== undefined)(
  "writes the samples",
  async () => {
    const out: Record<string, { log: string[]; now: string[] }> = {};
    // Both changes in one switch too, where asked for: a release up to 0.6.2 refuses the deletion then.
    const ways = process.env["SAVESLOT_LOOSENED_IN_ONE"] === "1" ? [false, true] : [false];
    for (const kind of UNDO ? (["state"] as const) : (["state", "event", "none"] as const))
      for (const [carried, once] of ways.flatMap(
        (o) =>
          [
            [true, o],
            [false, o],
          ] as const,
      )) {
        const root = mkdtempSync(join(tmpdir(), "saveslot-loosened-make-"));
        const store = await new PgliteBackend().open(
          { kind: "pglite", dir: join(root, "tenant") },
          { create: true },
        );
        const anchor = openFileAnchorStore(join(root, "anchor.json"));
        let minute = 0;
        const now = () =>
          new Date(
            Date.parse(`2026-11-${UNDO ? 14 : 10}T08:00:00.000Z`) + ++minute * 60_000,
          ).toISOString();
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
        const draft = async (...fields: Op[]) => {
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
                    ...fields,
                  ],
                },
              ],
            },
          } as never);
          // A change that rebuilds a table in use waits: confirmed.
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
        let target: Op | undefined;
        let ver: string | undefined;
        const say = async (words: string, set: Op | undefined, span: Op = {}) => {
          const r: Any = await write(store, ctx(), {
            sv,
            evidence: [{ kind: "user_message", text: words }],
            ops: [
              {
                table: "budget",
                ...(target === undefined
                  ? { intent: "insert" }
                  : set === undefined
                    ? target
                    : { ...target, ver, intent: "update" }),
                ...span,
                ...(set === undefined
                  ? {}
                  : { set: { ...set, ...(kind === "event" ? { on: "2026-05-05" } : {}) } }),
                // The day from this request too, so that it stays when the first one goes.
                ...(kind === "event" && target !== undefined
                  ? { evidence_by_field: { on: [0], note: [0] } }
                  : {}),
              },
            ],
          } as never);
          target ??= r.ops[0].target;
          ver = r.ops[0].ver ?? ver;
        };
        try {
          await createTenant(store, ctx());
          await draft(text("amount", { required: true }), text("note"));
          if (UNDO) {
            await say("said one", { amount: "a1" }, { valid_from: "2026-12-28" });
            await say("said two", { amount: "a2" }, { valid_from: "2026-03-25" });
            const [two] = await rows("SELECT max(op) AS op FROM log_events");
            await say("said three", { note: "n3" }, { valid_from: "2026-03-25" });
            await say("said four", { note: "secret4" }, { valid_from: "2027-05-05" });
            // It would leave the entity without a value, the amount being required: it waits.
            await say("said undo", undefined, { revert: { undo: Number(two.op) } });
          } else if (kind === "state") {
            await say("said one", { amount: "a1" }, { valid_from: "2026-12-28" });
            await say("said two", { amount: "a2" }, { valid_from: "2026-03-25" });
            await say(
              "said three",
              { note: "n3" },
              { valid_from: "2026-09-03", valid_to: "2027-02-11" },
            );
          } else {
            await say("said two", { amount: "a2" });
            await say("said three", { note: "n3" });
          }
          if (!once) await draft(text("amount"), text("note"));
          if (!UNDO) await draft(text("amount"), text("note"), text("more"));
          const [x] = await rows(
            `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE '%said ${UNDO ? "four" : "two"}%'`,
          );
          const { binding } = await previewDeletion(store, { sources: [x.id] } as never);
          const d: Any = await confirmDeletion(store, anchor, ctx(), {
            binding,
            handle: "dc_1",
          } as never);
          if (carried)
            await executeDeletion(store, anchor, {
              tenant: TENANT,
              id: d.deletion.id,
              now: now(),
            } as never);
          const [t] = await rows(
            "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = current_schema() AND table_name ~ '^t_t1_v[0-9]+$' ORDER BY table_name DESC LIMIT 1",
          );
          const log: string[] = [];
          await store.read((tx) =>
            writeExport(
              tx,
              { includePendingDeletion: UNDO, exportedAt: now() as never },
              async (l) => {
                log.push(l.replace(/\n$/, ""));
              },
            ),
          );
          const name = `${kind}, ${once ? "in one switch, " : ""}${carried ? "carried out" : "pending"}`;
          out[name] = {
            log,
            now: (await rows(`SELECT to_jsonb(x) - 'last_ver' AS r FROM "${t.name}" x`))
              .map(({ r }) => {
                const {
                  row_id: _r,
                  entity_id: _e,
                  ...v
                } = typeof r === "string" ? JSON.parse(r) : r;
                return JSON.stringify(v);
              })
              .sort(),
          };
        } finally {
          await store.close();
          rmSync(root, { recursive: true, force: true });
        }
      }
    writeFileSync(OUT as string, gzipSync(JSON.stringify(out), { level: 9 }));
  },
  600_000,
);
