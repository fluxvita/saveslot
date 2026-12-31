// A constant filled into a row (07-schema-evolution «How deterministic conversions are replayed»)
// is back in the version table once a deletion that took what the row was written with is
// cancelled (03-deletion «Cancelling a deletion and the grace period»): the row can be deleted from
// again and its table rebuilt. Fictional data.

import { history, query } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import {
  AMOUNT,
  type Any,
  budget,
  ctx,
  draft,
  drop,
  FILLED,
  finish,
  HOW,
  type Kind,
  type Op,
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
const OWNER = text("owner", { required: true });

/** The version mark of the one row now. */
const mark = async () =>
  ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows[0].ver;

// 01-objects «The version mark `ver`»: what neither opens nor closes a cell of the row, nor gives it
// an outcome other than `sources_changed`, is no version of it.
// (On a state table such a deletion takes the constant too: its stretch ends on days it states.)
it.each(["none", "event"] as const)(
  "a deletion that changed nothing of the row cancelled: the row has the version it had, kind %s",
  async (kind) => {
    const day: Op = kind === "event" ? { on: "2026-05-05" } : {};
    await draft([budget([AMOUNT, NOTE], kind as Kind)]);
    const set = (amount: string, note: string) => ({ set: { amount, note, ...day } });
    let at: Op = { intent: "insert" };
    for (const [words, amount, note] of [
      ["said one", "1", "n1"],
      ["said two", "2", "n2"],
      ["said three", "3", "n3"],
    ] as const) {
      const r = await w(words, [
        { table: "budget", intent: "update", ...at, ...set(amount, note) },
      ]);
      at = { ...r.ops[0].target, ver: r.ops[0].ver };
    }
    await draft([budget([AMOUNT, NOTE, FILLED], kind as Kind)]);
    const before = await mark();
    const d = await drop("said two");
    expect(await mark()).toBe(before);
    await finish("cancelled", d.id);
    expect(await mark()).toBe(before);
    const results = await rows<{ body: string }>(
      `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
       WHERE e.type = 'deletion.cancelled' AND c.path LIKE 'results/%'`,
    );
    expect(results.map((x) => x.body).join()).not.toContain("fields_reverted");
  },
  T,
);

describe.each(["none", "event", "state"] as const)("a row of kind %s", (kind) => {
  const day: Op = kind === "event" ? { on: "2026-05-05" } : {};
  const key = kind === "state" ? "entity_id" : "row_id";
  const said = async (words: string, target: Op, from: string, set: Op) => {
    const r = await w(words, [
      {
        table: "budget",
        intent: "update",
        ...target,
        ...(kind === "state" ? { valid_from: from } : {}),
        set: { ...set, ...day },
      },
    ]);
    return { ...r.ops[0].target, ver: r.ops[0].ver } as Op;
  };
  /** The row's open cells, by field: stretch and giver. */
  const cells = () =>
    rows(
      `SELECT to_jsonb(x) - 'row_id' - 'rec_from' - 'rec_to' - 'intent' AS c FROM t_t1_v2__ver x
       WHERE rec_to IS NULL ORDER BY field_id${kind === "state" ? ", valid_from" : ""}`,
    );
  const begun = async (writes: number) => {
    await draft([budget([AMOUNT, NOTE], kind as Kind)]);
    let at = await said("said one", { intent: "insert" }, "2026-03-25", { amount: "secret1" });
    if (writes > 1) at = await said("said two", at, "2026-05-03", { note: "n2" });
    if (writes > 2) await said("said three", at, "2026-08-08", { note: "secret3" });
    await draft([budget([AMOUNT, NOTE, FILLED], kind as Kind)]);
    const before = await cells();
    expect(JSON.stringify(before)).toContain("unset");
    const held = await lastly();
    const d = await drop("said one");
    await finish("cancelled", d.id);
    expect(await cells()).toEqual(before);
    expect(await lastly()).toEqual(held);
    return at;
  };

  /** What history says the row held at the last operation, without its version mark. */
  const lastly = async () => {
    const [r] = await rows(`SELECT ${key} AS id FROM t_t1_v2 LIMIT 1`);
    const [e] = await rows("SELECT max(seq) AS seq FROM log_events");
    const h: Any = await history(s.store, ctx(), {
      table: "budget",
      ...(kind === "state" ? { entity: r.id } : { row: r.id }),
      mode: "as_of",
      as_of: Number(e.seq),
    } as never);
    return h.rows.map(({ ver: _, ...r }: Any) => r);
  };
  const field = async (...more: string[]) => {
    await draft([budget([AMOUNT, NOTE, OWNER, ...more.map((x) => text(x))], kind as Kind)]);
    expect((await rows("SELECT type FROM log_events ORDER BY seq")).at(-1)?.type).toBe(
      "schema.switched",
    );
  };

  it.each([1, 3])(
    "written %i times: a field is added after the cancellation",
    async (writes) => {
      await begun(writes);
      await field("more");
      await same();
    },
    T,
  );
  it.each(HOW)(
    "another request on it is deleted after the cancellation, %s",
    async (how) => {
      await begun(3);
      const before = await cells();
      const d = await drop("said three");
      await finish(how, d.id, ["secret3"]);
      if (how === "cancelled") expect(await cells()).toEqual(before);
    },
    T,
  );
  it(
    "a field is added, another request deleted, the row written and a field added again",
    async () => {
      await begun(3);
      await field("more");
      const d = await drop("said three");
      await finish("executed", d.id, ["secret3"]);
      const r: Any = await query(s.store, ctx(), { table: "budget" } as never);
      const on = kind === "state" ? { entity: r.rows[0].entity } : { row: r.rows[0].row };
      await said("said four", { ...on, ver: r.rows[0].ver }, "2027-05-05", { note: "n4" });
      await same();
      await field("more", "most");
      await same();
    },
    T,
  );
  it(
    "deleted and cancelled a second time",
    async () => {
      await begun(3);
      const before = await cells();
      const d = await drop("said one");
      await finish("cancelled", d.id);
      expect(await cells()).toEqual(before);
      await field("more");
      await same();
    },
    T,
  );
  it.each(["the first", "the second"])(
    "two pending at once, %s cancelled first",
    async (which) => {
      await begun(3);
      const before = await cells();
      const ids = [(await drop("said one")).id, (await drop("said three")).id];
      for (const id of which === "the first" ? ids : ids.reverse()) await finish("cancelled", id);
      expect(await cells()).toEqual(before);
      await field("more");
      await same();
    },
    T,
  );
});

it.each(["said one", "said two"])(
  "a constant on two stretches is back on both, %s deleted",
  async (words) => {
    await draft([budget([AMOUNT, NOTE])]);
    const span = (valid_from: string, valid_to?: string) => ({
      valid_from,
      ...(valid_to === undefined ? {} : { valid_to }),
    });
    const r = await w("said one", [
      {
        table: "budget",
        intent: "insert",
        ...span("2026-03-25", "2026-05-03"),
        set: { amount: "a1" },
      },
    ]);
    await w("said two", [
      {
        table: "budget",
        ...r.ops[0].target,
        ver: r.ops[0].ver,
        intent: "update",
        ...span("2026-08-08"),
        set: { amount: "a2" },
      },
    ]);
    await draft([budget([AMOUNT, NOTE, FILLED])]);
    const cells = () =>
      rows(
        `SELECT to_jsonb(x) - 'row_id' - 'rec_from' - 'rec_to' - 'intent' AS c FROM t_t1_v2__ver x
         WHERE rec_to IS NULL ORDER BY field_id, valid_from`,
      );
    const before = await cells();
    expect(JSON.stringify(before).split("unset")).toHaveLength(3);
    const d = await drop(words);
    await finish("cancelled", d.id);
    expect(await cells()).toEqual(before);
    await draft([budget([AMOUNT, NOTE, OWNER, text("more")])]);
    expect((await rows("SELECT type FROM log_events ORDER BY seq")).at(-1)?.type).toBe(
      "schema.switched",
    );
    await same();
  },
  T,
);
