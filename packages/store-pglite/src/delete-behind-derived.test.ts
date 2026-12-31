// A stored derived table that reads a field a schema switch filled a constant into is not computed
// again by the switch (its rule has not changed), and is behind its base table. After a deletion on
// that table a replay, or an import of the export, would stop at the group that has no row any more:
// this version refuses the deletion (07-scope-v1 «7. Deletion», `schema_const`), and no other. One
// an earlier release confirmed is cancelled, after which the log replays, or carried out. Fictional data.

import {
  applyEvents,
  loadRsql,
  query,
  readEvents,
  readTail,
  repairValues,
  restoreTenant,
} from "@fluxvita/saveslot-kernel";
import { filledRowsForTests } from "@fluxvita/saveslot-kernel/testing";
import { beforeAll, describe, expect, it } from "vitest";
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
const refused = {
  code: "internal",
  detail: { reason: "not_implemented", kind: "schema_const", table: "t2" },
};

// A state table's derived table is computed when read: nothing is stored to be behind.
describe.each(["none", "event"] as const)("a table of kind %s", (kind: Kind) => {
  /** Two rows, only the first of which gives `owner`; then `owner` made required, with a constant. */
  const made = async (derived?: Any) => {
    const more = derived === undefined ? [] : [derived];
    await draft([budget([AMOUNT, text("owner"), text("note")], kind), ...more]);
    const put = (word: string, set: Any) =>
      w(`we said ${word}`, [
        {
          table: "budget",
          intent: "insert",
          set: { ...set, ...(kind === "event" ? { on: "2026-01-02" } : {}) },
        },
      ]);
    // The one deleted first: a replay looks again at the groups written since.
    await put("goneword", { amount: "secret2", note: "n2", owner: "ann" });
    const keep = await put("keepword", { amount: "a1", note: "n1" });
    await draft([budget([AMOUNT, FILLED, text("note")], kind), ...more]);
    return keep.ops[0];
  };
  const read = async () =>
    ((await query(s.store, ctx(), { table: "tally" } as never)) as Any).rows
      .map((x: Any) => x.values)
      .sort((a: Any, b: Any) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  const putRight = async () => {
    const { confirm: shown } = await repairValues(s.store, ctx());
    expect(shown).toBeDefined();
    await repairValues(s.store, ctx(), { confirm: shown } as never);
  };
  const events = async () => (await rows("SELECT count(*)::int AS n FROM log_events"))[0].n;
  const deleted = async (handle = "dc_1") => {
    const d = await confirm(await preview("goneword"), handle);
    await same();
    await end("executed", d.deletion.id);
    expect(await holding(["secret2", "goneword"])).toEqual([]);
    await same();
  };

  it(
    "grouped by the field filled: refused, nothing changed; put right first, deleted",
    async () => {
      await made(BY_OWNER);
      const n = await events();
      await expect(preview("goneword")).rejects.toMatchObject(refused);
      await expect(preview("goneword")).rejects.toThrow(/derived table "tally"/);
      expect(await events()).toBe(n);
      await same();
      await putRight();
      expect(await read()).toEqual([
        { owner: "ann", n: "1" },
        { owner: "unset", n: "1" },
      ]);
      await deleted();
      expect(await read()).toEqual([{ owner: "unset", n: "1" }]);
    },
    T,
  );

  it(
    "the field filled is the one aggregated: refused; put right first, deleted",
    async () => {
      await made(MAX_BY_NOTE);
      const behind = [
        { note: "n1", n: null },
        { note: "n2", n: "ann" },
      ];
      expect(await read()).toEqual(behind);
      await expect(preview("goneword")).rejects.toMatchObject(refused);
      await putRight();
      expect(await read()).toEqual([
        { note: "n1", n: "unset" },
        { note: "n2", n: "ann" },
      ]);
      await deleted();
      expect(await read()).toEqual([{ note: "n1", n: "unset" }]);
    },
    T,
  );

  it(
    "the same let through, as by an earlier release: once carried out, a replay gives the other group another value",
    async () => {
      await made(MAX_BY_NOTE);
      filledRowsForTests(true);
      const d = await confirm(await preview("goneword"));
      filledRowsForTests(false);
      await end("executed", d.deletion.id);
      // A replay computes again each group written since what was deleted; the store had not.
      expect(await read()).toEqual([{ note: "n1", n: null }]);
      await expect(same()).rejects.toThrow(/replayed from empty/);
    },
    T,
  );

  it(
    "written to since: behind all the same, refused, and put right as a whole",
    async () => {
      const keep = await made(BY_OWNER);
      await w("we said more", [
        {
          table: "budget",
          ...keep.target,
          ver: keep.ver,
          intent: "correct",
          set: { note: "n3" },
        },
      ]);
      // The row counted twice: in its group of now, and in the one of before the constant.
      expect(await read()).toEqual([
        { owner: "ann", n: "1" },
        { owner: "unset", n: "1" },
        { owner: null, n: "1" },
      ]);
      await expect(preview("goneword")).rejects.toMatchObject(refused);
      await putRight();
      expect(await read()).toEqual([
        { owner: "ann", n: "1" },
        { owner: "unset", n: "1" },
      ]);
      await deleted();
    },
    T,
  );

  it.each([
    ["confirmed by an earlier release, pending", false, "confirmed"],
    ["confirmed by an earlier release, carried out", false, "executed"],
    ["put right, then deleted and carried out", true, "executed"],
  ] as const)(
    "a backup from before the deletion, the derived table behind in it: made up at its restore (%s)",
    async (_what, right, reached) => {
      await made(BY_OWNER);
      const taken = await s.store.read(async (tx) => ({
        events: (await tx.query("SELECT * FROM log_events ORDER BY seq")).rows,
        content: (await tx.query("SELECT * FROM log_content ORDER BY seq, path")).rows,
        upto: (await readTail(tx))?.seq ?? 0,
      }));
      if (right) await putRight();
      filledRowsForTests(!right);
      const d = await confirm(await preview("goneword"));
      filledRowsForTests(false);
      if (reached === "executed") await end("executed", d.deletion.id);
      await s.reset();
      await s.store.write(async (tx) => {
        await insertRows(tx, "log_events", taken.events as never);
        await insertRows(tx, "log_content", taken.content as never);
        await applyEvents(tx, await readEvents(tx, 1 as never, taken.upto as never));
      });
      const r: Any = await restoreTenant({
        store: s.store,
        anchor,
        tenant: TENANT as never,
        now: now() as never,
      });
      expect(r.deletions[reached]).toEqual([d.deletion.id]);
      if (reached === "confirmed") await end("executed", d.deletion.id);
      expect(await holding(["secret2", "goneword"])).toEqual([]);
    },
    T,
  );

  it.each([
    ["no derived table", undefined],
    ["one that does not read the field", BY_NOTE],
  ])(
    "%s: deleted",
    async (_what, derived) => {
      await made(derived);
      await deleted();
    },
    T,
  );

  it(
    "its rule changed since, and so filled again: deleted",
    async () => {
      await made(BY_OWNER);
      await draft([
        tally(
          "SELECT owner, count(*) AS n, max(note) AS m FROM budget GROUP BY owner",
          "owner",
          "n",
          "m",
        ),
      ]);
      await deleted();
    },
    T,
  );

  it.each(HOW)(
    "confirmed by an earlier release: carried out, nothing of it is left; cancelled, the log replays again, and put right, it is deleted (%s)",
    async (how) => {
      await made(BY_OWNER);
      const confirmed = async (handle: string) => {
        filledRowsForTests(true);
        const d = await confirm(await preview("goneword"), handle);
        filledRowsForTests(false);
        await expect(same()).rejects.toThrow("apply stopped at this event");
        return d.deletion.id;
      };
      if (how === "executed") {
        await end("executed", await confirmed("dc_1"));
        expect(await holding(["secret2", "goneword"])).toEqual([]);
        return;
      }
      await end("cancelled", await confirmed("dc_1"));
      await same();
      await putRight();
      await same();
      await deleted("dc_2");
    },
    T,
  );
});
