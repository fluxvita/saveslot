// A deletion cancelled while others on the row are pending too, a required field made optional
// since they were confirmed. The cancellation gives back what the row shows by the definition of
// now; what the change of definition alone gave it is no change of the cancellation's, and no
// result lists it (03-deletion «Cancelling a deletion and the grace period»). Fictional data.

import { pending, query, resolve } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import {
  AMOUNT,
  type Any,
  budget,
  ctx,
  draft,
  drop,
  end,
  entity,
  type Kind,
  nowSeen,
  type Op,
  rows,
  s,
  same,
  say,
  start,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const [LOOSE, NOTE] = [text("amount"), text("note")];

describe.each(["none", "event", "state"] as const)("a table of kind %s", (kind) => {
  const table = (loose: boolean) => [budget([loose ? LOOSE : AMOUNT, NOTE], kind as Kind)];
  const loosen = () => draft(table(true));
  let target: Any;
  const put = async (words: string, from: string, set: Op) => {
    const field = Object.keys(set)[0] as string;
    const current: Any = await query(s.store, ctx(), { table: "budget" } as never);
    const seen = current.rows[0]?.ver;
    const r = await w(words, [
      {
        table: "budget",
        ...(target === undefined
          ? { intent: "insert" }
          : { ...target, ver: seen, intent: "update" }),
        ...(kind === "state" ? { valid_from: from } : {}),
        set: { ...set, ...(kind === "event" ? { on: "2026-05-05" } : {}) },
        ...(kind === "event" && target !== undefined
          ? { evidence_by_field: { on: [0], [field]: [0] } }
          : {}),
      },
    ]);
    target = r.ops[0].target;
  };
  const undo = async (words: string) => {
    const [x] = await rows(
      "SELECT e.op FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE c.path = 'text' AND c.body LIKE $1",
      [`%${words}%`],
    );
    await w(`undo ${words.slice(5)}`, [
      { table: "budget", ...target, revert: { undo: Number(x.op) } },
    ]);
    for (const { id } of await rows("SELECT id FROM pending_items WHERE state = 'open'")) {
      const i: Any = await pending(s.store, ctx(), { id } as never);
      await resolve(s.store, ctx(), { id, item_ver: i.item_ver, decision: "confirm" } as never);
    }
  };
  /** Every day's values, as the business table has them. */
  const shown = () =>
    rows(
      `SELECT ${kind === "state" ? "valid_from::text, valid_to::text, " : ""}f_f1, f_f2 FROM t_t1_v1 ORDER BY 1, 2`,
    );
  const written = async () => {
    target = undefined;
    await draft(table(false));
    await put("said one", "2026-03-25", { amount: "a1" });
    await put("said two", "2026-04-25", { note: "n2" });
    await put("said three", "2026-05-10", { amount: "a3" });
    await put("said four", "2026-06-10", { note: "n4" });
  };
  const taken = async (words: readonly string[]) => {
    const ids = new Map<string, string>();
    for (const x of words) ids.set(x, (await drop(`said ${x}`)).id);
    return ids;
  };
  const cancelAll = async (ids: ReadonlyMap<string, string>, order: readonly string[]) => {
    for (const x of order) {
      await end("cancelled", ids.get(x) as string);
      await same();
    }
  };

  it.each([
    [
      ["three", "one"],
      ["three", "one"],
    ],
    [
      ["three", "one"],
      ["one", "three"],
    ],
    [
      ["one", "three"],
      ["three", "one"],
    ],
    [
      ["one", "three"],
      ["one", "three"],
    ],
    [
      ["one", "two", "three"],
      ["three", "two", "one"],
    ],
    [
      ["one", "two", "three"],
      ["two", "three", "one"],
    ],
    [
      ["three", "two", "one"],
      ["three", "one", "two"],
    ],
    [
      ["three", "one", "four"],
      ["one", "four", "three"],
    ],
  ])(
    "deleted %j, the field made optional, given back %j: as if never deleted",
    async (words, order) => {
      await written();
      const before = await shown();
      const ids = await taken(words);
      await loosen();
      await cancelAll(ids, order);
      expect(await shown()).toEqual(before);
    },
    T,
  );

  it(
    "the field made optional between two deletions: given back in either order",
    async () => {
      await written();
      const before = await shown();
      const first = await taken(["one"]);
      await loosen();
      const second = await taken(["three"]);
      await cancelAll(new Map([...first, ...second]), ["one", "three"]);
      expect(await shown()).toEqual(before);
    },
    T,
  );

  it(
    "written to after the field was made optional, then deleted and given back",
    async () => {
      await written();
      await loosen();
      await put("said five", "2026-07-10", { note: "n5" });
      const before = await shown();
      await cancelAll(await taken(["three", "one"]), ["three", "one"]);
      expect(await shown()).toEqual(before);
    },
    T,
  );

  // What the undo wrote back is the first write's value: the deletion of that write leaves it none.
  it.each([
    [
      ["one", "three"],
      ["one", "three"],
    ],
    [
      ["one", "three"],
      ["three", "one"],
    ],
    [
      ["three", "one"],
      ["one", "three"],
    ],
    [
      ["three", "one"],
      ["three", "one"],
    ],
  ])(
    "a value an undo wrote back, deleted %j, given back %j: as if never deleted",
    async (words, order) => {
      target = undefined;
      await draft(table(false));
      await put("said one", "2026-03-25", { amount: "a1" });
      await put("said two", "2026-04-25", { note: "n2" });
      await put("said over it", "2026-03-25", { amount: "a2" });
      await undo("said over it");
      await put("said three", "2026-05-10", { amount: "a3" });
      await put("said four", "2026-06-10", { note: "n4" });
      const before = await shown();
      const ids = await taken(words);
      await loosen();
      await cancelAll(ids, order);
      expect(await shown()).toEqual(before);
    },
    T,
  );
});

describe("an entity, its writes on days of their own", () => {
  const table = (loose: boolean) => [budget([loose ? LOOSE : AMOUNT, NOTE])];
  const undo = async (words: string) => {
    const [x] = await rows(
      "SELECT e.op FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE c.path = 'text' AND c.body LIKE $1",
      [`%${words}%`],
    );
    await say(`undo ${words.slice(5)}`, {
      intent: undefined,
      ver: undefined,
      revert: { undo: Number(x.op) },
    });
    for (const { id } of await rows("SELECT id FROM pending_items WHERE state = 'open'")) {
      const i: Any = await pending(s.store, ctx(), { id } as never);
      await resolve(s.store, ctx(), { id, item_ver: i.item_ver, decision: "confirm" } as never);
    }
  };
  const on = (words: string, from: string, to: string | undefined, set: Op) =>
    say(words, { valid_from: from, ...(to === undefined ? {} : { valid_to: to }), set });

  // An earlier write that stays is the first creation, so the deletion of "one" does not move it.
  it(
    "a value an undo wrote back emptied by the deletion, the first creation left: given back",
    async () => {
      await draft(table(false));
      await start("said zero", "2026-01-01", { amount: "a0" });
      await on("said none", "2026-02-01", "2026-03-25", { amount: "b0" });
      await on("said one", "2026-03-25", undefined, { amount: "a1" });
      await on("said two", "2026-04-25", undefined, { note: "n2" });
      await on("said over it", "2026-03-25", undefined, { amount: "a2" });
      await undo("said over it");
      const { id } = await drop("said one");
      await same();
      await draft(table(true));
      await same();
      await end("cancelled", id);
      await same();
    },
    T,
  );

  // Of two required fields one is made optional: the undone write's cell stays on the other, where
  // the write over it is gone, and goes from this one.
  const both = async (loose: boolean) => {
    const rate = text("rate", { required: true });
    await draft([budget([loose ? LOOSE : AMOUNT, NOTE, rate])]);
  };
  // The write over it waits as a candidate where it saw the version of before the undo: the row then
  // shows nothing of it, and a deletion of it does not list the row.
  const overUndone = async (waits: boolean) => {
    await both(false);
    await say("said one", {
      intent: "insert",
      valid_from: "2026-03-25",
      valid_to: "2026-04-25",
      set: { amount: "a1", note: "n1", rate: "r1" },
    });
    await on("said two", "2026-05-03", "2026-08-11", { amount: "a2", rate: "r2" });
    await undo("said two");
    const seen: Any = await query(s.store, ctx(), {
      table: "budget",
      entity,
      valid_at: "2026-04-01",
    } as never);
    if (!waits) nowSeen(seen.rows[0].ver);
    await on("said three", "2026-05-03", "2026-08-11", { amount: "a3", rate: "r3" });
    const open = await rows("SELECT id FROM pending_items WHERE state = 'open'");
    expect(open.length > 0).toBe(waits);
  };
  it.each([
    ["executed", false],
    ["cancelled", false],
    ["executed", true],
    ["cancelled", true],
  ] as const)(
    "a write over an undone one deleted after one of two required fields was made optional, then %s; waiting as a candidate: %s",
    async (how, waits) => {
      await overUndone(waits);
      await both(true);
      await same();
      const { id } = await drop("said three");
      await same();
      await end(how, id);
      await same();
    },
    T,
  );
  it(
    "a write over an undone one deleted before one of two required fields was made optional: given back after",
    async () => {
      await overUndone(false);
      const { id } = await drop("said three");
      await both(true);
      await same();
      await end("cancelled", id);
      await same();
    },
    T,
  );

  // `y` stays, so no first creation moves; `z0` is covered by `z1`, so its deletion changes nothing
  // the row shows and lists no row; the undone `p` has a cell without a value only since the
  // definition changed.
  const covered = async () => {
    await draft(table(false));
    await start("said one", "2026-03-25", { amount: "a1" });
    await on("said p", "2026-05-03", "2026-08-11", { note: "p" });
    await undo("said p");
    await on("said y", "2026-12-01", undefined, { note: "y" });
    await on("said z0", "2026-09-01", "2026-10-01", { note: "z0" });
    await on("said z1", "2026-09-01", "2026-10-01", { note: "z1" });
  };
  it(
    "a write that shows nowhere deleted after the field was made optional",
    async () => {
      await covered();
      await drop("said one");
      await draft(table(true));
      await same();
      await drop("said z0");
      await same();
    },
    T,
  );
  it(
    "a write that shows nowhere deleted before, given back after",
    async () => {
      await covered();
      await drop("said one");
      const { id } = await drop("said z0");
      await draft(table(true));
      await same();
      await end("cancelled", id);
      await same();
    },
    T,
  );
});
