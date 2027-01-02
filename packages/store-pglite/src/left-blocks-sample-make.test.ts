// Makes the samples left-blocks-sample.test.ts reads: logs in which deletions carried out left
// blocks they had to clear (#2137, #2139), or cancelled ones a hash (#2144), written by an earlier release's own kernel and exported
// by it.
//
// Skipped unless SAVESLOT_LEFT_BLOCKS_OUT names the output directory. The file is copied into a
// worktree of the release's tag and run there unchanged:
//
//   SAVESLOT_LEFT_BLOCKS_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/left-blocks-sample-make.test.ts
//
// For each history it writes `<name>.ndjson.gz` (the export), and into `left.json` the blocks left,
// told apart from any rule: the `key` blocks by the word deleted, the hashes by what is there at
// the end of a history made so that all of them are left. Fictional data.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  pending,
  previewDeletion,
  query,
  type ReadTx,
  resolve,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { it } from "vitest";
import { PgliteBackend } from "./backend.ts";

const OUT = process.env["SAVESLOT_LEFT_BLOCKS_OUT"];
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

interface Steps {
  /** A row said in `said`, with `note`. */
  readonly add: (said: string, note: string) => Promise<void>;
  /** The note of the row `of` was said of put right in `said`. */
  readonly move: (said: string, of: string, note: string) => Promise<void>;
  /** The amount of that row put right twice from the same version, the item decided. */
  readonly decide: (of: string, one: string, other: string) => Promise<void>;
  /** A new plan, or `note` put from `from` to `to` in that of `of`. */
  readonly plan: (
    said: string,
    of: string | null,
    from: string,
    to: string,
    note: string,
    /** `stale`: of the version that plan was said with; `row`: a row with this note added too. */
    more?: { readonly stale?: true; readonly row?: string },
  ) => Promise<void>;
  /** In one request, the note of the row `of` was said of put right, and a row with `other` added. */
  readonly moveAndAdd: (said: string, of: string, note: string, other: string) => Promise<void>;
  /** The amount of that row put right. */
  readonly amount: (said: string, of: string, amount: number) => Promise<void>;
  readonly confirm: (said: string) => Promise<string>;
  readonly cancel: (id: string) => Promise<void>;
  readonly carryOut: (id: string) => Promise<void>;
  /** The derived table's rule changed, or the table dropped. */
  readonly rule: () => Promise<void>;
  readonly drop: () => Promise<void>;
}

/** `word`: the one deleted from every row; `hashes`: the kinds of which every block there is left. */
const HISTORIES: readonly {
  readonly name: string;
  readonly word?: string;
  readonly hashes: readonly ("confirmation" | "summary")[];
  /** With a table of plans over time too. */
  readonly plans?: true;
  readonly go: (h: Steps) => Promise<void>;
}[] = [
  {
    // Two deletions list the group's key by turns; the one that did is cancelled.
    name: "overlap",
    word: "marmalade",
    hashes: ["summary"],
    go: async (h) => {
      await h.add("one", "nutmeg");
      await h.add("two", "marmalade");
      await h.move("three", "two", "rhubarb");
      const a = await h.confirm("one");
      const b = await h.confirm("two");
      await h.cancel(a);
      await h.carryOut(b);
    },
  },
  {
    // The block lost its mapping to a later one between two deletions of its rows.
    name: "rule-changed",
    word: "marmalade",
    hashes: [],
    go: async (h) => {
      await h.add("one", "marmalade");
      await h.add("two", "marmalade");
      await h.carryOut(await h.confirm("one"));
      await h.rule();
      await h.carryOut(await h.confirm("two"));
    },
  },
  {
    // The derived table went between them.
    name: "dropped",
    word: "marmalade",
    hashes: [],
    go: async (h) => {
      await h.add("one", "marmalade");
      await h.add("two", "marmalade");
      await h.carryOut(await h.confirm("one"));
      await h.drop();
      await h.carryOut(await h.confirm("two"));
    },
  },
  {
    name: "decision",
    hashes: ["confirmation"],
    go: async (h) => {
      await h.add("one", "nutmeg");
      await h.decide("one", "two", "three");
      await h.carryOut(await h.confirm("three"));
    },
  },
  {
    // Another deletion on the row waits when the one that leaves the block is carried out, and it is
    // on a second row too, which has a sentence of its own.
    name: "waiting",
    hashes: ["confirmation"],
    go: async (h) => {
      await h.add("one", "nutmeg");
      await h.decide("one", "two", "three");
      await h.moveAndAdd("four", "one", "rhubarb", "plum");
      await h.amount("five", "four", 8);
      const left = await h.confirm("three");
      await h.confirm("four");
      await h.carryOut(left);
    },
  },
  {
    // A cancelled deletion gave a group its row back, whose other row is deleted later.
    name: "cancelled",
    hashes: ["summary"],
    go: async (h) => {
      await h.add("one", "nutmeg");
      await h.add("two", "nutmeg");
      await h.move("three", "one", "clove");
      await h.cancel(await h.confirm("three"));
      await h.carryOut(await h.confirm("two"));
    },
  },
  {
    // The same, and the cancelled one opened an item on its row, which nothing was deleted from: its
    // hash is there, and is not to be cleared.
    name: "item-opened",
    hashes: [],
    plans: true,
    go: async (h) => {
      await h.add("five", "clove");
      await h.plan("one", null, "2026-11-05", "2026-11-11", "nutmeg");
      await h.plan("two", "one", "2026-11-05", "2026-11-09", "clove", { row: "clove" });
      await h.plan("three", "one", "2026-11-03", "2026-11-05", "plum");
      // In conflict with "two"; without it, it would take the place of two values, and is asked about.
      await h.plan("four", "one", "2026-11-01", "2026-11-07", "plum", { stale: true });
      await h.cancel(await h.confirm("two"));
      await h.carryOut(await h.confirm("five"));
    },
  },
  {
    // Nothing left: the group still has a row.
    name: "none",
    hashes: [],
    go: async (h) => {
      await h.add("one", "marmalade");
      await h.add("two", "marmalade");
      await h.carryOut(await h.confirm("one"));
    },
  },
];

const TABLE = {
  name: "budget",
  kind: "base",
  description: "a budget",
  time: { type: "none" },
  fields: [
    { name: "amount", type: "integer", required: true, description: "how much" },
    { name: "note", type: "text", description: "what for" },
  ],
};
const PLANS = {
  name: "plans",
  kind: "base",
  description: "a plan over time",
  time: { type: "state", granularity: "date" },
  fields: [{ name: "note", type: "text", description: "what for" }],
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

it.runIf(OUT !== undefined)(
  "writes the samples",
  async () => {
    const out = OUT as string;
    mkdirSync(out, { recursive: true });
    const root = mkdtempSync(join(tmpdir(), "saveslot-left-blocks-make-"));
    const left: Record<string, string[]> = {};
    try {
      for (const h of HISTORIES) {
        const store = await new PgliteBackend().open(
          { kind: "pglite", dir: join(root, h.name) },
          { create: true },
        );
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
        const rowsOf = async (sql: string, params: readonly unknown[] = []): Promise<Any[]> =>
          (await store.read((tx: ReadTx) => tx.query(sql, params as never))).rows as Any[];
        await createTenant(store, ctx());
        let sv = 0;
        const draft = async (tables: readonly unknown[], more: object = {}) => {
          const d: Any = await schemaDraft(store, ctx(), {
            document: {
              slot: "home",
              base_version: sv === 0 ? null : sv,
              timezone: "UTC",
              tables: [TABLE, ...tables],
              ...more,
            },
          } as never);
          if (d.outcome === "pending")
            await resolve(store, ctx(), {
              id: d.item.id,
              item_ver: d.item.item_ver,
              decision: "confirm",
            } as never);
          sv += 1;
        };
        await draft([tally("count(*)"), ...(h.plans ? [PLANS] : [])]);
        const row: Record<string, string> = {};
        const plans: Record<string, { readonly entity: string; readonly ver: string }> = {};
        const say = async (said: string, op: Record<string, unknown>): Promise<Any> => {
          const r: Any = await write(store, ctx(), {
            sv,
            evidence: [{ kind: "user_message", text: `said ${said}` }],
            ops: [{ table: "budget", ...op }],
          } as never);
          row[said] = r.ops[0].target.row;
          return r;
        };
        const verOf = async (said: string): Promise<string> => {
          const r: Any = await query(store, ctx(), { table: "budget", row: row[said] } as never);
          return r.rows[0].ver;
        };
        const backup = async (file: string): Promise<void> => {
          const lines: string[] = [];
          await store.read((tx: ReadTx) =>
            writeExport(
              tx,
              { exportedAt: now() as never, includePendingDeletion: true },
              async (l) => {
                lines.push(l);
              },
            ),
          );
          writeFileSync(join(out, file), gzipSync(lines.join("")));
        };
        // As a copy of the storage has it: what a pending deletion lists is there.
        // A backup before each step after the first, for the histories that leave something.
        let step = 0;
        const before = async (): Promise<void> => {
          if (step > 0 && h.name !== "none") await backup(`${h.name}.before-${step}.ndjson.gz`);
          step += 1;
        };
        const steps: Steps = {
          add: async (said, note) => {
            await say(said, { intent: "insert", set: { amount: 500, note } });
          },
          move: async (said, of, note) => {
            const ver = await verOf(of);
            await say(said, { intent: "correct", row: row[of], ver, set: { note } });
          },
          moveAndAdd: async (said, of, note, other) => {
            const at = { row: row[of], ver: await verOf(of) };
            const r: Any = await write(store, ctx(), {
              sv,
              evidence: [{ kind: "user_message", text: `said ${said}` }],
              ops: [
                { table: "budget", intent: "correct", ...at, set: { note } },
                { table: "budget", intent: "insert", set: { amount: 7, note: other } },
              ],
            } as never);
            row[said] = r.ops[1].target.row;
          },
          amount: async (said, of, amount) => {
            const ver = await verOf(of);
            await say(said, { intent: "correct", row: row[of], ver, set: { amount } });
          },
          decide: async (of, one, other) => {
            const ver = await verOf(of);
            await say(one, { intent: "correct", row: row[of], ver, set: { amount: 510 } });
            const r = await say(other, {
              intent: "correct",
              row: row[of],
              ver,
              set: { amount: 520 },
            });
            const item: Any = await pending(store, ctx(), { id: r.pending[0].id } as never);
            await resolve(store, ctx(), {
              id: item.id,
              item_ver: item.item_ver,
              decision: "keep_effective",
            } as never);
          },
          plan: async (said, of, from, to, note, more) => {
            const at =
              of === null
                ? { intent: "insert" }
                : {
                    intent: "update",
                    entity: plans[of]?.entity,
                    ...(more?.stale ? { ver: plans[of]?.ver } : {}),
                  };
            const r: Any = await write(store, ctx(), {
              sv,
              evidence: [{ kind: "user_message", text: `said ${said}` }],
              ops: [
                { table: "plans", ...at, valid_from: from, valid_to: to, set: { note } },
                ...(more?.row === undefined
                  ? []
                  : [{ table: "budget", intent: "insert", set: { amount: 7, note: more.row } }]),
              ],
            } as never);
            plans[said] = { entity: r.ops[0].target.entity, ver: r.ops[0].ver };
          },
          confirm: async (said) => {
            const [s] = await rowsOf(
              "SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
              [`%said ${said}%`],
            );
            const { binding } = (await previewDeletion(store, { sources: [s.id] })) as Any;
            const d: Any = await confirmDeletion(store, anchor, ctx(), {
              binding,
              handle: `dc_${minute}`,
            });
            return d.deletion.id;
          },
          cancel: async (id) => {
            await cancelDeletion(store, anchor, ctx(), { id, request: { content: "cancel" } });
          },
          carryOut: async (id) => {
            await executeDeletion(store, anchor, { tenant: TENANT as never, id, now: now() });
          },
          rule: () => draft([tally("max(amount)")]),
          drop: () => draft([], { drop_tables: ["tally"] }),
        };
        await h.go(
          Object.fromEntries(
            Object.entries(steps).map(([name, f]) => [
              name,
              async (...args: never[]) => {
                await before();
                return (f as (...a: never[]) => Promise<unknown>)(...args);
              },
            ]),
          ) as unknown as Steps,
        );
        const there = await rowsOf(
          `SELECT c.seq::text || ' ' || c.path AS at, c.path, c.body FROM log_content c
           WHERE c.path IN ('key', 'confirmation', 'summary') AND c.body IS NOT NULL ORDER BY c.seq, c.path`,
        );
        left[h.name] = there
          .filter((b) =>
            b.path === "key"
              ? h.word !== undefined && b.body.includes(h.word)
              : (h.hashes as readonly string[]).includes(b.path),
          )
          .map((b) => b.at);
        await backup(`${h.name}.ndjson.gz`);
        await store.close();
      }
      writeFileSync(join(out, "left.json"), `${JSON.stringify(left, null, 2)}\n`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  600_000,
);
