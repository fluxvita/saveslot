// Reading linked tables with `sql` (04-contract «Reading linked tables»; 03-data-model «Restricted SQL»), with a
// provider standing in for one: each linked table fetched once a call, outside the transaction, the
// union of its references' ranges asked; `FOR VALID_TIME FROM … TO …` the range pushed down, the
// default window without one; joined with a slot's own table; the statement's limits over all its
// linked tables, a cut answer never complete; the definition changed between the fetch and the
// statement; the read recorded at table level with the rows fetched. Fictional names and values.

import {
  createOpsContext,
  createTenant,
  type LinkedProvider,
  type LinkedReadAnswer,
  type LinkedResolution,
  linkedProviders,
  loadRsql,
  NO_LINKED_PROVIDERS,
  readsList,
  schemaDraft,
  sql,
  write,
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
    { name: "deep", type: "quantity", unit: "min", scale: 0, description: "deep sleep" },
  ],
  time: { type: "event", field: "start_at" },
  structure_version: "1",
  default_window_hours: 336,
};
const STEPS: LinkedResolution = {
  fields: [
    { name: "day", type: "date", description: "the day" },
    { name: "steps", type: "integer", description: "steps that day" },
  ],
  time: { type: "event", field: "day" },
  structure_version: "1",
};
const NIGHTS = [
  {
    start_at: "2026-12-04T23:00:00+08:00[Asia/Shanghai]",
    minutes: "420",
    deep: { value: "90", unit: "min" },
  },
  { start_at: "2026-12-05T23:30:00+08:00[Asia/Shanghai]", minutes: "380", deep: null },
  {
    start_at: "2026-12-06T22:45:00+08:00[Asia/Shanghai]",
    minutes: "455",
    deep: { value: "110", unit: "min" },
  },
];

/** What the provider answers a read with, by target, and the reads it was asked. */
let answer: (target: string) => Promise<LinkedReadAnswer>;
const asked: Any[] = [];
const provider: LinkedProvider = {
  ...unsupportedProvider(),
  resolve: async ({ target }) => ({
    outcome: "resolved",
    resolution: target.startsWith("watch/steps")
      ? target.endsWith("-36h")
        ? { ...STEPS, default_window_hours: 36 }
        : STEPS
      : SLEEP,
  }),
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
const run = (text: string, linked = providers): Promise<Any> =>
  sql(s.store, ctx(), { sql: text }, { linked });
const refused = (p: Promise<unknown>): Promise<Any> =>
  p.then(
    () => {
      throw new Error("not refused");
    },
    (e: unknown) => e,
  );
const linkedTable = (name: string, target: string) => ({
  name,
  kind: "linked",
  description: `${name}, from the watch`,
  link: { provider: "channels", target },
});

beforeAll(async () => {
  await loadRsql();
  s = await openReusable("saveslot-linked-sql-");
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
        tables: [
          {
            name: "runs",
            kind: "base",
            description: "one row per run",
            time: { type: "none" },
            fields: [{ name: "km", type: "decimal", scale: 1, description: "how far" }],
          },
          linkedTable("sleep", "watch/sleep"),
        ],
      },
    },
    { linked: providers },
  );
}, T);

describe("sql over a linked table", () => {
  it(
    "its rows as columns of the compiled types; the default window asked once and said; no next page",
    async () => {
      const r = await run("SELECT minutes, deep FROM health.sleep ORDER BY minutes");
      expect(r.columns).toEqual([
        { name: "minutes", type: "integer" },
        { name: "deep", type: "quantity", unit: "min" },
      ]);
      expect(r.rows).toEqual([
        ["380", null],
        ["420", "90"],
        ["455", "110"],
      ]);
      expect(r.linked).toEqual([
        {
          table: "health.sleep",
          range: { from: "2026-11-23T03:00:00.000Z", to: NOW },
          default_window_hours: 336,
        },
      ]);
      expect(r).not.toHaveProperty("next_position");
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatchObject({
        target: "watch/sleep",
        structure_version: "1",
        range: { from: "2026-11-23T03:00:00.000Z", to: NOW },
        limits: { rows: 5_001 },
      });
    },
    T,
  );

  it(
    "FOR VALID_TIME FROM … TO … is the range asked; rows the provider gave outside it are not read",
    async () => {
      const r = await run(
        "SELECT count(*) AS n FROM health.sleep FOR VALID_TIME FROM '2026-12-05T00:00:00+08:00' TO '2026-12-08T00:00:00+08:00'",
      );
      expect(asked[0].range).toEqual({
        from: "2026-12-04T16:00:00.000Z",
        to: "2026-12-07T16:00:00.000Z",
      });
      expect(r.linked[0]).not.toHaveProperty("default_window_hours");
      // The provider gave all three nights; the one before the range is not read.
      expect(r.rows).toEqual([["2"]]);
    },
    T,
  );

  it(
    "two references to one table: fetched once, the union of their ranges asked",
    async () => {
      const r = await run(
        `SELECT a.minutes AS a, b.minutes AS b
           FROM health.sleep FOR VALID_TIME FROM '2026-12-04T00:00:00+08:00' TO '2026-12-05T00:00:00+08:00' AS a
           CROSS JOIN health.sleep FOR VALID_TIME FROM '2026-12-06T00:00:00+08:00' TO '2026-12-07T00:00:00+08:00' AS b`,
      );
      expect(asked).toHaveLength(1);
      expect(asked[0].range).toEqual({
        from: "2026-12-03T16:00:00.000Z",
        to: "2026-12-06T16:00:00.000Z",
      });
      expect(r.rows).toEqual([["420", "455"]]);
    },
    T,
  );

  it(
    "one reference with a range, one without: fetched once over both, each keeping its own rows",
    async () => {
      answer = async () => ({
        outcome: "rows",
        rows: [
          {
            start_at: "2026-10-01T23:00:00+08:00[Asia/Shanghai]",
            minutes: "500",
            deep: null,
          },
          ...NIGHTS,
        ],
        filtered: [],
      });
      const r = await run(
        `SELECT (SELECT count(*) FROM health.sleep FOR VALID_TIME FROM '2026-10-01T00:00:00+08:00' TO '2026-10-03T00:00:00+08:00') AS old,
                (SELECT count(*) FROM health.sleep) AS direct`,
      );
      expect(asked).toHaveLength(1);
      expect(asked[0].range).toEqual({ from: "2026-09-30T16:00:00.000Z", to: NOW });
      // The October night is in the range asked for the first; the second keeps its default
      // window (336 hours), so it counts the three December nights only.
      expect(r.rows).toEqual([["1", "3"]]);
      // The fetch's range is the union; the reference with no time clause kept the default
      // window, and the result says so (04-contract-types `LinkedRead`).
      expect(r.linked).toEqual([
        {
          table: "health.sleep",
          range: { from: "2026-09-30T16:00:00.000Z", to: NOW },
          default_window_hours: 336,
        },
      ]);
    },
    T,
  );

  it(
    "FOR VALID_TIME's end is not in it: a row at its start is read, one at its end is not",
    async () => {
      const r = await run(
        "SELECT minutes FROM health.sleep FOR VALID_TIME FROM '2026-12-05T23:30:00+08:00' TO '2026-12-06T22:45:00+08:00'",
      );
      expect(r.rows).toEqual([["380"]]);
    },
    T,
  );

  it(
    "joined with a slot's own table",
    async () => {
      await write(s.store, ctx(), {
        sv: 1,
        ops: [{ table: "health.runs", intent: "insert", set: { km: "5.2" } }],
      });
      const r = await run(
        "SELECT r.km, s.minutes FROM health.runs AS r CROSS JOIN health.sleep AS s ORDER BY s.minutes",
      );
      expect(r.rows).toEqual([
        ["5.2", "380"],
        ["5.2", "420"],
        ["5.2", "455"],
      ]);
      expect(r.linked.map((x: Any) => x.table)).toEqual(["health.sleep"]);
    },
    T,
  );

  it(
    "a table by day: the range's ends asked with the slot zone's offset",
    async () => {
      await schemaDraft(
        s.store,
        ctx(),
        {
          document: {
            slot: "health",
            base_version: 1,
            timezone: "Asia/Shanghai",
            tables: [linkedTable("steps", "watch/steps")],
          },
        },
        { linked: providers },
      );
      answer = async () => ({
        outcome: "rows",
        rows: [
          { day: "2026-11-30", steps: "6000" },
          { day: "2026-12-01", steps: "8000" },
        ],
        filtered: [],
      });
      const r = await run(
        "SELECT sum(steps) AS n FROM health.steps FOR VALID_TIME FROM '2026-12-01' TO '2026-12-03'",
      );
      expect(asked[0].range).toEqual({
        from: "2026-12-01T00:00:00+08:00",
        to: "2026-12-03T00:00:00+08:00",
      });
      expect(r.rows).toEqual([["8000"]]);
    },
    T,
  );

  it(
    "a table by day with no time clause: the default window is whole days of the slot's zone, today the last",
    async () => {
      await schemaDraft(
        s.store,
        ctx(),
        {
          document: {
            slot: "health",
            base_version: 1,
            timezone: "Asia/Shanghai",
            tables: [linkedTable("steps", "watch/steps")],
          },
        },
        { linked: providers },
      );
      answer = async () => ({
        outcome: "rows",
        rows: [
          { day: "2026-11-07", steps: "1" },
          { day: "2026-11-08", steps: "20" },
          { day: "2026-12-07", steps: "300" },
        ],
        filtered: [],
      });
      const r = await run(
        `SELECT (SELECT sum(steps) FROM health.steps) AS window,
                (SELECT sum(steps) FROM health.steps FOR VALID_TIME FROM '2026-11-01' TO '2026-11-08') AS before`,
      );
      // Now is 2026-12-07 11:00 in Shanghai: the kernel's 720 hours make 30 days, 11-08 to the
      // start of 12-08; the reference with no time clause keeps them, the first day and today in.
      expect(asked[0].range).toEqual({
        from: "2026-11-01T00:00:00+08:00",
        to: "2026-12-08T00:00:00+08:00",
      });
      expect(r.rows).toEqual([["320", "1"]]);
      const alone = await run("SELECT sum(steps) AS n FROM health.steps");
      expect(asked[1].range).toEqual({
        from: "2026-11-08T00:00:00+08:00",
        to: "2026-12-08T00:00:00+08:00",
      });
      expect(alone.rows).toEqual([["320"]]);
      expect(alone.linked).toEqual([
        {
          table: "health.steps",
          range: { from: "2026-11-07T16:00:00.000Z", to: "2026-12-07T16:00:00.000Z" },
          default_window_hours: 720,
        },
      ]);
    },
    T,
  );

  it(
    "a table by day's default window in a zone behind UTC, beside another reference: dates compared as dates",
    async () => {
      await schemaDraft(
        s.store,
        ctx(),
        {
          document: {
            slot: "west",
            base_version: null,
            timezone: "America/Los_Angeles",
            tables: [
              {
                name: "notes",
                kind: "base",
                description: "a note a day",
                time: { type: "none" },
                fields: [{ name: "text", type: "text", description: "the note" }],
              },
              linkedTable("steps", "watch/steps"),
              linkedTable("steps36", "watch/steps-36h"),
            ],
          },
        },
        { linked: providers },
      );
      answer = async () => ({
        outcome: "rows",
        rows: [
          { day: "2026-11-06", steps: "1" },
          { day: "2026-11-07", steps: "20" },
          { day: "2026-12-04", steps: "5000" },
          { day: "2026-12-05", steps: "60000" },
          { day: "2026-12-06", steps: "300" },
          { day: "2026-12-07", steps: "700000" },
        ],
        filtered: [],
      });
      // Now is 2026-12-06 19:00 in Los Angeles: 720 hours are 11-07 to the start of 12-07 there.
      // The first reference keeps them, as dates: the first day in, tomorrow out.
      const r = await run(
        `SELECT (SELECT sum(steps) FROM west.steps) AS window,
                (SELECT sum(steps) FROM west.steps FOR VALID_TIME FROM '2026-11-01' TO '2026-11-07') AS before`,
      );
      expect(asked[0].range).toEqual({
        from: "2026-11-01T00:00:00-07:00",
        to: "2026-12-07T00:00:00-08:00",
      });
      expect(r.rows).toEqual([["65320", "1"]]);
      // A provider's 36 hours make two days, rounded up: 12-05 and today.
      const short = await run("SELECT sum(steps) AS n FROM west.steps36");
      expect(asked[1].range).toEqual({
        from: "2026-12-05T00:00:00-08:00",
        to: "2026-12-07T00:00:00-08:00",
      });
      expect(short.rows).toEqual([["60300"]]);
      expect(short.linked[0].default_window_hours).toBe(36);
    },
    T,
  );

  it(
    "a table by day's default window across a change of daylight saving time: whole days on both sides",
    async () => {
      await schemaDraft(
        s.store,
        ctx(),
        {
          document: {
            slot: "east",
            base_version: null,
            timezone: "America/New_York",
            tables: [
              {
                name: "notes",
                kind: "base",
                description: "a note a day",
                time: { type: "none" },
                fields: [{ name: "text", type: "text", description: "the note" }],
              },
              linkedTable("steps", "watch/steps"),
            ],
          },
        },
        { linked: providers },
      );
      answer = async () => ({
        outcome: "rows",
        rows: [
          { day: "2026-10-20", steps: "1" },
          { day: "2026-10-21", steps: "20" },
          { day: "2026-11-19", steps: "300" },
          { day: "2026-11-20", steps: "4000" },
        ],
        filtered: [],
      });
      // At 2026-11-19 22:00 in New York: 30 days, 10-21 (daylight time) to the start of 11-20
      // (standard time); 720 hours back from the moment would be 10-20 23:00, a day earlier.
      const r = (await sql(
        s.store,
        ctx(),
        { sql: "SELECT sum(steps) AS n FROM east.steps", at: "2026-11-20T03:00:00Z" },
        { linked: providers },
      )) as Any;
      expect(asked[0].range).toEqual({
        from: "2026-10-21T00:00:00-04:00",
        to: "2026-11-20T00:00:00-05:00",
      });
      expect(r.rows).toEqual([["320"]]);
    },
    T,
  );

  it(
    "over the statement's limits (20,000 rows over its linked tables): too_large, nothing run",
    async () => {
      const names = ["a", "b", "c", "d", "e"];
      await schemaDraft(
        s.store,
        ctx(),
        {
          document: {
            slot: "many",
            base_version: null,
            timezone: "UTC",
            // A slot holds at least one base table (07 «Schema document format»).
            tables: [
              {
                name: "notes",
                kind: "base",
                description: "a note a day",
                time: { type: "none" },
                fields: [{ name: "text", type: "text", description: "the note" }],
              },
              ...names.map((n) => linkedTable(n, `watch/steps-${n}`)),
            ],
          },
        },
        { linked: providers },
      );
      // 4,001 rows a table: each within its own limit, five of them over the statement's.
      const day = Array.from({ length: 4_001 }, () => ({ day: "2026-12-01", steps: "1" }));
      answer = async () => ({ outcome: "rows", rows: day, filtered: [] });
      const e = await refused(
        run(names.map((n) => `SELECT steps FROM many.${n}`).join(" UNION ALL ")),
      );
      expect(e).toMatchObject({
        code: "too_large",
        // The table whose rows went over: the fifth.
        detail: {
          reason: "linked",
          table: "many.e",
          limit_rows: 20_000,
          limit_bytes: 16 * 1024 * 1024,
        },
      });
    },
    T,
  );

  it(
    "over the statement's limits on a table fetched for a derived table: too_large naming it too",
    async () => {
      const names = ["a", "b", "c", "d", "e"];
      await schemaDraft(
        s.store,
        ctx(),
        {
          document: {
            slot: "many",
            base_version: null,
            timezone: "UTC",
            tables: [
              {
                name: "notes",
                kind: "base",
                description: "a note a day",
                time: { type: "none" },
                fields: [{ name: "text", type: "text", description: "the note" }],
              },
              ...names.map((n) => linkedTable(n, `watch/steps-${n}`)),
              {
                name: "e_total",
                kind: "derived",
                description: "all of e",
                rule: { sql: "SELECT sum(steps) AS n FROM e", time_dependency: "now" },
                fields: [{ name: "n", description: "the sum" }],
              },
            ],
          },
        },
        { linked: providers },
      );
      const day = Array.from({ length: 4_001 }, () => ({ day: "2026-12-01", steps: "1" }));
      answer = async () => ({ outcome: "rows", rows: day, filtered: [] });
      const e = await refused(
        run(
          [
            ...names.slice(0, 4).map((n) => `SELECT steps FROM many.${n}`),
            "SELECT n FROM many.e_total",
          ].join(" UNION ALL "),
        ),
      );
      expect(e).toMatchObject({
        code: "too_large",
        detail: { reason: "linked", table: "many.e", derived: "many.e_total", limit_rows: 20_000 },
      });
    },
    T,
  );

  it(
    "an answer the provider cut: too_large, never read as complete",
    async () => {
      answer = async () => ({ outcome: "rows", rows: NIGHTS, filtered: [], truncated: "bytes" });
      expect(await refused(run("SELECT count(*) FROM health.sleep"))).toMatchObject({
        code: "too_large",
        detail: { reason: "linked", table: "health.sleep" },
      });
    },
    T,
  );

  it(
    "the table re-pointed between the fetch and the statement: handle_expired, definition_changed",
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
              tables: [linkedTable("sleep", "watch/sleep-2")],
            },
          },
          { linked: providers },
        );
        return { outcome: "rows", rows: NIGHTS, filtered: [] };
      };
      expect(await refused(run("SELECT count(*) FROM health.sleep"))).toMatchObject({
        code: "handle_expired",
        detail: { reason: "definition_changed" },
      });
    },
    T,
  );

  it(
    "recorded at table level with the rows fetched",
    async () => {
      await run("SELECT minutes FROM health.sleep");
      const reads = (await readsList(s.store, ctx(), {})) as Any;
      const mine = reads.reads.find((x: Any) => x.operation === "sql");
      // With no time clause, the default window is the range read (04-contract «Reading linked tables»).
      expect(mine).toMatchObject({
        table: "health.sleep",
        coarse: [{ table: "health.sleep" }],
        valid: { during: ["2026-11-23T03:00:00.000Z", NOW] },
        fetched_rows: 3,
      });
    },
    T,
  );

  it(
    "no provider configured: unavailable; AS OF on a linked table: refused before anything is asked",
    async () => {
      expect(
        await refused(run("SELECT count(*) FROM health.sleep", NO_LINKED_PROVIDERS)),
      ).toMatchObject({ code: "unavailable", detail: { reason: "linked_not_configured" } });
      expect(
        await refused(
          run("SELECT minutes FROM health.sleep FOR VALID_TIME AS OF '2026-12-05T00:00:00+08:00'"),
        ),
      ).toMatchObject({ code: "sql_rejected" });
      expect(asked).toHaveLength(0);
    },
    T,
  );
});
