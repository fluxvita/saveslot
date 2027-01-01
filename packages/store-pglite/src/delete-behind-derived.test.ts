// A stored derived table that reads a field a schema switch filled a constant into follows the
// switch, in its operation (06-derived «How they are filled at a schema switch»; 09-event-format
// §4.5). One that a release before 0.7.3 left as it was is computed whole by a deletion on its base
// table and by a cancellation, so that nothing deleted stays in a group no row is in any more, and
// the log replays. Fictional data.

import {
  applyEvents,
  loadRsql,
  query,
  readEvents,
  readTail,
  repairValues,
  restoreTenant,
} from "@fluxvita/saveslot-kernel";
import { filledRowsForTests, fillsNotFollowedForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import {
  AMOUNT,
  type Any,
  anchor,
  budget,
  confirm,
  ctx,
  draft,
  end,
  FILLED,
  HOW,
  holding,
  type Kind,
  now,
  preview,
  rows,
  s,
  same,
  T,
  TENANT,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants(false);
beforeAll(async () => {
  await loadRsql();
}, T);
afterEach(() => fillsNotFollowedForTests(false));
/** `step` as a release before 0.7.3 did it. */
const asBefore = async <R>(step: () => Promise<R>): Promise<R> => {
  fillsNotFollowedForTests(true);
  try {
    return await step();
  } finally {
    fillsNotFollowedForTests(false);
  }
};

const tally = (sql: string, ...fields: string[]) => ({
  name: "tally",
  kind: "derived",
  description: "sums",
  rule: { sql, time_dependency: "none" },
  fields: fields.map((name) => ({ name, description: name })),
});
const BY_OWNER = tally("SELECT owner, count(*) AS n FROM budget GROUP BY owner", "owner", "n");
const BY_NOTE = tally("SELECT note, count(*) AS n FROM budget GROUP BY note", "note", "n");
const MAX_BY_NOTE = tally("SELECT note, max(owner) AS n FROM budget GROUP BY note", "note", "n");
const WHOLE = tally("SELECT count(owner) AS n FROM budget", "n");
const HAVING = tally(
  "SELECT note, count(*) AS n FROM budget GROUP BY note HAVING count(owner) = 0",
  "note",
  "n",
);
/** What each gives of the two rows, before the constant and with it, and once the first is deleted. */
const RULES: readonly [string, Any, { was: Any[]; is: Any[]; left: Any[]; writes: number }][] = [
  [
    "grouped by the field",
    BY_OWNER,
    {
      was: [
        { owner: "ann", n: "1" },
        { owner: null, n: "1" },
      ],
      is: [
        { owner: "ann", n: "1" },
        { owner: "unset", n: "1" },
      ],
      left: [{ owner: "unset", n: "1" }],
      writes: 2,
    },
  ],
  [
    "the field aggregated",
    MAX_BY_NOTE,
    {
      was: [
        { note: "n1", n: null },
        { note: "n2", n: "ann" },
      ],
      is: [
        { note: "n1", n: "unset" },
        { note: "n2", n: "ann" },
      ],
      left: [{ note: "n1", n: "unset" }],
      writes: 1,
    },
  ],
  [
    "the table in one row",
    WHOLE,
    { was: [{ n: "1" }], is: [{ n: "2" }], left: [{ n: "1" }], writes: 1 },
  ],
  ["HAVING on the field", HAVING, { was: [{ note: "n1", n: "1" }], is: [], left: [], writes: 1 }],
  [
    "the field not read",
    BY_NOTE,
    {
      was: [
        { note: "n1", n: "1" },
        { note: "n2", n: "1" },
      ],
      is: [
        { note: "n1", n: "1" },
        { note: "n2", n: "1" },
      ],
      left: [{ note: "n1", n: "1" }],
      writes: 0,
    },
  ],
];

// A state table's derived table is computed when read: nothing is stored to be behind.
describe.each(["none", "event"] as const)("a table of kind %s", (kind: Kind) => {
  const put = (word: string, set: Any) =>
    w(`we said ${word}`, [
      {
        table: "budget",
        intent: "insert",
        set: { ...set, ...(kind === "event" ? { on: "2026-01-02" } : {}) },
      },
    ]);
  const written = async (derived: Any) => {
    await draft([budget([AMOUNT, text("owner"), text("note")], kind), derived]);
    // The one deleted first: a replay looks again at the groups written since.
    await put("goneword", { amount: "secret2", note: "n2", owner: "ann" });
    return (await put("keepword", { amount: "a1", note: "n1" })).ops[0];
  };
  const filled = (derived: Any) => draft([budget([AMOUNT, FILLED, text("note")], kind), derived]);
  /** Two rows, only the first of which gives `owner`; then `owner` made required, with a constant. */
  const made = async (derived: Any, how: "followed" | "left" = "left") => {
    const keep = await written(derived);
    await (how === "left" ? asBefore(() => filled(derived)) : filled(derived));
    return keep;
  };
  const read = async () =>
    ((await query(s.store, ctx(), { table: "tally" } as never)) as Any).rows
      .map((x: Any) => x.values)
      .sort((a: Any, b: Any) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  const sorted = (x: readonly Any[]) =>
    [...x].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  /** Every derived table is what its rule gives. */
  const right = async () => expect((await repairValues(s.store, ctx())).wrong).toEqual([]);
  /** What `values.repair` finds put right, and nothing left. */
  const repaired = async () => {
    const x: Any = await repairValues(s.store, ctx());
    if (x.wrong.length > 0) await repairValues(s.store, ctx(), { confirm: x.confirm } as never);
    await right();
  };
  /** The log as a backup has it, and the store put back to it. */
  const copied = () =>
    s.store.read(async (tx) => ({
      events: (await tx.query("SELECT * FROM log_events ORDER BY seq")).rows,
      content: (await tx.query("SELECT * FROM log_content ORDER BY seq, path")).rows,
      upto: (await readTail(tx))?.seq ?? 0,
    }));
  const putBack = async (taken: Awaited<ReturnType<typeof copied>>) => {
    await s.reset();
    await s.store.write(async (tx) => {
      await insertRows(tx, "log_events", taken.events as never);
      await insertRows(tx, "log_content", taken.content as never);
      await applyEvents(tx, await readEvents(tx, 1 as never, taken.upto as never));
    });
  };
  /** The derived writes of the last operation holding a `type`: emptied or not, with a key or not. */
  const writesOf = async (type: string) =>
    (
      await rows(
        `SELECT c.body, EXISTS (SELECT 1 FROM log_content k WHERE k.seq = e.seq AND k.path = 'key') AS key
         FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
         WHERE e.type = 'write.derived' AND e.op = (SELECT max(op) FROM log_events WHERE type = $1)
         ORDER BY e.seq`,
        [type],
      )
    ).map((x) => ({ emptied: JSON.parse(x.body).emptied as boolean, key: x.key as boolean }));
  const deleted = async (handle = "dc_1") => {
    const d = await confirm(await preview("goneword"), handle);
    await right();
    await same();
    await end("executed", d.deletion.id);
    expect(await holding(["secret2", "goneword"])).toEqual([]);
    await right();
    await same();
  };

  it.each(RULES)(
    "the switch computes it again, and records what changed: %s",
    async (_what, rule, { was, is, left, writes }) => {
      await written(rule);
      expect(await read()).toEqual(sorted(was));
      await filled(rule);
      expect(await read()).toEqual(sorted(is));
      await right();
      const of = await writesOf("schema.switched");
      expect(of).toHaveLength(writes);
      // Only the group no row was in before is registered.
      expect(of.filter((x) => x.key)).toHaveLength(rule === BY_OWNER ? 1 : 0);
      await same();
      await deleted();
      expect(await read()).toEqual(sorted(left));
    },
    T,
  );

  it.each(RULES.flatMap(([what, rule, x]) => HOW.map((how) => [what, how, rule, x] as const)))(
    "left behind by an earlier release: put right by the deletion (%s, %s)",
    async (_what, how, rule, { was, is, left }) => {
      await made(rule);
      expect(await read()).toEqual(sorted(was));
      const d = await confirm(await preview("goneword"));
      expect(await read()).toEqual(sorted(left));
      await right();
      await same();
      await end(how, d.deletion.id);
      expect(await read()).toEqual(sorted(how === "executed" ? left : is));
      if (how === "executed") expect(await holding(["secret2", "goneword"])).toEqual([]);
      await right();
      await same();
    },
    T,
  );

  it.each([
    ["followed", BY_OWNER],
    ["left", BY_OWNER],
    ["followed", MAX_BY_NOTE],
    ["left", MAX_BY_NOTE],
  ] as const)(
    "required from the start, made optional, left out, then required again with a constant (%s)",
    async (how, rule) => {
      const required = text("owner", { required: true });
      await draft([budget([AMOUNT, required, text("note")], kind), rule]);
      await put("goneword", { amount: "secret2", note: "n2", owner: "ann" });
      const [keep] = (await put("keepword", { amount: "a1", note: "n1", owner: "bob" })).ops;
      await draft([budget([AMOUNT, text("owner"), text("note")], kind), rule]);
      await w("we said nobody", [
        { table: "budget", ...keep.target, ver: keep.ver, intent: "correct", set: { owner: null } },
      ]);
      await (how === "left" ? asBefore(() => filled(rule)) : filled(rule));
      if (how === "followed") await right();
      else expect((await repairValues(s.store, ctx())).wrong).not.toEqual([]);
      await deleted();
    },
    T,
  );

  it(
    "written to since it was left behind: computed whole by the deletion",
    async () => {
      const keep = await made(BY_OWNER);
      await w("we said more", [
        { table: "budget", ...keep.target, ver: keep.ver, intent: "correct", set: { note: "n3" } },
      ]);
      // The row counted twice: in its group of now, and in the one of before the constant.
      expect(await read()).toEqual([
        { owner: "ann", n: "1" },
        { owner: "unset", n: "1" },
        { owner: null, n: "1" },
      ]);
      await deleted();
      expect(await read()).toEqual([{ owner: "unset", n: "1" }]);
    },
    T,
  );

  it(
    "the switch made between the preview and the confirmation: outdated where it filled a row to be deleted, the same deletion where not",
    async () => {
      await written(BY_OWNER);
      const [gone, both] = [await preview("goneword"), await preview("goneword", "keepword")];
      await filled(BY_OWNER);
      await expect(confirm(both)).rejects.toMatchObject({ code: "preview_outdated" });
      const d = await confirm(gone);
      await end("executed", d.deletion.id);
      expect(await read()).toEqual([{ owner: "unset", n: "1" }]);
      await right();
      await same();
    },
    T,
  );

  it(
    "a filled row deleted: nothing of it stays in the group it was in before the constant",
    async () => {
      const TOP = tally("SELECT owner, max(amount) AS n FROM budget GROUP BY owner", "owner", "n");
      await draft([budget([AMOUNT, text("owner"), text("note")], kind), TOP]);
      await put("goneword", { amount: "secret2", note: "n2" });
      await put("keepword", { amount: "a1", owner: "ann" });
      await asBefore(() => filled(TOP));
      expect(await read()).toContainEqual({ owner: null, n: "secret2" });
      filledRowsForTests(true);
      try {
        await deleted();
      } finally {
        filledRowsForTests(false);
      }
      expect(await read()).toEqual([{ owner: "ann", n: "a1" }]);
    },
    T,
  );

  describe("the rule failing with the constant filled in", () => {
    const SUM = tally("SELECT note, sum(laps) AS n FROM budget GROUP BY note", "note", "n");
    const laps = (more: Any = {}) => ({
      name: "laps",
      type: "integer",
      description: "laps",
      ...more,
    });
    const fill = () =>
      draft([
        budget(
          [
            AMOUNT,
            laps({ required: true, backfill: { const: "9223372036854775807" } }),
            text("note"),
          ],
          kind,
        ),
        SUM,
      ]);
    /** Two rows of one group that get the constant, their sum then past what the type holds. */
    const two = async () => {
      await draft([budget([AMOUNT, laps(), text("note")], kind), SUM]);
      await put("goneword", { amount: "secret2", note: "n2", laps: "1" });
      await put("one", { amount: "a1", note: "n1" });
      await put("two", { amount: "a2", note: "n1" });
    };

    /** The rows whose `amount` are these given a value the rule can add up, in one write. */
    const corrected = async (...amounts: string[]) => {
      const r: Any = await query(s.store, ctx(), { table: "budget" } as never);
      await w(
        "we said it again",
        amounts.map((amount) => {
          const x = r.rows.find((y: Any) => y.values.amount === amount);
          return {
            table: "budget",
            row: x.row,
            ver: x.ver,
            intent: "correct",
            set: { laps: "0" },
          };
        }),
      );
    };
    /** `then` done, the store put back as it is now, and restored: the derived tables told of. */
    const restoredAfter = async (then: () => Promise<unknown>) => {
      const taken = await copied();
      await then();
      await putBack(taken);
      const told: Any[] = [];
      const r: Any = await restoreTenant({
        store: s.store,
        anchor,
        tenant: TENANT as never,
        now: now() as never,
        onDerivedBehind: (x) => told.push(x),
      });
      return { deletions: r.deletions, told };
    };

    it(
      "the switch fails, and the earlier version stays",
      async () => {
        await two();
        await fill();
        expect(await rows("SELECT sv, state FROM schema_versions ORDER BY sv")).toEqual([
          { sv: 1, state: "current" },
          { sv: 2, state: "failed" },
        ]);
        await right();
        await same();
      },
      T,
    );

    it(
      "left so by an earlier release: a deletion is refused; one confirmed before is cancelled",
      async () => {
        await two();
        await asBefore(fill);
        const d = await asBefore(async () => confirm(await preview("goneword")));
        await end("cancelled", d.deletion.id);
        await same();
        await expect(preview("goneword")).rejects.toMatchObject({
          code: "validation_failed",
          message: expect.stringContaining("derived table tally fails on the data"),
          detail: { details: [{ table: "tally", code: "rule_eval_failed" }] },
        });
        await corrected("a1");
        await deleted("dc_2");
      },
      T,
    );

    it(
      "three values of one group to correct: refused one at a time, taken in one write",
      async () => {
        await two();
        await put("three", { amount: "a3", note: "n1" });
        await asBefore(fill);
        await expect(preview("goneword")).rejects.toMatchObject({
          message: expect.stringContaining("those of one group in one write"),
        });
        await expect(corrected("a1")).rejects.toMatchObject({
          code: "validation_failed",
          detail: { details: [{ code: "rule_eval_failed" }] },
        });
        await corrected("a1", "a2");
        await deleted();
      },
      T,
    );

    it.each(HOW)(
      "a deletion of three other groups, made up at a restore: goes on group by group (%s)",
      async (how) => {
        const words = ["gonea", "goneb", "gonec"];
        await draft([budget([AMOUNT, laps(), text("note")], kind), SUM]);
        for (const x of words) await put(x, { amount: `secret-${x}`, note: `n-${x}`, laps: "1" });
        await put("one", { amount: "a1", note: "n1" });
        await put("two", { amount: "a2", note: "n1" });
        await asBefore(fill);
        const { deletions, told } = await restoredAfter(async () => {
          await corrected("a1");
          const d = await confirm(await preview(...words));
          await end(how, d.deletion.id);
        });
        expect(deletions[how === "executed" ? "executed" : "confirmed"].length).toBe(
          how === "executed" ? 1 : 0,
        );
        if (how === "executed") {
          expect(told).toEqual([{ slot: expect.any(String), tables: ["t2"] }]);
          expect(await holding(words)).toEqual([]);
          // The group the rule fails on is empty; the replay leaves it so.
          expect(await read()).toEqual([]);
        }
        await same();
        await corrected("a1");
        await repaired();
        await same();
      },
      T,
    );

    it(
      "a deletion of two other groups confirmed by an earlier release: cancelled",
      async () => {
        const words = ["gonea", "goneb"];
        await draft([budget([AMOUNT, laps(), text("note")], kind), SUM]);
        for (const x of words) await put(x, { amount: `secret-${x}`, note: `n-${x}`, laps: "1" });
        await put("one", { amount: "a1", note: "n1" });
        await put("two", { amount: "a2", note: "n1" });
        await asBefore(fill);
        const d = await asBefore(async () => confirm(await preview(...words)));
        expect((await repairValues(s.store, ctx())).unchecked).toHaveLength(1);
        await end("cancelled", d.deletion.id);
        expect((await read()).map((x: Any) => x.note)).toEqual(
          expect.arrayContaining(words.map((x) => `n-${x}`)),
        );
        await same();
      },
      T,
    );

    it(
      "the rule failing on the very group a cancellation brings back: cancelled, the group empty until it is put right",
      async () => {
        await draft([budget([AMOUNT, laps(), text("note")], kind), SUM]);
        await put("goneword", { amount: "secret2", note: "n1", laps: "5" });
        await put("one", { amount: "a1", note: "n1" });
        await asBefore(fill);
        const d = await confirm(await preview("goneword"));
        expect(await read()).toEqual([{ note: "n1", n: "9223372036854775807" }]);
        await end("cancelled", d.deletion.id);
        expect(await read()).toEqual([]);
        await same();
        await corrected("a1");
        await repaired();
        expect(await read()).toEqual([{ note: "n1", n: "5" }]);
        await same();
      },
      T,
    );

    it(
      "the same, the row that comes back named as a premise: its mark goes, before the derived writes",
      async () => {
        const PLAN = {
          name: "plan",
          kind: "base",
          description: "what rests on the budget",
          time: { type: "none" },
          fields: [text("title", { required: true })],
        };
        const required = laps({ required: true, backfill: { const: "9223372036854775807" } });
        await draft([budget([AMOUNT, laps(), text("note")], kind), SUM, PLAN]);
        const [gone] = (await put("goneword", { amount: "secret2", note: "n1", laps: "5" })).ops;
        await put("one", { amount: "a1", note: "n1" });
        await w("we said a plan", [
          {
            table: "plan",
            intent: "insert",
            set: { title: "p" },
            premises: [{ table: "budget", ...gone.target, ver: gone.ver, fields: ["amount"] }],
          },
        ]);
        await asBefore(() => draft([budget([AMOUNT, required, text("note")], kind), SUM, PLAN]));
        const mark = () => rows("SELECT state, reason, since::int FROM premise_decls");
        const d = await confirm(await preview("goneword"));
        expect(await mark()).toEqual([{ state: "changed", reason: "deleted", since: d.seq }]);
        await end("cancelled", d.deletion.id);
        expect(await mark()).toEqual([{ state: "current", reason: null, since: null }]);
        expect(await read()).toEqual([]);
        expect(
          (
            await rows(
              `SELECT type FROM log_events
               WHERE op = (SELECT max(op) FROM log_events WHERE type = 'deletion.cancelled')
               ORDER BY seq`,
            )
          ).map((x) => x.type),
        ).toEqual(["deletion.cancelled", "premise.changed", "write.derived"]);
        await same();
      },
      T,
    );

    it(
      "nothing deleted stays in a group left behind, though the rule fails on another",
      async () => {
        const BOTH = tally(
          "SELECT owner, sum(laps) AS n, max(amount) AS top FROM budget GROUP BY owner",
          "owner",
          "n",
          "top",
        );
        await draft([budget([AMOUNT, laps(), text("owner")], kind), BOTH]);
        await put("goneword", { amount: "secret2", laps: "1" });
        await put("one", { amount: "a1", owner: "bob" });
        await put("two", { amount: "a2", owner: "bob" });
        await asBefore(() =>
          draft([
            budget(
              [
                AMOUNT,
                laps({ required: true, backfill: { const: "9223372036854775807" } }),
                FILLED,
              ],
              kind,
            ),
            BOTH,
          ]),
        );
        expect(await read()).toContainEqual({ owner: null, n: "1", top: "secret2" });
        filledRowsForTests(true);
        try {
          const { told } = await restoredAfter(async () => {
            await corrected("a1");
            const d = await confirm(await preview("goneword"));
            await end("executed", d.deletion.id);
          });
          expect(told).toHaveLength(1);
        } finally {
          filledRowsForTests(false);
        }
        expect(await holding(["secret2", "goneword"])).toEqual([]);
        expect(await read()).toEqual([]);
        await same();
      },
      T,
    );
  });

  it.each(["confirmed", "executed"] as const)(
    "a backup from before the deletion, the derived table behind in it: made up at its restore (%s)",
    async (reached) => {
      await made(BY_OWNER);
      const taken = await copied();
      const d = await confirm(await preview("goneword"));
      if (reached === "executed") await end("executed", d.deletion.id);
      await putBack(taken);
      const r: Any = await restoreTenant({
        store: s.store,
        anchor,
        tenant: TENANT as never,
        now: now() as never,
      });
      expect(r.deletions[reached]).toEqual([d.deletion.id]);
      await right();
      await same();
      if (reached === "confirmed") await end("executed", d.deletion.id);
      expect(await holding(["secret2", "goneword"])).toEqual([]);
      await same();
    },
    T,
  );

  it(
    "confirmed by an earlier release, cancelled: the whole of it is right, and the log replays again",
    async () => {
      await made(BY_OWNER);
      const d = await asBefore(async () => confirm(await preview("goneword")));
      await same();
      await end("cancelled", d.deletion.id);
      await right();
      await same();
      await deleted("dc_2");
    },
    T,
  );
});
