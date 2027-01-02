// Which rows the comparison with the log reads right (the kernel's `compareRowsIn`; 03-deletion «The
// version table when a deletion is executed»): a row holding a constant a switch filled in, one whose
// first creation is deleted, one of a dropped table, one with an external or an entity key, and the
// rows of a slot whose deletion was cancelled. Sound, each is the same; damaged, it is told by the
// table it is damaged in. Fictional values.

import {
  cancelSlotDeletion,
  confirmSlotDeletion,
  previewSlotDeletion,
  query,
  type Tx,
} from "@fluxvita/saveslot-kernel";
import { compareRowsIn } from "@fluxvita/saveslot-kernel/testing";
import { describe, expect, it } from "vitest";
import {
  AMOUNT,
  type Any,
  anchor,
  budget,
  ctx,
  draft,
  drop,
  end,
  FILLED,
  HOW,
  type Kind,
  rows,
  s,
  same,
  T,
  TIME,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();
const KINDS = Object.keys(TIME) as Kind[];
const at = (kind: Kind, day: string) => (kind === "state" ? { valid_from: day } : {});
const on = (kind: Kind, day = "2026-05-05") => (kind === "event" ? { on: day } : {});

class Undone extends Error {}

/** The tables told after each statement, one at a time, over every row written to; "same" where none is. */
async function told(damages: Readonly<Record<string, string>>) {
  const written = await rows(
    `SELECT DISTINCT target_row AS id, target_table AS "table", slot FROM log_events
     WHERE type = 'write.base'`,
  );
  const out: Record<string, unknown> = {};
  const held = async (tx: Tx) => {
    const found = await compareRowsIn(tx, written[0].slot, written);
    return found.flatMap((x) =>
      x.verdict === "differs" ? x.where.map((y) => y.table) : x.verdict === "same" ? [] : ["?"],
    );
  };
  await s.store
    .write(async (tx: Tx) => {
      out["sound"] = await held(tx);
      for (const [name, sql] of Object.entries(damages)) {
        await tx.query("SAVEPOINT damage");
        const changed = await tx.query(`${sql} RETURNING 1`);
        expect({ name, damaged: changed.rows.length > 0 }).toEqual({ name, damaged: true });
        out[name] = [...new Set(await held(tx))].sort();
        await tx.query("ROLLBACK TO SAVEPOINT damage");
      }
      throw new Undone();
    })
    .catch((e: unknown) => {
      if (!(e instanceof Undone)) throw e;
    });
  return out;
}
/** The physical tables, the earliest first. */
const physical = async () =>
  (
    await rows(
      "SELECT tablename AS t FROM pg_tables WHERE tablename ~ '^t_t[0-9]+_v[0-9]+$' ORDER BY 1",
    )
  ).map((x: Any) => x.t as string);
/** The column of `budget`'s field `name`. */
const column = async (name: string) => {
  const all = await rows("SELECT body FROM log_content WHERE path = 'compiled' ORDER BY seq DESC");
  for (const x of all)
    for (const t of JSON.parse(x.body).tables.filter((t: Any) => t.name === "budget"))
      for (const f of t.fields) if (f.name === name) return `f_${f.id}`;
  throw new Error(`no field ${name}`);
};
const seen = async (target: Any) =>
  ((await query(s.store, ctx(), { table: "budget", ...target } as never)) as Any).rows[0].ver;

describe.each(KINDS)("a row of a table of kind %s", (kind) => {
  it.each(HOW)(
    "holding a constant a switch filled in, a deletion on it %s",
    async (how) => {
      await draft([budget([AMOUNT, text("owner")], kind)]);
      const one = await w("said one.", [
        {
          table: "budget",
          intent: "insert",
          ...at(kind, "2026-01-05"),
          set: { amount: "a", ...on(kind) },
        },
      ]);
      await draft([budget([AMOUNT, FILLED], kind)]);
      const target = one.ops[0].target;
      await w("said two.", [
        {
          table: "budget",
          ...target,
          ver: await seen(target),
          intent: "update",
          ...at(kind, "2026-03-10"),
          set: { amount: "b" },
        },
      ]);
      const { id } = await drop("said two");
      const table = (await physical()).at(-1);
      const owner = await column("owner");
      const damages = {
        "the constant gone": `DELETE FROM "${table}__ver" WHERE "${owner}" = 'unset'`,
        "the constant another": `UPDATE "${table}__ver" SET "${owner}" = 'x' WHERE "${owner}" = 'unset'`,
        "the constant later": `UPDATE "${table}__ver" SET rec_from = rec_from + 1 WHERE "${owner}" = 'unset'`,
      };
      const all = {
        sound: [],
        "the constant gone": [`${table}__ver`],
        "the constant another": [`${table}__ver`],
        "the constant later": expect.arrayContaining([`${table}__ver`]),
      };
      expect(await told(damages)).toEqual(all);
      await end(how, id);
      expect(await told(damages)).toEqual(all);
      await same();
    },
    T,
  );

  it.each(HOW)(
    "whose first creation is deleted, %s",
    async (how) => {
      await draft([budget([AMOUNT, text("owner")], kind)]);
      const one = await w("said one.", [
        {
          table: "budget",
          intent: "insert",
          ...at(kind, "2026-01-05"),
          set: { amount: "a", ...on(kind) },
        },
      ]);
      const target = one.ops[0].target;
      await w("said two.", [
        {
          table: "budget",
          ...target,
          ver: await seen(target),
          intent: "update",
          ...at(kind, "2026-03-10"),
          set: { amount: "b", ...on(kind, "2026-05-06") },
        },
      ]);
      const { id } = await drop("said one");
      const [table] = await physical();
      const damages = {
        "every cell gone": `DELETE FROM "${table}__ver"`,
        "every cell later": `UPDATE "${table}__ver" SET rec_from = rec_from + 1`,
      };
      const all = {
        sound: [],
        "every cell gone": expect.arrayContaining([`${table}__ver`]),
        "every cell later": expect.arrayContaining([`${table}__ver`]),
      };
      expect(await told(damages)).toEqual(all);
      await end(how, id);
      expect(await told(damages)).toEqual(all);
      await same();
    },
    T,
  );

  it(
    "of a table dropped since",
    async () => {
      await draft([budget([AMOUNT], kind), { ...budget([AMOUNT]), name: "kept" }]);
      await w("said one.", [
        {
          table: "budget",
          intent: "insert",
          ...at(kind, "2026-01-05"),
          set: { amount: "a", ...on(kind) },
        },
      ]);
      const [x] = await rows("SELECT target_table AS t FROM log_events WHERE type = 'write.base'");
      await draft([{ ...budget([AMOUNT]), name: "kept" }], ["budget"]);
      const amount = await column("amount");
      const table = (await physical()).find((t) => t.startsWith(`t_${x.t}_`));
      const damages = {
        "a value another": `UPDATE "${table}__ver" SET "${amount}" = 'x' WHERE "${amount}" = 'a'`,
      };
      const all = { sound: [], "a value another": [`${table}__ver`] };
      expect(await told(damages)).toEqual(all);
      await end("executed", (await drop("said one")).id);
      expect(await told({})).toEqual({ sound: [] });
      await same();
    },
    T,
  );
});

it(
  "its table retired between two deletions, the first carried out while the second waits",
  async () => {
    await draft([budget([AMOUNT], "none")]);
    const one = await w("said one.", [{ table: "budget", intent: "insert", set: { amount: "a" } }]);
    const target = one.ops[0].target;
    // The row stays without the first write.
    await w("said two.", [
      {
        table: "budget",
        ...target,
        ver: await seen(target),
        intent: "update",
        set: { amount: "b" },
      },
    ]);
    const first = await drop("said one");
    await draft([budget([AMOUNT, text("note")], "none")]);
    const second = await drop("said two");
    expect(await told({})).toEqual({ sound: [] });
    // Settles the row in the retired table again, the second deletion counted in its `last_ver`.
    await end("executed", first.id);
    const [retired, used] = await physical();
    expect(used).toBeDefined();
    expect(
      await told({
        "the retired table's value another": `UPDATE "${retired}" SET "${await column("amount")}" = 'x'`,
      }),
    ).toEqual({ sound: [], "the retired table's value another": [retired] });
    await end("executed", second.id);
    expect(await told({})).toEqual({ sound: [] });
    await same();
  },
  T,
);

it(
  "its version mark in the table in use another",
  async () => {
    await draft([budget([AMOUNT], "none")]);
    await w("said one.", [{ table: "budget", intent: "insert", set: { amount: "a" } }]);
    const [table] = await physical();
    expect(
      await told({ "the version mark": `UPDATE "${table}" SET last_ver = last_ver + 1` }),
    ).toEqual({ sound: [], "the version mark": [table] });
  },
  T,
);

it(
  "with an external key",
  async () => {
    await draft([
      {
        ...budget([AMOUNT, text("origin"), text("external_id")], "none"),
        external_key: ["origin", "external_id"],
      },
    ]);
    const key = { origin: "app", external_id: "m-2" };
    for (const amount of ["a", "b"])
      await w(`said ${amount}.`, [
        { table: "budget", intent: "update", external_key: key, set: { amount } },
      ]);
    expect(
      await told({
        "the key gone": "DELETE FROM external_keys",
        "the key of another row": "UPDATE external_keys SET holder_row = 'r_none'",
      }),
    ).toEqual({
      sound: [],
      "the key gone": ["external_keys"],
      "the key of another row": ["external_keys"],
    });
    await same();
  },
  T,
);

it(
  "with an entity key",
  async () => {
    await draft([{ ...budget([AMOUNT, text("owner")]), entity_key: ["amount"] }]);
    await w("said one.", [
      {
        table: "budget",
        intent: "update",
        entity_key: { amount: "a" },
        valid_from: "2026-01-05",
        set: { owner: "x" },
      },
    ]);
    expect(
      await told({
        "the key gone": "DELETE FROM entity_keys",
        "the key seen last by another": "UPDATE entity_keys SET last_ver = last_ver + 1",
      }),
    ).toEqual({
      sound: [],
      "the key gone": ["entity_keys"],
      "the key seen last by another": ["entity_keys"],
    });
    await same();
  },
  T,
);

it(
  "of a slot whose deletion waits, and is cancelled",
  async () => {
    await draft([budget([AMOUNT])]);
    await w("said one.", [
      { table: "budget", intent: "insert", valid_from: "2026-01-05", set: { amount: "a" } },
    ]);
    const [slot] = await rows("SELECT id FROM slots");
    const { binding } = await previewSlotDeletion(s.store, ctx(), { slot_id: slot.id });
    const d: Any = await confirmSlotDeletion(s.store, anchor, ctx(), { binding, handle: "dc_1" });
    expect(await told({})).toEqual({ sound: [] });
    await cancelSlotDeletion(s.store, anchor, ctx(), { deletion: d.deletion.id });
    expect(await told({})).toEqual({ sound: [] });
    await same();
  },
  T,
);
