// Backups of a store in which a group of a derived table loses its rows one after another, taken at
// every point and restored under the register the store ends with (03-deletion, the check after
// re-applying deletions). The deletion that leaves the group without rows lists its key in events older than
// its own source: a backup without that source has the key, for a group that has rows there.

import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendImportEvent,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  importIntoStaging,
  pending,
  previewDeletion,
  type ReadTx,
  reconcileLog,
  resolve,
  restoreTenant,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 600_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let s: ReusableStore;
let scratch: ReusableStore;
let root: string;
let minute = 0;
let anchors = 0;
const now = () =>
  new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString();
beforeAll(async () => {
  s = await openReusable("saveslot-group-restores-");
  scratch = await openReusable("saveslot-group-restores-scratch-");
  root = mkdtempSync(join(tmpdir(), "saveslot-group-restores-anchor-"));
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  rmSync(root, { recursive: true, force: true });
}, T);

const rows = async (sql: string, params: readonly unknown[] = []): Promise<Any[]> =>
  (await s.store.read((tx: ReadTx) => tx.query(sql, params as never))).rows as Any[];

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
  readonly rule: (agg: string) => Promise<void>;
  /** A row with the note, said in a source of its own. */
  readonly add: (said: string, note: string) => Promise<Any>;
  /** The row's note changed, said in a source of its own. */
  readonly move: (said: string, row: Any, note: string) => Promise<Any>;
  /** Deletes what was `said`, in one deletion, and carries it out. */
  readonly erase: (...said: string[]) => Promise<void>;
}

const HISTORIES: Readonly<Record<string, (w: World) => Promise<void>>> = {
  "two rows of a group deleted one after the other": async (w) => {
    await w.rule("count(*)");
    await w.add("one", "marmalade");
    await w.add("two", "marmalade");
    await w.erase("one");
    await w.erase("two");
  },
  "the later row deleted first": async (w) => {
    await w.rule("count(*)");
    await w.add("one", "marmalade");
    await w.add("two", "marmalade");
    await w.erase("two");
    await w.erase("one");
  },
  "the rule changed between the two deletions": async (w) => {
    await w.rule("count(*)");
    await w.add("one", "marmalade");
    await w.add("two", "marmalade");
    await w.erase("one");
    await w.rule("max(amount)");
    await w.erase("two");
  },
  "a row that left the group, and the other deleted": async (w) => {
    await w.rule("count(*)");
    const one = await w.add("one", "marmalade");
    await w.add("two", "marmalade");
    await w.move("three", one, "nutmeg");
    await w.erase("two");
    await w.erase("one", "three");
  },
  "two sources in one deletion, and a row that stays": async (w) => {
    await w.rule("count(*)");
    await w.add("one", "marmalade");
    await w.add("kept", "marmalade");
    await w.add("two", "marmalade");
    await w.erase("one", "two");
  },
  "a row that stayed until its own deletion": async (w) => {
    await w.rule("count(*)");
    await w.add("one", "marmalade");
    await w.add("three", "marmalade");
    await w.add("two", "marmalade");
    await w.erase("one", "two");
    await w.erase("three");
  },
};

interface Made {
  readonly backups: readonly (readonly string[])[];
  readonly anchor: string;
  /** What was said and deleted, and whether anything said was not. */
  readonly erased: readonly string[];
  readonly kept: boolean;
}

/** `go` run, with a backup after every step; the register as it is at the end. */
async function made(go: (w: World) => Promise<void>): Promise<Made> {
  await s.reset();
  const file = join(root, `${++anchors}.json`);
  const anchor = openFileAnchorStore(file);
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
    } as never);
  await createTenant(s.store, ctx());
  const backups: string[][] = [];
  const save = async () => {
    const lines: string[] = [];
    await s.store.read((tx: ReadTx) =>
      writeExport(tx, { exportedAt: now() as never }, async (l) => {
        lines.push(l);
      }),
    );
    backups.push(
      lines
        .join("")
        .split("\n")
        .filter((l) => l !== ""),
    );
  };
  const erased: string[] = [];
  let told = 0;
  let sv = 0;
  const say = async (said: string, op: Record<string, unknown>): Promise<Any> => {
    const r: Any = await write(s.store, ctx(), {
      sv,
      evidence: [{ kind: "user_message", text: `said ${said}` }],
      ops: [{ table: "budget", ...op }],
    } as never);
    told += 1;
    await save();
    return r.ops[0];
  };
  await go({
    rule: async (agg) => {
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: sv === 0 ? null : sv,
          timezone: "UTC",
          tables: [BUDGET, tally(agg)],
        },
      } as never);
      if (d.outcome === "pending") {
        const item: Any = await pending(s.store, ctx(), { id: d.item.id } as never);
        await resolve(s.store, ctx(), {
          id: item.id,
          item_ver: item.item_ver,
          decision: "confirm",
        } as never);
      }
      sv += 1;
      await save();
    },
    add: (said, note) => say(said, { intent: "insert", set: { amount: 5, note } }),
    move: (said, row, note) =>
      say(said, { intent: "correct", row: row.target.row, ver: row.ver, set: { note } }),
    erase: async (...said) => {
      const sources: string[] = [];
      for (const x of said) {
        const [found] = await rows(
          "SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
          [`%said ${x}%`],
        );
        sources.push(found.id);
        erased.push(x);
      }
      const { binding } = (await previewDeletion(s.store, { sources } as never)) as Any;
      const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
        binding,
        handle: `dc_${minute}`,
      } as never);
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: d.deletion.id,
        now: now() as never,
      });
      await save();
    },
  });
  return { backups, anchor: file, erased, kept: erased.length < told };
}

/**
 * The backups `order` of `m` restored in turn, from the register as it was at the end: each is taken,
 * nothing is left, and no key of a group without rows stays where a deletion took a row from it.
 */
async function restored(m: Made, order: readonly number[]): Promise<void> {
  const file = join(root, `${++anchors}.json`);
  copyFileSync(m.anchor, file);
  const anchor = openFileAnchorStore(file);
  // Past the end of every grace period: what a restore confirms again is carried out at once.
  minute += 3 * 24 * 60;
  for (const k of order) {
    await s.reset();
    const { manifest } = await importIntoStaging({
      staging: s.store,
      body: bodyOf([...(m.backups[k] as string[])]),
    });
    await appendImportEvent(s.store, {
      user: USER as never,
      tenant: TENANT as never,
      manifest,
      now: now() as never,
    });
    const { deletions } = await restoreTenant({
      store: s.store,
      anchor,
      tenant: TENANT as never,
      now: now() as never,
    });
    expect(deletions.left).toBeUndefined();
    await scratch.reset();
    expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
    for (const said of m.erased)
      expect(
        await rows("SELECT seq FROM log_content WHERE body LIKE $1", [`%said ${said}%`]),
      ).toEqual([]);
    // No key of a group without rows: with every source deleted, no note is left anywhere.
    if (!m.kept)
      expect(
        await rows(
          "SELECT seq, path FROM log_content WHERE body LIKE '%marmalade%' OR body LIKE '%nutmeg%'",
        ),
      ).toEqual([]);
  }
}

describe.each(Object.entries(HISTORIES))("%s", (_, go) => {
  it(
    "each backup twice, and each two in turn",
    async () => {
      const m = await made(go);
      const refused: string[] = [];
      for (let a = 0; a < m.backups.length; a++)
        for (let b = 0; b < m.backups.length; b++)
          await restored(m, [a, b]).catch((e: Error) => {
            refused.push(`${a}, ${b}: ${e.message}`);
          });
      expect(refused).toEqual([]);
    },
    T,
  );
});
