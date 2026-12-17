// What `sql` reads in place of a refusal (11-restricted-sql.md «Time», «Types», «What is reported on rejection»), offline:
// the forms read as another (a date's date_trunc, an interval on a date or on saveslot_now(),
// CURRENT_DATE, a zoned date-time compared with a date or a local date-time), what the caller is
// told of each, what stays refused and the one line it says, and that derived rules are as they were.
// The text these forms are executed as is in ./sql-rewrite.test.ts; what the database makes of it in
// store-pglite (sql-exec.test.ts).

import { describe, expect, it } from "vitest";
import { compileDerivedRule } from "./derived.ts";
import { loadRsql } from "./load.ts";
import { rule } from "./rules.fixture.ts";
import { check, health, ledger, outcome, refusal } from "./sql.fixture.ts";
import { inRuns, REFUSED } from "./sql-cases.fixture.ts";
import { COMPILED_RSQL_VERSION, RSQL_VERSION } from "./whitelist.ts";

await loadRsql();

const both = [health(), ledger()];

/** The expressions read as another form, as `from @line`. */
function rewrites(sql: string, params: unknown[] = [], slots = [health()]): string[] {
  const r = check(sql, params, slots);
  if (!r.ok) throw new Error(`${sql}\n→ ${JSON.stringify(r.error)}`);
  return r.analysis.rewrites.map((w) => `${w.from}@${w.line}`);
}

describe("each expression read as another form is reported once, as the caller wrote it", () => {
  it("names only the expression, with its line, the outermost of nested ones", () => {
    expect(
      rewrites("SELECT laps\nFROM runs\nWHERE started >= CURRENT_DATE - INTERVAL '7 days'"),
    ).toEqual(["started >= CURRENT_DATE - INTERVAL '7 days'@3"]);
    expect(rewrites("SELECT date_trunc('week', date)::date AS w FROM runs")).toEqual([
      "date_trunc('week', date)::date@1",
    ]);
    expect(
      rewrites("SELECT CURRENT_DATE,\n  now(),\n  r.date - INTERVAL '1 month' FROM runs r"),
    ).toEqual(["CURRENT_DATE@1", "now()@2", "r.date - INTERVAL '1 month'@3"]);
    expect(
      rewrites(
        "SELECT laps FROM runs WHERE started BETWEEN '2026-12-01' AND '2026-12-02 08:00' AND laps > 1",
      ),
    ).toEqual(["started BETWEEN '2026-12-01' AND '2026-12-02 08:00'@1"]);
    expect(rewrites("SELECT laps FROM runs WHERE (DATE '2026-12-01' > started)")).toEqual([
      "DATE '2026-12-01' > started@1",
    ]);
    expect(rewrites("SELECT laps FROM runs WHERE started >= saveslot_today()")).toEqual([
      "started >= saveslot_today()@1",
    ]);
  });

  it("reports nothing for a query that has none of these forms", () => {
    expect(rewrites("SELECT date_trunc('week', date::timestamp)::date FROM runs")).toEqual([]);
    expect(rewrites("SELECT laps FROM runs WHERE started >= '2026-12-01T00:00:00Z'")).toEqual([]);
  });
});

describe("the types of what is read as another form", () => {
  it("a moved date and a truncated date are dates; a moved saveslot_now() an instant", () => {
    const r = check(
      "SELECT date_trunc('quarter', date) AS q, date + INTERVAL '2 weeks' AS w, now() - INTERVAL '3 hours' AS t FROM runs",
    );
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.analysis.columns).toEqual([
      { name: "q", type: "date" },
      { name: "w", type: "date" },
      { name: "t", type: "unknown" },
    ]);
  });

  it("a parameter beside a zoned date-time takes a date too, unless it is used as an instant elsewhere", () => {
    const p = (sql: string, params: unknown[]) => {
      const r = check(sql, params);
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      return r.analysis.params.get(1);
    };
    expect(p("SELECT laps FROM runs WHERE started >= $1", ["2026-12-01"])).toMatchObject({
      t: "timestamptz",
      orDate: true,
    });
    expect(
      p("SELECT laps FROM runs WHERE started >= $1 AND saveslot_now() > $1", ["2026-12-01"]),
    ).not.toHaveProperty("orDate");
    expect(p("SELECT laps FROM runs WHERE started > $1::date", ["2026-12-01"])).toMatchObject({
      t: "date",
    });
  });
});

describe("the time zone a day is taken in", () => {
  it("CURRENT_DATE and saveslot_now() moved by days need the slots read to agree on one", () => {
    expect(
      refusal(
        "SELECT r.laps FROM health.runs r, ledger.expenses e WHERE r.date = CURRENT_DATE",
        [],
        both,
      ),
    ).toMatchObject({ reason: "function", node: "saveslot_today" });
    expect(
      refusal(
        "SELECT saveslot_now() - INTERVAL '1 day' FROM health.runs r, ledger.expenses e",
        [],
        both,
      ),
    ).toMatchObject({ reason: "function", node: "saveslot_now" });
    // Hours are exact: no zone.
    expect(
      outcome(
        check(
          "SELECT saveslot_now() - INTERVAL '1 hour' FROM health.runs r, ledger.expenses e",
          [],
          both,
        ),
      ),
    ).toBe("ok");
    // A zoned date-time compared with a date literal takes its own slot's zone.
    expect(
      outcome(
        check(
          "SELECT 1 FROM health.runs r, ledger.expenses e WHERE r.started >= '2026-12-01'",
          [],
          both,
        ),
      ),
    ).toBe("ok");
  });
});

describe("what stays refused says, in one line, the form that is taken, with the caller's column", () => {
  const said = (sql: string) => {
    const e = refusal(sql);
    return e.message;
  };

  it("to_char of a date names its date_trunc", () => {
    expect(said(inRuns("to_char(date, 'YYYY-MM')"))).toContain("date_trunc('month', date)");
    expect(said(inRuns("to_char(date, 'YYYY')"))).toContain("date_trunc('year', date)");
  });

  it("the day of a zoned date-time: filter it by a date; totals by day need a date field", () => {
    for (const e of [
      "started::date",
      "started::timestamp",
      "date_trunc('day', started)",
      "EXTRACT(day FROM started)",
    ]) {
      const m = said(inRuns(e));
      expect({ e, m }).toMatchObject({ m: expect.stringContaining('"started"') });
      expect(m).toContain("started >= '2026-12-01'");
      expect(m).toContain("date field");
    }
  });

  it("an interval: where it is taken, a constant, the units, and no hours on a date", () => {
    expect(said(inRuns("INTERVAL '1 day'"))).toContain("added to or taken from a date");
    expect(said(inRuns("date + (feeling || ' days')::interval"))).toContain("constant");
    expect(said(inRuns("date + INTERVAL '1 minute'"))).toContain("INTERVAL '2 weeks'");
    expect(said(inRuns("date + INTERVAL '2 hours'"))).toBe(
      `"date" is a date: add days, weeks, months or years (date + INTERVAL '1 day'); hours go with saveslot_now()`,
    );
    expect(said(inRuns("saveslot_now() - INTERVAL '1 month'"))).toContain(
      "saveslot_today() - INTERVAL '1 month'",
    );
  });

  it("an instant with an offset beside a date column names the date form", () => {
    expect(said(inRuns("date >= '2026-12-01T00:00:00Z'"))).toBe(
      `"date" is a date: compare it with a date, as date >= '2026-12-01'`,
    );
  });

  it("a zoned date-time beside a date field, or with no slot of its own, names the column", () => {
    expect(said(inRuns("started >= date"))).toContain(
      `"started" is a zoned date-time and "date" a date`,
    );
    expect(
      said("SELECT 1 FROM (SELECT started AS s FROM runs) t WHERE t.s >= DATE '2026-12-01'"),
    ).toContain('"t.s" is a zoned date-time with no slot time zone here');
    expect(
      said("SELECT 1 FROM runs a JOIN runs b USING (started) WHERE started = '2026-12-01'"),
    ).toContain('"started" is a zoned date-time with no slot time zone here');
  });

  it("no refusal anywhere points at saveslot_date, which is not implemented, and each is one line", () => {
    const texts: string[] = [];
    for (const c of REFUSED) {
      const r = check(c.where === "expr" ? inRuns(c.sql) : c.sql, [...(c.params ?? [])]);
      if (r.ok) continue;
      texts.push(r.error.message, "suggestion" in r.error ? (r.error.suggestion ?? "") : "");
    }
    for (const e of [
      "started::date",
      "date_trunc('week', started::date::timestamp)::date",
      "EXTRACT(year FROM started)",
      "date = started",
      "date::timestamptz",
      "to_char(started, 'YYYY')",
    ]) {
      const r = compileDerivedRule(rule(`SELECT count(${e}) AS x FROM runs`, ["x"]));
      if (r.ok || r.error.code !== "validation_failed") throw new Error(`not refused: ${e}`);
      for (const d of r.error.details) texts.push(d.message ?? "", d.suggestion ?? "");
    }
    expect(texts.length).toBeGreaterThan(400);
    expect(texts.filter((t) => t.includes("saveslot_date("))).toEqual([]);
    expect(texts.filter((t) => t.includes("\n"))).toEqual([]);
  });
});

describe("derived rules are as they were (rsql@2 changes what `sql` takes only)", () => {
  const code = (e: string) => {
    const r = compileDerivedRule(rule(`SELECT count(${e}) AS x FROM runs`, ["x"]));
    if (r.ok) return "compiled";
    if (r.error.code !== "validation_failed") return r.error.code;
    const [d] = r.error.details;
    return `${d?.code}/${d?.sql_reason}`;
  };

  it("refuses each form `sql` reads as another", () => {
    expect(code("date_trunc('week', date)")).toBe("nondeterministic_function/function");
    expect(code("CURRENT_DATE")).toBe("nondeterministic_function/node");
    expect(code("CURRENT_TIMESTAMP")).toBe("nondeterministic_function/node");
    expect(code("now()")).toBe("nondeterministic_function/function");
    expect(code("date + INTERVAL '1 day'")).toBe("rule_sql_rejected/function");
    expect(code("started >= '2026-12-01'")).toBe("rule_sql_rejected/type");
  });

  it("records the version of derived rules and conversion expressions, not the one `sql` runs with", () => {
    expect(RSQL_VERSION).toBe("rsql@2");
    expect(COMPILED_RSQL_VERSION).toBe("rsql@1");
    const r = compileDerivedRule(
      rule(
        "SELECT date_trunc('week', date::timestamp)::date AS w, count(*) AS n FROM runs GROUP BY 1",
        ["w", "n"],
        "bucketed",
      ),
    );
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.rule.rsql).toBe("rsql@1");
  });
});
