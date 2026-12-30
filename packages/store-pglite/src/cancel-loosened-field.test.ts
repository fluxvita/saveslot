// A deletion cancelled while others on the row are pending too, a required field made optional
// since they were confirmed. The cancellation gives back what the row shows by the definition of
// now; what the change of definition alone gave it is no change of the cancellation's, and no
// result lists it (03-deletion «Cancelling a deletion and the grace period»). Fictional data.

import { pending, query, resolve } from "@fluxvita/saveslot-kernel";
import { describe, expect, it, vi } from "vitest";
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

/** While `trying`, what a cancellation without each stretch of its results is refused for. */
const omitted: { field: string; refused: string | undefined }[] = [];
let trying = false;
/** And what a confirmation that lists nothing of its rows is refused for. */
const unlisted: (string | undefined)[] = [];
vi.mock("../../kernel/src/apply/deletion.ts", async (original) => {
  const real: Any = await original();
  return {
    ...real,
    planDeletionConfirmed: (seq: Any, present: Any, input: Any) => {
      if (trying) {
        let refused: string | undefined;
        try {
          real.planDeletionConfirmed(
            seq,
            Object.fromEntries(Object.entries(present).filter(([k]) => !k.startsWith("results/"))),
            input,
          );
        } catch (e) {
          refused = String((e as Error).message);
        }
        unlisted.push(refused);
      }
      return real.planDeletionConfirmed(seq, present, input);
    },
    planDeletionCancelled: (seq: Any, present: Any, input: Any) => {
      for (const path of trying ? Object.keys(present) : []) {
        const field = /^results\/\d+\/fields\/(f\d+)\//.exec(path)?.[1];
        if (field === undefined) continue;
        const rest = Object.fromEntries(Object.entries(present).filter(([k]) => k !== path));
        let refused: string | undefined;
        try {
          real.planDeletionCancelled(seq, rest, input);
        } catch (e) {
          refused = String((e as Error).message);
        }
        omitted.push({ field, refused });
      }
      return real.planDeletionCancelled(seq, present, input);
    },
  };
});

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

  // The write-back of the undo falls back to `n1` and is given its content again. Left out of the
  // results it is refused: a deletion before took that content, and what the event met is without it.
  const left = async (id: string) => {
    await same();
    omitted.length = 0;
    trying = true;
    await end("cancelled", id);
    trying = false;
    const notes = omitted.filter((x) => x.field === (kind === "event" ? "f3" : "f2"));
    expect(notes).not.toEqual([]);
    expect(notes.filter((x) => x.refused === undefined)).toEqual([]);
    await same();
  };
  const noted = async () => {
    target = undefined;
    await draft(table(false));
    await put("said one", "2026-03-25", { amount: "a1" });
    await put("said two", "2026-03-25", { note: "n1" });
    await put("said over", "2026-03-25", { note: "n2" });
    await undo("said over");
  };
  it(
    "a value an undo wrote back left out of a cancellation's results is refused",
    async () => {
      await noted();
      await drop("said one");
      const { id } = await drop("said two");
      await loosen();
      await left(id);
    },
    T,
  );
  // The row was revoked, and that undone, and the deletion of it settles the row by the definition of
  // now; the cancellation then gives the write-back another value where no open cell gives any.
  it.runIf(kind !== "state")(
    "the same, the row revoked and that undone, and deleted since the field was made optional",
    async () => {
      await noted();
      const { rows: now }: Any = await query(s.store, ctx(), { table: "budget" } as never);
      await w("said revoke", [{ table: "budget", ...target, ver: now[0].ver, intent: "revoke" }]);
      await undo("said revoke");
      await drop("said one");
      const { id } = await drop("said two");
      await loosen();
      await drop("said revoke");
      await left(id);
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

  /** The next write sees the entity as it is on the days it has values from the start. */
  const seen = async () => {
    const r: Any = await query(s.store, ctx(), {
      table: "budget",
      entity,
      valid_at: "2026-04-01",
    } as never);
    nowSeen(r.rows[0].ver);
  };
  // The deletion takes the undo and the write over it, so that what was undone twice speaks again;
  // the row as the cancellation met it is by what the deletion restated. Of two required fields one
  // is made optional since.
  it(
    "an undo and the write over it deleted in one, one of two required fields made optional: given back",
    async () => {
      const P = ["2026-05-03", "2026-08-11"] as const;
      await both(false);
      await say("said one", {
        intent: "insert",
        valid_from: "2026-03-25",
        valid_to: "2026-04-25",
        set: { amount: "a1", rate: "r1" },
      });
      await on("said two", ...P, { amount: "a2", rate: "r2" });
      await undo("said two");
      await seen();
      await on("said q", ...P, { amount: "a3", rate: "r3" });
      await undo("said q");
      await seen();
      await on("said y", ...P, { amount: "a9", rate: "r9" });
      await seen();
      await on("said n", ...P, { note: "n4" });
      const { id } = await drop("undo two", "said y");
      await same();
      await both(true);
      await same();
      await end("cancelled", id);
      await same();
    },
    T,
  );

  // What the cancellation gives back is its own doing, though the definition alone gives the entity
  // a value on the same days: left out of its results, it is refused.
  it.each([
    [
      "the entity has a value there by the definition of now alone",
      async () => {
        await draft(table(false));
        await start("said one", "2026-03-25", { amount: "a1" });
        await on("said two", "2026-03-25", undefined, { note: "n2" });
        const { id } = await drop("said one");
        await draft(table(true));
        return id;
      },
      ["f1"],
    ],
    [
      "one of two required fields made optional, over an undone write",
      async () => {
        await overUndone(false);
        const { id } = await drop("said three");
        await both(true);
        return id;
      },
      ["f1", "f3"],
    ],
  ] as const)(
    "a stretch the cancellation gives back left out of its results is refused: %s",
    async (_, history, fields) => {
      const id = await history();
      omitted.length = 0;
      trying = true;
      await end("cancelled", id);
      trying = false;
      const own = omitted.filter((x) => (fields as readonly string[]).includes(x.field));
      expect([...new Set(own.map((x) => x.field))].sort()).toEqual([...fields]);
      expect(own.filter((x) => x.refused === undefined)).toEqual([]);
      await same();
    },
    T,
  );

  // The write-back of the undo is given another value and stays what gives it. Elsewhere on the row
  // the definition alone brings a cell: the undone `p` has one without a value.
  it(
    "a row whose item the deletion gave another value left out of its results is refused",
    async () => {
      await draft(table(false));
      await say("said zero", {
        intent: "insert",
        valid_from: "2026-01-01",
        valid_to: "2026-02-01",
        set: { amount: "a0" },
      });
      await on("said one", "2026-01-01", "2026-02-01", { amount: "a1" });
      await on("said over it", "2026-01-01", "2026-02-01", { amount: "a2" });
      await undo("said over it");
      await on("said big", "2026-03-25", undefined, { amount: "b1" });
      await on("said p", "2026-05-03", "2026-08-11", { note: "p" });
      await undo("said p");
      await drop("said big");
      await draft(table(true));
      unlisted.length = 0;
      trying = true;
      await drop("said one");
      trying = false;
      expect(unlisted).toEqual([expect.stringContaining("the deletion does not list it")]);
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
  // The row as the cancellation meets it is without the constant: the other deletion took it.
  it(
    "a write that shows nowhere given back, a constant taken by another deletion",
    async () => {
      const owner = text("owner", { required: true, backfill: { const: "unset" } });
      await draft([budget([AMOUNT, text("owner"), NOTE])]);
      await say("said base", {
        intent: "insert",
        valid_from: "2026-01-01",
        valid_to: "2026-02-01",
        set: { amount: "a0", owner: "o0" },
      });
      await on("said one", "2026-05-03", "2026-08-11", { amount: "a1" });
      await on("said two", "2026-05-03", "2026-08-11", { note: "n1" });
      await on("said z0", "2026-01-05", "2026-01-09", { note: "z0" });
      await on("said z1", "2026-01-05", "2026-01-09", { note: "z1" });
      await draft([budget([AMOUNT, owner, NOTE])]);
      const one = await drop("said one");
      const { id } = await drop("said z0");
      await same();
      await draft([budget([LOOSE, text("owner", { required: true }), NOTE])]);
      await same();
      await end("cancelled", id);
      await same();
      await end("cancelled", one.id);
      await same();
    },
    T,
  );
  // The only deletion on the row. The undone write gave `note` as well, so once no field is required
  // `note` too has a cell without a value there.
  it.each(["executed", "cancelled"] as const)(
    "a write that shows nowhere the only one deleted, after an undone write of both fields: %s",
    async (how) => {
      const A = ["2026-03-25", "2026-04-25"] as const;
      await draft(table(false));
      await say("said one", {
        intent: "insert",
        valid_from: A[0],
        valid_to: A[1],
        set: { amount: "a1" },
      });
      await on("said p", "2026-05-03", "2026-08-11", { amount: "p1", note: "p2" });
      await undo("said p");
      await on("said z0", ...A, { note: "z0" });
      await on("said z1", ...A, { note: "z1" });
      await draft(table(true));
      const { id } = await drop("said z0");
      await same();
      await end(how, id);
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
