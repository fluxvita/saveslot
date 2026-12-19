// Which output columns of a `sql` query are a declared field taken as it is, and so carry its
// display name (docs/zh-CN/spec/03-data-model/11-restricted-sql.md «Output columns and their
// fields»; 07-schema-evolution.md «Display names»): one case for each form the rule names.

import type { CompiledTable } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { loadRsql } from "./load.ts";
import { check, health, ledger } from "./sql.fixture.ts";
import type { SqlSlot } from "./sql.ts";

await loadRsql();

const DATE = { en: "Day" };
const DISTANCE = { "zh-CN": "距离", en: "Distance" };
const ROUTE = { en: "Route" };
const KM = { en: "Kilometres" };
const AMOUNT = { en: "Amount" };

/** A table with display names on the fields named. */
const withLabels = (t: CompiledTable, by: Record<string, object>): CompiledTable =>
  ({
    ...t,
    fields: t.fields.map((f) => (by[f.name] !== undefined ? { ...f, label: by[f.name] } : f)),
  }) as CompiledTable;

/** `health` with display names on runs.date, runs.distance, runs.route and weekly.km. */
const labelled = (over: Partial<SqlSlot> = {}): SqlSlot => {
  const h = health();
  return health({
    tables: h.tables.map((t) =>
      t.name === "runs"
        ? withLabels(t, { date: DATE, distance: DISTANCE, route: ROUTE })
        : t.name === "weekly"
          ? withLabels(t, { km: KM })
          : t,
    ),
    ...over,
  });
};

/** Each output column as `name` or `name=<label as JSON>`. */
function labels(sql: string, slots: readonly SqlSlot[] = [labelled()]): string[] {
  const r = check(sql, [], slots);
  if (!r.ok) throw new Error(`${sql}\n→ ${JSON.stringify(r.error)}`);
  return r.analysis.columns.map((c) =>
    c.label !== undefined ? `${c.name}=${JSON.stringify(c.label)}` : c.name,
  );
}
const L = (name: string, label: object) => `${name}=${JSON.stringify(label)}`;

describe("an output column that is a declared field taken as it is carries its display name", () => {
  it("a plain reference, and AS with the same name in any ASCII case", () => {
    expect(labels("SELECT distance FROM runs")).toEqual([L("distance", DISTANCE)]);
    expect(labels("SELECT r.distance FROM runs r")).toEqual([L("distance", DISTANCE)]);
    expect(labels("SELECT distance AS distance FROM runs")).toEqual([L("distance", DISTANCE)]);
    // Unquoted, folded to lower case as PostgreSQL does.
    expect(labels("SELECT distance AS DISTANCE FROM runs")).toEqual([L("distance", DISTANCE)]);
    expect(labels("SELECT DISTANCE FROM runs")).toEqual([L("distance", DISTANCE)]);
  });

  it("renamed by AS, by an alias without AS, or by a table alias's column list: none", () => {
    expect(labels("SELECT distance AS total FROM runs")).toEqual(["total"]);
    expect(labels("SELECT distance total FROM runs")).toEqual(["total"]);
    expect(labels("SELECT d, km FROM runs AS r(d, km)")).toEqual(["d", "km"]);
  });

  it("an old name that still resolves: the field's display name", () => {
    const runs = health().tables.find((t) => t.name === "runs");
    const field = runs?.fields.find((f) => f.name === "distance");
    const slot = labelled({
      formerNames: {
        fields: [{ table: runs?.id as never, name: "km_run", field: field?.id as never }],
      },
    });
    expect(labels("SELECT km_run FROM runs", [slot])).toEqual([L("km_run", DISTANCE)]);
    // The old name renamed by AS to the field's name now: the output name is not the name written,
    // so the author named the column; none, as for any AS that renames.
    expect(labels("SELECT km_run AS distance FROM runs", [slot])).toEqual(["distance"]);
  });

  it("`*`: each declared field, not a column JOIN … USING merges", () => {
    const all = labels("SELECT * FROM runs");
    expect(all).toContain(L("date", DATE));
    expect(all).toContain(L("distance", DISTANCE));
    expect(all).toContain("feeling");
    const joined = labels("SELECT * FROM runs a JOIN runs b USING (date)");
    expect(joined[0]).toBe("date");
    expect(joined.filter((c) => c === L("distance", DISTANCE))).toHaveLength(2);
  });

  it("passed out of a subquery or a CTE unchanged: kept; renamed or computed on the way: none", () => {
    expect(labels("SELECT distance FROM (SELECT distance FROM runs) s")).toEqual([
      L("distance", DISTANCE),
    ]);
    expect(labels("WITH w AS (SELECT distance FROM runs) SELECT distance FROM w")).toEqual([
      L("distance", DISTANCE),
    ]);
    expect(labels("WITH w AS (SELECT * FROM runs) SELECT w.route FROM w")).toEqual([
      L("route", ROUTE),
    ]);
    expect(labels("WITH w(d) AS (SELECT distance FROM runs) SELECT d FROM w")).toEqual(["d"]);
    // Two deep; a column list that writes the same name again is no rename.
    expect(
      labels("SELECT distance FROM (SELECT distance FROM (SELECT distance FROM runs) a) b"),
    ).toEqual([L("distance", DISTANCE)]);
    expect(
      labels("WITH w(distance) AS (SELECT distance FROM runs) SELECT distance FROM w"),
    ).toEqual([L("distance", DISTANCE)]);
    expect(labels("SELECT distance FROM (SELECT distance FROM runs) s(distance)")).toEqual([
      L("distance", DISTANCE),
    ]);
    expect(labels("SELECT r.distance FROM runs AS r(date, distance)")).toEqual([
      L("distance", DISTANCE),
    ]);
    expect(labels("SELECT x FROM (SELECT distance AS x FROM runs) s")).toEqual(["x"]);
    expect(labels("SELECT distance FROM (SELECT distance * 2 AS distance FROM runs) s")).toEqual([
      "distance",
    ]);
    expect(labels("SELECT k FROM (SELECT distance FROM runs) s(k)")).toEqual(["k"]);
  });

  it("a grouped column selected as it is: kept; aggregates and expressions: none", () => {
    expect(labels("SELECT route, count(*) AS n FROM runs GROUP BY route")).toEqual([
      L("route", ROUTE),
      "n",
    ]);
    expect(labels("SELECT sum(distance) AS distance FROM runs")).toEqual(["distance"]);
    expect(labels("SELECT distance + 1 AS distance FROM runs")).toEqual(["distance"]);
  });

  it("set operations, system columns and fields without one: none", () => {
    for (const op of ["UNION", "INTERSECT", "EXCEPT"])
      expect(labels(`SELECT distance FROM runs ${op} SELECT distance FROM runs`), op).toEqual([
        "distance",
      ]);
    expect(labels("SELECT row_id, feeling FROM runs")).toEqual(["row_id", "feeling"]);
  });

  it("a state table's system columns: none; its declared fields: theirs", () => {
    const h = health();
    const slot = health({
      tables: h.tables.map((t) =>
        t.name === "budgets" ? withLabels(t, { category: { en: "Category" } }) : t,
      ),
    });
    expect(labels("SELECT valid_from, valid_to, entity_id, category FROM budgets", [slot])).toEqual(
      ["valid_from", "valid_to", "entity_id", L("category", { en: "Category" })],
    );
  });

  it("a linked table's field: none, even were its definition to hold one", () => {
    const sleep = {
      id: "t90",
      name: "sleep",
      kind: "linked",
      description: "nights, from the watch",
      label: { en: "Sleep" },
      link: { provider: "channels", target: "watch/sleep", structure_version: "1" },
      time: { type: "event", field: "f1" },
      fields: [
        { id: "f1", name: "start_at", type: "zoned_datetime", description: "when it began" },
        {
          id: "f2",
          name: "minutes",
          type: "integer",
          description: "how long",
          label: { en: "Minutes" },
        },
      ],
    };
    const slot = labelled({ tables: [...labelled().tables, sleep as never] });
    expect(labels("SELECT minutes FROM sleep", [slot])).toEqual(["minutes"]);
    expect(labels("SELECT * FROM sleep", [slot]).every((c) => !c.includes("="))).toBe(true);
  });

  it("a derived table's field, and each slot's own when a query reads several", () => {
    expect(labels("SELECT week, km FROM weekly")).toEqual(["week", L("km", KM)]);
    const l = ledger();
    const withAmount = ledger({
      tables: l.tables.map((t) => (t.name === "expenses" ? withLabels(t, { amount: AMOUNT }) : t)),
    });
    expect(
      labels(
        "SELECT r.distance, e.amount FROM health.runs r JOIN ledger.expenses e ON e.date = r.date",
        [labelled(), withAmount],
      ),
    ).toEqual([L("distance", DISTANCE), L("amount", AMOUNT)]);
  });

  it("a slot without display names: no column carries one", () => {
    expect(labels("SELECT * FROM runs", [health()]).every((c) => !c.includes("="))).toBe(true);
  });
});
