// A pending deletion is cancelled where a row it touches is not what the log gives: some of what the
// tables hold of it is lost or changed by something other than an operation (03-deletion
// «Cancelling a deletion and the grace period»). The row is settled anew from the log, and reads
// after the cancellation as the log replayed from empty gives it.

import {
  appendCancellation,
  type CancellationPlan,
  deletionRow,
  importIntoStaging,
  planCancellation,
  query,
  reconcileLog,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import {
  AMOUNT,
  type Any,
  budget,
  ctx,
  draft,
  drop,
  end,
  holding,
  type Kind,
  now,
  type Op,
  ra,
  rows,
  s,
  same,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const NOTE = text("note");
/** What the tables hold of every row now, which operation opened a cell left out. */
const HELD = {
  business: "SELECT to_jsonb(x) AS r FROM t_t1_v1 x",
  cells: "SELECT to_jsonb(x) - 'rec_from' - 'intent' AS r FROM t_t1_v1__ver x WHERE rec_to IS NULL",
  sources: "SELECT to_jsonb(x) AS r FROM base_sources x",
  origins: "SELECT to_jsonb(x) AS r FROM row_origins x",
  keys: "SELECT to_jsonb(x) AS r FROM entity_keys x",
};
const held = async (store = s.store) => {
  const out: Record<string, string[]> = {};
  for (const [name, sql] of Object.entries(HELD))
    out[name] = (await store.read((tx) => tx.query<Any>(sql))).rows
      .map((x) => JSON.stringify(x.r))
      .sort();
  return out;
};
const replayed = async () => {
  const lines: string[] = [];
  await s.store.read((tx) =>
    writeExport(tx, { exportedAt: now() as never }, async (l) => {
      lines.push(l.replace(/\n$/, ""));
    }),
  );
  await ra.reset();
  await importIntoStaging({ staging: ra.store, body: bodyOf(lines) });
  return held(ra.store);
};

const V = "t_t1_v1__ver";
const DAMAGES: Record<string, readonly string[]> = {
  "all its open cells lost": [`DELETE FROM ${V} WHERE rec_to IS NULL`],
  "the open cells of the note lost": [
    `DELETE FROM ${V} v WHERE rec_to IS NULL AND field_id = (SELECT max(field_id) FROM ${V})`,
  ],
  "its cells naming no giver": [
    `UPDATE ${V} SET src_event = NULL, src_field = NULL, src_k = NULL WHERE rec_to IS NULL`,
  ],
  "a cell of its closed": [
    `UPDATE ${V} SET rec_to = rec_from + 1 WHERE rec_to IS NULL AND field_id = (SELECT max(field_id) FROM ${V})`,
  ],
  "its cells opened later, by another write": [
    `UPDATE ${V} SET rec_from = (SELECT max(seq) + 1 FROM log_events), src_event = 1
     WHERE rec_to IS NULL`,
  ],
  "its row lost": ["DELETE FROM t_t1_v1"],
  "its sources lost": ["DELETE FROM base_sources"],
  "everything the tables hold of it lost": [
    `DELETE FROM ${V}`,
    "DELETE FROM t_t1_v1",
    "DELETE FROM base_sources",
    "DELETE FROM row_origins",
  ],
};

const lose = async (sqls: readonly string[]) => {
  for (const sql of sqls) {
    const done = await s.store.write((tx) => tx.query(`${sql} RETURNING 1`));
    expect(done.rows).not.toEqual([]);
  }
};
const op = (kind: Kind, target: Op, set: Op): Op => ({
  table: "budget",
  ...target,
  ...(kind === "state" ? { valid_from: "2026-03-25" } : {}),
  set: { ...set, ...(kind === "event" ? { on: "2026-05-05" } : {}) },
});
/** Two rows three things were said of, the second waiting to be deleted. */
const pendingOn = async (kind: Kind, more: readonly Op[] = [], third: readonly Op[] = []) => {
  await draft([budget([AMOUNT, NOTE, ...third], kind), ...more]);
  const sets = async (words: string, seen: readonly Any[], set: (n: number) => Op) =>
    (
      await w(
        words,
        seen.map((x, i) => ({
          ...op(kind, x === null ? {} : { ...x.target, ver: x.ver }, set(i)),
          intent: x === null ? "insert" : "update",
        })),
      )
    ).ops;
  const one = await sets("said one", [null, null], (i) => ({
    amount: `a${i}`,
    note: `n${i}`,
    ...(third.length > 0 ? { more: `x${i}` } : {}),
  }));
  const two = await sets("said two", one, (i) => ({ amount: `b${i}` }));
  const three = await sets("said three", two, (i) => ({ note: `m${i}` }));
  return { id: (await drop("said two")).id, target: three[0].target };
};
const states = async () =>
  (await rows("SELECT state FROM deletions ORDER BY confirmed_seq")).map((x) => x.state);
const plan = (id: string) =>
  s.store.read(async (tx) => planCancellation(tx, (await deletionRow(tx, id)) as never));
const append = (of: CancellationPlan) =>
  s.store.write((tx) =>
    appendCancellation(tx, of, {
      actor: "system" as never,
      now: now() as never,
      origin: "restore_cancel",
    }),
  );

describe.each(["state", "event", "none"] as const)("on a table of kind %s", (kind) => {
  it(
    "whole: is cancelled",
    async () => {
      await end("cancelled", (await pendingOn(kind)).id);
      expect(await held()).toEqual(await replayed());
      await same();
    },
    T,
  );
  it.each(Object.keys(DAMAGES))(
    "%s: is cancelled, and the rows are what the log gives",
    async (damage) => {
      const { id } = await pendingOn(kind);
      await lose(DAMAGES[damage] as readonly string[]);
      await end("cancelled", id);
      expect(await states()).toEqual(["cancelled"]);
      expect(await held()).toEqual(await replayed());
      // Its history is not put back: a comparison with a replay still tells that.
      await ra.reset();
      const { mismatches } = await reconcileLog({ live: s.store, scratch: ra.store });
      // Where only the business row was lost nothing stops: the row is written anew, and counted
      // once more than it was taken off.
      const own =
        damage === "its row lost"
          ? ["counts"]
          : damage === "its sources lost"
            ? []
            : ["t_t1_v1__ver"];
      expect([...new Set(mismatches.map((m) => m.table))]).toEqual(own);
    },
    T,
  );
  it(
    "goes on as any other: deleted from, that cancelled and carried out, and written to",
    async () => {
      const { id, target } = await pendingOn(kind);
      await lose(DAMAGES["everything the tables hold of it lost"] as readonly string[]);
      await end("cancelled", id);
      await end("cancelled", (await drop("said three")).id);
      await end("executed", (await drop("said three")).id);
      expect(await holding(["m0", "m1"])).toEqual([]);
      const seen: Any = await query(s.store, ctx(), { table: "budget" } as never);
      const { ver } = seen.rows.find(
        (x: Any) => (x.row ?? x.entity) === (target.row ?? target.entity),
      );
      await w("said four", [{ ...op(kind, { ...target, ver }, { note: "n4" }), intent: "update" }]);
      expect(await states()).toEqual(["cancelled", "cancelled", "executed"]);
      expect(await held()).toEqual(await replayed());
    },
    T,
  );
  it(
    "is cancelled again by a restore as well",
    async () => {
      const { id } = await pendingOn(kind);
      await lose(DAMAGES["all its open cells lost"] as readonly string[]);
      const told: number[] = [];
      const off = (s.store as Any).listen((heads: Any) =>
        told.push(...heads.map((x: Any) => x.seq)),
      );
      const { settledAgain, seq } = await append(await plan(id));
      off();
      expect(settledAgain).toBe(2);
      // Who waits on the log is told of it once, not of the try taken back as well.
      expect(told.filter((x) => x === seq)).toEqual([seq]);
      expect(await held()).toEqual(await replayed());
    },
    T,
  );
  // As a defect of this kernel would have it: a replay of the log would stop at such an event.
  it.each(["whole", "damaged"])(
    "a cancellation that does not list what it changes stops, the rows %s, and changes nothing",
    async (is) => {
      const { id } = await pendingOn(kind);
      const of = await plan(id);
      const [first, ...rest] = of.rows as readonly Any[];
      const silent = { ...first.result.result, stretches: [] };
      const wrong = {
        ...of,
        rows: [{ ...first, result: { ...first.result, result: silent } }, ...rest],
      };
      if (is === "damaged") await lose(DAMAGES["all its open cells lost"] as readonly string[]);
      const all = async () => [
        await held(),
        await rows("SELECT count(*)::int AS n FROM log_events"),
      ];
      const before = await all();
      await expect(append(wrong as never)).rejects.toThrow("but is not listed");
      expect(await all()).toEqual(before);
      expect(await states()).toEqual(["pending"]);
    },
    T,
  );
});

it(
  "a value changed where cells are lost: the row is what the log gives",
  async () => {
    const { id } = await pendingOn("state", [], [text("more")]);
    await lose([
      `UPDATE ${V} SET f_f3 = 'wrong' WHERE rec_to IS NULL AND field_id = 'f3'`,
      `DELETE FROM ${V} WHERE rec_to IS NULL AND field_id = 'f2'`,
    ]);
    await end("cancelled", id);
    expect(JSON.stringify(await held())).not.toContain("wrong");
    expect(await held()).toEqual(await replayed());
  },
  T,
);

it(
  "a derived table is worked out from the rows put right",
  async () => {
    const { id } = await pendingOn("none", [
      {
        name: "by_amount",
        kind: "derived",
        description: "how many of each amount",
        rule: {
          sql: "SELECT amount, count(*) AS n FROM budget GROUP BY amount",
          time_dependency: "none",
        },
        fields: [
          { name: "amount", description: "the amount" },
          { name: "n", description: "how many" },
        ],
      },
    ]);
    await lose(DAMAGES["everything the tables hold of it lost"] as readonly string[]);
    await end("cancelled", id);
    const read: Any = await query(s.store, ctx(), { table: "by_amount" } as never);
    expect(read.rows.map((x: Any) => x.values.amount).sort()).toEqual(["b0", "b1"]);
    expect(await held()).toEqual(await replayed());
  },
  T,
);

it(
  "where the rows cannot be put right, the refusal says when the deletion is carried out",
  async () => {
    const { id } = await pendingOn("state");
    // The place of a cell to put back is taken.
    await lose([
      `DELETE FROM ${V} WHERE rec_to IS NULL AND field_id = 'f2'`,
      `INSERT INTO ${V} (row_id, field_id, valid_from, rec_from, rec_to, intent)
       SELECT DISTINCT v.row_id, 'f2', v.valid_from, d.confirmed_seq, d.confirmed_seq + 9, 'deletion'
       FROM ${V} v, deletions d WHERE v.rec_to IS NULL`,
    ]);
    const [d] = await rows("SELECT due_at FROM deletions");
    await expect(end("cancelled", id)).rejects.toMatchObject({
      message: expect.stringContaining(d.due_at),
      detail: { reason: "not_implemented", kind: "row_changes_unlisted" },
    });
    expect(await states()).toEqual(["pending"]);
  },
  T,
);
