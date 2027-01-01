// A deletion carried out where the version table is not what the log gives (03-deletion «The version
// table when a deletion is executed»): the rows it touches are put right first, whatever it leaves is
// told before it is recorded as carried out, and what an earlier version left is told by the check.

import { logVerify } from "@fluxvita/saveslot-kernel";
import { clearedCells } from "@fluxvita/saveslot-kernel/testing";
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

/** A row written three times, the last with words to forget; the second and third words deleted. */
async function history(kind: Kind) {
  await draft([budget([AMOUNT, text("note")], kind)]);
  let seen: Any;
  for (const [words, set] of [
    ["one", { amount: "a", note: "n" }],
    ["two", { amount: "b" }],
    ["three", { note: "SECRET3" }],
  ] as [string, Any][]) {
    const r = await w(`said ${words}`, [
      {
        table: "budget",
        ...(seen === undefined ? {} : { ...seen.target, ver: seen.ver }),
        intent: seen === undefined ? "insert" : "update",
        ...(kind === "state" ? { valid_from: "2026-03-25" } : {}),
        set: { ...set, ...(kind === "event" ? { on: "2026-05-05" } : {}) },
      },
    ]);
    seen = r.ops[0];
  }
  const two = (await drop("said two")).id as string;
  const three = (await drop("said three")).id as string;
  const [x] = await rows<{ field_id: string; first: unknown; third: unknown }>(
    `SELECT field_id, min(src_event) AS first, max(src_event) AS third FROM ${V}
     WHERE field_id = (SELECT field_id FROM ${V} WHERE src_event = (SELECT max(src_event) FROM ${V}) AND field_id LIKE 'f%' LIMIT 1)
     GROUP BY 1`,
  );
  const note = (which: "first" | "third") =>
    `field_id = '${x?.field_id}' AND src_event = ${Number(x?.[which])} AND rec_to IS NOT NULL`;
  return {
    two,
    three,
    note,
    lost: `DELETE FROM ${V} WHERE field_id = '${x?.field_id}' AND rec_to IS NULL`,
  };
}

/** Damages the version table; the last statement changes one cell. */
const damage = (...statements: string[]) =>
  s.store.write(async (tx) => {
    for (const [i, q] of statements.entries()) {
      const r = await tx.query(`${q} RETURNING 1`);
      if (i === statements.length - 1) expect(r.rows).toHaveLength(1);
    }
  });

const ends = { "open again": "NULL", "ends past the confirmation": "100000" };

describe.each(["state", "event", "none"] as Kind[])("a table of kind %s", (kind) => {
  const cases = Object.entries(ends).flatMap(([how, to]) =>
    (["first", "third"] as const).flatMap((which) =>
      (which === "third" ? [false, true] : [false]).map((lost) => ({ how, to, which, lost })),
    ),
  );
  it.each(cases)(
    "the $which value's cell $how, the one after it lost: $lost",
    async (c) => {
      const h = await history(kind);
      await damage(
        ...(c.lost ? [h.lost] : []),
        `UPDATE ${V} SET rec_to = ${c.to} WHERE ${h.note(c.which)}`,
      );
      await end("executed", h.three);
      expect(await holding(["SECRET3"])).toEqual([]);
      await same();
      await end("executed", h.two);
      await same();
    },
    T,
  );
});

it(
  "a cell the log does not tell of: not carried out, and nothing of it is done",
  async () => {
    const h = await history("state");
    // At an operation that wrote nothing and on another day: no cell of the log's, and alone in its place.
    await damage(
      `UPDATE ${V} SET rec_from = rec_from + 1, rec_to = 100000, valid_from = '2026-03-26' WHERE ${h.note("third")}`,
    );
    const before = await rows(`SELECT * FROM ${V} ORDER BY field_id, valid_from, rec_from`);
    await expect(end("executed", h.three)).rejects.toThrow(/would leave 1 version cells/);
    expect(await rows(`SELECT * FROM ${V} ORDER BY field_id, valid_from, rec_from`)).toEqual(
      before,
    );
    expect(await rows("SELECT state FROM deletions WHERE id = $1", [h.three])).toEqual([
      { state: "pending" },
    ]);
    expect(await rows("SELECT 1 FROM log_events WHERE type = 'deletion.executed'")).toEqual([]);
  },
  T,
);

it(
  "what an earlier version left is listed by the check, by IDs only",
  async () => {
    const h = await history("event");
    const [cell] = await rows(`SELECT * FROM ${V} WHERE ${h.note("third")}`);
    const verify = () => logVerify(s.store, ctx());
    await end("executed", h.three);
    expect((await verify()).left_cells).toEqual({ left: [], total: 0 });
    const names = Object.keys(cell as Any);
    await s.store.write((tx) =>
      tx.query(
        `INSERT INTO ${V} (${names.map((n) => `"${n}"`).join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")})`,
        names.map((n) => (n === "rec_to" ? null : (cell as Any)[n])),
      ),
    );
    const found = (await verify()).left_cells;
    expect(found).toEqual({
      left: [
        {
          table: "t1",
          row: (cell as Any).row_id,
          field: (cell as Any).field_id,
          seq: Number((cell as Any).src_event),
          deletion: h.three,
        },
      ],
      total: 1,
    });
    expect(JSON.stringify(found)).not.toContain("SECRET3");
    expect(await s.store.read((tx) => clearedCells(tx, "t_t1_v1", ["another"]))).toEqual([]);
  },
  T,
);
