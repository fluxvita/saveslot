// The common date forms of a `sql` query (rsql@2; 11-restricted-sql.md «sql 里的常用日期写法»):
// what each is read as, the values worked out in the slot's zone (the two wall-clock times a zone's
// clock change makes ambiguous among them), what the result says it was read as, and what is still
// refused, with the form to write instead. What the database does with the text is in store-pglite.

import { beforeAll, describe, expect, it } from "vitest";
import { loadRsql } from "./load.ts";
import { check, health, ledger, refusal } from "./sql.fixture.ts";
import type { SqlError, SqlSlot } from "./sql.ts";
import {
  instantOfLocal,
  localOf,
  offsetText,
  parseInterval,
  type ValueEnv,
  workOut,
} from "./sql-dates.ts";
import { rewriteSql, type SqlCall } from "./sql-rewrite.ts";

beforeAll(async () => {
  await loadRsql();
});

const NOW = "2026-11-05T04:00:00.000Z";

const call = (values: Record<number, string> = {}): SqlCall => ({
  param: (n) => values[n] ?? null,
  now: NOW,
  // 2026-11-05T04:00Z is the 5th in Shanghai and in London.
  today: () => "2026-11-05",
  operand: () => "2026-11-05",
  current: (g) => (g === "date" ? "2026-11-05" : NOW),
});

function rewrite(sql: string, values: Record<number, string> = {}, slots: SqlSlot[] = [health()]) {
  const r = check(sql, Object.values(values), slots);
  if (!r.ok) throw new Error(`refused: ${JSON.stringify(r.error)}`);
  return rewriteSql({ analysis: r.analysis, slots, call: call(values) });
}

const where = (cond: string) => `SELECT count(*) FROM runs WHERE ${cond}`;
/** The one-line hint of a refusal, when it has one. */
const hint = (e: SqlError) => ("suggestion" in e ? e.suggestion : undefined);

describe("intervals and wall-clock literals", () => {
  it("reads a whole number of one unit", () => {
    expect(parseInterval("7 days")).toEqual({ n: 7, unit: "day" });
    expect(parseInterval(" -1 month ")).toEqual({ n: -1, unit: "month" });
    expect(parseInterval("2 weeks")).toEqual({ n: 2, unit: "week" });
    expect(parseInterval("3 hrs")).toEqual({ n: 3, unit: "hour" });
    for (const bad of ["7", "days", "1 month 2 days", "1.5 days", "7 fortnights", "P7D"])
      expect(parseInterval(bad)).toBeUndefined();
  });

  it("reads a wall-clock time with no offset, and nothing else", () => {
    expect(localOf("2026-12-01 08:30")).toBe(Date.UTC(2026, 11, 1, 8, 30));
    expect(localOf("2026-12-01T08:30:15.5")).toBe(Date.UTC(2026, 11, 1, 8, 30, 15, 500));
    for (const bad of ["2026-12-01", "2026-12-01T08:30Z", "2026-02-30 08:00", "2026-12-01 24:00"])
      expect(localOf(bad)).toBeUndefined();
  });
});

describe("a wall-clock time the zone's clock change makes ambiguous", () => {
  const NY = "America/New_York";

  it("a time the clocks skip is the first instant after the gap", () => {
    // 2026-03-08: 02:00 EST becomes 03:00 EDT; 02:30 does not exist.
    const t = instantOfLocal(Date.UTC(2026, 2, 8, 2, 30), NY);
    expect(new Date(t).toISOString()).toBe("2026-03-08T07:00:00.000Z");
    expect(offsetText(t, NY)).toBe("2026-03-08T03:00:00-04:00");
  });

  it("a time that occurs twice is the earlier one", () => {
    // 2026-11-01: 02:00 EDT becomes 01:00 EST; 01:30 occurs at -04:00, then at -05:00.
    const t = instantOfLocal(Date.UTC(2026, 10, 1, 1, 30), NY);
    expect(offsetText(t, NY)).toBe("2026-11-01T01:30:00-04:00");
  });

  it("an ordinary time is the one instant it names", () => {
    expect(offsetText(instantOfLocal(Date.UTC(2026, 6, 1, 9), NY), NY)).toBe(
      "2026-07-01T09:00:00-04:00",
    );
  });

  it("the days around a change start and end where the zone's clock says", () => {
    const env: ValueEnv = { param: () => null, now: NOW, today: () => "2026-03-08" };
    const day = { k: "str", value: "2026-03-08", loc: 0 } as const;
    expect(workOut({ x: day, kind: "start" }, NY, env)).toBe("2026-03-08T00:00:00-05:00");
    expect(workOut({ x: day, kind: "next" }, NY, env)).toBe("2026-03-09T00:00:00-04:00");
    const gap = { k: "str", value: "2026-03-08 02:15", loc: 0 } as const;
    expect(workOut({ x: gap, kind: "local" }, NY, env)).toBe("2026-03-08T03:00:00-04:00");
  });
});

describe("what each form is read as, and the values of this call", () => {
  it("A1: date_trunc on a date is the date's own unit, as a date", () => {
    const r = rewrite("SELECT date_trunc('month', date) FROM runs");
    expect(r.main.text).toContain(
      `CAST(date_trunc('month', CAST("t1"."date" AS timestamp)) AS date)`,
    );
    expect(r.readAs).toEqual([
      {
        loc: 7,
        from: "date_trunc('month', date)",
        to: "CAST(date_trunc('month', CAST(date AS timestamp)) AS date)",
      },
    ]);
  });

  it("A2: a date moves by whole days, or by months on the calendar", () => {
    const r = rewrite(
      where("date >= saveslot_today() - INTERVAL '7 days' AND date < date + '1 month'::interval"),
    );
    expect(r.main.text).toContain(`("t1"."date" >= (CAST($1 AS date) - 7))`);
    expect(r.main.text).toContain(
      `CAST((CAST("t1"."date" AS timestamp) + CAST('1 month' AS interval)) AS date)`,
    );
    expect(r.readAs.map((x) => [x.from, x.to])).toEqual([
      ["saveslot_today() - INTERVAL '7 days'", "saveslot_today() - 7"],
      ["date + INTERVAL '1 month'", "CAST((CAST(date AS timestamp) + INTERVAL '1 month') AS date)"],
    ]);
    // Only the first depends on the zone: today's date in it.
    expect(r.readAs[0]?.timezone).toBe("Asia/Shanghai");
    expect(r.readAs[1]?.timezone).toBeUndefined();
  });

  it("A3: CURRENT_DATE, CURRENT_TIMESTAMP and now() are saveslot_today() and saveslot_now()", () => {
    const r = rewrite("SELECT CURRENT_DATE, CURRENT_TIMESTAMP, now() FROM runs");
    expect(r.main.params).toEqual(["2026-11-05", NOW, NOW]);
    expect(r.readAs).toEqual([
      { loc: 7, from: "CURRENT_DATE", to: "saveslot_today()", timezone: "Asia/Shanghai" },
      { loc: 21, from: "CURRENT_TIMESTAMP", to: "saveslot_now()" },
      { loc: 40, from: "now()", to: "saveslot_now()" },
    ]);
  });

  it("A4: a zoned date-time against a day: the day's bounds in the column's slot zone", () => {
    const r = rewrite(where("started >= '2026-11-01' AND started <= CURRENT_DATE - 1"));
    expect(r.main.params).toEqual(["2026-11-01T00:00:00+08:00", "2026-11-05T00:00:00+08:00"]);
    expect(r.readAs).toEqual([
      {
        loc: 40,
        from: "started >= '2026-11-01'",
        to: "started >= '2026-11-01T00:00:00+08:00'",
        timezone: "Asia/Shanghai",
      },
      {
        loc: 68,
        from: "started <= (CURRENT_DATE - 1)",
        to: "started < '2026-11-05T00:00:00+08:00'",
        timezone: "Asia/Shanghai",
      },
    ]);
  });

  it("A4: each comparison takes the bounds it means", () => {
    const one = (cond: string) => rewrite(where(cond)).readAs[0]?.to;
    expect(one("started > '2026-11-01'")).toBe("started >= '2026-11-02T00:00:00+08:00'");
    expect(one("started < '2026-11-01'")).toBe("started < '2026-11-01T00:00:00+08:00'");
    expect(one("'2026-11-01' <= started")).toBe("started >= '2026-11-01T00:00:00+08:00'");
    expect(one("started = DATE '2026-11-01'")).toBe(
      "(started >= '2026-11-01T00:00:00+08:00') AND (started < '2026-11-02T00:00:00+08:00')",
    );
    expect(one("started <> '2026-11-01'")).toBe(
      "(started < '2026-11-01T00:00:00+08:00') OR (started >= '2026-11-02T00:00:00+08:00')",
    );
    expect(one("started BETWEEN '2026-11-01' AND '2026-11-03'")).toBe(
      "(started >= '2026-11-01T00:00:00+08:00') AND (started < '2026-11-04T00:00:00+08:00')",
    );
    expect(one("started >= CURRENT_DATE - INTERVAL '1 month'")).toBe(
      "started >= '2026-10-05T00:00:00+08:00'",
    );
  });

  it("A4: a date parameter is read in the zone too", () => {
    const r = rewrite(where("started >= CAST($1 AS date)"), { 1: "2026-10-01" });
    expect(r.main.params).toEqual(["2026-10-01T00:00:00+08:00"]);
  });

  it("A4: each column in its own slot's zone", () => {
    const london = health({ slot: "sl_l", name: "l", timezone: "Europe/London" });
    const r = rewrite(
      "SELECT count(*) FROM health.runs a JOIN l.runs b ON a.laps = b.laps WHERE a.started >= '2026-11-01' AND b.started >= '2026-11-01'",
      {},
      [health(), london],
    );
    expect(r.main.params).toEqual(["2026-11-01T00:00:00+08:00", "2026-11-01T00:00:00+00:00"]);
  });

  it("A5: saveslot_now() moved by an interval, calendar days on the zone's wall clock", () => {
    const r = rewrite(
      where(
        "started > now() - INTERVAL '30 days' AND started < saveslot_now() + INTERVAL '2 hours'",
      ),
    );
    expect(r.main.params).toEqual(["2026-10-06T12:00:00+08:00", "2026-11-05T14:00:00+08:00"]);
    expect(r.readAs.map((x) => x.to)).toEqual([
      "'2026-10-06T12:00:00+08:00'",
      "'2026-11-05T14:00:00+08:00'",
    ]);
  });

  it("A5: moved twice, each move in turn", () => {
    const r = rewrite(where("started > now() - INTERVAL '1 month' - INTERVAL '2 hours'"));
    expect(r.main.params).toEqual(["2026-10-05T10:00:00+08:00"]);
    expect(r.readAs.map((x) => [x.from, x.to])).toEqual([
      ["(now() - INTERVAL '1 month') - INTERVAL '2 hours'", "'2026-10-05T10:00:00+08:00'"],
    ]);
  });

  it("A6: a wall-clock time against a zoned date-time is that time in the slot's zone", () => {
    const r = rewrite(where("started >= '2026-11-01 06:30'"));
    expect(r.main.params).toEqual(["2026-11-01T06:30:00+08:00"]);
  });

  it("says each form once, the outermost, with what is inside it read too", () => {
    const r = rewrite("SELECT date_trunc('week', CURRENT_DATE) FROM runs");
    expect(r.readAs).toEqual([
      {
        loc: 7,
        from: "date_trunc('week', CURRENT_DATE)",
        to: "CAST(date_trunc('week', CAST(saveslot_today() AS timestamp)) AS date)",
        timezone: "Asia/Shanghai",
      },
    ]);
  });

  it("an instant with an offset is read as before, with nothing to say", () => {
    expect(rewrite(where("started >= '2026-11-01T00:00:00+08:00'")).readAs).toEqual([]);
  });
});

describe("what is still refused says what to write, with the caller's own column", () => {
  const S = (cond: string) => refusal(where(cond));

  it("the day of a zoned date-time: filter by date, total by a date field", () => {
    for (const e of [
      "started::date >= '2026-11-01'",
      "date_trunc('week', started) IS NULL",
      "EXTRACT(day FROM started) = 1",
    ]) {
      const r = S(e);
      expect(r.reason).toBe("function");
      expect(hint(r)).toContain("started >= saveslot_today() - 7");
      expect(hint(r)).toContain("date field");
    }
  });

  it("a date from the data against a zoned date-time", () => {
    expect(hint(S("date > started"))).toContain("started >= saveslot_today() - 7");
    expect(hint(S("date >= now() - INTERVAL '7 days'"))).toBe(
      "compare the date with a date: date >= saveslot_today() - 7",
    );
  });

  it("text instead of dates", () => {
    expect(hint(S("date::text LIKE '2026-11%'"))).toBe(
      "for a week or a month, write date_trunc('month', date); compare a date with a date",
    );
    expect(hint(S("to_char(date, 'YYYY-MM') = '2026-11'"))).toBe(
      "date_trunc('month', date) gives the month as a date",
    );
  });

  it("intervals where they mean nothing", () => {
    expect(S("date > date + INTERVAL '2 hours'")).toMatchObject({
      reason: "type",
      suggestion: "a date moves by days: date + 2",
    });
    expect(S("started > started - INTERVAL '1 day'").reason).toBe("type");
    expect(S("laps > INTERVAL '1 day'").reason).toBe("type");
    expect(S("date > date - INTERVAL '1 fortnight'").reason).toBe("type");
    expect(refusal("SELECT INTERVAL '7 days'").reason).toBe("type");
  });

  it("no hint names a function this version does not have", () => {
    for (const e of [
      "started::date >= '2026-11-01'",
      "date_trunc('week', started) IS NULL",
      "EXTRACT(day FROM started) = 1",
      "date > started",
      "date::timestamptz IS NULL",
    ]) {
      const r = S(e);
      expect(`${r.message} ${hint(r) ?? ""}`).not.toContain("saveslot_date");
    }
  });

  it("a value in the zone of the slots read, when they have different zones", () => {
    const both = [health(), ledger()];
    // A column has its own slot's zone; CURRENT_DATE and now() - INTERVAL '1 day' have none.
    expect(
      check(
        "SELECT count(*) FROM health.runs, ledger.expenses WHERE started >= '2026-11-01' AND runs.date = expenses.date",
        [],
        both,
      ).ok,
    ).toBe(true);
    expect(
      refusal(
        "SELECT count(*) FROM health.runs, ledger.expenses WHERE runs.date = CURRENT_DATE",
        [],
        both,
      ).reason,
    ).toBe("function");
    expect(
      hint(
        refusal(
          "SELECT count(*) FROM health.runs, ledger.expenses WHERE started > now() - INTERVAL '1 day'",
          [],
          both,
        ),
      ),
    ).toBe("write an instant with an offset, or split the query");
  });
});
