// A replay of a log in which a schema switch left a derived table behind, as the releases before
// 0.7.3 did, and a write on its base table was deleted since (09-event-format §5.7): it goes past
// the groups the switch left, says which, and stops at anything else a derived write says that the
// rule does not. Fictional data.

import {
  importIntoStaging,
  loadRsql,
  type PassedGroup,
  reconcileLog,
  repairValues,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { fillsNotFollowedForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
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

useFilledConstants(false);
beforeAll(async () => {
  await loadRsql();
}, T);
afterEach(() => fillsNotFollowedForTests(false));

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
    "the write that emptied a group the switch did not leave taken out: stops",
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
      await expect(reconciled()).rejects.toThrow(/gives no row, its last derived write one/);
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
    "a group another row stayed in, the table left behind %s: nothing to go past; without the write that emptied it later, stops",
    async (left) => {
      const emptied = await shared({ left, stays: "stays" });
      expect((await reconciled()).passed).toEqual([]);
      await without(emptied);
      await expect(reconciled()).rejects.toThrow(/gives no row, its last derived write one/);
    },
    T,
  );

  it(
    "the row that stayed is the one deleted: whether the switch left the group cannot be told, and the results say so",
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
    "nothing the rule reads deleted: the switch left the group for sure",
    async () => {
      fillsNotFollowedForTests(true);
      await draft([budget([AMOUNT, text("owner"), text("note")], kind), BY_OWNER]);
      const put = async (word: string, set: Any) =>
        (
          await w(`we said ${word}`, [
            { table: "budget", intent: "insert", set: { ...set, ...on } },
          ])
        ).ops[0];
      await put("filled", { amount: "a", note: "x" });
      const ann = await put("ann", { amount: "b", owner: "ann" });
      await w("goneword", [
        { table: "budget", ...ann.target, ver: ann.ver, intent: "update", set: { note: "n" } },
      ]);
      await put("filled too", { amount: "c", note: "y" });
      await draft([budget([AMOUNT, FILLED, text("note")], kind), BY_OWNER]);
      await gone();
      await rb.reset();
      const r = await reconcileLog({ live: s.store, scratch: rb.store });
      expect(r.derived_groups_passed?.map((x) => x.reason) ?? []).toEqual(["left_behind"]);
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
