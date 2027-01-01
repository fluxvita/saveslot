// Values put right by `values.repair` (09-event-format §5.14) in a table whose required field was made
// optional, and the write that gave the field deleted after. In a replay the write is cleared already
// at the event: by the definition before, the row does not exist there, and the fields the event does
// not list show by the one of now alone. That is nothing the event would have to list.
//
// The samples (resettled-loosened-sample-make.test.ts): the wrong values as 0.6.0 left them, and what
// was exported, the write deleted, by a version that could import none of it. Fictional data.

import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  appendOperation,
  applyEvents,
  eventsOf,
  importIntoStaging,
  logVerify,
  pending,
  repairValues,
  resolve,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import {
  AMOUNT,
  type Any,
  budget,
  clockFrom,
  ctx,
  draft,
  drop,
  end,
  entity,
  goOn,
  HOW,
  type Kind,
  now,
  nowSeen,
  type Op,
  rows,
  s,
  same,
  say,
  seenNow,
  start,
  T,
  TENANT,
  TIME,
  text,
  USER,
  useFilledConstants,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const DIR = new URL("../../test-backend/fixtures/resettled-loosened/", import.meta.url);
const sample = (name: string) =>
  JSON.parse(gunzipSync(readFileSync(new URL(name, DIR))).toString("utf8")) as Record<string, Any>;
const OLD = sample("0.6.0.json.gz");
const EXPORTED = sample("exported-unfixed.json.gz");

const load = async (x: Any) => {
  await s.reset();
  clockFrom(x.now);
  const st = await importIntoStaging({ staging: s.store, body: bodyOf(x.log) });
  await appendImportEvent(s.store, {
    user: USER,
    tenant: TENANT,
    manifest: st.manifest,
    placeholders: st.placeholders,
    now: now(),
  } as never);
};
const madeOptional = (kind: Kind) => defined(kind);
/** The rows of the one table, each whole. */
const table = async () => {
  const [c] = await rows(
    "SELECT body FROM log_content WHERE path = 'compiled' ORDER BY seq DESC LIMIT 1",
  );
  const name = JSON.parse(c.body).tables[0].physical.table;
  return JSON.stringify(
    (await rows(`SELECT to_jsonb(x)::text AS r FROM "${name}" x`)).map((x) => x.r).sort(),
  );
};
/** The table with `amount` as `o` says, and `more` where it has it; optional, in g, without `more`. */
const defined = async (
  kind: Kind,
  o: { readonly required?: true; readonly unit?: string; readonly more?: true } = {},
) => {
  const [slot] = await rows("SELECT current_sv FROM slots");
  const d: Any = await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      timezone: "UTC",
      base_version: Number(slot.current_sv),
      tables: [
        {
          ...budget([], kind),
          time: TIME[kind],
          fields: [
            ...budget([], kind).fields,
            {
              name: "amount",
              type: "quantity",
              scale: 3,
              rounding: "half_up",
              unit: o.unit ?? "g",
              description: "amount",
              ...(o.required ? { required: true } : {}),
            },
            text("note"),
            ...(o.more ? [text("more")] : []),
          ],
        },
      ],
    },
  } as never);
  if (d.outcome === "pending")
    await resolve(s.store, ctx(), {
      id: d.item.id,
      item_ver: d.item.item_ver,
      decision: "confirm",
    } as never);
};

describe("wrong values 0.6.0 left, put right", () => {
  it.each(Object.keys(OLD).flatMap((name) => HOW.map((how) => [name, how] as const)))(
    "%s: the write of the field deleted after, then %s: replays and imports the same",
    async (name, how) => {
      await load(OLD[name]);
      if (name.endsWith("required")) await madeOptional(name.split(" ")[0] as Kind);
      const { confirm } = await repairValues(s.store, ctx());
      const done = await repairValues(s.store, ctx(), { confirm: confirm as string });
      expect(done.repaired).toHaveLength(1);
      const [listed] = await rows(
        `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE e.type = 'values.resettled' AND c.path = 'rows/0'`,
      );
      expect(JSON.parse(listed.body).fields).toHaveLength(1);
      const before = await table();
      await same();
      const { id } = await drop("said one");
      await same();
      await end(how, id);
      await same();
      // The values back; the version of the row goes on.
      const values = (x: string) => x.replaceAll(/last_ver\\": \d+/g, "");
      if (how === "cancelled") expect(values(await table())).toBe(values(before));
    },
    T,
  );

  // The change of definition settles no row (05-time «Intervals without a value»): a value that
  // shows only once the row is settled again is not wrong before.
  it.each(Object.keys(OLD).filter((name) => name.endsWith("required")))(
    "%s: put right, the write of the field carried out, then made optional: nothing is wrong",
    async (name) => {
      await load(OLD[name]);
      const { confirm } = await repairValues(s.store, ctx());
      await repairValues(s.store, ctx(), { confirm: confirm as string });
      const { id } = await drop("said one");
      await end("executed", id);
      const found = async () => ((await logVerify(s.store, ctx())) as Any).values;
      expect(await found()).toEqual({ wrong: [], wrong_total: 0 });
      const before = await table();
      await madeOptional(name.split(" ")[0] as Kind);
      expect(await table()).toBe(before);
      expect(await found()).toEqual({ wrong: [], wrong_total: 0 });
      expect(await repairValues(s.store, ctx())).toEqual({ wrong: [] });
      await same();
    },
    T,
  );

  // The entity has `amount` and `note` from 2026-03-25; before it, `note` alone: what 2026-01-01 on
  // shows is by the later definition only. On the stretch it has by both, a wrong value is told as
  // ever. Put right, the row is settled whole, and the other stretch shows.
  describe("a value wrong beside what only the later definition gives", () => {
    /** `over`: the note from 2026-01-01 is one from there on, not one up to 2026-02-01. */
    const beside = async (o: { readonly over?: true; readonly more?: true } = {}) => {
      await load(OLD["state 2026-03-25 required"]);
      const { confirm } = await repairValues(s.store, ctx());
      await repairValues(s.store, ctx(), { confirm: confirm as string });
      if (o.more) await defined("state", { required: true, more: true });
      await goOn();
      const settled = async (words: string, op: Op) => {
        await say(words, op);
        for (const { id } of await rows("SELECT id FROM pending_items WHERE state = 'open'")) {
          const item: Any = await pending(s.store, ctx(), { id } as never);
          const { item_ver } = item;
          await resolve(s.store, ctx(), { id, item_ver, decision: "confirm" } as never);
        }
        nowSeen(await seenNow());
      };
      await settled("said before", {
        valid_from: "2026-01-01",
        valid_to: "2026-03-25",
        set: { amount: { value: "7", unit: "g" } },
      });
      await settled("said beside", {
        valid_from: "2026-01-01",
        valid_to: o.over ? "open" : "2026-02-01",
        set: { note: "n0" },
      });
      if (o.more) await settled("said more", { valid_from: "2026-03-25", set: { more: "m1" } });
      const [one] = await rows(
        "SELECT e.op FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE c.path = 'text' AND c.body LIKE '%said before%'",
      );
      await settled("undone", {
        intent: undefined,
        ver: undefined,
        revert: { undo: Number(one.op) },
      });
    };
    const found = async () =>
      ((await logVerify(s.store, ctx())) as Any).values.wrong.map((x: Any) => x.fields);
    const named = async (field: string) => {
      const [c] = await rows(
        "SELECT body FROM log_content WHERE path = 'compiled' ORDER BY seq DESC LIMIT 1",
      );
      const [t] = JSON.parse(c.body).tables;
      const { id } = t.fields.find((f: Any) => f.name === field);
      return { table: t.physical.table as string, id: id as string, column: `f_${id}` };
    };
    /** `field` reads `is` where it read `was`, by hand: in the row, in its open cells, or in both. */
    const damaged = async (where: "row" | "cells" | "both", field: string, was: string) => {
      const { table: name, column } = await named(field);
      const set = `SET ${column} = 'other' WHERE ${column} = $1`;
      await s.store.write(async (tx) => {
        if (where !== "cells") await tx.query(`UPDATE "${name}" ${set}`, [was]);
        if (where !== "row")
          await tx.query(`UPDATE "${name}__ver" ${set} AND rec_to IS NULL`, [was]);
      });
      // What is put right keeps what was done by hand in the history, and no log has it.
      return () =>
        s.store.write((tx) =>
          tx.query(`UPDATE "${name}__ver" SET ${column} = $1 WHERE ${column} = 'other'`, [was]),
        );
    };
    /** Puts right what is listed; the fields the event lists. */
    const putRight = async () => {
      const list = await repairValues(s.store, ctx());
      await repairValues(s.store, ctx(), { confirm: list.confirm as string });
      expect(await found()).toEqual([]);
      const [e] = await rows(
        `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE e.type = 'values.resettled' AND c.path = 'rows/0' ORDER BY c.seq DESC LIMIT 1`,
      );
      return { wrong: list.wrong, listed: JSON.parse(e.body).fields as string[] };
    };
    const EARLIER = {
      field: "note",
      valid: { from: "2026-01-01", to: "2026-02-01" },
      before: null,
      after: "n0",
    };

    it.each(["row", "both"] as const)(
      "is found and put right: %s",
      async (where) => {
        await beside();
        await madeOptional("state");
        expect(await found()).toEqual([]);
        const undamaged = await damaged(where, "note", "n2");
        expect(await found()).toEqual([["note"]]);
        const { wrong } = await putRight();
        expect(wrong[0]?.values).toEqual([
          EARLIER,
          { field: "note", valid: { from: "2026-03-25", to: null }, before: "other", after: "n2" },
        ]);
        await undamaged();
        await same();
      },
      T,
    );

    it(
      "is found where the row lacks a stretch its cells have",
      async () => {
        await beside();
        await madeOptional("state");
        const { table: name } = await named("note");
        await s.store.write((tx) =>
          tx.query(`DELETE FROM "${name}" WHERE valid_from = '2026-03-25'`),
        );
        expect(await found()).toEqual([["amount", "note"]]);
        // Taken out by hand, the stretch is still in the count of the rows: no replay to compare.
        await putRight();
      },
      T,
    );

    it(
      "is found on the stretch itself, where the row has a value no cell gives",
      async () => {
        await beside();
        await madeOptional("state");
        const { table: name, column } = await named("note");
        const other = JSON.stringify({
          valid_from: "2026-01-01",
          valid_to: "2026-02-01",
          [column]: "other",
        });
        await s.store.write((tx) =>
          tx.query(
            `INSERT INTO "${name}" SELECT (jsonb_populate_record(NULL::"${name}", to_jsonb(x) || $1::jsonb)).*
             FROM "${name}" x WHERE valid_from = '2026-03-25'`,
            [other],
          ),
        );
        // The amount too, copied with the row.
        expect(await found()).toEqual([["amount", "note"]]);
        await putRight();
      },
      T,
    );

    // The row reads right and its cell does not, and the cell's stretch begins elsewhere by the
    // later definition: it is compared where both have it. A rebuild stops on such a cell.
    it(
      "is found where only the cell has it, and a rebuild goes through once it is put right",
      async () => {
        await beside({ over: true });
        const undamaged = await damaged("cells", "note", "n0");
        expect(await found()).toEqual([["note"]]);
        await madeOptional("state");
        expect(await found()).toEqual([["note"]]);
        const version = async () => (await rows("SELECT current_sv AS sv FROM slots"))[0]?.sv;
        const before = await version();
        await defined("state", { unit: "kg" });
        expect(await version()).toEqual(before);
        expect(await found()).toEqual([["note"]]);
        await putRight();
        await undamaged();
        // Another unit: the same draft again is taken for the one that failed.
        await defined("state", { unit: "mg" });
        expect(await version()).not.toEqual(before);
        expect(await found()).toEqual([]);
        await same();
      },
      T,
    );

    it(
      "is named with every field that is wrong, and the event lists one that only shows later too",
      async () => {
        await beside({ over: true, more: true });
        await defined("state", { more: true });
        expect(await found()).toEqual([]);
        const first = await damaged("both", "more", "m1");
        expect(await found()).toEqual([["more"]]);
        const { listed } = await putRight();
        // The amount too: what its cell there says, no value, is no longer why the entity has none.
        const all = await Promise.all(["amount", "note", "more"].map(named));
        expect(listed).toEqual(all.map((x) => x.id).sort());
        await first();
        await same();
      },
      T,
    );

    it(
      "is named with every field that is wrong, one of them in its cell alone",
      async () => {
        await beside({ over: true, more: true });
        await defined("state", { more: true });
        const first = await damaged("both", "more", "m1");
        const second = await damaged("cells", "note", "n0");
        expect(await found()).toEqual([["note", "more"]]);
        await putRight();
        await first();
        await second();
        await same();
      },
      T,
    );

    // Settled by the later definition, the row shows the stretch: gone again, it is missing.
    it(
      "the stretch itself is missed once the row was settled by the later definition",
      async () => {
        await beside();
        await madeOptional("state");
        await say("said later", { valid_from: "2027-01-01", set: { note: "n9" } });
        expect(await found()).toEqual([]);
        const { table: name } = await named("note");
        await s.store.write(async (tx) => {
          await tx.query(`DELETE FROM "${name}" WHERE valid_from = '2026-01-01'`);
          await tx.query(
            `DELETE FROM "${name}__ver" WHERE valid_from = '2026-01-01' AND rec_to IS NULL`,
          );
        });
        // The amount by its cell, which says that it is empty there.
        expect(await found()).toEqual([["amount", "note"]]);
        const { wrong } = await putRight();
        expect(wrong[0]?.values).toEqual([EARLIER]);
      },
      T,
    );
  });

  it.each(Object.keys(EXPORTED))(
    "exported by a version that could not import it, %s: imports, and reads the same",
    async (name) => {
      await load(EXPORTED[name]);
      expect(await table()).toBe(EXPORTED[name].reads);
      await same();
    },
    T,
  );
});

describe("a repair that lists some of the fields", () => {
  const [LOOSE, NOTE, RATE] = [text("amount"), text("note"), text("rate")];
  const settledAgain = (fields: readonly string[]) =>
    s.store.write(async (tx) => {
      const [slot] = (await tx.query<Any>("SELECT id FROM slots")).rows;
      const at = now();
      const o = await appendOperation(tx, {
        actor: USER as never,
        now: at as never,
        events: [
          {
            type: "values.resettled",
            v: 5,
            slot: slot.id,
            blocks: {
              ctx: { now: at, today: at.slice(0, 10), ruleset_version: 1, policy_version: 1 },
              target: {},
              "rows/0": { table: "t1", entity, fields: [...fields] },
            },
          } as never,
        ],
      });
      await applyEvents(tx, eventsOf(o));
    });
  const undone = async (words: string) => {
    const [x] = await rows(
      "SELECT e.op FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE c.path = 'text' AND c.body LIKE $1",
      [`%${words}%`],
    );
    await say("undone", { intent: undefined, ver: undefined, revert: { undo: Number(x.op) } });
    const [open] = await rows("SELECT id FROM pending_items WHERE state = 'open'");
    const item: Any = await pending(s.store, ctx(), { id: open.id } as never);
    await resolve(s.store, ctx(), {
      id: open.id,
      item_ver: item.item_ver,
      decision: "confirm",
    } as never);
  };
  const made = async () => {
    await draft([budget([AMOUNT, NOTE, RATE])]);
    await start("said one", "2026-03-25", { amount: "a1" });
    await say("said two", { valid_from: "2026-03-25", set: { note: "n2", rate: "r2" } as Op });
  };

  it.each(
    [["f1"], ["f3"], ["f1", "f3"], ["f1", "f2", "f3"]].flatMap((f) =>
      HOW.map((h) => [f, h] as const),
    ),
  )(
    "%j, the write of the field deleted after, then %s",
    async (fields, how) => {
      await made();
      await draft([budget([LOOSE, NOTE, RATE])]);
      await settledAgain(fields);
      await same();
      const { id } = await drop("said one");
      await same();
      await end(how, id);
      await same();
    },
    T,
  );

  // Where nothing but the field deleted gave the entity a value, the undone write's cell says that
  // it has none, on a field the event does not list and by the definition of now alone.
  it.each(HOW)(
    "a write of another field undone before it, then %s",
    async (how) => {
      await draft([budget([AMOUNT, NOTE, RATE])]);
      await start("said one", "2026-03-25", { amount: "a1" });
      await say("said over", {
        valid_from: "2026-05-03",
        valid_to: "2026-08-11",
        set: { note: "p" },
      });
      await undone("said over");
      await say("said later", { valid_from: "2026-12-01", set: { note: "n", rate: "r" } });
      await draft([budget([LOOSE, NOTE, RATE])]);
      await settledAgain(["f3"]);
      const { id } = await drop("said one");
      await same();
      await end(how, id);
      await same();
    },
    T,
  );

  // Of two required fields one is made optional: where the entity has no value, the undone write's
  // cell stays on the other and goes from this one.
  it.each(HOW)(
    "one of two required fields made optional, a write over an undone one deleted after, then %s",
    async (how) => {
      const RATE_ASKED = text("rate", { required: true });
      await draft([budget([AMOUNT, NOTE, RATE_ASKED])]);
      await say("said one", {
        intent: "insert",
        valid_from: "2026-03-25",
        valid_to: "2026-04-25",
        set: { amount: "a1", note: "n1", rate: "r1" },
      });
      const over = { valid_from: "2026-05-03", valid_to: "2026-08-11" };
      await say("said two", { ...over, set: { amount: "a2", rate: "r2" } });
      await undone("said two");
      await say("said three", { ...over, set: { amount: "a3", rate: "r3" } });
      await draft([budget([LOOSE, NOTE, RATE_ASKED])]);
      await settledAgain(["f2"]);
      const { id } = await drop("said three");
      await same();
      await end(how, id);
      await same();
    },
    T,
  );

  // The store itself meets the row then as a replay does.
  it(
    "the write of the field carried out before the field was made optional",
    async () => {
      await made();
      const { id } = await drop("said one");
      await end("executed", id);
      await draft([budget([LOOSE, NOTE, RATE])]);
      await settledAgain(["f3"]);
      expect(await table()).toContain("n2");
      await same();
    },
    T,
  );

  // A stretch the row has by both definitions is held as ever, beside one only the later gives.
  it.each([
    ["its cell holds another value", "UPDATE t_t1_v1__ver SET f_f2 = 'other' WHERE f_f2 = 'n3'"],
    ["its cell is missing", "DELETE FROM t_t1_v1__ver WHERE f_f2 = 'n3'"],
  ])(
    "a field not listed that differs elsewhere stops it: %s",
    async (_, damage) => {
      await made();
      await say("said three", { valid_from: "2026-06-01", set: { amount: "a3", note: "n3" } });
      const { id } = await drop("said one");
      await end("executed", id);
      await draft([budget([LOOSE, NOTE, RATE])]);
      await s.store.write((tx) => tx.query(damage));
      await expect(settledAgain(["f3"])).rejects.toMatchObject({ reason: "inconsistent" });
    },
    T,
  );
});
