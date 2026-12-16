// SQL analysis (02-architecture §4 «Contract operations and internal operations», `analyzeSql`):
// the table and field IDs a restricted statement resolves to, for what the call sees; not executed,
// no read recorded; refused as `sql` refuses the statement. The service works out an Artifact's
// `affected_artifacts` from it (12-artifacts/04-lifecycle §5). Fictional data.

import { analyzeSql, createOpsContext, loadRsql, type Visibility } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";
import {
  buildTenant,
  LEDGER,
  LEDGER_ONLY,
  NOW,
  refusal,
  runSql,
  TENANT,
  USER,
  VAULT,
} from "./testing/sql-tenant.fixture.ts";

let s: ReusableStore;
beforeAll(async () => {
  await loadRsql();
  s = await openReusable("saveslot-analyze-sql-");
  await buildTenant(s);
}, 300_000);
afterAll(async () => {
  await s?.close();
}, 120_000);

const ctx = (visibility: Visibility = { kind: "all" }) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: NOW,
    confirmation: null,
  });
const analyze = (sql: string, paramCount = 0, visibility?: Visibility) =>
  analyzeSql(s.store, ctx(visibility), { sql, paramCount });

/** The reads in the store, counted. */
const readsRecorded = () =>
  s.store.read(async (tx) =>
    Number((await tx.query<{ n: string }>("SELECT count(*) AS n FROM read_log")).rows[0]?.n),
  );

describe("analyzeSql", () => {
  it("gives each table and field the statement names, once, by ID", async () => {
    expect(
      await analyze("SELECT note, date FROM spend WHERE note <> '' ORDER BY date, note"),
    ).toEqual({
      tables: [{ slot: LEDGER, table: "t1" }],
      fields: [
        { slot: LEDGER, table: "t1", field: "f1" },
        { slot: LEDGER, table: "t1", field: "f4" },
      ],
      usesNow: false,
      qualifiedSlots: [],
    });
  });

  it.each([
    ["saveslot_now()", "SELECT saveslot_now() AS t FROM spend", true],
    ["now()", "SELECT now() AS t FROM spend", true],
    ["CURRENT_TIMESTAMP", "SELECT CURRENT_TIMESTAMP AS t FROM spend", true],
    ["a comment inside the call", "SELECT saveslot_now/**/() AS t FROM spend", true],
    ["the name quoted", 'SELECT "saveslot_now"() AS t FROM spend', true],
    ["saveslot_today()", "SELECT date FROM spend WHERE date = saveslot_today()", true],
    ["CURRENT_DATE", "SELECT date FROM spend WHERE date = CURRENT_DATE", true],
    ["a state table of instants, no time clause", "SELECT guest FROM rooms", true],
    ["a state table of days, no time clause", "SELECT category FROM budgets", true],
    ["an event table only", "SELECT note FROM spend WHERE date >= '2026-01-01'", false],
  ])(
    "whether the result can change with the evaluation instant alone: %s",
    async (_n, sql, now) => {
      expect((await analyze(sql)).usesNow).toBe(now);
    },
  );

  it("a `*` names every visible field of the table", async () => {
    const star = await analyze("SELECT * FROM spend");
    expect(star.fields.map((f) => f.field)).toEqual([
      "f1",
      "f2",
      "f3",
      "f4",
      "f5",
      "f6",
      "f7",
      "f8",
    ]);
  });

  it("tables of two slots, in a join and a CTE", async () => {
    const r = await analyze(
      `WITH b AS (SELECT category, amount FROM budgets)
       SELECT s.note, b.amount, v.secret FROM spend s JOIN b ON b.category = s.note, vault.secrets v`,
    );
    expect(r.tables).toEqual([
      { slot: LEDGER, table: "t1" },
      { slot: LEDGER, table: "t3" },
      { slot: VAULT, table: "t11" },
    ]);
    expect(r.fields).toEqual([
      { slot: LEDGER, table: "t1", field: "f4" },
      { slot: LEDGER, table: "t3", field: "f1" },
      { slot: LEDGER, table: "t3", field: "f2" },
      { slot: VAULT, table: "t11", field: "f1" },
    ]);
  });

  it("parameters are counted as sql counts them", async () => {
    const r = await analyze("SELECT note FROM spend WHERE date BETWEEN $1 AND $2", 2);
    expect(r.tables).toEqual([{ slot: LEDGER, table: "t1" }]);
    expect(await refusal(analyze("SELECT note FROM spend WHERE date = $1", 0))).toEqual(
      await refusal(runSql(s, { sql: "SELECT note FROM spend WHERE date = $1" })),
    );
  });

  it("a table the call cannot see is refused as sql refuses it", async () => {
    const sql = "SELECT secret FROM vault.secrets";
    expect(await refusal(analyze(sql, 0, LEDGER_ONLY))).toEqual(
      await refusal(runSql(s, { sql }, { visibility: LEDGER_ONLY })),
    );
  });

  it("is not executed and records no read", async () => {
    const before = await readsRecorded();
    await analyze("SELECT note FROM spend");
    expect(await readsRecorded()).toBe(before);
  });
});
