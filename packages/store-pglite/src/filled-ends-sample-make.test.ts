// Makes the samples filled-ends-sample.test.ts reads: state tables a schema switch filled a constant
// `backfill` into, written by a release's own kernel and exported as it exports. What a release named
// as the sources of a filled stretch is its own: before 0.5.0 nothing where a deletion was pending on
// the entity, and up to 0.6.1 only what gave an end directly.
//
// Skipped unless SAVESLOT_FILLED_ENDS_OUT names the file to write. This file is copied into a
// worktree of the release's tag and run there unchanged:
//
//   SAVESLOT_FILLED_ENDS_OUT=<file> pnpm exec vitest run packages/store-pglite/src/filled-ends-sample-make.test.ts
//
// With SAVESLOT_FILLED_ENDS_CASE=over, the one case of delete-rebuilt-checksum.test.ts instead: a write
// over a constant, which up to 0.7.0-rc.0 did not say where its stretch comes to an end.
// It writes, gzipped, by case: the export, and the days each request stated. Fictional data.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  pending,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { it } from "vitest";
import { PgliteBackend } from "./backend.ts";

const OUT = process.env["SAVESLOT_FILLED_ENDS_OUT"];
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Op = Record<string, unknown>;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const text = (name: string, more: Op = {}) => ({ name, type: "text", description: name, ...more });
const filled = (name: string) => text(name, { required: true, backfill: { const: "unset" } });

interface Slot {
  /** One request saying `words`; its seq. */
  say(words: string, op: Op): Promise<number>;
  fill(...fields: string[]): Promise<void>;
  drop(words: string): Promise<string>;
  execute(id: string): Promise<void>;
}
/** Where the end of a filled stretch is another write's, itself undone since. */
const undone = async (s: Slot) => {
  await s.say("said-one", { intent: "insert", valid_from: "2026-01-02", set: { amount: "a1" } });
  const two = await s.say("said-two", {
    valid_from: "2026-03-04",
    valid_to: "2026-04-05",
    set: { owner: "o2" },
  });
  // Gives no end: it stops where "two" begins.
  await s.say("said-three", { valid_from: "2026-02-03", set: { owner: "o3" } });
  await s.say("said-undo", { revert: { undo: two } });
  await s.fill("owner");
};
const OVER = {
  "written over a constant": async (s: Slot) => {
    await s.say("said-one", { intent: "insert", valid_from: "2026-09-16", set: { amount: "a1" } });
    const two = await s.say("said-two", { valid_from: "2026-01-03", set: { amount: "a2" } });
    await s.say("said-three", {
      valid_from: "2026-05-13",
      valid_to: "2026-07-12",
      set: { owner: "o3" },
    });
    await s.fill("owner");
    await s.say("said-undo", { revert: { undo: two } });
    // Stops where "three" begins, the constant showing up to there.
    await s.say("said-four", {
      valid_from: "2026-04-08",
      acknowledge: ["overwrite"],
      set: { owner: "o4", place: "p4" },
    });
  },
};
const CASES: Record<string, (s: Slot) => Promise<void>> = {
  "an end of a write undone": undone,
  "taken back to the constant": async (s) => {
    await undone(s);
    const four = await s.say("said-four", { valid_from: "2026-05-06", set: { owner: "o4" } });
    await s.say("said-back", { revert: { undo: four } });
  },
  "filled twice": async (s) => {
    await undone(s);
    await s.say("said-five", {
      valid_from: "2026-06-07",
      valid_to: "2026-07-08",
      set: { place: "p5" },
    });
    await s.fill("place");
  },
  "a deletion pending at the switch, and still": async (s) => {
    await s.say("said-one", { intent: "insert", valid_from: "2026-01-02", set: { amount: "a1" } });
    await s.say("said-two", { valid_from: "2026-03-04", set: { amount: "a2" } });
    await s.drop("said-one");
    await s.fill("owner");
  },
  "a deletion pending at the switch, carried out since": async (s) => {
    await s.say("said-one", { intent: "insert", valid_from: "2026-01-02", set: { amount: "a1" } });
    await s.say("said-two", { valid_from: "2026-01-02", set: { amount: "a2" } });
    const id = await s.drop("said-one");
    await s.fill("owner");
    await s.execute(id);
  },
};

it.runIf(OUT !== undefined)(
  "writes the samples",
  async () => {
    const out: Record<string, { log: string[]; days: Record<string, string[]> }> = {};
    for (const [name, run] of Object.entries(
      process.env["SAVESLOT_FILLED_ENDS_CASE"] === "over" ? OVER : CASES,
    )) {
      const root = mkdtempSync(join(tmpdir(), "saveslot-filled-ends-make-"));
      const store = await new PgliteBackend().open(
        { kind: "pglite", dir: join(root, "tenant") },
        { create: true },
      );
      const anchor = openFileAnchorStore(join(root, "anchor.json"));
      let minute = 0;
      let n = 0;
      let entity: string | undefined;
      let ver: string | undefined;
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
      const rows = async (sql: string, p: readonly unknown[] = []): Promise<Any[]> =>
        ((await store.read((tx) => tx.query(sql, p as never))) as Any).rows;
      const sv = async () => Number((await rows("SELECT current_sv FROM slots"))[0]?.current_sv);
      const days: Record<string, string[]> = {};
      const already = new Set<string>();
      const draft = async (base: number | null, fills: readonly string[]) => {
        const d: Any = await schemaDraft(store, ctx(), {
          document: {
            slot: "home",
            timezone: "UTC",
            base_version: base,
            tables: [
              {
                name: "budget",
                kind: "base",
                description: "a budget",
                time: { type: "state", granularity: "date" },
                fields: [
                  text("amount", { required: true }),
                  ...["owner", "place"].map((f) =>
                    fills.includes(f)
                      ? filled(f)
                      : text(f, already.has(f) ? { required: true } : {}),
                  ),
                ],
              },
            ],
          },
        } as never);
        for (const f of fills) already.add(f);
        if (d.outcome !== "pending") return;
        const i: Any = await pending(store, ctx(), { id: d.item.id } as never);
        await resolve(store, ctx(), {
          id: d.item.id,
          item_ver: i.item_ver,
          decision: "confirm",
        } as never);
      };
      try {
        await createTenant(store, ctx());
        await draft(null, []);
        await run({
          say: async (words, op) => {
            // An acknowledgement is of the version now.
            if (op["acknowledge"] !== undefined)
              ver = ((await query(store, ctx(), { table: "budget", entity } as never)) as Any)
                .rows[0]?.ver;
            const r: Any = await write(store, ctx(), {
              sv: await sv(),
              evidence: [{ kind: "user_message", text: words }],
              idempotency_key: `k-${++n}`,
              ops: [
                {
                  table: "budget",
                  ...(entity === undefined ? {} : { entity }),
                  ...(entity === undefined || op["revert"] !== undefined
                    ? {}
                    : { ver, intent: "update" }),
                  ...op,
                },
              ],
            } as never);
            entity ??= r.ops[0].target.entity;
            // An undo that takes days' values away waits: confirmed.
            for (const { id } of await rows("SELECT id FROM pending_items WHERE state = 'open'")) {
              const i: Any = await pending(store, ctx(), { id } as never);
              await resolve(store, ctx(), {
                id,
                item_ver: i.item_ver,
                decision: "confirm",
              } as never);
            }
            ver = r.ops[0].ver ?? ver;
            days[words] = [op["valid_from"], op["valid_to"]].filter(
              (x) => x !== undefined,
            ) as string[];
            return r.seq;
          },
          fill: async (...fields) => draft(await sv(), fields),
          drop: async (words) => {
            const [x] = await rows(
              "SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
              [`%${words}%`],
            );
            const p: Any = await previewDeletion(store, { sources: [x.id] } as never);
            const d: Any = await confirmDeletion(store, anchor, ctx(), {
              binding: p.binding,
              handle: `dc_${++n}`,
            } as never);
            return d.deletion.id;
          },
          execute: async (id) => {
            await executeDeletion(store, anchor, { tenant: TENANT, id, now: now() } as never);
          },
        });
        const log: string[] = [];
        await store.read((tx) =>
          writeExport(
            tx,
            { includePendingDeletion: true, exportedAt: now() } as never,
            async (l) => {
              log.push(l.replace(/\n$/, ""));
            },
          ),
        );
        out[name] = { log, days };
      } finally {
        await store.close();
        rmSync(root, { recursive: true, force: true });
      }
    }
    writeFileSync(OUT as string, gzipSync(JSON.stringify(out), { level: 9 }));
  },
  600_000,
);
