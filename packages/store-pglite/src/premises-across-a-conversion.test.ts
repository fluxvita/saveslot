// A deletion that listed the date of a premise, cancelled after a schema switch changed the values
// that premise is about (the decision record premises-under-deletion.md §2): the mark is the one it
// would have without the deletion. Judged by the values as the switch left them, a change it rounded
// away would not be seen. Fictional values.

import { describe, expect, it } from "vitest";
import {
  type Any,
  budget,
  draft,
  drop,
  end,
  entity,
  finish,
  type Op,
  rows,
  same,
  say,
  seenNow,
  start,
  T,
  text,
  useFilledConstants,
  ver,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const PLAN = {
  name: "plan",
  kind: "base",
  description: "a plan",
  time: { type: "state", granularity: "date" },
  fields: [text("goal", { required: true })],
};
const TITLE = text("title", { required: true });
const load = (scale: number) => ({ name: "load", type: "decimal", scale, description: "load" });
const weight = (unit: string) => ({
  name: "load",
  type: "quantity",
  unit,
  scale: 0,
  description: "load",
});
const NOV = { valid_from: "2026-11-01", valid_to: "2026-12-01" };

const mark = async () =>
  (await rows("SELECT state, reason, since::int FROM premise_decls ORDER BY op"))[0] as Any;
const declare = (fields?: readonly string[]) =>
  w("we said planword", [
    {
      table: "plan",
      intent: "insert",
      valid_from: "2026-01-01",
      set: { goal: "g" },
      premises: [
        {
          table: "budget",
          entity,
          ver,
          ...(fields === undefined ? {} : { fields }),
          valid_during: ["2026-11-01", "2026-12-01"],
        },
      ],
    },
  ]);

/** The operation of the last write to the budget. */
const lastWrite = async (): Promise<number> =>
  Number(
    (
      await rows(
        "SELECT max(op) AS op FROM log_events WHERE type = 'write.base' AND target_row = $1",
        [entity],
      )
    )[0]?.op,
  );

const CASES: readonly [string, Op, Op, Op, readonly string[] | undefined, readonly Op[]][] = [
  ["rounded to the same", load(2), { load: "1.24" }, { load: "1.21" }, ["load"], [load(1)]],
  [
    "rounded to the same, the whole row",
    load(2),
    { load: "1.24" },
    { load: "1.21" },
    undefined,
    [load(1)],
  ],
  [
    "the same in another unit",
    weight("g"),
    { load: { value: "1240", unit: "g" } },
    { load: { value: "1210", unit: "g" } },
    ["load"],
    [weight("kg")],
  ],
  ["the field dropped, the whole row", text("note"), { note: "a" }, { note: "b" }, undefined, []],
];

describe.each(CASES)(
  "a change of what was seen, then a switch: %s",
  (_, field, was, is, declared, to) => {
    const change = () =>
      draft([
        { ...budget([TITLE, ...to]), ...(to.length === 0 ? { drop_fields: ["note"] } : {}) },
        PLAN,
      ]);

    it.each([false, true])(
      "marked as since that change, its date deleted and given back %s",
      async (deleted) => {
        await draft([budget([TITLE, field]), PLAN]);
        await start("we said one", "2026-10-01", { title: "t", ...was });
        await declare(declared);
        const d = deleted ? await drop("planword") : undefined;
        await say("we said two", { ...NOV, set: is });
        const x = await lastWrite();
        await change();
        if (d !== undefined) await finish("cancelled", d.id);
        expect(await mark()).toEqual({ state: "changed", reason: "retroactive", since: x });
        await same();
      },
      T,
    );

    it.each([false, true])(
      "given back to what was seen before the switch: not changed, its date deleted and given back %s",
      async (deleted) => {
        await draft([budget([TITLE, field]), PLAN]);
        await start("we said one", "2026-10-01", { title: "t", ...was });
        await declare(declared);
        const d = deleted ? await drop("planword") : undefined;
        await say("we said two", { ...NOV, set: is });
        const three: Any = await w("we said three", [
          {
            table: "budget",
            entity,
            ver,
            intent: "update",
            ...NOV,
            set: was,
            acknowledge: ["overwrite"],
          },
        ]);
        const results = Object.values(three.ops[0].fields).flatMap((x) =>
          (x as Any[]).map((y) => y.result),
        );
        expect(results).toEqual(["applied"]);
        await change();
        if (d !== undefined) await finish("cancelled", d.id);
        expect(await mark()).toEqual({ state: "current", reason: null, since: null });
      },
      T,
    );

    it(
      "a deletion carried out has touched the row, the values of then are not told: the mark it has stays",
      async () => {
        await draft([budget([TITLE, field]), PLAN]);
        await start("we said one", "2026-10-01", { title: "t", ...was });
        await declare(declared);
        await say("we said secretword", { valid_from: "2027-01-01", set: { title: "u" } });
        const gone = await drop("secretword");
        await end("executed", gone.id);
        const d = await drop("planword");
        await say("we said two", { ...NOV, set: is }, await seenNow());
        await change();
        const held = await mark();
        expect(held).toMatchObject({ state: "changed" });
        await end("cancelled", d.id);
        expect(await mark()).toEqual(held);
        await same();
      },
      T,
    );
  },
);

it(
  "not changed, but what it saw erased, its days listed by a deletion carried out before: since the cancellation",
  async () => {
    const fields = (scale: number) => [budget([TITLE, load(scale), text("memo")]), PLAN];
    await draft(fields(2));
    await start("we said one", "2026-10-01", { title: "t", load: "1.24" });
    const over = { ...NOV, acknowledge: ["overwrite"] };
    await say("we said two", { ...over, set: { load: "1.21" } });
    await say("we said three", { ...over, set: { load: "1.24" } });
    // Its days rest on two sources, each deleted by itself.
    await w(
      "",
      [
        {
          table: "plan",
          intent: "insert",
          valid_from: "2026-01-01",
          set: { goal: "g" },
          premises: [
            {
              table: "budget",
              entity,
              ver,
              fields: ["load"],
              valid_during: ["2026-11-01", "2026-12-01"],
            },
          ],
        },
      ],
      undefined,
      ["planone", "plantwo"].map((x) => ({ kind: "user_message", text: x })),
    );
    const days = await drop("planone");
    // The value is what the first write gave: none is moved, and what was seen is being deleted.
    const seen = await drop("we said two", "we said three");
    // About the whole time line already, it is not compared again.
    const rest = await drop("plantwo");
    const held = { state: "current", reason: null, since: null };
    expect(await mark()).toEqual(held);
    await end("executed", days.id);
    await end("executed", seen.id);
    await say("we said four", { ...NOV, set: { memo: "m" } }, await seenNow());
    await draft(fields(1));
    expect(await mark()).toEqual(held);
    await end("cancelled", rest.id);
    const [c] = await rows(
      "SELECT max(op)::int AS op FROM log_events WHERE type = 'deletion.cancelled'",
    );
    expect(await mark()).toEqual({ state: "changed", reason: "deleted", since: c.op });
    await same();
  },
  T,
);
