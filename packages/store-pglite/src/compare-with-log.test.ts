// A row held to the log (the kernel's `compareWithLog`; 03-deletion «The version table when a
// deletion is executed»): on a sound store every row is the same, in the table in use and in one a
// switch retired, a deletion on it pending, carried out or cancelled; a cell damaged from outside the
// store is told, and the comparison itself changes nothing. Fictional values.

import { query, type Tx } from "@fluxvita/saveslot-kernel";
import { changedSince, compareRowsIn, compareWithLog } from "@fluxvita/saveslot-kernel/testing";
import { describe, expect, it } from "vitest";
import {
  AMOUNT,
  type Any,
  budget,
  ctx,
  draft,
  drop,
  end,
  HOW,
  type Kind,
  type Op,
  rows,
  s,
  startOver,
  T,
  TIME,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();
const KINDS = Object.keys(TIME) as Kind[];

/** Every row written to, held to the log: its verdict, and where it differs. */
async function compared(sliceMs = 100) {
  const ids = await rows(
    `SELECT DISTINCT target_row AS id, target_table AS "table", slot FROM log_events
     WHERE type = 'write.base' ORDER BY 1`,
  );
  const out = [];
  for (const slot of new Set(ids.map((x: Any) => x.slot as string)))
    out.push(
      ...(await compareWithLog(
        s.store,
        slot,
        ids.filter((x: Any) => x.slot === slot).map((x: Any) => ({ table: x.table, id: x.id })),
        sliceMs,
      )),
    );
  return out;
}

/** Everything the comparison sets back for its reading, and the version tables. */
async function held() {
  const names = (
    await rows("SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")
  ).map((x: Any) => x.t as string);
  const out: Record<string, unknown> = {};
  for (const t of names)
    out[t] = (await rows(`SELECT to_jsonb(x)::text AS r FROM "${t}" x ORDER BY 1`)).map(
      (x: Any) => x.r,
    );
  return out;
}

/** A row written three times, the last the deleted one. `earlier`: a write between, whose deletion is carried out; `retired`: a switch after; `twice`: one before the last write and one after. */
const SCENES = ["plain", "earlier", "retired", "twice"] as const;
type Scene = (typeof SCENES)[number];
const load = (unit: string) => ({
  name: "load",
  type: "quantity",
  unit,
  scale: 2,
  description: "the load",
});
const fields = (unit: string) => [AMOUNT, text("note"), load(unit)];

/** Writes the scene; the deletion pending on it. */
async function scene(kind: Kind, which: Scene): Promise<string> {
  await draft([budget(fields("kg"), kind)]);
  let seen: Any;
  const put = async (words: string, set: Op) => {
    const r = await w(`said ${words}.`, [
      {
        table: "budget",
        ...(seen === undefined
          ? { intent: "insert" }
          : { ...seen.target, ver: seen.ver, intent: "update" }),
        ...(kind === "state" ? { valid_from: "2026-03-10" } : {}),
        set: { ...set, ...(kind === "event" ? { on: "2026-05-05" } : {}) },
      },
    ]);
    seen = r.ops[0];
  };
  await put("one", { amount: "a", note: "KEPT1" });
  if (which === "earlier") await put("early", { amount: "early" });
  await put("two", { note: "KEPT2" });
  if (which === "twice") await draft([budget(fields("mg"), kind)]);
  await put("three", { note: "SECRET" });
  if (which === "retired" || which === "twice") await draft([budget(fields("g"), kind)]);
  const early = which === "earlier" ? (await drop("said early")).id : undefined;
  const { id } = await drop("said three");
  if (early !== undefined) await end("executed", early);
  return id;
}

/** A version cell to damage: the deleted value, an older one kept, or the kept one in effect. */
const PICKED = {
  secret: "NOTE = 'SECRET' ORDER BY rec_from DESC",
  kept: "NOTE = 'KEPT1' AND rec_to IS NOT NULL ORDER BY rec_from",
  open: "NOTE LIKE 'KEPT%' AND rec_to IS NULL ORDER BY rec_from DESC",
} as const;
type Picked = keyof typeof PICKED;
/** The damage: a statement on the picked cell, `CELL`, of version table `VER`; `C`: the confirmation. */
const set = (sql: string) => `UPDATE VER SET ${sql} WHERE ctid = CELL`;
const gone = "DELETE FROM VER WHERE ctid = CELL";
const FIRST = "(SELECT min(src_event) FROM VER)";
/** What the picked cell is, or a copy of it with `change` in place of its own columns. */
const another = (change: Record<string, string>) => `COPY ${JSON.stringify(change)}`;
const CELL_DAMAGES: readonly (readonly [string, Picked, string])[] = [
  ["fewer: the deleted value", "secret", gone],
  ["fewer: an older kept value", "kept", gone],
  ["fewer: the value in effect", "open", gone],
  ["more: the deleted value after c", "secret", another({ rec_from: "C + 1", rec_to: "NULL" })],
  [
    "more: the deleted value before its write",
    "secret",
    another({ rec_from: "rec_from - 1", rec_to: "rec_from" }),
  ],
  ["more: an older kept value after c", "kept", another({ rec_from: "C + 1", rec_to: "NULL" })],
  ["the deleted value open", "secret", set("rec_to = NULL")],
  ["the deleted value ended late", "secret", set("rec_to = 100000")],
  ["an older kept value open", "kept", set("rec_to = NULL")],
  ["an older kept value ended late", "kept", set("rec_to = 100000")],
  ["an older kept value ended early", "kept", set("rec_to = rec_from + 1")],
  ["the value in effect ended", "open", set("rec_to = C + 1")],
  ["the deleted value opened later", "secret", set("rec_from = rec_from + 1")],
  ["the deleted value opened after c", "secret", set("rec_from = C + 1")],
  ["the deleted value opened after c, open", "secret", set("rec_from = C + 1, rec_to = NULL")],
  ["an older kept value opened later", "kept", set("rec_from = rec_from + 1")],
  ["an older kept value opened later, open", "kept", set("rec_from = rec_from + 1, rec_to = NULL")],
  ["the deleted value of another write", "secret", set(`src_event = ${FIRST}`)],
  [
    "the deleted value of another write, open",
    "secret",
    set(`src_event = ${FIRST}, rec_to = NULL`),
  ],
  [
    "an older kept value of the deleted write",
    "kept",
    set("src_event = (SELECT max(src_event) FROM VER WHERE NOTE = 'SECRET')"),
  ],
  ["an older kept cell holds the deleted value", "kept", set("NOTE = 'SECRET'")],
  ["the cell in effect holds the deleted value", "open", set("NOTE = 'SECRET'")],
  ["an older kept value another", "kept", set("NOTE = 'WRONG'")],
];

class Undone extends Error {}
/** `f` in a write transaction that is rolled back. */
const undone = async (f: (tx: Tx) => Promise<void>) => {
  await s.store
    .write(async (tx: Tx) => {
      await f(tx);
      throw new Undone();
    })
    .catch((e: unknown) => {
      if (!(e instanceof Undone)) throw e;
    });
};

/**
 * What comparing says after each of `damages`, one at a time. Left out: one that found nothing to
 * damage or changed nothing, and one the table's primary key does not let be.
 */
async function toldOf(
  table: string,
  damages: readonly (readonly [string, Picked | null, string])[],
) {
  const [row] = await rows(
    `SELECT DISTINCT target_row AS id, target_table AS "table", slot FROM log_events
     WHERE type = 'write.base'`,
  );
  const [c] = await rows("SELECT max(confirmed_seq) AS c FROM deletions");
  const out: Record<string, unknown> = {};
  await undone(async (tx) => {
    const q = async (sql: string) => (await tx.query<Any>(sql)).rows;
    const first = (await q(`SELECT to_jsonb(x) AS r FROM "${table}__ver" x`)).map((x) =>
      typeof x.r === "string" ? JSON.parse(x.r) : x.r,
    );
    const note = first.flatMap((r: Any) =>
      Object.keys(r).filter((k) => typeof r[k] === "string" && /^KEPT/.test(r[k])),
    )[0] as string;
    const named = (sql: string, at = "") =>
      sql
        .replaceAll("NOTE", `"${note}"`)
        .replaceAll("VER", `"${table}__ver"`)
        .replaceAll("BUSINESS", `"${table}"`)
        .replaceAll("CELL", `'${at}'::tid`)
        .replace(/\bC\b/g, String(c?.["c"]));
    const all = async () =>
      JSON.stringify(
        await q(
          `SELECT to_jsonb(x)::text AS r FROM "${table}__ver" x
           UNION ALL SELECT to_jsonb(x)::text FROM "${table}" x
           UNION ALL SELECT to_jsonb(x)::text FROM base_sources x
           UNION ALL SELECT to_jsonb(x)::text FROM row_origins x
           UNION ALL SELECT to_jsonb(x)::text FROM erased_stretches x ORDER BY 1`,
        ),
      );
    const sound = await all();
    const names = Object.keys(first[0]);
    const statement = (sql: string, at: string) => {
      if (!sql.startsWith("COPY ")) return named(sql, at);
      const change = JSON.parse(sql.slice(5)) as Record<string, string>;
      return named(
        `INSERT INTO VER (${names.map((n) => `"${n}"`).join(", ")})
         SELECT ${names.map((n) => change[n] ?? `"${n}"`).join(", ")} FROM VER WHERE ctid = CELL`,
        at,
      );
    };
    const possible = async (sql: string) => {
      try {
        await q(sql);
        return true;
      } catch (e) {
        if (!/duplicate key value/.test((e as Error).message)) throw e;
        return false;
      }
    };
    for (const [name, picked, sql] of damages) {
      await q("SAVEPOINT damage");
      const [at] =
        picked === null
          ? [{ at: "" }]
          : await q(named(`SELECT ctid::text AS at FROM VER WHERE ${PICKED[picked]} LIMIT 1`));
      if (at !== undefined && (await possible(statement(sql, at.at))) && (await all()) !== sound) {
        const [r] = await compareRowsIn(tx, row?.["slot"], [
          { table: row?.["table"], id: row?.["id"] },
        ]);
        out[name] =
          r?.verdict === "differs"
            ? [...new Set(r.where.map((x) => x.table))]
            : (r?.verdict ?? null);
      }
      await q("ROLLBACK TO SAVEPOINT damage");
    }
  });
  return out;
}

/** The physical tables of the one table, the earliest first. */
const physicalNames = async () =>
  (
    await rows(
      "SELECT tablename AS t FROM pg_tables WHERE tablename ~ '^t_t[0-9]+_v[0-9]+$' ORDER BY 1",
    )
  ).map((x: Any) => x.t as string);

describe.each(KINDS)("a row of a table of kind %s", (kind) => {
  it.each(SCENES)(
    "%s: the same with the deletion pending, carried out or cancelled; comparing changes nothing",
    async (which) => {
      // A deletion on a row another was carried out on is not cancelled.
      for (const how of which === "earlier" ? (["executed"] as const) : HOW) {
        if (how === "cancelled") await startOver();
        const id = await scene(kind, which);
        const before = await held();
        expect((await compared()).map((x) => x.verdict)).toEqual(["same"]);
        expect(await held()).toEqual(before);
        await end(how, id);
        expect((await compared()).map((x) => x.verdict)).toEqual(["same"]);
      }
    },
    T,
  );

  it.each(SCENES)(
    "%s: every damage to its version cells is told, by the table it is in",
    async (which) => {
      const id = await scene(kind, which);
      for (const pending of [true, false]) {
        if (!pending) await end("executed", id);
        for (const table of await physicalNames()) {
          const told = await toldOf(table, CELL_DAMAGES);
          const quiet = Object.entries(told).filter(
            ([, x]) => !Array.isArray(x) || !x.includes(`${table}__ver`),
          );
          expect({ pending, table, quiet }).toEqual({ pending, table, quiet: [] });
          // Each was tried where the table has all three cells: the one in use, the deletion pending.
          if (pending && which === "plain")
            expect(Object.keys(told)).toHaveLength(CELL_DAMAGES.length);
        }
      }
    },
    T,
  );

  it.each(SCENES)(
    "%s: what is beside the version cells is told too",
    async (which) => {
      await scene(kind, which);
      const [table, now] = [(await physicalNames())[0], (await physicalNames()).at(-1)];
      const told = await toldOf(table as string, [
        ["business: gone", null, "DELETE FROM BUSINESS"],
        ["business: another value", null, "UPDATE BUSINESS SET NOTE = 'SECRET2'"],
      ]);
      expect(told).toEqual({
        "business: gone": [table],
        "business: another value": [table],
      });
      const beside = await toldOf(now as string, [
        [
          "an item gone",
          null,
          "DELETE FROM base_sources WHERE ctid = (SELECT max(ctid) FROM base_sources)",
        ],
        ["no item", null, "DELETE FROM base_sources"],
        ["first creation gone", null, "DELETE FROM row_origins"],
        ["first creation another", null, "UPDATE row_origins SET origin_seq = origin_seq + 1"],
        [
          "a stretch never erased",
          null,
          `INSERT INTO erased_stretches (table_id, row_id, rec_from, rec_to)
           SELECT table_id, row_id, origin_seq, origin_seq + 1 FROM row_origins`,
        ],
        ...(which === "earlier"
          ? ([["a stretch lost", null, "DELETE FROM erased_stretches"]] as const)
          : []),
      ]);
      expect(beside).toMatchObject({
        "an item gone": ["base_sources"],
        "no item": ["base_sources"],
        "first creation gone": ["row_origins"],
        "first creation another": ["row_origins"],
        "a stretch never erased": ["erased_stretches"],
        ...(which === "earlier" ? { "a stretch lost": ["erased_stretches"] } : {}),
      });
    },
    T,
  );
});

it(
  "a row in the tables that the log never wrote is told",
  async () => {
    await scene("none", "plain");
    const [table] = await physicalNames();
    await undone(async (tx) => {
      await tx.query(`UPDATE "${table}__ver" SET row_id = 'r_none'`);
      const [x] = (await tx.query<Any>("SELECT slot FROM log_events WHERE type = 'write.base'"))
        .rows;
      const [t] = (await tx.query<Any>("SELECT DISTINCT table_id AS t FROM row_origins")).rows;
      expect(await compareRowsIn(tx, x.slot, [{ table: t.t, id: "r_none" }])).toMatchObject([
        { verdict: "differs", where: [{ table: `${table}__ver` }] },
      ]);
    });
  },
  T,
);

describe("in short transactions", () => {
  it(
    "one that ends after every moment finds the same, and changes nothing",
    async () => {
      const id = await scene("state", "retired");
      const before = await held();
      expect(await compared(0)).toEqual(await compared(60_000));
      expect(await held()).toEqual(before);
      await end("executed", id);
      expect((await compared(0)).map((x) => x.verdict)).toEqual(["same"]);
    },
    T,
  );

  it(
    "what was found holds until the row changes, or an event of the slot may change any",
    async () => {
      await scene("none", "plain");
      const [x] = await rows("SELECT slot FROM log_events WHERE type = 'write.base'");
      const found = await compared();
      const now = () => s.store.read((tx) => changedSince(tx, x.slot, found));
      const row = { table: found[0]?.table, id: found[0]?.id };
      expect(await now()).toEqual({ rows: [], slotWide: false });
      // Another row written: this one is as it was.
      await w("said of another.", [
        { table: "budget", intent: "insert", set: { amount: "other" } },
      ]);
      expect(await now()).toEqual({ rows: [], slotWide: false });
      // Changed from outside, with no event.
      const [table] = await physicalNames();
      await undone(async (tx) => {
        await tx.query(`DELETE FROM "${table}__ver" WHERE rec_to IS NULL`);
        expect(await changedSince(tx, x.slot, found)).toEqual({ rows: [row], slotWide: false });
      });
      const on = { table: "budget", row: row.id };
      const seen: Any = await query(s.store, ctx(), on as never);
      await w("said again.", [
        { ...on, intent: "update", ver: seen.rows[0].ver, set: { note: "again" } },
      ]);
      expect(await now()).toEqual({ rows: [row], slotWide: false });
      // A deletion of the other row names none of this one's.
      await drop("said of another");
      expect(await now()).toEqual({ rows: [row], slotWide: true });
    },
    T,
  );
});
