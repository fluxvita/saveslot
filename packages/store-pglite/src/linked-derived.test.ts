// Derived rules over linked tables (06-derived «时间依赖»; 04-contract «读外部只读表»), with a
// provider standing in for one: such a rule is computed when read (`time_dependency: "now"`), never
// stored; reading it fetches the linked table whole (a rule asks its provider for no time range in
// this version), outside the transaction, and evaluates the rule over those rows, the rule's own
// WHERE applied to them; the rows marked computed_at_read; no later page; over the limits,
// too_large naming the derived table; the definitions changed in between, definition_changed. With
// `query` and with `sql`, where a direct reference to the same linked table keeps its own window.
// Fictional names and values.

import {
  catalog,
  createOpsContext,
  createTenant,
  type LinkedProvider,
  type LinkedReadAnswer,
  type LinkedResolution,
  loadRsql,
  query,
  schemaDraft,
  sql,
} from "@fluxvita/saveslot-kernel";
import { unsupportedProvider } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const NOW = "2026-12-07T03:00:00.000Z";

const SLEEP: LinkedResolution = {
  fields: [
    { name: "start_at", type: "zoned_datetime", description: "when the night began" },
    { name: "minutes", type: "integer", description: "how long it lasted" },
  ],
  time: { type: "event", field: "start_at" },
  structure_version: "1",
  default_window_hours: 336,
};
const night = (start_at: string, minutes: string) => ({ start_at, minutes });
const NIGHTS = [
  // Long before any default window: a rule reads it, a direct read with no range does not.
  night("2026-10-01T23:00:00+08:00[Asia/Shanghai]", "500"),
  night("2026-12-04T23:00:00+08:00[Asia/Shanghai]", "420"),
  night("2026-12-05T23:30:00+08:00[Asia/Shanghai]", "380"),
  night("2026-12-06T22:45:00+08:00[Asia/Shanghai]", "455"),
];

let answer: () => Promise<LinkedReadAnswer>;
const asked: Any[] = [];
const provider: LinkedProvider = {
  ...unsupportedProvider(),
  resolve: async () => ({ outcome: "resolved", resolution: SLEEP }),
  read: async (input) => {
    asked.push(input);
    return answer();
  },
};
const providers = (name: string) => (name === "channels" ? provider : undefined);

let s: ReusableStore;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" } as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: NOW,
    confirmation: null,
  });
const refused = (p: Promise<unknown>): Promise<Any> =>
  p.then(
    () => {
      throw new Error("not refused");
    },
    (e: unknown) => e,
  );
const derived = (name: string, sql: string, fields: string[], td = "now") => ({
  name,
  kind: "derived",
  description: `${name}, from the nights`,
  rule: { sql, time_dependency: td },
  fields: fields.map((f) => ({ name: f, description: f })),
});
const SLEEP_TABLE = {
  name: "sleep",
  kind: "linked",
  description: "nights, from the watch",
  link: { provider: "channels", target: "watch/sleep" },
};
const RUNS = {
  name: "runs",
  kind: "base",
  description: "one row per run",
  time: { type: "none" },
  fields: [{ name: "km", type: "decimal", description: "how far" }],
};
const document = (tables: unknown[], base_version: number | null = null) => ({
  document: { slot: "health", base_version, timezone: "Asia/Shanghai", tables },
});

beforeAll(async () => {
  await loadRsql();
  s = await openReusable("saveslot-linked-derived-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  asked.length = 0;
  answer = async () => ({ outcome: "rows", rows: NIGHTS, filtered: [] });
  await createTenant(s.store, ctx());
  await schemaDraft(
    s.store,
    ctx(),
    document([
      RUNS,
      SLEEP_TABLE,
      derived("sleep_total", "SELECT sum(minutes) AS minutes, count(*) AS nights FROM sleep", [
        "minutes",
        "nights",
      ]),
      derived("long_nights", "SELECT count(*) AS nights FROM sleep WHERE minutes > 400", [
        "nights",
      ]),
    ]),
    { linked: providers },
  );
}, T);

describe("a derived rule over a linked table", () => {
  it(
    "is computed when read: declared otherwise it is refused, with the time dependency to write",
    async () => {
      const e = await refused(
        schemaDraft(
          s.store,
          ctx(),
          document(
            [
              RUNS,
              SLEEP_TABLE,
              derived(
                "sleep_total",
                "SELECT sum(minutes) AS minutes FROM sleep",
                ["minutes"],
                "none",
              ),
            ],
            1,
          ),
          { linked: providers },
        ),
      );
      expect(e).toMatchObject({ code: "validation_failed" });
      expect(JSON.stringify(e.details ?? e.detail)).toContain('\\"time_dependency\\": \\"now\\"');
      const c = (await catalog(s.store, ctx(), {
        level: "table",
        tables: ["sleep_total"],
      })) as Any;
      expect(c.tables[0].rule).toMatchObject({ time_dependency: "now" });
      expect(c.tables[0]).not.toHaveProperty("profile");
    },
    T,
  );

  it(
    "query: the linked table fetched whole, once; the rule over its rows, its WHERE after; no page",
    async () => {
      const r = (await query(s.store, ctx(), { table: "sleep_total" }, undefined, {
        linked: providers,
      })) as Any;
      expect(asked).toHaveLength(1);
      expect(asked[0]).not.toHaveProperty("range");
      expect(asked[0].limits).toEqual({ rows: 5_001, bytes: 8 * 1024 * 1024 });
      expect(r.rows).toEqual([
        {
          table: "health.sleep_total",
          key: {},
          values: { minutes: "1755", nights: "4" },
          marks: { computed_at_read: true },
          // A linked row has no flags: none to count, given as 0 all the same (04-contract §7).
          input_marks: { awaiting: 0, disputed: 0, flagged: 0, items: [], premise_changed: 0 },
        },
      ]);
      expect(r).not.toHaveProperty("next_position");
      const long = (await query(s.store, ctx(), { table: "long_nights" }, undefined, {
        linked: providers,
      })) as Any;
      // Over 400 minutes: 500, 420 and 455.
      expect(long.rows[0].values).toEqual({ nights: "3" });
    },
    T,
  );

  it(
    "sql: read by the rule whole; a direct reference with no time clause keeps its default window",
    async () => {
      const r = (await sql(
        s.store,
        ctx(),
        {
          sql: "SELECT t.nights AS by_rule, (SELECT count(*) FROM health.sleep) AS direct FROM health.sleep_total AS t",
        },
        { linked: providers },
      )) as Any;
      expect(asked).toHaveLength(1);
      expect(asked[0]).not.toHaveProperty("range");
      // The rule counts the October night; the direct reference, within 336 hours, does not.
      expect(r.rows).toEqual([["4", "3"]]);
    },
    T,
  );

  it(
    "over a linked table's limits: too_large naming the derived table, so the way out can be said",
    async () => {
      answer = async () => ({
        outcome: "rows",
        rows: Array.from({ length: 5_001 }, () => NIGHTS[1] as Any),
        filtered: [],
      });
      expect(
        await refused(
          query(s.store, ctx(), { table: "sleep_total" }, undefined, { linked: providers }),
        ),
      ).toMatchObject({
        code: "too_large",
        detail: {
          reason: "linked",
          table: "health.sleep",
          derived: "health.sleep_total",
          limit_rows: 5_000,
        },
      });
    },
    T,
  );

  it(
    "the definitions changed between the fetch and the rule: handle_expired, definition_changed",
    async () => {
      answer = async () => {
        await schemaDraft(
          s.store,
          ctx(),
          document(
            [
              RUNS,
              { ...SLEEP_TABLE, link: { provider: "channels", target: "watch/sleep-2" } },
              derived(
                "sleep_total",
                "SELECT sum(minutes) AS minutes, count(*) AS nights FROM sleep",
                ["minutes", "nights"],
              ),
            ],
            1,
          ),
          { linked: providers },
        );
        return { outcome: "rows", rows: NIGHTS, filtered: [] };
      };
      expect(
        await refused(
          query(s.store, ctx(), { table: "sleep_total" }, undefined, { linked: providers }),
        ),
      ).toMatchObject({ code: "handle_expired", detail: { reason: "definition_changed" } });
    },
    T,
  );

  it(
    "no provider configured: unavailable; a position: refused, there is no later page",
    async () => {
      expect(
        await refused(
          query(s.store, ctx(), { table: "sleep_total" }, undefined, { linked: () => undefined }),
        ),
      ).toMatchObject({ code: "unavailable", detail: { reason: "linked_not_configured" } });
      expect(
        await refused(
          query(s.store, ctx(), { table: "sleep_total", position: "x" }, undefined, {
            linked: providers,
          }),
        ),
      ).toMatchObject({
        code: "invalid_argument",
        detail: { reason: "malformed", param: "position" },
      });
    },
    T,
  );
});
