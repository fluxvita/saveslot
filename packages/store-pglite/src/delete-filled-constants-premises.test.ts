// Deleting by source from a row a schema switch filled a constant into, where a write to the row
// declares a premise (09-event-format.md §3.5, §5.7 `ops/<i>/premise_valid/<j>`): a range taken from
// the row's own time can end where the constant does, and is then found by the day in an older log;
// a range somebody stated is nobody else's. Fictional values.

import { pending, query, resolve } from "@fluxvita/saveslot-kernel";
import { constantsNamedForTests, unsaidDaysOffForTests } from "@fluxvita/saveslot-kernel/testing";
import { describe, expect, it } from "vitest";
import { endsMayBeUnnamed } from "../../test-backend/src/interval-ends-off.fixture.ts";
import {
  AMOUNT,
  type Any,
  budget,
  ctx,
  draft,
  drop,
  end,
  entity,
  FILLED,
  finish,
  HOW,
  type Op,
  rows,
  s,
  same,
  say,
  shown,
  source,
  start,
  T,
  text,
  useFilledConstants,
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

/**
 * A budget with a gap that ends on 2026-05-05, where the constant begins, a day only `secretword`
 * stated; then `keepone`, by one who had not seen the last change, with a premise on a plan.
 */
const history = async (old: boolean, op: Op, premise: Op = {}) => {
  if (old) endsMayBeUnnamed("blocks as releases before 0.7.0 wrote them");
  await draft([budget([AMOUNT, text("owner")]), PLAN]);
  const plan: Any = await w("we said plan", [
    { table: "plan", intent: "insert", valid_from: "2026-01-01", set: { goal: "g" } },
  ]);
  const seen = await start("we said one", "2026-10-01", { amount: "1" });
  await say("we said two", { valid_from: "2026-01-01", set: { amount: "2" } });
  const [{ op: two }] = await rows("SELECT max(op) AS op FROM log_events");
  await say("we said secretword", {
    valid_from: "2026-05-05",
    valid_to: "2026-07-07",
    set: { owner: "dora" },
  });
  await draft([budget([AMOUNT, FILLED]), PLAN]);
  await w("we said back", [{ table: "budget", entity, revert: { undo: Number(two) } }]);
  for (const { id } of await rows("SELECT id FROM pending_items WHERE state = 'open'")) {
    const i: Any = await pending(s.store, ctx(), { id } as never);
    await resolve(s.store, ctx(), { id, item_ver: i.item_ver, decision: "confirm" } as never);
  }
  constantsNamedForTests(old);
  try {
    await say(
      "we said keepone",
      {
        ...op,
        premises: [{ ...plan.ops[0].target, table: "plan", ver: plan.ops[0].ver, ...premise }],
      },
      seen,
    );
  } finally {
    constantsNamedForTests(false);
  }
  return seen;
};
const ranges = async (): Promise<Any[]> =>
  (
    await rows<{ body: string }>(
      "SELECT body FROM log_content WHERE path LIKE 'ops/%/premise_valid/%' ORDER BY seq",
    )
  ).map((x) => JSON.parse(x.body));
const WORDS = ["secretword", "dora", "2026-05-05", "2026-07-07"];
const open = { valid_from: "2026-01-09", set: { amount: "3" } };

describe.each([false, true])("a premise whose range is the row's own time, old %s", (old) => {
  it.each(HOW)(
    "its range goes with the request that stated the day it stops at, the deletion %s",
    async (how) => {
      await history(old, open);
      const [range] = await ranges();
      expect(range.during).toEqual({ from: "2026-01-09", to: "2026-05-05" });
      expect((range.deps ?? []).length === 0).toBe(old);
      const before = await shown();
      const d = await drop("secretword");
      await finish(how, d.id, WORDS);
      if (how === "cancelled") {
        expect(await shown()).toEqual(before);
        expect(await ranges()).toHaveLength(1);
      }
    },
    T,
  );

  it.runIf(old)(
    "with the rule by the day off, it is refused whole",
    async () => {
      await history(old, open);
      unsaidDaysOffForTests(true);
      try {
        await expect(drop("secretword")).rejects.toMatchObject({
          detail: { kind: "day_without_source", row: entity },
        });
      } finally {
        unsaidDaysOffForTests(false);
      }
    },
    T,
  );
});

// The day is the kept write's own: its range stays, and the deletion is not refused.
describe.each([
  ["given with the premise", { set: { amount: "3" }, valid_from: "2026-08-08" }, true],
  [
    "the write's interval, given",
    { set: { amount: "3" }, valid_from: "2026-01-09", valid_to: "2026-05-05" },
    false,
  ],
] as const)("a premise's range %s ends on the same day", (_, op, given) => {
  it.each(HOW)(
    "it stays, the deletion %s",
    async (how) => {
      await history(true, op, given ? { valid_during: ["2026-01-09", "2026-05-05"] } : {});
      const before = await ranges();
      expect(before).toHaveLength(1);
      expect(before[0].during).toEqual({ from: "2026-01-09", to: "2026-05-05" });
      const d = await drop("secretword");
      await finish(how, d.id, ["secretword", "dora", "2026-07-07"]);
      expect(await ranges()).toEqual(before);
    },
    T,
  );
});

// A kept write that gave the day and changed nothing there: no contribution of it states the day, its
// interval as given does. Its range stays, and the deletion is not refused.
it.each(HOW)(
  "a write that gave the same day and left every field as it was does not stop the deletion %s",
  async (how) => {
    await history(true, { valid_from: "2026-08-08", set: { amount: "3" } });
    await draft([budget([AMOUNT, text("owner", { required: true }), text("note")]), PLAN]);
    const now: Any = await query(s.store, ctx(), { table: "budget", entity } as never);
    const plan: Any = await query(s.store, ctx(), { table: "plan" } as never);
    await w("we said empty", [
      {
        table: "budget",
        entity,
        ver: now.rows[0].ver,
        intent: "update",
        valid_from: "2026-01-09",
        valid_to: "2026-05-05",
        set: { note: null },
        premises: [{ table: "plan", entity: plan.rows[0].entity, ver: plan.rows[0].ver }],
      },
    ]);
    const before = (await ranges()).filter((x) => x.during.to === "2026-05-05");
    expect(before).toHaveLength(1);
    const d = await drop("secretword");
    await finish(how, d.id, ["secretword", "dora", "2026-07-07"]);
    expect((await ranges()).filter((x) => x.during.to === "2026-05-05")).toEqual(before);
  },
  T,
);

// A restatement of premises writes nothing to the row, so the log does not hold who gave its
// interval: the range goes with the day, and the premise is judged over the whole time line.
it.each(HOW)(
  "a restatement of premises that stated the same day does not stop the deletion %s",
  async (how) => {
    await history(true, { valid_from: "2026-08-08", set: { amount: "3" } });
    const now: Any = await query(s.store, ctx(), { table: "budget", entity } as never);
    const plan: Any = await query(s.store, ctx(), { table: "plan" } as never);
    await w("we said again", [
      {
        table: "budget",
        entity,
        ver: now.rows[0].ver,
        intent: "update",
        valid_from: "2026-05-05",
        valid_to: "2026-07-07",
        premises: [{ table: "plan", entity: plan.rows[0].entity, ver: plan.rows[0].ver }],
      },
    ]);
    const d = await drop("secretword");
    await finish(how, d.id, WORDS);
  },
  T,
);

// One given only its start stops at the row's next change, a day only the deleted request stated.
// Nothing else of its operation is on the row, so its range is found by its head alone. By one who
// saw that request, an older log names it as the source of the day too.
it.each(HOW.flatMap((how) => [true, false].map((old) => [how, old] as const)))(
  "a restatement of premises that stops at the day goes with it: the deletion %s, old %s",
  async (how, old) => {
    await history(old, { valid_from: "2026-08-08", set: { amount: "3" } });
    const now: Any = await query(s.store, ctx(), { table: "budget", entity } as never);
    const plan: Any = await query(s.store, ctx(), { table: "plan" } as never);
    constantsNamedForTests(old);
    try {
      await w("we said again", [
        {
          table: "budget",
          entity,
          ver: now.rows[0].ver,
          intent: "update",
          valid_from: "2026-01-09",
          premises: [{ table: "plan", entity: plan.rows[0].entity, ver: plan.rows[0].ver }],
        },
      ]);
    } finally {
      constantsNamedForTests(false);
    }
    const before = await ranges();
    expect(before.at(-1).during).toEqual({ from: "2026-01-09", to: "2026-05-05" });
    expect(before.at(-1).deps.length).toBeGreaterThan(0);
    const d = await drop("secretword");
    await finish(how, d.id, WORDS);
    if (how === "cancelled") expect(await ranges()).toEqual(before);
  },
  T,
);

// By one who did not, an older log does not name it, and the range is found by the day alone.
it.each(HOW)(
  "a restatement of premises that stops at the day, that request not named: the deletion %s",
  async (how) => {
    await history(true, { valid_from: "2026-01-09" });
    const before = await ranges();
    expect(before).toHaveLength(1);
    expect(before[0].during).toEqual({ from: "2026-01-09", to: "2026-05-05" });
    const [said] = await rows(
      "SELECT b.event_seq::int AS seq FROM base_sources b JOIN sources s ON s.seq = b.source_seq WHERE s.source_id = $1",
      [await source("secretword")],
    );
    expect(said.seq).toBeGreaterThan(0);
    expect((before[0].deps ?? []).map((x: Any) => x.event)).not.toContain(said.seq);
    const d = await drop("secretword");
    await finish(how, d.id, WORDS);
    if (how === "cancelled") expect(await ranges()).toEqual(before);
  },
  T,
);

// What was seen has no `kind`: the row changed before the constant was filled in, so the constant is
// no part of it (02-integrity-and-records.md «What a read saw, across a schema switch»), and the first
// change of the row after the switch is what the premise is changed since, whether a deletion was
// confirmed and cancelled in between or not.
describe.each(["state", "none"] as const)(
  "a premise on a field filled in since, %s table",
  (kind) => {
    const at = (from: string) => (kind === "state" ? { valid_from: from } : {});
    const free = [AMOUNT, text("memo"), text("note")];
    const required = text("kind", { required: true, backfill: { const: "k" } });
    it.each(["no deletion", "one cancelled before the switch", "one cancelled after it"])(
      "%s",
      async (when) => {
        const cancelled = async () => end("cancelled", (await drop("memoword")).id);
        await draft([budget(free, kind), PLAN]);
        const one: Any = await w("we said one", [
          { table: "budget", intent: "insert", ...at("2026-01-01"), set: { amount: "1" } },
        ]);
        const { target, ver: seen } = one.ops[0];
        const on = { table: "budget", ...target };
        let last = seen;
        const go = async (words: string, op: Op) => {
          const r: Any = await w(words, [{ ...on, ver: last, intent: "update", ...op }]);
          last = r.ops[0].ver;
        };
        await go("we said memoword", { ...at("2026-02-01"), set: { memo: "m" } });
        await go("we said two", { ...at("2026-03-01"), set: { note: "x" } });
        if (when === "one cancelled before the switch") await cancelled();
        await draft([budget([...free, required], kind), PLAN]);
        if (when === "one cancelled after it") await cancelled();
        await go("we said three", { ...at("2026-04-01"), set: { note: "y" } });
        const [{ op: three }] = await rows("SELECT max(op)::int AS op FROM log_events");
        for (const f of ["kind", "amount"])
          await w(`we said plan ${f}`, [
            {
              table: "plan",
              intent: "insert",
              valid_from: "2026-01-01",
              set: { goal: "g" },
              premises: [{ ...on, ver: seen, fields: [f] }],
            },
          ]);
        const marks = await rows(
          "SELECT state, reason, since::int AS since FROM premise_decls ORDER BY op",
        );
        expect(marks).toEqual([
          { state: "changed", reason: kind === "state" ? "plan_changed" : "update", since: three },
          { state: "current", reason: null, since: null },
        ]);
        await same();
      },
      T,
    );

    // The amount differs from what was seen by a deletion, the kind by the constant. With that
    // deletion cancelled, what the premise is changed since goes by whether the constant was there
    // to see: not there, the deletion of another field is the first change of the row after it.
    it.each(["before the constant", "under the deletion"])(
      "seen %s, a deletion of the amount cancelled and one of another field standing",
      async (when) => {
        const now = async () =>
          ((await query(s.store, ctx(), { table: "budget", ...target } as never)) as Any).rows[0]
            .ver;
        const seq = async () =>
          (
            await rows("SELECT max(seq)::int AS seq FROM log_events WHERE type LIKE 'deletion.%'")
          )[0].seq;
        await draft([budget(free, kind), PLAN]);
        const one: Any = await w("we said one", [
          { table: "budget", intent: "insert", ...at("2026-01-01"), set: { amount: "1" } },
        ]);
        const { target } = one.ops[0];
        const on = { table: "budget", ...target, intent: "update" };
        await w("we said amountword", [
          { ...on, ver: one.ops[0].ver, ...at("2026-01-01"), set: { amount: "2" } },
        ]);
        let seen = await now();
        await w("we said memoword", [
          { ...on, ver: seen, ...at("2026-02-01"), set: { memo: "m" } },
        ]);
        await draft([budget([...free, required], kind), PLAN]);
        const gone = await drop("amountword");
        if (when === "under the deletion") seen = await now();
        await drop("memoword");
        const standing = await seq();
        await w("we said plan", [
          {
            table: "plan",
            intent: "insert",
            valid_from: "2026-01-01",
            set: { goal: "g" },
            premises: [{ table: "budget", ...target, ver: seen, fields: ["kind", "amount"] }],
          },
        ]);
        await end("cancelled", gone.id);
        const since = when === "under the deletion" ? await seq() : standing;
        expect(await rows("SELECT state, reason, since::int AS since FROM premise_decls")).toEqual([
          { state: "changed", reason: "deleted", since },
        ]);
        await same();
      },
      T,
    );

    // The premise is on the field the constant was filled into: what gave its value deleted, and the
    // deletion cancelled, the mark is as if neither had been. `kindword` says the field over the
    // constant; `one` is the row's first write, without which the row, constant and all, is gone.
    it.each([
      ["the value said over it", "kindword", "after"],
      ["the constant, a value said over it since", "kindword", "before"],
      ["the constant", "one", "before"],
      ["the value said over it, the row going", "one", "after"],
    ] as const)(
      "on a field a constant was filled into, seen %s: its source (%s) deleted and the deletion cancelled",
      async (_, words, seenWhen) => {
        const verNow = async () =>
          ((await query(s.store, ctx(), { table: "budget", ...target } as never)) as Any).rows[0]
            .ver;
        const mark = async () =>
          (await rows("SELECT state, reason, since::int AS since FROM premise_decls"))[0];
        await draft([budget(free, kind), PLAN]);
        const one: Any = await w("we said one", [
          { table: "budget", intent: "insert", ...at("2026-01-01"), set: { amount: "1" } },
        ]);
        const { target } = one.ops[0];
        await draft([budget([...free, required], kind), PLAN]);
        const before = await verNow();
        let said: Any;
        if (words === "kindword" || seenWhen === "after")
          said = await w("we said kindword", [
            {
              table: "budget",
              ...target,
              ver: before,
              intent: "update",
              ...at("2026-01-01"),
              set: { kind: "z" },
            },
          ]);
        const ver = seenWhen === "after" ? await verNow() : before;
        await w("we said plan", [
          {
            table: "plan",
            intent: "insert",
            valid_from: "2026-01-01",
            set: { goal: "g" },
            premises: [{ table: "budget", ...target, ver, fields: ["kind"] }],
          },
        ]);
        const was = await mark();
        expect(was).toEqual(
          said !== undefined && seenWhen === "before"
            ? {
                state: "changed",
                reason: kind === "state" ? "retroactive" : "update",
                since: said.seq,
              }
            : { state: "current", reason: null, since: null },
        );
        const gone = await drop(words);
        const [{ seq }] = await rows(
          "SELECT max(seq)::int AS seq FROM log_events WHERE type = 'deletion.confirmed'",
        );
        if (was.state === "current")
          expect(await mark()).toEqual({ state: "changed", reason: "deleted", since: seq });
        await same();
        await end("cancelled", gone.id);
        expect(await mark()).toEqual(was);
        await same();
      },
      T,
    );
  },
);
