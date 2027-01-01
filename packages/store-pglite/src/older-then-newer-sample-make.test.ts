// Makes the samples older-then-newer-sample.test.ts reads, written by an earlier release's own kernel:
// for each history, the export before a deletion (`before`), the one after it was carried out
// (`after`), and for some others. In `key` and `confirmation` the deletion left a block it had to
// clear (09-event-format §5.7, §5.8).
//
// Skipped unless SAVESLOT_OLDER_NEWER_OUT names the output directory. The file is copied into a
// worktree of the release's tag and run there unchanged:
//
//   SAVESLOT_OLDER_NEWER_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/older-then-newer-sample-make.test.ts
//
// Fictional data.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  type ReadTx,
  resolve,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { it } from "vitest";
import { PgliteBackend } from "./backend.ts";

const OUT = process.env["SAVESLOT_OLDER_NEWER_OUT"];
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const BUDGET = {
  name: "budget",
  kind: "base",
  description: "a budget",
  time: { type: "none" },
  fields: [
    { name: "amount", type: "integer", required: true, description: "how much" },
    { name: "note", type: "text", description: "what for" },
  ],
};
const tally = (agg: string) => ({
  name: "tally",
  kind: "derived",
  description: "by note",
  rule: {
    sql: `SELECT note AS k, ${agg} AS n FROM budget GROUP BY note`,
    time_dependency: "none",
  },
  fields: [
    { name: "k", description: "the note" },
    { name: "n", description: "a number" },
  ],
});

interface World {
  readonly draft: (tables: readonly unknown[]) => Promise<void>;
  readonly say: (said: string, op: Record<string, unknown>) => Promise<Any>;
  readonly settle: (item: string) => Promise<void>;
  /** Deletes what was `said`, and carries it out. */
  readonly erase: (said: string) => Promise<void>;
  readonly save: (at: string) => Promise<void>;
}

const HISTORIES: Readonly<Record<string, (w: World) => Promise<void>>> = {
  // The key of a group: registered again under another rule between two deletions of its rows.
  key: async (w) => {
    await w.draft([BUDGET, tally("count(*)")]);
    await w.say("one", { intent: "insert", set: { amount: 5, note: "marmalade" } });
    await w.say("two", { intent: "insert", set: { amount: 5, note: "marmalade" } });
    await w.erase("one");
    await w.draft([BUDGET, tally("max(amount)")]);
    await w.save("before");
    await w.erase("two");
    await w.save("after");
  },
  // Two rows of a group, deleted one after the other: the second deletion lists the group's key in
  // the event of the first row too, older than its own source.
  group: async (w) => {
    await w.draft([BUDGET, tally("count(*)")]);
    await w.say("one", { intent: "insert", set: { amount: 5, note: "marmalade" } });
    await w.save("first");
    await w.say("two", { intent: "insert", set: { amount: 5, note: "marmalade" } });
    await w.save("before");
    await w.erase("one");
    await w.save("between");
    await w.erase("two");
    await w.save("after");
  },
  // The hash of a decision between two amounts, one of them deleted after.
  confirmation: async (w) => {
    await w.draft([BUDGET]);
    const r = await w.say("one", { intent: "insert", set: { amount: 500, note: "nutmeg" } });
    const { ver, target } = r.ops[0];
    const correct = (amount: number) => ({
      intent: "correct",
      row: target.row,
      ver,
      set: { amount },
    });
    await w.say("two", correct(510));
    const x = await w.say("three", correct(520));
    await w.settle(x.pending[0].id);
    await w.save("before");
    await w.erase("three");
    await w.save("after");
  },
};

it.runIf(OUT !== undefined)(
  "writes the samples",
  async () => {
    const out = OUT as string;
    mkdirSync(out, { recursive: true });
    const root = mkdtempSync(join(tmpdir(), "saveslot-older-newer-make-"));
    try {
      for (const [name, go] of Object.entries(HISTORIES)) {
        const store = await new PgliteBackend().open(
          { kind: "pglite", dir: join(root, name) },
          { create: true },
        );
        const anchor = openFileAnchorStore(join(root, `${name}-anchor.json`));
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
        let sv = 0;
        await go({
          draft: async (tables) => {
            const d: Any = await schemaDraft(store, ctx(), {
              document: {
                slot: "home",
                base_version: sv === 0 ? null : sv,
                timezone: "UTC",
                tables,
              },
            } as never);
            if (d.outcome === "pending")
              await resolve(store, ctx(), {
                id: d.item.id,
                item_ver: d.item.item_ver,
                decision: "confirm",
              } as never);
            sv += 1;
          },
          say: (said, op) =>
            write(store, ctx(), {
              sv,
              evidence: [{ kind: "user_message", text: `said ${said}` }],
              ops: [{ table: "budget", ...op }],
            } as never),
          settle: async (id) => {
            const item: Any = await pending(store, ctx(), { id } as never);
            await resolve(store, ctx(), {
              id: item.id,
              item_ver: item.item_ver,
              decision: "keep_effective",
            } as never);
          },
          erase: async (said) => {
            const [s] = (
              await store.read((tx: ReadTx) =>
                tx.query<{ id: string }>(
                  "SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
                  [`%said ${said}%`],
                ),
              )
            ).rows;
            const { binding } = (await previewDeletion(store, {
              sources: [(s as { id: string }).id],
            })) as Any;
            const d: Any = await confirmDeletion(store, anchor, ctx(), {
              binding,
              handle: `dc_${minute}`,
            });
            await executeDeletion(store, anchor, {
              tenant: TENANT as never,
              id: d.deletion.id,
              now: now() as never,
            });
          },
          save: async (at) => {
            const lines: string[] = [];
            await store.read((tx: ReadTx) =>
              writeExport(tx, { exportedAt: now() as never }, async (l) => {
                lines.push(l);
              }),
            );
            writeFileSync(join(out, `${name}-${at}.ndjson.gz`), gzipSync(lines.join("")));
          },
        });
        await store.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  600_000,
);
