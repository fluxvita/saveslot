// Carrying out a privacy deletion: its tombstone, the kernel's part (09-event-format §5.9
// «deletion.executed (tombstone)», §3.2 «Deleting a block»; 03-deletion «After deletion», «deletion register»). Fixed cases:
// the blocks the deletion listed cleared and the tombstone recorded on them; its sources removed,
// the deletion and its registry entry executed, the current state unchanged; the request keys,
// item entries and a group's key mapping derived from the blocks cleared with them; a block an
// earlier tombstone cleared not listed again. Each case ends with the log replayed into an empty
// storage. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  query,
  type ReadTx,
  readTail,
  reconcileLog,
  schemaDraft,
  sources,
  touchedByDeletion,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"5".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const LUNCH = {
  name: "lunches",
  kind: "base",
  description: "one row per lunch",
  time: { type: "none" },
  fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
};
const MEALS = {
  name: "meals",
  kind: "base",
  description: "one row per meal",
  time: { type: "event", field: "date" },
  fields: [
    { name: "date", type: "date", required: true, description: "the day" },
    { name: "kcal", type: "integer", required: true, description: "energy" },
  ],
};
const DAILY = {
  name: "daily",
  kind: "derived",
  description: "energy per day",
  rule: {
    sql: "SELECT date, sum(kcal) AS total FROM meals GROUP BY date",
    time_dependency: "bucketed",
  },
  fields: [
    { name: "date", description: "the day" },
    { name: "total", description: "energy that day" },
  ],
};

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () => `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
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
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const w = (ops: unknown[], evidence: string): Promise<Any> =>
  write(s.store, ctx(), { sv: 1, evidence: [{ kind: "user_message", text: evidence }], ops });
const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx: ReadTx) => tx.query(q, params as never))).rows as Record<
    string,
    unknown
  >[];
const sourceId = async (text: string) =>
  (
    await rows(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    )
  )[0]?.["source_id"] as string;
const replaysTheSame = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};
/** Previews and confirms the deletion of the sources said as `texts`; its receipt. */
const deleteSaid = async (...texts: string[]): Promise<Any> => {
  const sources = await Promise.all(texts.map(sourceId));
  const { binding } = await previewDeletion(s.store, { sources });
  return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${texts.join("_")}` });
};
const execute = async (id: string) =>
  (await executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: now() })) as {
    seq: number;
  };
/** The positions a deletion's confirmation listed. */
const positionsOf = async (seq: number) =>
  JSON.parse(
    ((await rows("SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'", [seq]))[0]?.[
      "body"
    ] as string) ?? "[]",
  ) as { seq: number; path: string }[];
const blockState = async (p: { seq: number; path: string }) =>
  (
    await rows(
      "SELECT body IS NULL AS empty, checksum IS NULL AS no_sum, removed_by FROM log_content WHERE seq = $1 AND path = $2",
      [p.seq, p.path],
    )
  )[0];

beforeAll(async () => {
  s = await openReusable("saveslot-delete-executed-");
  scratch = await openReusable("saveslot-delete-executed-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-executed-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [LUNCH, MEALS, DAILY] },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the rows a deletion touches, and where their stretch starts (version-table-after-erasure.md §1, §2)", () => {
  it(
    "a row whose contribution blocks it lists, from the earliest such write; not a row it reaches only by an operation's head",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45",
      );
      const row = r1.ops[0].target.row as string;
      const r2 = await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
        "no, lunch was 35",
      );
      const other = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "9" } }],
        "a snack of 9",
      );
      expect(other.ops[0].target.row).not.toBe(row);
      const receipt = await deleteSaid("no, lunch was 35");
      const { c, rows: touched } = await s.store.read((tx) => touchedByDeletion(tx, receipt.seq));
      expect(c).toBe(receipt.seq);
      expect(touched.map((x) => ({ row: x.row, o: x.o }))).toEqual([{ row, o: r2.seq }]);
    },
    T,
  );
});

describe("a deletion carried out", () => {
  it(
    "its blocks cleared with the tombstone recorded, its sources removed, it and its registry entry executed; the current state unchanged",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45",
      );
      const row = r1.ops[0].target.row as string;
      await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
        "no, lunch was 35",
      );
      const words = await sourceId("no, lunch was 35");
      const receipt = await deleteSaid("no, lunch was 35");
      const before = (await query(s.store, ctx(), { table: "lunches" })).rows;
      const positions = await positionsOf(receipt.seq);
      expect(positions.length).toBeGreaterThan(0);
      const { seq } = await execute(receipt.deletion.id);
      for (const p of positions) {
        expect([p, await blockState(p)]).toEqual([
          p,
          { empty: true, no_sum: true, removed_by: seq },
        ]);
      }
      // The tombstone lists them, by position only.
      const t = await rows("SELECT path, body FROM log_content WHERE seq = $1 ORDER BY path", [
        seq,
      ]);
      expect(t.map((x) => x["path"])).toEqual(["positions", "target"]);
      expect(JSON.parse(t[1]?.["body"] as string)).toEqual({
        deletion: receipt.deletion.id,
        reason: "expiry",
      });
      expect(JSON.parse(t[0]?.["body"] as string)).toEqual(positions);
      expect(
        await rows("SELECT deletion_state FROM sources WHERE source_id = $1", [words]),
      ).toEqual([{ deletion_state: "removed" }]);
      expect(
        await rows("SELECT state FROM deletions WHERE id = $1", [receipt.deletion.id]),
      ).toEqual([{ state: "executed" }]);
      expect(await rows("SELECT count(*)::int AS n FROM pending_blocks")).toEqual([{ n: 0 }]);
      const entry = (await anchor.read(TENANT as never)).deletions.find(
        (x) => x.deletion === receipt.deletion.id,
      );
      expect(entry?.state).toBe("executed");
      // 09 §5.9: "当前业务状态不变": the values. The mark `corrected` is read from the version
      // table, and the correction's cell lies in the stretch erased (03-deletion «The version table when a deletion is executed»):
      // a replay from an empty storage never has it, so the mark goes on both sides; and no deletion is pending any longer.
      const after = (await query(s.store, ctx(), { table: "lunches" })).rows;
      expect(before).toEqual([
        expect.objectContaining({
          marks: { corrected: true, pending_deletion: { item: receipt.deletion.id } },
        }),
      ]);
      expect(after).toEqual(before.map(({ marks: _, ...rest }: Any) => rest));
      await replaysTheSame();
    },
    T,
  );

  it(
    "the request key of the operation whose words are deleted goes with its block",
    async () => {
      const r = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
        "a lunch of 12",
      );
      const op = r.seq as number;
      expect(await rows("SELECT op FROM request_keys WHERE op = $1", [op])).toHaveLength(1);
      const receipt = await deleteSaid("a lunch of 12");
      const positions = await positionsOf(receipt.seq);
      expect(positions).toContainEqual({ seq: op, path: "request_key" });
      await execute(receipt.deletion.id);
      expect(await rows("SELECT op FROM request_keys WHERE op = $1", [op])).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "two deletions listing the same block: the second tombstone does not list what the first cleared",
    async () => {
      // One write on two pieces of evidence, each the value's source: deleting either takes the
      // item away, so both deletions list its block.
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [
          { kind: "user_message", text: "lunch was 45" },
          { kind: "user_message", text: "the receipt says 45" },
        ],
        ops: [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
      });
      const a = await deleteSaid("lunch was 45");
      const b = await deleteSaid("the receipt says 45");
      const listedA = await positionsOf(a.seq);
      const listedB = await positionsOf(b.seq);
      const shared = listedB.filter((p) =>
        listedA.some((q) => q.seq === p.seq && q.path === p.path),
      );
      expect(shared).not.toEqual([]);
      const first = await execute(a.deletion.id);
      const second = await execute(b.deletion.id);
      const t = JSON.parse(
        ((
          await rows("SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'", [
            second.seq,
          ])
        )[0]?.["body"] as string) ?? "[]",
      ) as { seq: number; path: string }[];
      for (const p of shared) {
        expect(t).not.toContainEqual(p);
        expect((await blockState(p))?.["removed_by"]).toBe(first.seq);
      }
      for (const p of listedB) expect((await blockState(p))?.["empty"]).toBe(true);
      await replaysTheSame();
    },
    T,
  );

  it(
    "its source read as removed (04-contract «sources»): the tombstone's time and reason, nothing of its content or what it produced",
    async () => {
      const text = "a lunch of 27 at the corner";
      await w([{ intent: "insert", table: "lunches", set: { amount: "27" } }], text);
      const id = await sourceId(text);
      const receipt = await deleteSaid(text);
      const { seq } = await execute(receipt.deletion.id);
      const at = (await rows("SELECT at FROM log_events WHERE seq = $1", [seq]))[0]?.["at"];
      const removed = { state: "removed", at, reason: "expiry" };
      const got = (await sources(s.store, ctx(), { mode: "get", id } as never)) as Any;
      expect(got).toMatchObject({ id, deletion: removed });
      for (const k of ["text", "file", "produced", "stated_at"]) expect(got).not.toHaveProperty(k);
      const listed = (await sources(s.store, ctx(), {} as never)) as Any;
      const mine = listed.sources.find((x: Any) => x.id === id);
      expect(mine).toMatchObject({ deletion: removed });
      expect(mine).not.toHaveProperty("excerpt");
      expect(JSON.stringify([got, listed])).not.toContain("corner");
      const found = (await sources(s.store, ctx(), {
        mode: "search",
        q: "corner",
      } as never)) as Any;
      expect(found.sources).toEqual([]);
    },
    T,
  );

  it(
    "not pending (executed already, or never confirmed): refused, nothing appended",
    async () => {
      await w([{ intent: "insert", table: "lunches", set: { amount: "12" } }], "a lunch of 12");
      const receipt = await deleteSaid("a lunch of 12");
      await execute(receipt.deletion.id);
      const at = await s.store.read(async (tx) => (await readTail(tx))?.seq);
      for (const id of [receipt.deletion.id, `pi_${"9".repeat(16)}`]) {
        let e: Any;
        try {
          await execute(id);
        } catch (x) {
          e = x;
        }
        expect([e?.code, e?.detail?.reason]).toEqual(["internal", "inconsistent"]);
      }
      expect(await s.store.read(async (tx) => (await readTail(tx))?.seq)).toBe(at);
    },
    T,
  );
});

// The derived side of a tombstone (09 §5.7, §5.9): the apply part (the mapping its holding key gave
// cleared), and the replay of a `write.derived` after its `key` or its read base content was
// removed (a group with no key left recomputes to no rows); each case ends replayed from empty.
describe("a deletion carried out and the impact query's marks (02-integrity «Querying the reads a correction affects»)", () => {
  it(
    "the marks on a row it touches lose their stretches and stay; a removed write's mark elsewhere stays",
    async () => {
      const kept = (
        await w([{ intent: "insert", table: "lunches", set: { amount: "20" } }], "a lunch of 20")
      ).ops[0].target.row as string;
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45",
      );
      const row = r1.ops[0].target.row as string;
      const c = await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
        "no, lunch was 35",
      );
      const table = (await rows("SELECT table_id FROM row_origins WHERE row_id = $1", [row]))[0]?.[
        "table_id"
      ] as string;
      // Marks as earlier reads would have them: on the touched row, two stretches from one write
      // and a third from another; on a row it leaves alone, one set by the deleted correction.
      await s.store.write(async (tx) => {
        for (const [target, since, from, to] of [
          [row, c.seq, "2026-10-01", "2026-10-05"],
          [row, c.seq, "2026-10-07", null],
          [row, r1.seq, "2026-10-01", null],
          [kept, c.seq, "2026-10-01", null],
        ] as const)
          await tx.query(
            `INSERT INTO affected_marks (read_id, table_id, target, reason, since_op, valid_from, valid_to)
             VALUES ('rd_x', $1, $2, 'correct', $3, $4, $5)`,
            [table, target, since, from, to],
          );
      });
      const receipt = await deleteSaid("no, lunch was 35");
      await execute(receipt.deletion.id);
      // On the touched row, one mark per write, standing for the whole row (the two stretches of
      // one write are one mark now); the other row's mark as it was.
      expect(
        await rows(
          `SELECT target, since_op::int AS since, valid_from, valid_to FROM affected_marks
           ORDER BY target = $1, since_op`,
          [kept],
        ),
      ).toEqual([
        { target: row, since: r1.seq, valid_from: null, valid_to: null },
        { target: row, since: c.seq, valid_from: null, valid_to: null },
        { target: kept, since: c.seq, valid_from: "2026-10-01", valid_to: null },
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "the marks on a row it removes whole go with it",
    async () => {
      const r = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
        "a lunch of 12",
      );
      const row = r.ops[0].target.row as string;
      const table = (await rows("SELECT table_id FROM row_origins WHERE row_id = $1", [row]))[0]?.[
        "table_id"
      ] as string;
      await s.store.write((tx) =>
        tx.query(
          `INSERT INTO affected_marks (read_id, table_id, target, reason, since_op)
           VALUES ('rd_x', $1, $2, 'revoke', $3)`,
          [table, row, r.seq],
        ),
      );
      const receipt = await deleteSaid("a lunch of 12");
      // Pending: the row is not there, which differs from what was read; the mark stays.
      expect(await rows("SELECT target FROM affected_marks")).toEqual([{ target: row }]);
      await execute(receipt.deletion.id);
      expect(await rows("SELECT target FROM affected_marks")).toEqual([]);
      await replaysTheSame();
    },
    T,
  );
});

describe("a deletion carried out on a table a derived table reads", () => {
  it(
    "a group the deletion emptied: its key mapping cleared once its holding key is (#458's due-time side)",
    async () => {
      await w(
        [{ intent: "insert", table: "meals", set: { date: "2026-11-01", kcal: 500 } }],
        "breakfast 500 on the first",
      );
      await w(
        [{ intent: "insert", table: "meals", set: { date: "2026-11-02", kcal: 300 } }],
        "snack 300 on the second",
      );
      const second = (
        await rows("SELECT partition_id FROM partitions WHERE group_key = $1", [
          JSON.stringify(["2026-11-02"]),
        ])
      )[0]?.["partition_id"] as string;
      expect(second).toBeDefined();
      const receipt = await deleteSaid("snack 300");
      // Pending: the mapping stays (a write with rows again registers it anew).
      expect(
        await rows("SELECT group_key FROM partitions WHERE partition_id = $1", [second]),
      ).toEqual([{ group_key: JSON.stringify(["2026-11-02"]) }]);
      await execute(receipt.deletion.id);
      expect(
        await rows("SELECT group_key FROM partitions WHERE partition_id = $1", [second]),
      ).toEqual([{ group_key: null }]);
      // Nothing derived from the deleted content is left in the derived table or its mappings.
      const daily = ((await query(s.store, ctx(), { table: "daily" } as never)) as Any).rows.map(
        (r: Any) => r.values.date,
      );
      expect(daily).toEqual(["2026-11-01"]);
      expect(
        await rows("SELECT count(*)::int AS n FROM partitions WHERE group_key LIKE '%2026-11-02%'"),
      ).toEqual([{ n: 0 }]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a group emptied, then given rows again in the grace period: the mapping its new key holds stays",
    async () => {
      await w(
        [{ intent: "insert", table: "meals", set: { date: "2026-11-02", kcal: 300 } }],
        "snack 300 on the second",
      );
      const receipt = await deleteSaid("snack 300");
      await w(
        [{ intent: "insert", table: "meals", set: { date: "2026-11-02", kcal: 250 } }],
        "fruit 250 on the second",
      );
      await execute(receipt.deletion.id);
      expect(await rows("SELECT group_key FROM partitions WHERE group_key IS NOT NULL")).toEqual([
        { group_key: JSON.stringify(["2026-11-02"]) },
      ]);
      await replaysTheSame();
    },
    T,
  );
});
