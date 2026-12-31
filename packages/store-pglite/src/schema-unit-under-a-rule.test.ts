// The unit or the precision of a field a derived rule reads, changed (07-scope-v1 §5; 04-contract
// «Changes not accepted»): on a table written the draft is refused, for the rule would have to be
// compiled again; on one never written it is (03-data-model/07 «Dependent side»). Fictional data.

import { loadRsql, query, resolve, schemaDraft } from "@fluxvita/saveslot-kernel";
import { keptRulesUncheckedForTests } from "@fluxvita/saveslot-kernel/testing";
import { beforeAll, describe, expect, it } from "vitest";
import {
  AMOUNT,
  type Any,
  budget,
  confirm,
  ctx,
  draft,
  end,
  type Kind,
  preview,
  rows,
  s,
  same,
  sv,
  T,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants(false);
beforeAll(() => loadRsql(), T);

const mass = (unit: string, more: Any = {}) => ({
  name: "load",
  type: "quantity",
  unit,
  scale: 2,
  description: "the load",
  ...more,
});
const totals = (kind: Kind, field = "load") => ({
  name: "totals",
  kind: "derived",
  description: "over the budget",
  rule: {
    sql: `SELECT max(${field}) AS top FROM budget`,
    time_dependency: kind === "state" ? "now" : "none",
  },
  fields: [{ name: "top", description: "the largest" }],
});
const put = (kind: Kind, word: string, value: string) =>
  w(`we said ${word}`, [
    {
      table: "budget",
      intent: "insert",
      ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
      set: {
        amount: word,
        load: { value, unit: "kg" },
        ...(kind === "event" ? { on: "2026-01-02" } : {}),
      },
    },
  ]);
const top = async () =>
  (await query(s.store, ctx(), { table: "totals" } as never)).rows.map((r: Any) => r.values.top);
const events = async () => (await rows("SELECT count(*)::int AS n FROM log_events"))[0].n;

describe.each(["none", "event", "state"] as const)("a table of kind %s", (kind) => {
  const table = (load: Any) => budget([AMOUNT, load], kind);

  it.each([
    ["another unit", mass("g"), "unit"],
    ["a smaller scale", mass("kg", { scale: 0 }), "scale"],
    ["a larger scale", mass("kg", { scale: 4 }), "scale"],
    ["another rounding", mass("kg", { rounding: "half_even" }), "rounding"],
  ])(
    "written, the rule reads the field: %s refused, whether the draft lists the derived table or not",
    async (_what, load, key) => {
      await draft([table(mass("kg")), totals(kind)]);
      await put(kind, "aaa", "2.25");
      const field = kind === "event" ? 2 : 1;
      const n = await events();
      for (const tables of [[table(load)], [table(load), totals(kind)]])
        await expect(draft(tables)).rejects.toMatchObject({
          code: "not_in_this_version",
          detail: { reason: "not_implemented", param: `tables/0/fields/${field}/${key}` },
        });
      expect(await events()).toBe(n);
      // The slot goes on as it was.
      await put(kind, "bbb", "3.50");
      expect(await top()).toEqual([{ value: "3.5", unit: "kg" }]);
      const d = await confirm(await preview("bbb"));
      await end("executed", d.deletion.id);
      expect(await top()).toEqual([{ value: "2.25", unit: "kg" }]);
      await same();
    },
    T,
  );

  it(
    "never written: taken, the rule compiled again",
    async () => {
      await draft([table(mass("kg")), totals(kind)]);
      await draft([table(mass("g", { scale: 0 }))]);
      await put(kind, "aaa", "2");
      expect(await top()).toEqual([{ value: "2000", unit: "g" }]);
      await same();
    },
    T,
  );

  it(
    "written, no rule reads the field: taken",
    async () => {
      await draft([table(mass("kg")), totals(kind, "amount")]);
      await put(kind, "aaa", "2");
      await draft([table(mass("g", { scale: 0 }))]);
      await put(kind, "bbb", "3");
      expect(await top()).toEqual(["bbb"]);
      await same();
    },
    T,
  );

  it(
    "written, the rule changed in the same draft: taken where it no longer reads the field or is computed when read, else refused",
    async () => {
      await draft([table(mass("kg")), totals(kind)]);
      await put(kind, "aaa", "2");
      const least = totals(kind);
      least.rule.sql = "SELECT min(load) AS top FROM budget";
      if (kind === "state") {
        // Computed when read, so there is nothing to fill and try: compiled for the new unit.
        await draft([table(mass("g")), least]);
        expect(await top()).toEqual([{ value: "2000", unit: "g" }]);
        await put(kind, "bbb", "1");
        expect(await top()).toEqual([{ value: "1000", unit: "g" }]);
        await same();
        return;
      }
      await expect(draft([table(mass("g")), least])).rejects.toMatchObject({
        code: "not_in_this_version",
        detail: { reason: "not_implemented", param: "tables/1/rule/sql" },
      });
      await draft([table(mass("g")), totals(kind, "amount")]);
      await put(kind, "bbb", "3");
      expect(await top()).toEqual(["bbb"]);
      await same();
    },
    T,
  );

  it(
    "written, the draft taken by an earlier release and waiting: refused when confirmed, and can be rejected",
    async () => {
      await draft([table(mass("kg")), totals(kind)]);
      await put(kind, "aaa", "2");
      keptRulesUncheckedForTests(true);
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          timezone: "UTC",
          base_version: sv,
          tables: [table(mass("g"))],
        },
      } as never).finally(() => keptRulesUncheckedForTests(false));
      expect(d.outcome).toBe("pending");
      const decide = (decision: string) =>
        resolve(s.store, ctx(), {
          id: d.item.id,
          decision,
          item_ver: d.item.item_ver,
        } as never);
      const n = await events();
      await expect(decide("confirm")).rejects.toMatchObject({
        code: "not_in_this_version",
        detail: { reason: "not_implemented", param: "decision" },
      });
      expect(await events()).toBe(n);
      await decide("reject");
      await put(kind, "bbb", "3");
      expect(await top()).toEqual([{ value: "3", unit: "kg" }]);
      await same();
    },
    T,
  );

  it(
    "written, the rule dropped in the same draft: taken",
    async () => {
      await draft([table(mass("kg")), totals(kind)]);
      await put(kind, "aaa", "2");
      await draft([table(mass("g"))], ["totals"]);
      await put(kind, "bbb", "3");
      await same();
    },
    T,
  );
});
