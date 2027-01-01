// Damaged version cells a deletion's own addresses do not tell of (03-deletion «The version table when
// a deletion is executed»): one whose value a restatement gave, and those of another deletion of the
// same row, pending or carried out. Fictional text.

import { logVerify, pending, resolve } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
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
  rows,
  s,
  same,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const V = "t_t1_v1__ver";

/** The writes of one row: the first inserts it. */
const writer = (kind: Kind) => {
  let seen: Any;
  return {
    put: async (words: string, from: string, set: Any): Promise<Any> => {
      const r = await w(`said ${words}`, [
        {
          table: "budget",
          ...(seen === undefined ? {} : { ...seen.target, ver: seen.ver }),
          intent: seen === undefined ? "insert" : "update",
          ...(kind === "state" ? { valid_from: from } : {}),
          set: { ...set, ...(kind === "event" ? { on: "2026-05-05" } : {}) },
        },
      ]);
      seen = r.ops[0];
      return r;
    },
    undo: async (op: number) => {
      await w("undo of it", [{ table: "budget", ...seen.target, revert: { undo: op } }]);
      for (const { id } of await rows("SELECT id FROM pending_items WHERE state = 'open'")) {
        const item: Any = await pending(s.store, ctx(), { id } as never);
        await resolve(s.store, ctx(), {
          id,
          item_ver: item.item_ver,
          decision: "confirm",
        } as never);
      }
    },
  };
};

/** The cells that hold `word`. */
const holds = (word: string) => `to_jsonb(${V}.*)::text LIKE '%${word}%'`;
const confirmedAt = async (id: string) =>
  Number((await rows("SELECT confirmed_seq AS c FROM deletions WHERE id = $1", [id]))[0]?.["c"]);
/** Has the one cell `which` end at `to`. */
const endAt = async (which: string, to: string) => {
  const r = await s.store.write((tx) =>
    tx.query(`UPDATE ${V} SET rec_to = ${to} WHERE ${which} RETURNING 1`),
  );
  expect(r.rows).toHaveLength(1);
};
/** Puts a cell there again, in effect from `from` on. */
const putBack = (cell: Any, from: number) => {
  const names = Object.keys(cell);
  const values = { ...cell, rec_from: from, rec_to: 100000 };
  return s.store.write((tx) =>
    tx.query(
      `INSERT INTO ${V} (${names.map((n) => `"${n}"`).join(", ")})
       VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")})`,
      names.map((n) => values[n]) as never,
    ),
  );
};
const left = async () => (await logVerify(s.store, ctx())).left_cells;

describe.each(["state", "event", "none"] as Kind[])(
  "a value only a restatement carried, in a table of kind %s",
  (kind) => {
    const cases = ["100000", "NULL"].flatMap((to) =>
      ["pending", "executed"].map((first) => ({ to, first })),
    );
    it.each(cases)(
      "its cell ending at $to, the deletion that gave it again $first",
      async ({ to, first }) => {
        await draft([budget([AMOUNT, text("note")], kind)]);
        const row = writer(kind);
        await row.put("one", "2026-03-10", { amount: "a", note: "SECRET1" });
        await row.put("two", "2026-03-10", { note: "two" });
        const three = await row.put("three", "2026-03-10", { note: "three" });
        await row.undo(three.seq);
        const two = (await drop("said two")).id as string;
        const one = (await drop("said one")).id as string;
        await endAt(`${holds("SECRET1")} AND rec_to = ${await confirmedAt(one)}`, to);
        if (first === "executed") await end("executed", two);
        await end("executed", one);
        expect(await holding(["SECRET1"])).toEqual([]);
        await same();
        if (first === "pending") await end("executed", two);
        await same();
      },
      T,
    );
  },
);

describe("two deletions of a row, a cell of the earlier one past its confirmation", () => {
  const layout = async () => {
    await draft([budget([AMOUNT, text("note")], "state")]);
    const row = writer("state");
    await row.put("one", "2026-03-01", { amount: "a" });
    await row.put("two", "2026-03-10", { note: "SECRET2" });
    await row.put("three", "2026-03-01", { amount: "SECRET3" });
    const two = (await drop("said two")).id as string;
    const three = (await drop("said three")).id as string;
    const [cell] = await rows(`SELECT * FROM ${V} WHERE ${holds("SECRET2")}`);
    return { two, three, cell: cell as Any };
  };
  const bothGone = async () => {
    expect(await holding(["SECRET2", "SECRET3"])).toEqual([]);
    expect(await left()).toEqual({ left: [], total: 0 });
    await same();
  };

  it.each([
    ["two", "three"],
    ["three", "two"],
  ] as const)(
    "carried out %s, then %s",
    async (a, b) => {
      const d = await layout();
      await endAt(holds("SECRET2"), "100000");
      await end("executed", d[a]);
      await end("executed", d[b]);
      await bothGone();
    },
    T,
  );

  it(
    "left where the earlier one was carried out: the other is carried out, and takes it",
    async () => {
      const d = await layout();
      await end("executed", d.two);
      await putBack(d.cell, await confirmedAt(d.two));
      expect(await left()).toMatchObject({ total: 1 });
      await end("executed", d.three);
      await bothGone();
    },
    T,
  );

  it(
    "moved past its own confirmation by the other's erasure: still carried out",
    async () => {
      const d = await layout();
      await end("executed", d.three);
      await putBack(d.cell, await confirmedAt(d.three));
      await end("executed", d.two);
      await bothGone();
    },
    T,
  );
});
