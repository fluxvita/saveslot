// What a deletion leaves of a group key of a derived table (09-event-format §5.7 «When a key block is listed in the position list»;
// 03-data-model/03-deletion «Content derived from source data»): each deletion lists the `key` blocks it has to, whether or not
// another pending one lists them, and those that no longer hold their mapping too. So once every
// source of a group-key value is deleted, in whatever order the deletions are confirmed, carried out
// or cancelled, the value is nowhere: not in the log's content, not in the groups' table, not in an
// export. A replay is the same with a value left behind, so these look for the word. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  importIntoStaging,
  previewDeletion,
  query,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"4".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const WORD = "marmalade";
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const BUDGET = {
  name: "budget",
  kind: "base",
  description: "one row per line of a budget",
  time: { type: "none" },
  fields: [
    { name: "amount", type: "integer", required: true, description: "how much" },
    { name: "note", type: "text", description: "what for" },
  ],
};
const tally = (agg: string) => ({
  name: "tally",
  kind: "derived",
  description: "lines by note",
  rule: { sql: `SELECT note, ${agg} AS n FROM budget GROUP BY note`, time_dependency: "none" },
  fields: [
    { name: "note", description: "what for" },
    { name: "n", description: "of them" },
  ],
});

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let sv = 1;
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
const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx) => tx.query(q, params as never))).rows as Record<string, unknown>[];

const op = async (said: string, x: Record<string, unknown>): Promise<Any> => {
  const r = (await write(s.store, ctx(), {
    sv,
    evidence: [{ kind: "user_message", text: `said ${said}` }],
    ops: [{ table: "budget", ...x }],
  } as never)) as Any;
  return { seq: r.seq, row: r.ops[0].target.row };
};
const insert = (said: string, note: string) =>
  op(said, { intent: "insert", set: { amount: 1, note } });
const verOf = async (row: string) =>
  ((await query(s.store, ctx(), { table: "budget", row } as never)) as Any).rows[0].ver;
const correct = async (said: string, row: string, note: string) =>
  op(said, { intent: "correct", row, ver: await verOf(row), set: { note } });
/** Confirms the deletion of what was said as `said`; its ID. */
const del = async (...said: string[]): Promise<string> => {
  const sources = await Promise.all(
    said.map(
      async (x) =>
        (
          await rows(
            `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%said ${x}"%`],
          )
        )[0]?.["id"] as string,
    ),
  );
  const { binding } = (await previewDeletion(s.store, { sources })) as Any;
  const r = (await confirmDeletion(s.store, anchor, ctx(), {
    binding,
    handle: `dc_${minute}`,
  })) as Any;
  return r.deletion.id;
};
const exec = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT, id, now: now() } as never);
const cancel = (id: string) =>
  resolve(s.store, ctx(), { id, decision: "cancel" } as never, { anchor });
const switchTo = async (tables: unknown[], extra: Record<string, unknown> = {}) => {
  const d = (await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: sv, timezone: "UTC", tables, ...extra },
  } as never)) as Any;
  if (d.outcome === "pending")
    await resolve(s.store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    } as never);
  sv++;
};
const groups = async () =>
  ((await query(s.store, ctx(), { table: "tally" } as never)) as Any).rows
    .map((r: Any) => [r.values.note, String(r.values.n)])
    .sort();
const partitionOf = async (note: string) =>
  (
    await rows("SELECT partition_id AS id FROM partitions WHERE group_key = $1", [
      JSON.stringify([note]),
    ])
  )[0]?.["id"] as string | undefined;

/** Where the word is: the log's content, the groups' table, the lines of an export. */
const whereIs = async (word: string): Promise<string[]> => {
  const lines: string[] = [];
  await s.store.read((tx) =>
    writeExport(tx, { exportedAt: now() } as never, async (l: string) => {
      lines.push(l);
    }),
  );
  return [
    ...(
      await rows(
        `SELECT e.type, c.path FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE c.body LIKE $1 ORDER BY c.seq, c.path`,
        [`%${word}%`],
      )
    ).map((x) => `${x["type"]} ${x["path"]}`),
    ...(await rows("SELECT 1 FROM partitions WHERE group_key LIKE $1", [`%${word}%`])).map(
      () => "a group",
    ),
    ...lines.filter((l) => l.includes(word)).map(() => "an export's line"),
  ];
};
/** A replay from empty and an import of an export give the same store. */
const sameAgain = async () => {
  await scratch.reset();
  expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
  const lines: string[] = [];
  await s.store.read((tx) =>
    writeExport(tx, { exportedAt: now() } as never, async (l: string) => {
      lines.push(l);
    }),
  );
  await scratch.reset();
  await importIntoStaging({
    staging: scratch.store,
    body: bodyOf(lines.map((l) => l.replace(/\n$/, ""))),
  } as never);
};

beforeAll(async () => {
  s = await openReusable("saveslot-delete-derived-keys-");
  scratch = await openReusable("saveslot-delete-derived-keys-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  sv = 1;
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-derived-keys-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [BUDGET, tally("count(*)")],
    },
  } as never);
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("deletions whose grace periods overlap", () => {
  // One line, said twice since; each of the two deleted, the second cancelled.
  for (const order of ["cancelled first", "the other carried out first"]) {
    const ends = async (one: string, two: string) => {
      const steps = [() => cancel(two), () => exec(one)];
      for (const x of order === "cancelled first" ? steps : steps.reverse()) await x();
    };
    it(
      `both of one row, in one group: ${order}`,
      async () => {
        await switchTo([BUDGET, tally("sum(amount)")]);
        const { row } = await insert("base", WORD);
        for (const [said, amount] of [
          ["one", 5],
          ["two", 7],
        ] as const)
          await op(said, { intent: "correct", row, ver: await verOf(row), set: { amount } });
        await ends(await del("one"), await del("two"));
        expect(await groups()).toEqual([[WORD, "7"]]);
        expect(await whereIs("said one")).toEqual([]);
        await sameAgain();
        // Nothing of the group is left once the rest goes too.
        await exec(await del("base", "two"));
        expect(await groups()).toEqual([]);
        expect(await whereIs(WORD)).toEqual([]);
        await sameAgain();
      },
      T,
    );
    it(
      `both of one row, in a group each: ${order}`,
      async () => {
        const { row } = await insert("base", "bread");
        await correct("one", row, WORD);
        await correct("two", row, "cheese");
        await ends(await del("one"), await del("two"));
        expect(await groups()).toEqual([["cheese", "1"]]);
        expect(await whereIs(WORD)).toEqual([]);
        await sameAgain();
      },
      T,
    );
  }

  /** A line that has nothing to do with the word, one that says it, and its correction. */
  const emptied = async () => {
    await insert("other", "rent");
    const { row } = await insert("alpha", WORD);
    await correct("the correction", row, "bread");
  };

  it(
    "the first, of an unrelated row, cancelled, the second carried out",
    async () => {
      await emptied();
      const first = await del("other");
      const second = await del("alpha");
      await cancel(first);
      await exec(second);
      expect(await whereIs(WORD)).toEqual([]);
      // The corrected row is gone: alpha alone said its required amount.
      expect(await groups()).toEqual([["rent", "1"]]);
      await sameAgain();
    },
    T,
  );

  it(
    "the second carried out while the first still waits: nothing waits for the first",
    async () => {
      await emptied();
      const first = await del("other");
      await exec(await del("alpha"));
      expect(await whereIs(WORD)).toEqual([]);
      await sameAgain();
      await exec(first);
      await sameAgain();
    },
    T,
  );

  it(
    "both of one group's sources: the second carried out first, the first cancelled; the group comes back as a new partition and works as any",
    async () => {
      await insert("other", "rent");
      const alpha = await insert("alpha", WORD);
      await insert("beta", WORD);
      const was = await partitionOf(WORD);
      const first = await del("alpha");
      const second = await del("beta");
      await exec(second);
      expect(await partitionOf(WORD)).toBeUndefined();
      await sameAgain();
      await cancel(first);
      expect(await groups()).toEqual([
        [WORD, "1"],
        ["rent", "1"],
      ]);
      const is = await partitionOf(WORD);
      expect(is).toMatch(/^p_/);
      expect(is).not.toBe(was);
      await sameAgain();
      // Written again, moved away and back by an undo: the same partition from here on.
      await insert("gamma", WORD);
      const away = await insert("delta", "bread");
      const moved = await correct("epsilon", away.row, WORD);
      expect(await groups()).toEqual([
        [WORD, "3"],
        ["rent", "1"],
      ]);
      await op("zeta", { row: away.row, revert: { undo: moved.seq } });
      expect(await groups()).toEqual([
        ["bread", "1"],
        [WORD, "2"],
        ["rent", "1"],
      ]);
      expect(await partitionOf(WORD)).toBe(is);
      expect(
        ((await query(s.store, ctx(), { table: "budget", row: alpha.row } as never)) as Any).rows,
      ).toHaveLength(1);
      await sameAgain();
      // And deleted again.
      for (const x of ["alpha", "gamma", "epsilon"]) await exec(await del(x));
      expect(await whereIs(WORD)).toEqual([]);
      await sameAgain();
    },
    T,
  );

  it.each([
    ["the first cancelled, the others carried out", ["cancel", "exec", "exec"], 0],
    ["the last carried out first, then the first cancelled", ["cancel", "exec", "exec"], 2],
    ["the first two cancelled, the last carried out", ["cancel", "cancel", "exec"], 0],
    ["the last carried out first, the others cancelled", ["cancel", "cancel", "exec"], 2],
    ["all carried out, the last first", ["exec", "exec", "exec"], 2],
  ] as const)(
    "three: %s",
    async (_, ends, from) => {
      // The word's two sources, and an unrelated row deleted before them.
      await insert("other", "rent");
      await insert("alpha", WORD);
      await insert("beta", WORD);
      const ids = [await del("other"), await del("alpha"), await del("beta")];
      for (const i of [0, 1, 2].map((k) => (k + from) % 3)) {
        await (ends[i] === "exec" ? exec : cancel)(ids[i] as string);
        await sameAgain();
      }
      const alive = ends[1] === "cancel";
      expect(await groups()).toEqual([
        ...(alive ? [[WORD, "1"]] : []),
        ...(ends[0] === "cancel" ? [["rent", "1"]] : []),
      ]);
      if (alive) await exec(await del("alpha"));
      expect(await whereIs(WORD)).toEqual([]);
      await sameAgain();
    },
    T,
  );

  it(
    "the first gives the group its row again: the second leaves the key, whose source stays; deleted with that source",
    async () => {
      // The first takes the correction that moved the row away, so the group is not empty when the
      // second is confirmed. Cancelled, it is empty again, and alpha still says the word.
      await emptied();
      const first = await del("the correction");
      expect(await groups()).toContainEqual([WORD, "1"]);
      const second = await del("other");
      await cancel(first);
      await exec(second);
      expect(await groups()).toEqual([["bread", "1"]]);
      expect(await partitionOf(WORD)).toMatch(/^p_/);
      await sameAgain();
      await exec(await del("alpha"));
      expect(await whereIs(WORD)).toEqual([]);
      await sameAgain();
    },
    T,
  );
});

describe("a key block that no longer holds its group's mapping", () => {
  it(
    "the group registered again by a switch between two deletions carried out",
    async () => {
      await insert("alpha", WORD);
      await insert("beta", WORD);
      await exec(await del("alpha"));
      await switchTo([BUDGET, tally("sum(amount)")]);
      expect(await groups()).toEqual([[WORD, "1"]]);
      await exec(await del("beta"));
      expect(await whereIs(WORD)).toEqual([]);
      await sameAgain();
    },
    T,
  );

  it.each([
    ["one after the other", [["beta"], ["gamma"]]],
    ["in one deletion", [["beta", "gamma"]]],
  ] as const)(
    "registered again in a grace period, that deletion cancelled, the last sources deleted %s",
    async (_, deletions) => {
      await insert("alpha", WORD);
      await insert("beta", WORD);
      await exec(await del("alpha"));
      const waits = await del("beta");
      await insert("gamma", WORD);
      await cancel(waits);
      expect(await groups()).toEqual([[WORD, "2"]]);
      for (const d of deletions) await exec(await del(...d));
      expect(await whereIs(WORD)).toEqual([]);
      await sameAgain();
    },
    T,
  );

  it(
    "its derived table dropped between two deletions carried out",
    async () => {
      await insert("alpha", WORD);
      await insert("beta", WORD);
      await exec(await del("alpha"));
      await switchTo([BUDGET], { drop_tables: ["tally"] });
      await exec(await del("beta"));
      expect(await whereIs(WORD)).toEqual([]);
      await sameAgain();
    },
    T,
  );
});
