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
});
