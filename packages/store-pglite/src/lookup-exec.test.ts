// `lookup` run on PGlite (04-contract §10 `lookup`; 04-contract-types §4.10), on the tenant of the
// `sql` tests: the table found and the answer from it; every statement in `queries`, handed to
// `sql` as it is, gives the same summary, groups, rows and latest; nothing in the period gives the latest
// record's date; a table without time does not apply the period, a `zoned_datetime` one is not
// grouped, both with a warning; what is out of the caller's range is in no list; what is recorded
// is what `sql` records for the same statement, and not the words of `about`.

import { loadRsql } from "@fluxvita/saveslot-kernel";
import { lookupInTx } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";
import {
  buildTenant,
  LEDGER,
  LEDGER_ONLY,
  NOW,
  refusal,
  runSql,
  USER,
} from "./testing/sql-tenant.fixture.ts";

let s: ReusableStore;
beforeAll(async () => {
  await loadRsql();
  s = await openReusable("saveslot-lookup-", { buffered: true });
  await buildTenant(s);
}, 300_000);
afterAll(async () => {
  await s?.close();
}, 120_000);

type Visibility = Parameters<typeof runSql>[2] extends infer O
  ? O extends { visibility?: infer V }
    ? V
    : never
  : never;

let reads = 0;
async function lookup(params: Record<string, unknown>, visibility: Visibility = { kind: "all" }) {
  return s.store.read((tx) =>
    lookupInTx(tx, {
      actor: USER as never,
      task: null,
      now: NOW as never,
      visibility,
      params,
      newRead: () => `rd_${String(++reads).padStart(16, "0")}` as never,
    }),
  );
}

type Answered = Extract<Awaited<ReturnType<typeof lookup>>["result"], { status: "answered" }>;
async function answered(params: Record<string, unknown>): Promise<Answered> {
  const { result } = await lookup(params);
  if (result.status !== "answered") throw new Error(`not answered: ${JSON.stringify(result)}`);
  return result;
}

/** Each statement handed to `sql` as it is: the same rows as the answer was made from. */
async function sameAsSql(r: Answered): Promise<void> {
  const summary = (
    await runSql(s, { sql: r.queries.summary.sql, params: r.queries.summary.params })
  ).result;
  expect(Number(summary.rows[0]?.[0])).toBe(r.summary.count);
  for (const f of r.summary.fields ?? []) {
    const at = (suffix: string) =>
      summary.rows[0]?.[summary.columns.findIndex((c) => c.name === `${f.field}_${suffix}`)];
    expect([f.sum, f.avg, f.min, f.max]).toEqual(
      ["sum", "avg", "min", "max"].map((k) => (at(k) === null ? undefined : String(at(k)))),
    );
  }
  if (r.queries.groups !== undefined) {
    const g = (
      await runSql(s, {
        sql: r.queries.groups.sql,
        params: r.queries.groups.params,
        max_rows: 1000,
      })
    ).result;
    expect(g.rows.map((x) => [String(x[0]), Number(x[1])])).toEqual(
      (r.groups ?? []).map((x) => [x.from, x.count]),
    );
  }
  if (r.queries.rows !== undefined) {
    const rows = (await runSql(s, { sql: r.queries.rows.sql, params: r.queries.rows.params }))
      .result;
    expect(rows.rows).toEqual(r.rows?.rows);
    expect(rows.columns).toEqual(r.rows?.columns);
  }
  if (r.queries.latest !== undefined) {
    const latest = (await runSql(s, { sql: r.queries.latest.sql, params: r.queries.latest.params }))
      .result;
    const at = latest.rows[0]?.[0];
    expect(at === null || at === undefined ? undefined : String(at)).toBe(r.latest);
  }
}

describe("answered", () => {
  it("an enum value: the table, the condition, the summary of its numeric fields", async () => {
    const r = await answered({ about: "food", period: "2026-11" });
    expect(r).toMatchObject({
      table: "ledger.spend",
      time: { type: "event", field: "date" },
      fields: ["distance", "pieces", "rate"],
      filters: [{ field: "category", values: ["food"] }],
      matched: [
        {
          term: "food",
          kind: "enum_value",
          table: "ledger.spend",
          field: "category",
          value: "food",
        },
      ],
      period: { from: "2026-11-01", to: "2026-11-30", timezone: "Asia/Shanghai", applied: true },
      sv: { ledger: 1 },
    });
    // Three food rows in November; the revoked one is not among them.
    expect(r.summary.count).toBe(3);
    expect(r.summary.fields?.[0]).toMatchObject({ field: "distance", unit: "km", sum: "4.5" });
    expect(r.queries.summary.params).toEqual(["food", "2026-11-01", "2026-11-30"]);
    await sameAsSql(r);
  });

  it("the latest rows: by occurrence time, latest first, all fields in schema order", async () => {
    const r = await answered({ about: "spend", rows: 2 });
    expect(r.matched).toEqual([]);
    expect(r.rows?.columns.map((c) => c.name)).toEqual([
      "date",
      "category",
      "distance",
      "note",
      "pieces",
      "rate",
      "paid",
      "at",
    ]);
    expect(r.rows?.rows.map((x) => x[0])).toEqual(["2026-11-04", "2026-11-03"]);
    await sameAsSql(r);
  });

  it("`slot.table` names the table: no words matched", async () => {
    const r = await answered({ about: "ledger.spend", rows: 0 });
    expect(r.matched).toEqual([]);
    expect(r.rows).toBeUndefined();
    expect(r.queries.rows).toBeUndefined();
  });

  it("groups by period on a date field", async () => {
    const r = await answered({ about: "food", period: "2026-11", group_by: "day", rows: 0 });
    expect(r.groups?.map((g) => [g.from, g.count])).toEqual([
      ["2026-11-01", 1],
      ["2026-11-03", 1],
      ["2026-11-04", 1],
    ]);
    await sameAsSql(r);
    const w = await answered({ about: "food", period: "2026-11", group_by: "month", rows: 0 });
    expect(w.groups?.map((g) => [g.from, g.count])).toEqual([["2026-11-01", 3]]);
    await sameAsSql(w);
  });

  it("nothing in the period: the latest record's date, without values", async () => {
    const r = await answered({ about: "food", period: "2025" });
    expect(r.summary.count).toBe(0);
    expect(r.latest).toBe("2026-11-04");
    // The fourth statement is in `queries`, and `sql` gives the same latest from it.
    expect(r.queries.latest?.sql).toMatch(/^SELECT max\(/);
    await sameAsSql(r);
    // Records in the period: no fourth statement.
    const nov = await answered({ about: "food", period: "2026-11" });
    expect(nov.latest).toBeUndefined();
    expect(nov.queries.latest).toBeUndefined();
  });

  it("a state table: segments in effect today, or overlapping the period", async () => {
    const today = await answered({ about: "budgets", rows: 0 });
    expect(today.time).toEqual({ type: "state", granularity: "date" });
    expect(today.summary).toEqual({ count: 1 });
    // Its numeric field is not summarised, so it is not among the fields asked (§4.10 `fields`).
    expect(today.fields).toEqual([]);
    await sameAsSql(today);
    const oct = await answered({ about: "budgets", period: "2026-10" });
    expect(oct.summary.count).toBe(1);
    expect(oct.queries.summary.sql).toContain("FOR VALID_TIME FROM $1 TO $2");
    expect(oct.queries.summary.params).toEqual(["2026-10-01", "2026-11-01"]);
    await sameAsSql(oct);
  });

  it("a zoned date-time: the period by the day's first instants in the slot's zone", async () => {
    const r = await answered({ about: "visits", period: "2026-11-02" });
    expect(r.queries.summary.params).toEqual([
      "2026-11-01T16:00:00.000Z",
      "2026-11-02T16:00:00.000Z",
    ]);
    expect(r.summary.count).toBe(1);
    await sameAsSql(r);
  });
});

describe("warnings", () => {
  it("a table without time: the period is not applied", async () => {
    const r = await answered({ about: "settings", period: "this month" });
    expect(r.period).toMatchObject({ applied: false });
    expect(r.summary.count).toBe(2);
    expect(r.warnings).toEqual([{ code: "period_not_applied", table: "ledger.settings" }]);
  });

  it("a zoned_datetime occurrence field: no groups, only the summary", async () => {
    const r = await answered({ about: "visits", group_by: "day" });
    expect(r.groups).toBeUndefined();
    expect(r.queries.groups).toBeUndefined();
    expect(r.warnings).toEqual([
      { code: "group_by_unavailable", table: "ledger.visits", field: "at" },
    ]);
  });
});

describe("not answered, and refused", () => {
  it("a field name alone: only close", async () => {
    const { result } = await lookup({ about: "distance" });
    expect(result).toMatchObject({
      status: "no_match",
      closest: [{ table: "ledger.spend", matched: [{ term: "distance", kind: "field" }] }],
    });
  });

  it("nothing close: the slots in range, and nothing out of it", async () => {
    const { result } = await lookup({ about: "secrets weather" }, LEDGER_ONLY);
    expect(result).toMatchObject({ status: "no_match", closest: [] });
    expect(JSON.stringify(result)).not.toContain("vault");
    if (result.status === "no_match") expect(result.slots?.map((x) => x.slot)).toEqual(["ledger"]);
  });

  it("tied tables: only those in range are listed", async () => {
    // `secrets` (vault), `rooms` and `budgets` (ledger) each match on their own name.
    const all = await lookup({ about: "secrets rooms budgets" });
    expect(all.result.status).toBe("ambiguous");
    expect(JSON.stringify(all.result)).toContain("vault.secrets");
    const { result } = await lookup({ about: "secrets rooms budgets" }, LEDGER_ONLY);
    expect(result.status).toBe("ambiguous");
    if (result.status === "ambiguous")
      expect(result.candidates.map((c) => c.table).sort()).toEqual([
        "ledger.budgets",
        "ledger.rooms",
      ]);
    expect(JSON.stringify(result)).not.toContain("vault");
  });

  it("tied tables, recorded as catalog: with the slot when every candidate is in one, without when in two", async () => {
    // 03-data-model «Read record»: a read of one slot only records it, so that a whole slot's
    // deletion takes the record with the slot.
    const one = await lookup({ about: "secrets rooms budgets" }, LEDGER_ONLY);
    expect(one.result.status).toBe("ambiguous");
    expect(one.entries.map((e) => [e.operation, e.slot])).toEqual([["catalog", LEDGER]]);
    expect(one.entries[0]?.sv).toBe(1);
    const two = await lookup({ about: "secrets rooms budgets" });
    expect(two.result.status).toBe("ambiguous");
    expect(two.entries.map((e) => [e.operation, e.slot])).toEqual([["catalog", undefined]]);
  });

  it("visibility by field: refused before anything is read", async () => {
    const byField = {
      kind: "scoped",
      slots: [{ slot: LEDGER, tables: [{ table: "t1", fields: ["f1"] }] }],
    } as unknown as Visibility;
    expect(await refusal(lookup({ about: "food" }, byField))).toMatchObject({
      code: "internal",
      reason: "not_implemented",
    });
  });

  it("a period in no form: every form listed, and an example", async () => {
    const e = await refusal(lookup({ about: "food", period: "lately" }));
    expect(e).toMatchObject({ code: "invalid_argument", reason: "malformed", param: "period" });
    expect(e["allowed_values"]).toContain("last N days");
    expect(e["example"]).toBeDefined();
  });

  it.each([
    ["tied tables", "secrets rooms budgets"],
    ["nothing close", "weather forecast"],
  ])("a period in no form with %s: refused before the words are matched", async (_, about) => {
    const e = await refusal(lookup({ about, period: "lately" }));
    expect(e).toMatchObject({ code: "invalid_argument", reason: "malformed", param: "period" });
  });

  it("a table named that is not there", async () => {
    const e = await refusal(lookup({ about: "ledger.nothing" }));
    expect(e).toMatchObject({ code: "unknown_table", param: "about" });
  });

  it.each([
    [{ about: "" }, "about"],
    [{ about: "x".repeat(201) }, "about"],
    [{ about: "food", rows: 51 }, "rows"],
    [{ about: "food", group_by: "hour" }, "group_by"],
    [{ about: "food", extra: 1 }, "extra"],
  ])("%j: malformed", async (params, param) => {
    expect(await refusal(lookup(params))).toMatchObject({
      code: "invalid_argument",
      reason: "malformed",
      param,
    });
  });
});

describe("the read record", () => {
  it("each statement as sql records it, and not the words of about", async () => {
    const out = await lookup({ about: "food", period: "2026-11", rows: 3 });
    if (out.result.status !== "answered") throw new Error("not answered");
    expect(out.entries).toHaveLength(2);
    const viaSql = await runSql(s, {
      sql: out.result.queries.summary.sql,
      params: out.result.queries.summary.params,
    });
    expect(out.entries[0]?.shape).toBe(viaSql.entry.shape);
    expect(out.entries.every((e) => e.operation === "sql")).toBe(true);
    expect(JSON.stringify(out.entries)).not.toContain("food");
  });

  it("nothing is read when nothing is answered", async () => {
    expect((await lookup({ about: "weather" })).entries).toEqual([]);
  });
});

it("a daily breakdown reports a partial page only when a later group exists", async () => {
  const { createOpsContext, write } = await import("@fluxvita/saveslot-kernel");
  const { TENANT } = await import("./testing/sql-tenant.fixture.ts");
  const ctx = createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600000,
    idempotency_key_window: 86400000,
    now: NOW,
    confirmation: null,
  });
  for (let start = 0; start < 1001; start += 50) {
    const ops = Array.from({ length: Math.min(50, 1001 - start) }, (_, i) => ({
      intent: "insert",
      table: "ledger.spend",
      set: {
        category: "rent",
        date: new Date(Date.UTC(2020, 0, 1 + start + i)).toISOString().slice(0, 10),
      },
    }));
    await write(s.store, ctx, { sv: 1, ops });
  }
  for (const [end, n] of [
    ["2022-09-26", 1000],
    ["2022-09-27", 1001],
  ] as const) {
    const r = await answered({
      about: "ledger.spend",
      period: `2020-01-01..${end}`,
      group_by: "day",
      rows: 1,
    });
    expect(r.summary.count).toBe(n);
    expect(r.rows?.rows[0]?.[0]).toBe(end);
    expect(r.groups).toHaveLength(1000);
    expect(r.groups?.at(-1)?.from).toBe("2022-09-26");
    if (n === 1000) expect(r).not.toHaveProperty("groups_truncated");
    else expect(r.groups_truncated).toBe(true);
  }
  const last = await answered({
    about: "ledger.spend",
    period: "2022-09-27",
    group_by: "day",
    rows: 0,
  });
  expect(last.groups).toMatchObject([{ from: "2022-09-27", count: 1 }]);
  expect(last).not.toHaveProperty("groups_truncated");
}, 120_000);
