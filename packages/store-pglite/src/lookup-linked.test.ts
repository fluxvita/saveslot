// `lookup` over a linked table (04-contract §10 `lookup` «Linked tables»), with a provider standing in
// for one: the table matched by its name as any other; `period` pushed down as
// `FOR VALID_TIME FROM … TO …`, the one range asked of the provider, once a call; without it the
// default window, said in `linked`; no `latest`; each statement in `queries`, handed to `sql`,
// gives the same answer; the table re-pointed between the fetch and the statements is
// handle_expired. Fictional names and values.

import {
  createOpsContext,
  createTenant,
  type LinkedProvider,
  type LinkedReadAnswer,
  type LinkedResolution,
  linkedProviders,
  loadRsql,
  lookup,
  schemaDraft,
  sql,
} from "@fluxvita/saveslot-kernel";
import { unsupportedProvider } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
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
const NIGHTS = [
  { start_at: "2026-12-04T23:00:00+08:00[Asia/Shanghai]", minutes: "420" },
  { start_at: "2026-12-05T23:30:00+08:00[Asia/Shanghai]", minutes: "380" },
  { start_at: "2026-12-06T22:45:00+08:00[Asia/Shanghai]", minutes: "455" },
];

let answer: (target: string) => Promise<LinkedReadAnswer>;
const asked: Any[] = [];
const provider: LinkedProvider = {
  ...unsupportedProvider(),
  resolve: async () => ({ outcome: "resolved", resolution: SLEEP }),
  read: async (input) => {
    asked.push(input);
    return answer(input.target);
  },
};
const providers = linkedProviders({ channels: provider });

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
const ask = (params: Record<string, unknown>): Promise<Any> =>
  lookup(s.store, ctx(), params, { linked: providers });
const refused = (p: Promise<unknown>): Promise<Any> =>
  p.then(
    () => {
      throw new Error("not refused");
    },
    (e: unknown) => e,
  );
const sleepTable = (target: string) => ({
  name: "sleep",
  kind: "linked",
  description: "nights, from the watch",
  link: { provider: "channels", target },
});

beforeAll(async () => {
  await loadRsql();
  s = await openReusable("saveslot-lookup-linked-");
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
    {
      document: {
        slot: "health",
        base_version: null,
        timezone: "Asia/Shanghai",
        tables: [sleepTable("watch/sleep")],
      },
    },
    { linked: providers },
  );
}, T);

describe("lookup over a linked table", () => {
  it(
    "a period: pushed down after the table's name, the one range asked, once",
    async () => {
      const r = await ask({ about: "sleep", period: "2026-12-05..2026-12-06", rows: 2 });
      expect(r.status).toBe("answered");
      expect(r.table).toBe("health.sleep");
      expect(r.time).toEqual({ type: "event", field: "start_at" });
      expect(r.period).toEqual({
        from: "2026-12-05",
        to: "2026-12-06",
        timezone: "Asia/Shanghai",
        applied: true,
      });
      // The night that began on 12-04 is outside the period, though the provider gave it.
      expect(r.summary.count).toBe(2);
      expect(r.summary.fields).toEqual([
        { field: "minutes", sum: "835", avg: "417.5", min: "380", max: "455" },
      ]);
      expect(r.queries.summary.sql).toContain("FROM health.sleep FOR VALID_TIME FROM $1 TO $2");
      expect(r.queries.summary.sql).not.toContain("WHERE");
      expect(asked).toHaveLength(1);
      expect(asked[0].range).toEqual({
        from: "2026-12-04T16:00:00.000Z",
        to: "2026-12-06T16:00:00.000Z",
      });
      expect(r.linked).toEqual([
        {
          table: "health.sleep",
          range: { from: "2026-12-04T16:00:00.000Z", to: "2026-12-06T16:00:00.000Z" },
        },
      ]);
      expect(r.rows.rows.map((x: Any[]) => x[1])).toEqual(["455", "380"]);
      expect(r).not.toHaveProperty("latest");
    },
    T,
  );

  it(
    "each statement in queries, handed to sql, gives the same answer",
    async () => {
      const r = await ask({ about: "health.sleep", period: "2026-12-05..2026-12-06" });
      for (const q of [r.queries.summary, r.queries.rows]) {
        const again: Any = await sql(
          s.store,
          ctx(),
          { sql: q.sql, params: q.params },
          { linked: providers },
        );
        const mine = q === r.queries.summary ? [[String(r.summary.count), "835"]] : r.rows.rows;
        if (q === r.queries.summary) expect(again.rows[0].slice(0, 2)).toEqual(mine[0]);
        else expect(again.rows).toEqual(mine);
      }
    },
    T,
  );

  it(
    "no period: the default window, said in linked as sql says it",
    async () => {
      const r = await ask({ about: "sleep", rows: 0 });
      expect(r.summary.count).toBe(3);
      expect(r).not.toHaveProperty("period");
      expect(r.queries.summary.sql).not.toContain("VALID_TIME");
      expect(asked).toHaveLength(1);
      expect(r.linked).toEqual([
        {
          table: "health.sleep",
          range: { from: "2026-11-23T03:00:00.000Z", to: NOW },
          default_window_hours: 336,
        },
      ]);
      expect(r).not.toHaveProperty("rows");
    },
    T,
  );

  it(
    "nothing in the period: no latest, which would ask the provider outside it",
    async () => {
      const r = await ask({ about: "sleep", period: "2026-11-01..2026-11-02" });
      expect(r.summary.count).toBe(0);
      expect(r).not.toHaveProperty("latest");
      expect(asked).toHaveLength(1);
    },
    T,
  );

  it(
    "the table re-pointed between the fetch and the statements: handle_expired, definition_changed",
    async () => {
      answer = async () => {
        await schemaDraft(
          s.store,
          ctx(),
          {
            document: {
              slot: "health",
              base_version: 1,
              timezone: "Asia/Shanghai",
              tables: [sleepTable("watch/sleep-2")],
            },
          },
          { linked: providers },
        );
        return { outcome: "rows", rows: NIGHTS, filtered: [] };
      };
      expect(await refused(ask({ about: "sleep" }))).toMatchObject({
        code: "handle_expired",
        detail: { reason: "definition_changed" },
      });
    },
    T,
  );

  it(
    "a derived table computed at read from a linked one: its linked rows fetched as sql fetches them",
    async () => {
      await schemaDraft(
        s.store,
        ctx(),
        {
          document: {
            slot: "nights",
            base_version: null,
            timezone: "Asia/Shanghai",
            tables: [
              {
                name: "naps",
                kind: "base",
                description: "one row per nap",
                time: { type: "none" },
                fields: [{ name: "minutes", type: "integer", description: "how long" }],
              },
              sleepTable("watch/sleep"),
              {
                name: "sleep_total",
                kind: "derived",
                description: "all the nights, from the watch",
                rule: {
                  sql: "SELECT sum(minutes) AS minutes, count(*) AS nights FROM sleep",
                  time_dependency: "now",
                },
                fields: [
                  { name: "minutes", description: "minutes in all" },
                  { name: "nights", description: "how many nights" },
                ],
              },
            ],
          },
        },
        { linked: providers },
      );
      asked.length = 0;
      const r = await ask({ about: "nights.sleep_total" });
      expect(r.status).toBe("answered");
      expect(r.time).toEqual({ type: "derived" });
      expect(r.summary.count).toBe(1);
      expect(r.rows.rows).toEqual([["1255", "3"]]);
      // Fetched once, before the statements, as `sql` of the same statement fetches it.
      expect(asked).toHaveLength(1);
      const again: Any = await sql(
        s.store,
        ctx(),
        { sql: r.queries.rows.sql, params: r.queries.rows.params },
        { linked: providers },
      );
      expect(again.rows).toEqual(r.rows.rows);
      expect(r.linked).toEqual(again.linked);
    },
    T,
  );
});

it(
  "a linked breakdown reports groups beyond the single fetched page",
  async () => {
    const daily: LinkedProvider = {
      ...provider,
      resolve: async () => ({
        outcome: "resolved",
        resolution: {
          fields: [{ name: "day", type: "date", description: "day" }],
          time: { type: "event", field: "day" },
          structure_version: "1",
        },
      }),
      read: async () => ({
        outcome: "rows",
        rows: Array.from({ length: 1001 }, (_, i) => ({
          day: new Date(Date.UTC(2020, 0, i + 1)).toISOString().slice(0, 10),
        })),
        filtered: [],
      }),
    };
    const linked = linkedProviders({ channels: daily });
    await schemaDraft(
      s.store,
      ctx(),
      {
        document: {
          slot: "monitor",
          base_version: null,
          timezone: "UTC",
          tables: [sleepTable("watch/days")],
        },
      },
      { linked },
    );
    const r = await lookup(
      s.store,
      ctx(),
      { about: "monitor.sleep", period: "2020-01-01..2022-09-27", group_by: "day", rows: 0 },
      { linked },
    );
    expect(r).toMatchObject({ summary: { count: 1001 }, groups_truncated: true });
    if (r.status === "answered") expect(r.groups).toHaveLength(1000);
  },
  T,
);
