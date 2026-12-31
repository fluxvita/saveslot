// A replay of a log in which a schema switch left a derived table behind, as the releases before
// 0.7.3 did, and a write on its base table was deleted since (09-event-format §5.7): from that switch
// until the table is computed whole, it goes past the groups whose last derived write and rule
// differ on whether they have a row, and lists each; outside that stretch it stops there. Fictional
// data.

import {
  importIntoStaging,
  loadRsql,
  type PassedGroup,
  query,
  reconcileLog,
  repairValues,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { filledRowsForTests, fillsNotFollowedForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import {
  AMOUNT,
  type Any,
  budget,
  confirm,
  ctx,
  draft,
  end,
  FILLED,
  now,
  preview,
  ra,
  rb,
  rows,
  s,
  same,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

// A switch goes ahead of a deletion still pending on the table, as 0.6.0 let it.
const goesAhead = vi.hoisted(() => ({ on: false }));
vi.mock("../../kernel/src/pending/switch-block.ts", async (original) => {
  const real = await original<{ switchBlock: (...a: unknown[]) => Promise<unknown> }>();
  return {
    ...real,
    switchBlock: async (...a: unknown[]) => (goesAhead.on ? undefined : real.switchBlock(...a)),
  };
});

useFilledConstants(false);
beforeAll(async () => {
  await loadRsql();
}, T);
afterEach(() => {
  fillsNotFollowedForTests(false);
  filledRowsForTests(false);
  goesAhead.on = false;
});

const tally = (sql: string) => ({
  name: "tally",
  kind: "derived",
  description: "how many",
  rule: { sql, time_dependency: "none" },
  fields: ["k", "n"].map((name) => ({ name, description: name })),
});
const BY_OWNER = tally("SELECT owner AS k, count(*) AS n FROM budget GROUP BY owner");
/** A group by two fields, so that a row filled can leave one another row stays in. */
const BY_EITHER = tally(
  "SELECT coalesce(owner, note) AS k, count(*) AS n FROM budget GROUP BY coalesce(owner, note)",
);
/** Two fields that can each be filled, one after the other. */
const BY_THREE = tally(
  "SELECT coalesce(owner, place, note) AS k, count(*) AS n FROM budget GROUP BY coalesce(owner, place, note)",
);
const THREE = tally(
  "SELECT coalesce(owner, note) AS k, count(*) AS n FROM budget GROUP BY coalesce(owner, note) HAVING count(*) >= 3",
);
const SOME = tally(
  "SELECT note AS k, count(*) AS n FROM budget GROUP BY note HAVING count(owner) > 0",
);
const HAVING = tally(
  "SELECT note AS k, count(*) AS n FROM budget GROUP BY note HAVING count(owner) = 0",
);

describe.each(["none", "event"] as const)("a table of kind %s", (kind) => {
  const on = kind === "event" ? { on: "2026-01-02" } : {};
  /** Three rows, the first alone with an owner; the constant filled into the others; the first moved on. */
  const made = async (rule: Any, o: { left?: boolean; moved?: boolean } = {}) => {
    const { left = true, moved = true } = o;
    fillsNotFollowedForTests(left);
    await draft([budget([AMOUNT, text("owner"), text("note")], kind), rule]);
    const put = (word: string, set: Any) =>
      w(`we said ${word}`, [{ table: "budget", intent: "insert", set: { ...set, ...on } }]);
    // Registered before what is deleted is written, so that the deletion does not clear their keys:
    // a replay holds no group without its key against anything.
    const before = [
      ...(await put("bob", { amount: "d", note: "b", owner: "bob" })).ops,
      ...(await put("nobody", { amount: "e", note: "b" })).ops,
    ];
    const [first] = (await put("goneword", { amount: "a", note: "x", owner: "ann" })).ops;
    await put("keepword", { amount: "b", note: "x" });
    await put("otherword", { amount: "c", note: "y" });
    const [bob] = [...(await put("bob again", { amount: "f", note: "b", owner: "bob" })).ops];
    await draft([budget([AMOUNT, FILLED, text("note")], kind), rule]);
    if (moved)
      await w("we said more", [
        {
          table: "budget",
          ...first.target,
          ver: first.ver,
          intent: "correct",
          set: { owner: "zed", note: "z" },
        },
      ]);
    return [before[0], bob];
  };
  const gone = async (how: "pending" | "executed" = "executed") => {
    const d = await confirm(await preview("goneword"));
    if (how === "executed") await end("executed", d.deletion.id);
    fillsNotFollowedForTests(false);
    return d.deletion.id as string;
  };
  /** Exported and imported, in batches of `batch`: the groups gone past, by key. */
  const imported = async (batch?: number) => {
    const lines: string[] = [];
    await s.store.read((tx) =>
      writeExport(tx, { exportedAt: now() as never }, async (l) => {
        lines.push(l.replace(/\n$/, ""));
      }),
    );
    await ra.reset();
    const passed: PassedGroup[] = [];
    await importIntoStaging({
      staging: ra.store,
      body: bodyOf(lines),
      onPassed: (x) => passed.push(x),
      ...(batch === undefined ? {} : { batch }),
    });
    return keysOf(passed);
  };
  const reconciled = async (batch?: number) => {
    await rb.reset();
    const passed: PassedGroup[] = [];
    const r = await reconcileLog({
      live: s.store,
      scratch: rb.store,
      onPassed: (x) => passed.push(x),
      ...(batch === undefined ? {} : { batch }),
    });
    return { passed: await keysOf(passed), different: r.mismatches_total };
  };
  const keysOf = async (passed: readonly PassedGroup[]) =>
    (
      await rows("SELECT group_key FROM partitions WHERE partition_id = ANY($1) ORDER BY 1", [
        passed.map((x) => x.partition),
      ])
    ).map((x) => x.group_key as string);
  const putRight = async () => {
    const { confirm: shown } = await repairValues(s.store, ctx());
    expect(shown).toBeDefined();
    await repairValues(s.store, ctx(), { confirm: shown } as never);
  };

  it.each([
    ["the group it left", BY_OWNER, false, ["[null]"]],
    ["the row deleted moved on since", BY_OWNER, true, ["[null]"]],
    ["a group HAVING drops", HAVING, true, ['["y"]']],
  ] as const)(
    "%s: imported and replayed past it, in one part or event by event; put right, both agree",
    async (_what, rule, moved, left) => {
      await made(rule, { moved });
      await gone();
      expect(await imported()).toEqual(left);
      expect(await imported(1)).toEqual(left);
      const r = await reconciled();
      expect(r.passed).toEqual(left);
      expect(r.different).toBeGreaterThan(0);
      expect(await reconciled(1)).toEqual(r);
      await putRight();
      expect(await reconciled()).toEqual({ passed: left, different: 0 });
      await same();
    },
    T,
  );

  it(
    "the deletion still pending, its content left out of the file: the same",
    async () => {
      await made(BY_OWNER);
      await gone("pending");
      expect(await imported()).toEqual(["[null]"]);
    },
    T,
  );

  it.each([
    ["a switch that computed the table", { left: false }],
    ["nothing of the table left behind", { left: false, moved: false }],
  ])(
    "%s: nothing to go past",
    async (_what, o) => {
      await made(BY_OWNER, o);
      await gone();
      expect(await imported()).toEqual([]);
      expect(await reconciled()).toEqual({ passed: [], different: 0 });
    },
    T,
  );

  /** The derived write (`seq`) of group `key`, the last of it so far. */
  const lastOf = async (key: string): Promise<number> =>
    Number(
      (
        await rows(
          `SELECT max(d.derived_seq) AS seq FROM derived_reads d JOIN partitions p USING (partition_id)
           WHERE p.group_key = $1`,
          [key],
        )
      )[0].seq,
    );
  /** The live log without derived write `seq`, one that emptied its group. */
  const without = async (seq: number) => {
    const [t] = await rows("SELECT body FROM log_content WHERE seq = $1 AND path = 'target'", [
      seq,
    ]);
    expect(JSON.parse(t.body).emptied).toBe(true);
    await s.store.write(async (tx) => {
      await tx.query("DELETE FROM log_content WHERE seq = $1", [seq] as never);
      await tx.query("DELETE FROM log_events WHERE seq = $1", [seq] as never);
    });
  };

  it(
    "the write that emptied a group the switch did not leave taken out, the table perhaps behind: listed",
    async () => {
      const bobs = await made(BY_OWNER);
      // Both rows of a group moved on after the switch: the second write emptied it.
      for (const b of bobs)
        await w("we said cid", [
          { table: "budget", ...b.target, ver: b.ver, intent: "correct", set: { owner: "cid" } },
        ]);
      const seq = await lastOf('["bob"]');
      await gone();
      await without(seq);
      expect((await reconciled()).passed).toEqual(['["bob"]', "[null]"]);
    },
    T,
  );

  it(
    "a switch that computed the table, one of its writes taken out: stops",
    async () => {
      await made(BY_OWNER, { left: false });
      const seq = await lastOf("[null]");
      await gone();
      await without(seq);
      await expect(reconciled()).rejects.toThrow(/gives no row, its last derived write one/);
    },
    T,
  );

  /** Row `stays` keeps group x when the switch takes the row filled out of it, and moves on after. */
  const shared = async (o: { left: boolean; stays: string }) => {
    fillsNotFollowedForTests(o.left);
    await draft([budget([AMOUNT, text("owner"), text("note")], kind), BY_EITHER]);
    const put = async (word: string, set: Any) =>
      (await w(`we said ${word}`, [{ table: "budget", intent: "insert", set: { ...set, ...on } }]))
        .ops[0];
    const filled = () => put("filled", { amount: "c", note: "x" });
    const stay = () => put(o.stays, { amount: "a", note: "q", owner: "x" });
    // The group's key is first given by a row not deleted, so that it is not cleared with what is;
    // and the group is written after the first row deleted: only then is it held to the rule.
    let stays: Any;
    if (o.stays === "goneword") {
      await filled();
      stays = await stay();
    } else {
      stays = await stay();
      await put("goneword", { amount: "b", note: "r", owner: "r" });
      await filled();
    }
    await draft([budget([AMOUNT, FILLED, text("note")], kind), BY_EITHER]);
    await w("we said moved", [
      {
        table: "budget",
        ...stays.target,
        ver: stays.ver,
        intent: "correct",
        set: { owner: "cid" },
      },
    ]);
    const emptied = await lastOf('["x"]');
    await gone();
    return emptied;
  };

  it.each([true, false])(
    "a group another row stayed in, the table left behind %s: nothing to go past; without the write that emptied it later, listed or stopped at",
    async (left) => {
      const emptied = await shared({ left, stays: "stays" });
      expect((await reconciled()).passed).toEqual([]);
      await without(emptied);
      if (left) expect((await reconciled()).passed).toEqual(['["x"]']);
      else await expect(reconciled()).rejects.toThrow(/gives no row, its last derived write one/);
    },
    T,
  );

  it(
    "the row that stayed is the one deleted: the results list the group",
    async () => {
      const emptied = await shared({ left: true, stays: "goneword" });
      expect((await reconciled()).passed).toEqual([]);
      await without(emptied);
      await rb.reset();
      const r = await reconcileLog({ live: s.store, scratch: rb.store });
      expect(r).toMatchObject({
        derived_groups_passed: [{ table: "t2", reason: "cannot_tell" }],
        derived_groups_passed_total: 1,
      });
    },
    T,
  );

  it(
    "a group another row stayed in, too small for its HAVING since the switch: gone past",
    async () => {
      fillsNotFollowedForTests(true);
      await draft([budget([AMOUNT, text("owner"), text("note")], kind), THREE]);
      const put = (word: string, set: Any) =>
        w(`we said ${word}`, [{ table: "budget", intent: "insert", set: { ...set, ...on } }]);
      await put("goneword", { amount: "g", owner: "y" });
      await put("stays", { amount: "a", owner: "x" });
      await put("filled", { amount: "b", note: "x" });
      await put("filled too", { amount: "c", note: "x" });
      await draft([budget([AMOUNT, FILLED, text("note")], kind), THREE]);
      await gone();
      expect(await imported()).toEqual(['["x"]']);
      expect((await reconciled()).passed).toEqual(['["x"]']);
    },
    T,
  );

  const one = async (word: string, set: Any) =>
    (await w(`we said ${word}`, [{ table: "budget", intent: "insert", set: { ...set, ...on } }]))
      .ops[0];
  const correct = async (word: string, was: Any, set: Any) =>
    (
      await w(`we said ${word}`, [
        { table: "budget", ...was.target, ver: was.ver, intent: "correct", set },
      ])
    ).ops[0];
  const OPTIONAL = [AMOUNT, text("owner"), text("note")];
  const REQUIRED = [AMOUNT, FILLED, text("note")];

  it.each([BY_EITHER, THREE])(
    "a row filled is deleted by this version, which computes the table whole: nothing to go past",
    async (rule) => {
      fillsNotFollowedForTests(true);
      await draft([budget(OPTIONAL, kind), rule]);
      await one("stays", { amount: "a", owner: "x" });
      await one("filled", { amount: "b", note: "x" });
      await one("goneword", { amount: "c", note: "x" });
      await draft([budget(REQUIRED, kind), rule]);
      fillsNotFollowedForTests(false);
      filledRowsForTests(true);
      await gone();
      expect(await imported()).toEqual([]);
      expect(await reconciled()).toEqual({ passed: [], different: 0 });
    },
    T,
  );

  it.each(["executed", "cancelled"] as const)(
    "a deletion pending at the switch, %s after it, and another confirmed after it: the group left is gone past",
    async (how) => {
      fillsNotFollowedForTests(true);
      await draft([budget(OPTIONAL, kind), BY_EITHER]);
      await one("early", { amount: "a", owner: "y" });
      await one("firstword", { amount: "b", owner: "y" });
      await one("goneword", { amount: "c", owner: "z" });
      await one("filled", { amount: "d", note: "x" });
      const d = await confirm(await preview("firstword"), "dc_first");
      goesAhead.on = true;
      await draft([budget(REQUIRED, kind), BY_EITHER]);
      const last = await confirm(await preview("goneword"), "dc_last");
      await end(how, d.deletion.id);
      await end("executed", last.deletion.id);
      fillsNotFollowedForTests(false);
      expect(await imported()).toEqual(['["x"]']);
      expect((await reconciled()).passed).toEqual(['["x"]']);
    },
    T,
  );

  it(
    "deleted, cancelled and deleted again: a group it came back to is not one the switch left",
    async () => {
      fillsNotFollowedForTests(true);
      await draft([budget(OPTIONAL, kind), BY_EITHER]);
      await one("early", { amount: "a", owner: "ann" });
      await one("goneword", { amount: "b", owner: "ann" });
      await one("filled", { amount: "c", note: "x" });
      await draft([budget(REQUIRED, kind), BY_EITHER]);
      const d = await confirm(await preview("goneword"), "dc_first");
      await end("cancelled", d.deletion.id);
      const again = await confirm(await preview("goneword"), "dc_again");
      await end("executed", again.deletion.id);
      fillsNotFollowedForTests(false);
      expect(await imported()).toEqual(['["x"]']);
      expect((await reconciled()).passed).toEqual(['["x"]']);
    },
    T,
  );

  const PLACE = text("place", { required: true, backfill: { const: "p" } });
  /** The second of two switches fills `owner` with `into`. */
  const twice = async (into: string, more: () => Promise<unknown>) => {
    fillsNotFollowedForTests(true);
    const [owner, note] = [text("owner"), text("note")];
    await draft([budget([AMOUNT, owner, text("place"), note], kind), BY_THREE]);
    await one("early", { amount: "a", owner: "ann", place: "p" });
    // Gives the group its key before what is deleted is written, and moves on.
    const key = await one("key", { amount: "k", owner: "x", place: "p" });
    await one("goneword", { amount: "b", owner: "ann", place: "p" });
    const filled = await one("filled", { amount: "c", note: "x" });
    await correct("moved on", key, { owner: "ann" });
    await more();
    await draft([budget([AMOUNT, owner, PLACE, note], kind), BY_THREE]);
    const second = text("owner", { required: true, backfill: { const: into } });
    await draft([
      budget([AMOUNT, second, text("place", { required: true }), note], kind),
      BY_THREE,
    ]);
    return filled;
  };

  it(
    "two switches, the second taking the last row out: the group is gone past",
    async () => {
      await twice("cid", () => one("placed", { amount: "d", place: "x" }));
      await gone();
      expect(await imported()).toEqual(['["x"]']);
      expect((await reconciled()).passed).toEqual(['["x"]']);
    },
    T,
  );

  it(
    "two switches, the second putting a row into the group the first left: without the write that emptied it later, listed",
    async () => {
      const filled = await twice("x", async () => {});
      const [row] = (
        (await query(s.store, ctx(), { table: "budget" } as never)) as Any
      ).rows.filter((r: Any) => r.row === filled.target.row);
      await correct("moved", { target: filled.target, ver: row.ver }, { owner: "dan" });
      const emptied = await lastOf('["x"]');
      await gone();
      expect((await reconciled()).passed).toEqual([]);
      await without(emptied);
      expect((await reconciled()).passed).toEqual(['["x"]']);
    },
    T,
  );

  /** A group the switch left, gone past at a deletion since; the row it filled. */
  const behind = async (rule: Any, first: Any = { note: "y" }) => {
    fillsNotFollowedForTests(true);
    await draft([budget(OPTIONAL, kind), rule]);
    const early = await one("early", { amount: "s", ...first });
    const moved = await one("goneword", { amount: "a", note: "x", owner: "ann" });
    const filled = await one("filled", { amount: "b", note: "y" });
    await one("laterword", { amount: "e", note: "v", owner: "eve" });
    await draft([budget(REQUIRED, kind), rule]);
    await correct("moved", moved, { owner: "zed", note: "z" });
    const d = await confirm(await preview("goneword"));
    await end("executed", d.deletion.id);
    return { filled, early };
  };
  const verOf = async (row: string): Promise<string> =>
    ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows.find(
      (r: Any) => r.row === row,
    ).ver;
  /** One write of three groups: more than are computed one by one, so the table is computed whole. */
  const batch = () =>
    w(
      "we said three",
      ["o1", "o2", "o3"].map((owner) => ({
        table: "budget",
        intent: "insert",
        set: { amount: "q", owner, note: "p", ...on },
      })),
    );

  it.each([
    ["a write of several groups, by the earlier release", BY_OWNER, true, "[null]", batch],
    ["a write of several groups, by this version", BY_OWNER, false, "[null]", batch],
    [
      "a row of the group corrected",
      HAVING,
      false,
      '["y"]',
      async (row: string) =>
        correct("moved on", { target: { row }, ver: await verOf(row) }, { note: "w" }),
    ],
    [
      "a deletion by this version, cancelled",
      BY_OWNER,
      false,
      "[null]",
      async () => {
        const d = await confirm(await preview("laterword"), "dc_later");
        await end("cancelled", d.deletion.id);
      },
    ],
    [
      "a switch by this version that fills another field",
      HAVING,
      false,
      '["y"]',
      () =>
        draft([
          budget(
            [
              AMOUNT,
              text("owner", { required: true }),
              text("note", { required: true, backfill: { const: "nil" } }),
            ],
            kind,
          ),
          HAVING,
        ]),
    ],
  ] as [string, Any, boolean, string, (row: string) => Promise<unknown>][])(
    "a group gone past emptied since, by %s: still replayed and imported",
    async (_what, rule, old, key, since) => {
      const { filled } = await behind(rule);
      fillsNotFollowedForTests(old);
      await since(filled.target.row);
      fillsNotFollowedForTests(false);
      expect(await imported()).toEqual([key]);
      expect(await imported(1)).toEqual([key]);
      expect((await reconciled(1)).passed).toEqual([key]);
    },
    T,
  );

  it.each([
    ["the group of the constant itself", BY_OWNER, { owner: "unset" }, { owner: "bob" }, "unset"],
    ["a group HAVING gives a row again", SOME, { owner: "bob", note: "y" }, { owner: null }, "y"],
  ] as [string, Any, Any, Any, string][])(
    "the other way round, %s, emptied before the switch: gone past, and put right by a repair",
    async (_what, rule, was, then, key) => {
      fillsNotFollowedForTests(true);
      await draft([budget(OPTIONAL, kind), rule]);
      const first = await one("early", { amount: "a", ...was });
      await one("goneword", { amount: "b", note: "x", owner: "ann" });
      await one("filled", { amount: "c", note: "n" });
      await correct("emptied", first, then);
      await draft([budget(REQUIRED, kind), rule]);
      await gone();
      expect(await imported()).toContain(`["${key}"]`);
      expect((await reconciled()).passed).toContain(`["${key}"]`);
      await putRight();
      expect((await reconciled()).different).toBe(0);
      await same();
    },
    T,
  );

  it(
    "once a repair has computed the table whole, a write taken out stops the replay again",
    async () => {
      // The group's key is written before what is deleted, so that no deletion clears it: a replay
      // holds no group without its key against anything.
      const dan = { note: "d", owner: "dan" };
      const { early } = await behind(SOME, dan);
      fillsNotFollowedForTests(false);
      await putRight();
      const last = await one("lastword", { amount: "k", ...dan });
      for (const x of [early, last]) await correct("moved", x, { note: "z" });
      const emptied = await lastOf('["d"]');
      const d = await confirm(await preview("lastword"), "dc_last");
      await end("executed", d.deletion.id);
      expect((await reconciled()).different).toBe(0);
      await without(emptied);
      await expect(reconciled()).rejects.toThrow(/gives no row, its last derived write one/);
    },
    T,
  );

  it(
    "an export without one of its events is not imported: the chain of headers tells, before any replay",
    async () => {
      const emptied = await shared({ left: true, stays: "goneword" });
      const lines: string[] = [];
      await s.store.read((tx) =>
        writeExport(tx, { exportedAt: now() as never }, async (l) => {
          lines.push(l.replace(/\n$/, ""));
        }),
      );
      const cut = lines.filter((l) => !l.includes(`"seq":${emptied},`));
      expect(cut.length).toBe(lines.length - 1);
      await ra.reset();
      await expect(importIntoStaging({ staging: ra.store, body: bodyOf(cut) })).rejects.toThrow(
        "the header does not link to the one before",
      );
    },
    T,
  );
});
