// Deleting by source where a write made after a schema switch filled a constant in ends at a day the
// constant gave, or another block of the log holds such a day (09-event-format.md §3.5; the
// constant and the filled stretches themselves: ./delete-filled-constants.test.ts). In logs of this
// version and as releases before 0.7.0 wrote them. Fictional values.

import { pending, query, resolve, writeExport } from "@fluxvita/saveslot-kernel";
import { constantsNamedForTests, unsaidDaysOffForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * While `on`, the log is read as releases before 0.7.2 read it: a write-back of a constant names
 * nothing. A cancellation then gave the write-back again, though its own block said the same, and
 * logs those releases wrote hold that block.
 */
const earlier = vi.hoisted(() => ({ on: false }));
vi.mock("../../kernel/src/write/record.ts", async (original) => {
  const real = await original<typeof import("../../kernel/src/write/record.ts")>();
  const decodeRecords: typeof real.decodeRecords = (...args) =>
    real
      .decodeRecords(...args)
      .map((r) =>
        earlier.on && "items" in r
          ? ({ ...r, items: r.items.map(({ constSource: _, ...x }: Any) => x) } as typeof r)
          : r,
      );
  return { ...real, decodeRecords };
});

import { endsMayBeUnnamed } from "../../test-backend/src/interval-ends-off.fixture.ts";
import {
  AMOUNT,
  type Any,
  B,
  budget,
  ctx,
  draft,
  drop,
  end,
  entity,
  FILLED,
  fills,
  finish,
  HOW,
  holding,
  now,
  nowSeen,
  type Op,
  rows,
  s,
  same,
  say,
  shown,
  start,
  T,
  text,
  USER,
  useFilledConstants,
  ver,
  w,
} from "./testing/filled-constants.fixture.ts";
import { settleAgain } from "./testing/settle-again.fixture.ts";

useFilledConstants();
afterEach(() => {
  earlier.on = false;
});

// A write whose interval nobody gave an end to ends where the constant does: the day is that of the
// constant's own source, which the write names in the constant's place (09-event-format §3.5).
// Releases before 0.7.0 named the constant; a deletion follows those too.
type Later = readonly [what: string, op: Op, stale: boolean];
const LATER: readonly Later[] = [
  ["a write", { valid_from: "2026-01-09", set: { owner: "dora" } }, false],
  [
    "a write that had not seen the last",
    { valid_from: "2026-01-09", set: { owner: "dora" } },
    true,
  ],
  ["a write of two fields", { valid_from: "2026-01-09", set: { note: "n", owner: "dora" } }, true],
  ["a correction", { intent: "correct", valid_from: "2026-01-09", set: { owner: "dora" } }, false],
  ["a revoke", { intent: "revoke", valid_from: "2026-01-09" }, false],
  ["a revoke that had not seen the last", { intent: "revoke", valid_from: "2026-01-09" }, true],
];
/** A filled stretch on each side of days a request stated for the field, undone after the switch. */
const undoneSince = async (): Promise<string> => {
  await draft([budget([AMOUNT, text("owner"), text("note")])]);
  const first = await start("we said keepone", "2026-01-01", { amount: "1" });
  await say("we said secretword", {
    valid_from: "2026-01-03",
    valid_to: "2026-03-03",
    set: { owner: "ann" },
  });
  const [{ op: undone }] = await rows("SELECT max(op) AS op FROM log_events");
  await draft([budget([AMOUNT, FILLED, text("note")])]);
  expect(await fills()).toHaveLength(2);
  const back = await w("we said back", [
    { table: "budget", entity, revert: { undo: Number(undone) } },
  ]);
  nowSeen(back.ops[0].ver ?? ver);
  return first;
};
describe.each(HOW)("a later request ending where a filled stretch does, the deletion %s", (how) => {
  it.each(LATER.flatMap((x) => [true, false].map((old) => [x[0], old, x] as const)))(
    "%s, the constant named itself: %s",
    async (_, old, [, op, stale]) => {
      const first = await undoneSince();
      if (old) {
        constantsNamedForTests(true);
        endsMayBeUnnamed("blocks as releases before 0.7.0 wrote them, naming the constant");
      }
      await say("we said keeptwo", op, stale ? first : ver);
      constantsNamedForTests(false);
      const named = await rows(
        "SELECT 1 FROM block_deps d JOIN log_content c ON c.path LIKE 'backfill/%' AND c.seq = d.dep_event WHERE d.path LIKE 'span/%'",
      );
      expect(named.length > 0).toBe(old);
      const before = await shown();
      const d = await drop("secretword");
      expect(d.fills).toBe(2);
      await finish(how, d.id, ["secretword", "2026-01-03", "2026-03-03"]);
      if (how === "cancelled") expect(await shown()).toEqual(before);
    },
    T,
  );
});

it(
  "a premise's days end where a filled stretch does: they name the constant's source",
  async () => {
    const first = await undoneSince();
    const other = await w("we said other", [
      {
        table: "budget",
        intent: "insert",
        valid_from: "2026-01-01",
        set: { amount: "2", owner: "eve" },
      },
    ]);
    const { target, ver: seen } = other.ops[0];
    await say(
      "we said keeptwo",
      {
        valid_from: "2026-01-09",
        set: { owner: "dora" },
        premises: [{ table: "budget", entity: target.entity, ver: seen }],
      },
      first,
    );
    const [p] = await rows("SELECT body FROM log_content WHERE path = 'ops/0/premise_valid/0'");
    const { during, deps } = JSON.parse(p.body);
    expect(during).toEqual({ from: "2026-01-09", to: "2026-03-03" });
    const [said] = await rows(
      `SELECT b.seq FROM log_content c JOIN log_events e ON e.seq = c.seq
       JOIN log_events b ON b.op = e.op AND b.type = 'write.base'
       WHERE c.path = 'text' AND c.body LIKE '%secretword%'`,
    );
    expect(deps).toEqual([{ event: Number(said.seq), field: expect.any(String), k: 0 }]);
  },
  T,
);

it.each([true, false])(
  "another request deleted: such a write is not given again, the constant named itself: %s",
  async (old) => {
    const first = await undoneSince();
    await say("we said thirdword", { valid_from: "2026-05-05", set: { note: "n" } });
    if (old) {
      constantsNamedForTests(true);
      endsMayBeUnnamed("blocks as releases before 0.7.0 wrote them, naming the constant");
    }
    await say("we said keeptwo", { valid_from: "2026-01-09", set: { owner: "dora" } }, first);
    constantsNamedForTests(false);
    const d = await drop("thirdword");
    expect(d.fills).toBe(0);
    expect(await rows("SELECT path FROM log_content WHERE path LIKE 'restated/%'")).toEqual([]);
    await finish("executed", d.id, ["thirdword"]);
  },
  T,
);

// The constant is an item's value again by an undo, a deletion an earlier release cancelled since
// restated it, and a `values.resettled` copied that block (09-event-format.md §5.14): a later
// deletion goes on from it.
describe.each(["none", "event", "state"] as const)(
  "a constant an undo gave back, settled again since, time %s",
  (kind) => {
    const state = kind === "state";
    const during = (from: string, to?: string) =>
      state ? { valid_from: from, ...(to === undefined ? {} : { valid_to: to }) } : {};
    const before = state
      ? ["2026-01-05..2026-03-10 quince unset", "2026-03-10.. quince anna"]
      : ["medlar unset"];
    const withoutTwo = state ? ["2026-01-05.. quince null"] : ["quince unset"];
    const TWO = "we said two";
    const THREE = "we said three";
    describe.each(HOW)("the deletion %s", (how) => {
      it.each([
        // On a state table the other request states the day too: it stays while that one does.
        { words: [TWO], after: withoutTwo, copied: state, marks: [state ? "anna" : "medlar"] },
        { words: [THREE], after: before, copied: true, marks: ["bob"] },
        {
          words: [TWO, THREE],
          after: withoutTwo,
          copied: true,
          marks: ["bob", ...(state ? ["anna", "2026-03-10"] : ["medlar"])],
        },
      ])(
        "$words",
        async ({ words, after, copied, marks }) => {
          await draft([budget([AMOUNT, text("owner")], kind)]);
          const one = await w("we said one", [
            {
              table: "budget",
              intent: "insert",
              ...during("2026-01-05"),
              set: { amount: "quince", ...(kind === "event" ? { on: "2026-01-05" } : {}) },
            },
          ]);
          const on = one.ops[0].target;
          const seen = async () =>
            ((await query(s.store, ctx(), { table: "budget", ...on } as never)) as Any).rows[0].ver;
          const go = async (said: string, op: Op) =>
            w(said, [{ table: "budget", ...on, ver: await seen(), ...op }]);
          if (state)
            await go(TWO, { intent: "update", ...during("2026-03-10"), set: { owner: "anna" } });
          else await go(TWO, { intent: "correct", set: { amount: "medlar" } });
          await draft([budget([AMOUNT, FILLED], kind)]);
          const three = await go(THREE, {
            intent: "correct",
            ...during("2026-01-05", "2026-03-10"),
            set: { owner: "bob" },
            acknowledge: ["overwrite"],
          });
          await w("we said back", [{ table: "budget", ...on, revert: { undo: three.seq } }]);
          earlier.on = true;
          await end("cancelled", (await drop(THREE)).id);
          earlier.on = false;
          expect(await shown()).toEqual(before);

          const op = await settleAgain(s.store, on, { actor: USER, at: now() });
          const [given] = await rows(
            "SELECT body FROM log_content WHERE seq = $1 AND path = 'restated/0'",
            [op],
          );
          expect(JSON.parse(given.body)).toMatchObject({
            value: "unset",
            sources: [{ kind: "schema_const" }],
          });
          expect(await shown()).toEqual(before);
          await same();

          const d = await drop(...words);
          const [listed] = await rows(
            "SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'deletion.confirmed' AND c.path = 'positions' ORDER BY c.seq DESC LIMIT 1",
          );
          expect(
            (JSON.parse(listed.body) as Any[]).some((x) => x.seq === op && x.path === "restated/0"),
          ).toBe(copied);
          expect(await shown()).toEqual(after);
          await finish(how, d.id, [...words, ...marks]);
          expect(await shown()).toEqual(how === "cancelled" ? before : after);
        },
        T,
      );
    });
  },
);

// The entries of an item given again (`item.refreshed`, 09-event-format «item.refreshed»): a write
// waiting for confirmation, and an undo that leaves its field without a value. The constant gives
// the entity a value on a part of that gap, so the gap's stretch is cut where the constant stops or
// begins, a day only the request deleted states. `old`: as releases before 0.7.0 wrote the entry,
// with nothing that gives the day; cut on both sides, it named nothing at all.
describe.each(
  (["stops", "begins", "stops and begins again"] as const).flatMap((edge) =>
    HOW.flatMap((how) => [false, true].map((old) => [edge, how, old] as const)),
  ),
)("a waiting write over a gap cut where a constant %s, %s, old %s", (edge, how, old) => {
  it(
    "the entry goes with the request that stated the day",
    async () => {
      if (old) endsMayBeUnnamed("entries as releases before 0.7.0 wrote them");
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said one", "2026-10-01", { amount: "1" });
      await say("we said two", { valid_from: "2026-01-01", set: { amount: "2" } });
      const [{ op: two }] = await rows("SELECT max(op) AS op FROM log_events");
      await say("we said secretword", {
        ...{
          stops: { valid_from: "2026-05-05", valid_to: "2026-10-01" },
          begins: { valid_from: "2026-01-01", valid_to: "2026-05-05" },
          "stops and begins again": { valid_from: "2026-05-05", valid_to: "2026-07-07" },
        }[edge],
        set: { owner: "dora" },
      });
      await draft([budget([AMOUNT, FILLED])]);
      const three = await w("we said three", [
        {
          table: "budget",
          entity,
          ver,
          intent: "update",
          valid_from: "2026-02-02",
          valid_to: "2026-12-12",
          set: { amount: "3" },
        },
      ]);
      const waiting = three.ops[0].fields.amount[0].item;
      expect(three.ops[0].fields.amount[0].result).toBe("awaiting");

      constantsNamedForTests(old);
      try {
        // By another, who has not read the item: it is given again, not closed.
        await w("we said back", [{ table: "budget", entity, revert: { undo: Number(two) } }], B);
        for (const { id } of await rows(
          "SELECT id FROM pending_items WHERE state = 'open' AND id <> $1",
          [waiting],
        )) {
          const i: Any = await pending(s.store, ctx(B), { id } as never);
          await resolve(s.store, ctx(B), {
            id,
            item_ver: i.item_ver,
            decision: "confirm",
          } as never);
        }
      } finally {
        constantsNamedForTests(false);
      }
      // The entry in question is there, as the case has it.
      const entries = (
        await rows<{ body: string }>(
          `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.type = 'item.refreshed' AND c.path LIKE 'impact/%'`,
        )
      ).map((x) => JSON.parse(x.body));
      const cut = entries.filter((x) => Object.values(x.valid ?? {}).includes("2026-05-05"));
      expect(cut).toHaveLength(1);
      expect(cut[0]).toMatchObject({ field: expect.any(String), gap: true });
      const [{ event }] = await rows(
        `SELECT e.seq AS event FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE e.type = 'write.base' AND c.path LIKE 'fields/%' AND c.body LIKE '%dora%'`,
      );
      expect((cut[0].deps ?? []).some((d: Any) => d.event === Number(event))).toBe(!old);
      if (old && edge === "stops and begins again") expect(cut[0].deps ?? []).toEqual([]);

      const before = await shown();
      const d = await drop("secretword");
      await finish(how, d.id, ["secretword", "dora", "2026-05-05", "2026-07-07"]);
      if (how === "cancelled") expect(await shown()).toEqual(before);
    },
    T,
  );
});

// Two deletions one after the other: the first gives a waiting write's entries again, one of them a
// stretch without a value between two constants, both of whose ends the second one's request stated.
// `old`: the entry as releases before 0.7.0 worked it out, with no `deps`.
describe.each([false, true])("an entry the first of two deletions gave, old %s", (old) => {
  it.each(["executed", "cancelled"] as const)(
    "goes with the second, the first %s",
    async (first) => {
      if (old) endsMayBeUnnamed("entries as releases before 0.7.0 worked them out");
      await draft([budget([AMOUNT, text("owner"), text("note")])]);
      const seen = await start("we said wordone", "2020-05-02", { amount: "1" });
      await say("we said two", {
        valid_from: "2020-09-01",
        valid_to: "2020-11-21",
        set: { owner: "bo" },
      });
      await say("we said three", {
        valid_from: "2020-07-25",
        valid_to: "2020-09-04",
        set: { amount: "3", note: null },
      });
      await say(
        "we said wordfour",
        { valid_from: "2021-02-12", valid_to: "2021-03-25", set: { owner: "dora", note: "n" } },
        seen,
      );
      await say("we said five", {
        valid_from: "2020-07-29",
        valid_to: "2021-03-27",
        set: { amount: "5", note: null },
      });
      await draft([budget([AMOUNT, FILLED, text("note")])]);
      const before = await shown();
      constantsNamedForTests(old);
      let one: Any;
      try {
        one = await drop("wordone");
      } finally {
        constantsNamedForTests(false);
      }
      const bodies = (
        await rows<{ body: string }>(
          "SELECT body FROM log_content WHERE path LIKE 'impact/%' AND body LIKE '%2021-02-12%'",
        )
      ).map((x) => JSON.parse(x.body));
      expect(bodies.some((x) => x.gap === true && ((x.deps ?? []).length === 0) === old)).toBe(
        true,
      );

      const two = await drop("wordfour");
      await same();
      await end(first, one.id);
      await same();
      await end("executed", two.id);
      expect(await holding(["wordfour", "dora", "2021-02-12", "2021-03-25"])).toEqual([]);
      if (first === "executed") expect(await holding(["wordone", "2020-05-02"])).toEqual([]);
      await same();
      expect(before.length).toBeGreaterThan(0);
    },
    T,
  );
});

// A stretch the constant fills begins where a kept request emptied the field. The value it emptied
// deleted, that request has nothing left to do and its contribution is dropped, but the day is still
// its own: the entries the deletion gives again name it, and go with it when it is deleted too.
describe("a constant's day stated by a write a deletion leaves with nothing to do", () => {
  it.each([
    ["both pending", "executed"],
    ["both pending", "cancelled"],
    ["the first carried out", "executed"],
  ] as const)(
    "the entries given again go with that write's request, %s, the first %s",
    async (when, first) => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said one", "2020-08-28", { amount: "1" });
      await say("we said secretword", {
        valid_from: "2020-12-28",
        valid_to: "2021-03-19",
        set: { owner: "dora" },
      });
      await say("we said wordtwo", { valid_from: "2021-02-08", set: { owner: null } });
      for (const { id } of await rows("SELECT id FROM pending_items WHERE state = 'open'")) {
        const i: Any = await pending(s.store, ctx(), { id } as never);
        await resolve(s.store, ctx(), { id, item_ver: i.item_ver, decision: "confirm" } as never);
      }
      await draft([budget([AMOUNT, FILLED])]);
      const read: Any = await query(s.store, ctx(), { table: "budget", entity } as never);
      nowSeen(read.rows[0].ver);
      await say("we said three", {
        valid_from: "2021-01-07",
        valid_to: "2021-03-29",
        set: { owner: "eve" },
      });

      const [gave] = await rows<{ seq: number }>(
        `SELECT e.seq::int AS seq FROM log_events e JOIN log_content c ON c.seq = e.op
         WHERE e.type = 'write.base' AND c.path = 'ops/0/valid' AND c.body LIKE '%2020-12-28%'`,
      );
      expect(gave).toBeDefined();
      const one = await drop("secretword");
      const again = (
        await rows<{ body: string }>(
          `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.type = 'item.refreshed' AND c.path ~ '^(current|impact)/' AND c.body LIKE '%2021-02-08%'`,
        )
      ).map((x) => JSON.parse(x.body));
      expect(again.length).toBeGreaterThan(0);
      await same();
      const [two] = await rows<{ seq: number }>(
        `SELECT e.seq::int AS seq FROM log_events e JOIN log_content c ON c.seq = e.op
         WHERE e.type = 'write.base' AND c.path = 'ops/0/valid' AND c.body LIKE '%2021-02-08%'`,
      );
      if (when === "both pending") {
        const next = await drop("wordtwo");
        await same();
        await end(first, one.id);
        await same();
        await end("executed", next.id);
        expect(await holding(["wordtwo", "2021-02-08"])).toEqual([]);
        await same();
      } else {
        await end(first, one.id);
        expect(await holding(["secretword", "dora", "2020-12-28", "2021-03-19"])).toEqual([]);
        // A row a deletion was carried out on: refused whole in this version (07-scope-v1 «7. Deletion»).
        await expect(drop("wordtwo")).rejects.toMatchObject({
          detail: { kind: "executed_deletion_on_row" },
        });
      }
      for (const x of again) {
        expect(x.deps).toContainEqual(expect.objectContaining({ event: two?.seq }));
        expect(x.deps).not.toContainEqual(expect.objectContaining({ event: gave?.seq }));
      }
    },
    T,
  );
});

// Two pending deletions that take one constant by the same contribution: a request with two sources,
// each deletion one of them, the second another request as well. In any order of cancelling and
// carrying out, what one carried out deleted is gone, and with both cancelled all is as it was.
describe.each([
  ["executed", "executed"],
  ["executed", "cancelled"],
  ["cancelled", "executed"],
  ["cancelled", "cancelled"],
] as const)("two deletions of the request stating a constant's day, %s and %s", (one, two) => {
  it.each(["in order", "the second ended first"] as const)(
    "%s",
    async (order) => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said keepone", "2026-01-01", { amount: "1" });
      const both = await w(
        "",
        [
          {
            table: "budget",
            entity,
            ver,
            intent: "update",
            valid_from: "2026-03-02",
            valid_to: "2026-04-03",
            set: { owner: "dora" },
          },
        ],
        USER,
        [
          { kind: "user_message", text: "we said secretword" },
          { kind: "user_message", text: "we said againword" },
        ],
      );
      nowSeen(both.ops[0].ver);
      await say("we said otherword", {
        valid_from: "2026-06-05",
        valid_to: "2026-07-06",
        set: { owner: "emil" },
      });
      await draft([budget([AMOUNT, FILLED])]);
      const before = await shown();
      const a = await drop("secretword");
      const b = await drop("againword", "otherword");
      expect([a.fills, b.fills]).toEqual([2, 3]);
      const ends = [
        [one, a],
        [two, b],
      ] as const;
      for (const [how, d] of order === "in order" ? ends : [...ends].reverse()) {
        await same();
        // Not in this version: the table was switched since the row was written (07-scope-v1 §7).
        if (how === "cancelled" && one === "executed" && d === b && order === "in order")
          await expect(end(how, d.id)).rejects.toThrow(
            /a deletion carried out touched, its table changed by a schema switch/,
          );
        else await end(how, d.id);
      }
      await same();
      const first = ["dora", "2026-03-02", "2026-04-03"];
      const second = ["otherword", "emil", "2026-06-05", "2026-07-06"];
      const gone = [
        ...(one === "executed" || two === "executed" ? first : []),
        ...(one === "executed" ? ["secretword"] : []),
        ...(two === "executed" ? ["againword", ...second] : []),
      ];
      expect(await holding(gone)).toEqual([]);
      if (gone.length === 0) expect(await shown()).toEqual(before);
    },
    T,
  );
});

// A log of a release before 0.7.0: the constant of a second switch names the constant of the first
// where it begins or ends at it.
describe.each(HOW)("a constant that names another constant, the deletion %s", (how) => {
  it(
    "goes with the request that stated the day they share",
    async () => {
      endsMayBeUnnamed("constants as releases before 0.7.0 recorded them");
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said keepone", "2026-01-01", { amount: "1", owner: "ann" });
      await say("we said keeptwo", { valid_from: "2026-01-15", set: { owner: null } });
      await say("we said secretword", { valid_from: "2026-03-02", set: { owner: "dora" } });
      await draft([budget([AMOUNT, FILLED])]);
      await draft([budget([AMOUNT, text("owner")])]);
      // Emptied up to the day the first constant stops at.
      await say("we said keepthree", { valid_from: "2026-02-20", set: { owner: null } });
      constantsNamedForTests(true);
      try {
        await draft([budget([AMOUNT, FILLED])]);
      } finally {
        constantsNamedForTests(false);
      }
      const named = await rows(
        `SELECT 1 FROM block_deps d JOIN log_content c ON c.seq = d.dep_event
         WHERE d.path LIKE 'backfill/%' AND c.path LIKE 'backfill/%'`,
      );
      expect(named.length).toBeGreaterThan(0);
      const before = await shown();
      const d = await drop("secretword");
      await finish(how, d.id, ["secretword", "dora", "2026-03-02"]);
      if (how === "cancelled") expect(await shown()).toEqual(before);
    },
    T,
  );
});

// What takes effect over such a gap at once, acknowledged (a write with every required field, or an
// undo of the undo that left the gap): `ack/<j>` of its event keeps the stretch it overwrote, which
// ends where the constant stops or begins. `old`: as releases before
// 0.7.0 wrote it, with nothing that gives the day.
describe.each(
  (["stops", "begins", "stops and begins again"] as const).flatMap((edge) =>
    HOW.flatMap((how) => [false, true].map((old) => [edge, how, old] as const)),
  ),
)("an acknowledged write over a gap cut where a constant %s, %s, old %s", (edge, how, old) => {
  it.each(["a write", "an undo of the undo"] as const)(
    "what %s says it overwrote goes with the request that stated the day",
    async (by) => {
      if (old) endsMayBeUnnamed("blocks as releases before 0.7.0 wrote them");
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said one", "2026-10-01", { amount: "1" });
      await say("we said two", { valid_from: "2026-01-01", set: { amount: "2" } });
      const [{ op: two }] = await rows("SELECT max(op) AS op FROM log_events");
      await say("we said secretword", {
        ...{
          stops: { valid_from: "2026-05-05", valid_to: "2026-10-01" },
          begins: { valid_from: "2026-01-01", valid_to: "2026-05-05" },
          "stops and begins again": { valid_from: "2026-05-05", valid_to: "2026-07-07" },
        }[edge],
        set: { owner: "dora" },
      });
      await draft([budget([AMOUNT, FILLED])]);
      await w("we said back", [{ table: "budget", entity, revert: { undo: Number(two) } }]);
      const [{ op: back }] = await rows("SELECT max(op) AS op FROM log_events");
      for (const { id } of await rows("SELECT id FROM pending_items WHERE state = 'open'")) {
        const i: Any = await pending(s.store, ctx(), { id } as never);
        await resolve(s.store, ctx(), { id, item_ver: i.item_ver, decision: "confirm" } as never);
      }
      const now: Any = await query(s.store, ctx(), { table: "budget", entity } as never);
      constantsNamedForTests(old);
      try {
        const op =
          by === "a write"
            ? {
                intent: "update",
                valid_from: "2026-02-02",
                valid_to: "2026-12-12",
                set: { amount: "3", owner: "emil" },
              }
            : { revert: { undo: Number(back) } };
        await w("we said three", [
          { table: "budget", entity, ver: now.rows[0].ver, acknowledge: ["overwrite"], ...op },
        ]);
      } finally {
        constantsNamedForTests(false);
      }
      const acks = (
        await rows<{ body: string }>(
          "SELECT body FROM log_content WHERE path LIKE 'ack/%' AND body LIKE '%2026-05-05%'",
        )
      ).map((x) => JSON.parse(x.body));
      const [{ event }] = await rows(
        `SELECT e.seq AS event FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE e.type = 'write.base' AND c.path LIKE 'fields/%' AND c.body LIKE '%dora%'`,
      );
      const unnamed = acks.filter((x) => !x.deps.some((d: Any) => d.event === Number(event)));
      expect(acks.length).toBeGreaterThan(0);
      expect(unnamed.length > 0).toBe(old);

      const before = await shown();
      const d = await drop("secretword");
      await finish(how, d.id, ["secretword", "dora", "2026-05-05", "2026-07-07"]);
      if (how === "cancelled") expect(await shown()).toEqual(before);
    },
    T,
  );
});

// A write by one who had not seen the last change, into a gap that ends where a constant begins: its
// own interval (`span/…`) is what stops there. `old`: as releases before 0.7.0 wrote it, naming
// nothing. Found by a random search over whole histories.
describe.each([false, true])("a stale write that stops where a constant does, old %s", (old) => {
  const history = async () => {
    if (old) endsMayBeUnnamed("blocks as releases before 0.7.0 wrote them");
    await draft([budget([AMOUNT, text("owner")])]);
    const seen = await start("we said one", "2026-10-01", { amount: "1" });
    await say("we said two", { valid_from: "2026-01-01", set: { amount: "2" } });
    const [{ op: two }] = await rows("SELECT max(op) AS op FROM log_events");
    await say("we said secretword", {
      valid_from: "2026-05-05",
      valid_to: "2026-07-07",
      set: { owner: "dora" },
    });
    await draft([budget([AMOUNT, FILLED])]);
    await w("we said back", [{ table: "budget", entity, revert: { undo: Number(two) } }]);
    for (const { id } of await rows("SELECT id FROM pending_items WHERE state = 'open'")) {
      const i: Any = await pending(s.store, ctx(), { id } as never);
      await resolve(s.store, ctx(), { id, item_ver: i.item_ver, decision: "confirm" } as never);
    }
    constantsNamedForTests(old);
    try {
      await say("we said keepone", { valid_from: "2026-01-09", set: { amount: "3" } }, seen);
    } finally {
      constantsNamedForTests(false);
    }
    const spans = (
      await rows<{ body: string }>(
        `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE e.type = 'write.base' AND c.path LIKE 'span/%' AND c.body LIKE '%2026-01-09%'`,
      )
    ).map((x) => JSON.parse(x.body));
    const cut = spans.filter((x) => (x.valid ?? x.seen_valid)?.to === "2026-05-05");
    expect(cut).toHaveLength(1);
    expect((cut[0].deps ?? []).length === 0).toBe(old);
  };

  it.each(HOW)(
    "its interval goes with the request that stated the day and is given again, %s",
    async (how) => {
      await history();
      const before = await shown();
      const d = await drop("secretword");
      await finish(how, d.id, ["secretword", "dora", "2026-05-05", "2026-07-07"]);
      if (how === "cancelled") expect(await shown()).toEqual(before);
    },
    T,
  );

  // A day a contribution that stays stated too is no day left behind: the safeguard, on its own here
  // when the rule is off, does not refuse over it.
  it.runIf(old).each([
    ["on", "executed"],
    ["on", "cancelled"],
    ["off", "executed"],
    ["off", "cancelled"],
  ] as const)(
    "a write that stays stated the same days: the deletion goes through, the rule %s, %s",
    async (rule, how) => {
      await history();
      await say("we said keeptwo", {
        valid_from: "2026-05-05",
        valid_to: "2026-07-07",
        set: { amount: "4", owner: "eve" },
      });
      const before = await shown();
      unsaidDaysOffForTests(rule === "off");
      try {
        const d = await drop("secretword");
        await finish(how, d.id, ["secretword", "dora"]);
      } finally {
        unsaidDaysOffForTests(false);
      }
      if (how === "cancelled") expect(await shown()).toEqual(before);
    },
    T,
  );

  // The other write that stated the days is going too: they do not stay by it.
  it.runIf(old).each(["on", "off"] as const)(
    "the other write that stated the days is in a pending deletion, the rule %s",
    async (rule) => {
      await history();
      await say("we said keeptwo", {
        valid_from: "2026-05-05",
        valid_to: "2026-07-07",
        set: { amount: "4", owner: "eve" },
      });
      // Off for both: the first deletion would list the block for its own day, and it would go with it.
      unsaidDaysOffForTests(rule === "off");
      try {
        const other = await drop("keeptwo");
        if (rule === "off") {
          await expect(drop("secretword")).rejects.toMatchObject({
            detail: { kind: "day_without_source", row: entity },
          });
          return;
        }
        const d = await drop("secretword");
        await finish("executed", other.id, ["keeptwo"]);
        await finish("executed", d.id, ["secretword", "dora", "2026-05-05", "2026-07-07"]);
      } finally {
        unsaidDaysOffForTests(false);
      }
    },
    T,
  );

  // The safeguard, for a kind of block the rule would miss: refused, never carried out with the day
  // left in the log.
  it.runIf(old)(
    "were it not found, the deletion is refused whole",
    async () => {
      await history();
      const [{ n: events }] = await rows("SELECT count(*) AS n FROM log_events");
      unsaidDaysOffForTests(true);
      try {
        await expect(drop("secretword")).rejects.toMatchObject({
          detail: { reason: "not_implemented", kind: "day_without_source", row: entity },
        });
      } finally {
        unsaidDaysOffForTests(false);
      }
      expect((await rows("SELECT count(*) AS n FROM log_events"))[0].n).toBe(events);
    },
    T,
  );
});

// A conflict taken back to its previous value stops where the constant did, at a day a kept write
// states too. The constant goes with the deletion; the day is still said, so a value written over it
// since stays from that day on (03-deletion «Carried values»).
it.each(HOW)(
  "taken back up to a day a constant and a kept write gave: the later value stays after it, the deletion %s",
  async (how) => {
    await draft([budget([text("amount"), text("owner")])]);
    await start("we said one", "2026-11-07", { amount: "1" });
    const first = ver;
    const over = { acknowledge: ["overwrite"] };
    await say("we said two", {
      valid_from: "2026-10-10",
      valid_to: "2026-11-03",
      set: { amount: "2" },
      ...over,
    });
    await say("we said secretword", {
      valid_from: "2026-10-01",
      valid_to: "2026-10-10",
      set: { amount: "3" },
      ...over,
    });
    await draft([budget([text("amount"), FILLED])]);
    const seen: Any = await query(s.store, ctx(), { table: "budget", entity } as never);
    nowSeen(seen.rows[0].ver);
    await say("we said five", {
      valid_from: "2026-10-20",
      valid_to: "open",
      set: { amount: "5", owner: "eve" },
      ...over,
    });
    await say("we said six", { valid_from: "2026-10-15", set: { amount: "6" } }, first, B);
    const [open] = await rows("SELECT id FROM pending_items WHERE state = 'open'");
    const item: Any = await pending(s.store, ctx(), { id: open.id } as never);
    expect(item.target.spans).toMatchObject([{ valid_from: "2026-10-15", valid_to: "2026-11-03" }]);
    await resolve(s.store, ctx(), {
      id: open.id,
      item_ver: item.item_ver,
      decision: "take_previous",
    } as never);
    const before = await shown();
    const d = await drop("secretword");
    expect(await shown()).toContain("2026-11-03.. 5 eve");
    await finish(how, d.id, ["secretword", "2026-10-01"]);
    if (how === "cancelled") expect(await shown()).toEqual(before);
    else expect(await shown()).toContain("2026-11-03.. 5 eve");
  },
  T,
);

// The conflicting write read a version where only the constant ends at 11-03, the first day of a
// revoke; what was put back stops there, the constant gone. Undoing the undo that gave the stretch
// back then judges a row whose blocks the deletion cleared: refused in this version (07-scope-v1).
async function putBack(kept: boolean) {
  await draft([budget([text("amount"), text("owner")])]);
  if (kept) await start("we said kept", "2026-12-01", { amount: "7" });
  const valid = { valid_from: "2026-10-01", ...(kept ? { valid_to: "2026-12-01" } : {}) };
  const secret = { ...valid, set: { amount: "1" }, acknowledge: ["overwrite"] };
  if (kept) await say("we said secretword", secret);
  else await start("we said secretword", "2026-10-01", { amount: "1" });
  const first = ver;
  const op = async (more: object, seen = ver): Promise<Any> => {
    const r: Any = await w("a change", [{ table: "budget", entity, ver: seen, ...more }]);
    if (r.ops[0].ver !== undefined) nowSeen(r.ops[0].ver);
    return r;
  };
  const current = async () => {
    const r: Any = await query(s.store, ctx(), { table: "budget", entity } as never);
    return r.rows[0].ver as string;
  };
  await op({ intent: "revoke", valid_from: "2026-11-03", valid_to: "2026-11-07" });
  await draft([budget([text("amount"), FILLED])]);
  nowSeen(await current());
  const gone = await op({ intent: "revoke" });
  const back = await op({ revert: { undo: gone.seq } });
  await say("we said nine", { valid_from: "2026-11-01", set: { amount: "9" } }, first, B);
  const [open] = await rows("SELECT id FROM pending_items WHERE state = 'open'");
  const item: Any = await pending(s.store, ctx(), { id: open.id } as never);
  await resolve(s.store, ctx(), {
    id: open.id,
    item_ver: item.item_ver,
    decision: "take_previous",
  } as never);
  const before = await current();
  return {
    op,
    current,
    before,
    undo: { revert: { undo: back.seq, include_later: true }, acknowledge: ["overwrite"] },
  };
}

it.each(HOW)(
  "put back up to a day a constant and a revoke gave, then the undo before it undone, the deletion %s",
  async (how) => {
    const { op, current, undo } = await putBack(false);
    const d = await drop("secretword");
    await finish(how, d.id, ["secretword", "2026-10-01"]);
    const shownBefore = await shown();
    // What the decision put back is a later change again, which waits for the user.
    const r = await op(undo, await current());
    expect(r.ops[0].undo.reverted_later).toEqual([expect.objectContaining({ fields: ["*"] })]);
    expect(r.pending).toEqual([expect.objectContaining({ reason: "undo_includes_later" })]);
    expect(await shown()).toEqual(shownBefore);
    const { id, item_ver } = r.pending[0];
    const c: Any = await resolve(s.store, ctx(), { id, item_ver, decision: "confirm" } as never);
    nowSeen(c.write.ops[0].ver);
    expect(c.write.ops[0].fields["*"]).toEqual([
      { result: "applied", valid: { valid_from: null, valid_to: null } },
    ]);
    expect(await shown()).toEqual([]);
    const again = await op({ revert: { undo: c.write.seq }, acknowledge: ["overwrite"] });
    expect(again.pending).toEqual([]);
    expect(await shown()).toEqual(shownBefore);
  },
  T,
);

// Still in its grace period, the deletion keeps the undo from being decided, whatever version it
// read; the row reads the same before it, after it, and once the deletion is carried out.
it(
  "the undo while the deletion is pending is refused, with the current ver and an earlier one",
  async () => {
    const { op, current, before, undo } = await putBack(true);
    const d = await drop("secretword");
    const count = async () => (await rows("SELECT count(*) AS n FROM log_events"))[0].n;
    const [events, read] = [await count(), await shown()];
    const now = await current();
    expect(now).not.toBe(before);
    for (const seen of [now, before])
      await expect(op(undo, seen)).rejects.toMatchObject({
        code: "invalid_argument",
        detail: { reason: "pending_deletion_target", deletions: [d.id] },
      });
    expect(await count()).toBe(events);
    expect(await shown()).toEqual(read);
    await finish("executed", d.id, ["secretword", "2026-10-01"]);
    expect(await shown()).toEqual(read);
  },
  T,
);

// The fourth write, on another field, gives the entity a value from 11-07 on, where the conflict is
// then taken back up to. The constant's stretch from there rests on that write by way of what was put
// back (03-deletion «Other»): the switch records it, and the stretch goes with it.
it.each(HOW)(
  "a constant from where a previous value was put back up to goes with whoever gave that day, the deletion %s",
  async (how) => {
    await draft([budget([text("amount"), text("owner")])]);
    await start("we said one", "2026-10-01", { owner: "dora" });
    const first = ver;
    const off = { intent: "revoke", valid_from: "2026-11-03", valid_to: "2026-11-09" };
    const r: Any = await w("off for days", [{ table: "budget", entity, ver, ...off }]);
    nowSeen(r.ops[0].ver);
    const stale = { valid_from: "2026-11-05", valid_to: "2026-11-07", set: { owner: "eve" } };
    await say("we said two", stale, first, B);
    const [open] = await rows("SELECT id FROM pending_items WHERE state = 'open'");
    await say("we said secretword", {
      valid_from: "2026-11-07",
      valid_to: "2026-11-09",
      set: { amount: "4" },
      acknowledge: ["overwrite"],
    });
    const [gave] = await rows(
      "SELECT max(seq)::int AS seq FROM log_content WHERE path = 'fields/f1/0'",
    );
    const item: Any = await pending(s.store, ctx(), { id: open.id } as never);
    await resolve(s.store, ctx(), {
      id: open.id,
      item_ver: item.item_ver,
      decision: "take_previous",
    } as never);
    await draft([budget([text("amount"), FILLED])]);
    const [fill] = (await fills()).map((x) => JSON.parse(x.body));
    expect(fill.valid).toEqual({ from: "2026-11-07", to: "2026-11-09" });
    expect(fill.deps).toContainEqual({ event: gave.seq, field: "f1", k: 0 });
    const before = await shown();
    const d = await drop("secretword");
    const left = before.filter((x) => !x.startsWith("2026-11-07"));
    expect(left).toHaveLength(before.length - 1);
    expect(await shown()).toEqual(left);
    await finish(how, d.id, ["secretword"]);
    expect(await shown()).toEqual(how === "cancelled" ? before : left);
  },
  T,
);

// Two writes said the same of the same days, and the constant's stretch ends where an undo then put
// the row back, up to the first's last day. Whichever goes first, once both are carried out the days
// only they said are nowhere: no table of the database and no line of an export.
it.each([
  ["the one that repeated first", [["secretword"], ["othersecret"]]],
  ["the one repeated first", [["othersecret"], ["secretword"]]],
  ["both at once", [["othersecret", "secretword"]]],
])(
  "days only deleted writes said are left nowhere, %s",
  async (_, order) => {
    await draft([budget([text("amount"), text("owner")])]);
    await start("we said one", "2026-10-01", { owner: "dora" });
    const off = { intent: "revoke", valid_from: "2026-11-05", valid_to: "2026-11-11" };
    const r: Any = await w("off for days", [{ table: "budget", entity, ver, ...off }]);
    nowSeen(r.ops[0].ver);
    const span = { valid_from: "2026-11-01", valid_to: "2026-11-07", set: { amount: "2" } };
    for (const words of ["we said othersecret", "we said secretword"])
      await say(words, { ...span, acknowledge: ["overwrite"] });
    const q: Any = await query(s.store, ctx(), { table: "budget", entity } as never);
    nowSeen(q.rows[0].ver);
    await w("back", [
      { table: "budget", entity, ver, revert: { undo: r.seq }, acknowledge: ["overwrite"] },
    ]);
    await draft([budget([text("amount"), FILLED])]);
    const exported = async (): Promise<string> => {
      let out = "";
      await s.store.read((tx) =>
        writeExport(
          tx,
          { includePendingDeletion: true, exportedAt: now() as never },
          async (line) => {
            out += line;
          },
        ),
      );
      return out;
    };
    const DAYS = ["2026-11-01", "2026-11-07"];
    expect((await fills()).map((x) => JSON.parse(x.body).valid)).toEqual([
      { from: "2026-11-05", to: "2026-11-07" },
    ]);
    for (const day of DAYS) expect(await exported()).toContain(day);
    for (const words of order) {
      const d = await drop(...words);
      await finish("executed", d.id, words);
    }
    expect(await fills()).toEqual([]);
    expect(await holding(DAYS)).toEqual([]);
    for (const day of DAYS) expect(await exported()).not.toContain(day);
  },
  T,
);
