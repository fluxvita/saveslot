// Reading a linked table with `query` (04-contract «Reading linked tables»; linked-tables decision §3), with
// a provider standing in for one: the rows it gives, marked linked with no ver, filtered, ordered
// and cut at the limit; the range asked (the default window, valid_during); what it filtered out;
// its answers that are not rows as the contract's errors; a row of the wrong type as its defect; the
// definition changed between the fetch and the read; the read recorded at table level. Fictional
// names and values.

import {
  catalog,
  createOpsContext,
  createTenant,
  history,
  type LinkedProvider,
  type LinkedReadAnswer,
  type LinkedResolution,
  LinkedResolutionMalformed,
  linkedProviders,
  NO_LINKED_PROVIDERS,
  query,
  readsList,
  schemaDraft,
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
/** A table by day: its event time a date. */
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

/** What the provider answers a read with, and the reads it was asked. */
let answer: () => Promise<LinkedReadAnswer>;
const asked: Any[] = [];
const provider: LinkedProvider = {
  ...unsupportedProvider(),
  resolve: async ({ target }) => ({
    outcome: "resolved",
    resolution: target === "watch/steps" ? STEPS : SLEEP,
  }),
  read: async (input) => {
    asked.push(input);
    return answer();
  },
  catalog: async (input) => {
    asked.push({ catalog: input });
    return facts();
  },
};
/** What the provider answers a catalog with. */
let facts: () => Promise<Awaited<ReturnType<LinkedProvider["catalog"]>>>;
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
const read = (params: unknown, linked = providers): Promise<Any> =>
  query(s.store, ctx(), params, undefined, { linked });
const refused = (p: Promise<unknown>): Promise<Any> =>
  p.then(
    () => {
      throw new Error("not refused");
    },
    (e: unknown) => e,
  );

beforeAll(async () => {
  s = await openReusable("saveslot-linked-read-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  asked.length = 0;
  answer = async () => ({ outcome: "rows", rows: NIGHTS, filtered: [] });
  facts = async () => ({ outcome: "unsupported" });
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
            fields: [{ name: "km", type: "decimal", description: "how far" }],
          },
          {
            name: "sleep",
            kind: "linked",
            description: "nights, from the watch",
            link: { provider: "channels", target: "watch/sleep" },
          },
          {
            name: "steps",
            kind: "linked",
            description: "steps by day, from the watch",
            link: { provider: "channels", target: "watch/steps" },
          },
        ],
      },
    },
    { linked: providers },
  );
}, T);

describe("query of a linked table", () => {
  it(
    "the provider's rows, marked linked with no ver, newest first; the default window asked and said",
    async () => {
      const r = await read({ table: "sleep" });
      expect(r.total).toBe(3);
      expect(r.rows.map((x: Any) => x.values.minutes)).toEqual(["455", "380", "420"]);
      for (const row of r.rows) {
        expect(row.marks).toEqual({ linked: true });
        expect(row).not.toHaveProperty("ver");
      }
      expect(r).not.toHaveProperty("next_position");
      // The provider's own window (14 days) is shorter than 30: it is the one asked.
      expect(r.linked).toEqual({
        table: "health.sleep",
        range: { from: "2026-11-23T03:00:00.000Z", to: NOW },
        default_window_hours: 336,
      });
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatchObject({
        target: "watch/sleep",
        structure_version: "1",
        range: { from: "2026-11-23T03:00:00.000Z", to: NOW },
        fields: ["start_at", "minutes", "deep"],
        limits: { rows: 5_001 },
      });
    },
    T,
  );

  it(
    "where, order and limit on the rows fetched; total counts all that meet them",
    async () => {
      const r = await read({
        table: "sleep",
        where: [{ field: "minutes", op: ">", value: 400 }],
        order: [{ field: "minutes", dir: "asc" }],
        fields: ["minutes"],
        limit: 1,
      });
      expect(r.total).toBe(2);
      expect(r.rows).toEqual([
        { table: "health.sleep", values: { minutes: "420" }, marks: { linked: true } },
      ]);
    },
    T,
  );

  it(
    "valid_during is the range asked; what the provider filtered out is said, not its values",
    async () => {
      answer = async () => ({
        outcome: "rows",
        rows: NIGHTS.slice(2),
        filtered: [{ from: "2026-12-05T08:00:00+08:00", reason: "not shared with agents" }],
      });
      const r = await read({ table: "sleep", valid_during: ["2026-12-05", "2026-12-08"] });
      expect(asked[0].range).toEqual({
        from: "2026-12-04T16:00:00.000Z",
        to: "2026-12-07T16:00:00.000Z",
      });
      expect(r.linked).toEqual({
        table: "health.sleep",
        range: { from: "2026-12-04T16:00:00.000Z", to: "2026-12-07T16:00:00.000Z" },
        filtered: [{ from: "2026-12-05T00:00:00.000Z", reason: "not shared with agents" }],
      });
      expect(r.rows).toHaveLength(1);
    },
    T,
  );

  it(
    "the provider's answers that are not rows: the contract's errors",
    async () => {
      expect(await refused(read({ table: "sleep" }, NO_LINKED_PROVIDERS))).toMatchObject({
        code: "unavailable",
        detail: { reason: "linked_not_configured" },
      });
      answer = async () => ({ outcome: "unreachable", retry_after: 12 });
      expect(await refused(read({ table: "sleep" }))).toMatchObject({
        code: "unavailable",
        detail: { reason: "linked_unreachable", retry_after: 12 },
      });
      answer = async () => ({ outcome: "structure_unavailable", current_version: "2" });
      expect(await refused(read({ table: "sleep" }))).toMatchObject({
        code: "invalid_argument",
        detail: {
          reason: "linked_structure_changed",
          table: "health.sleep",
          registered_version: "1",
          current_version: "2",
        },
      });
      answer = async () => ({ outcome: "target_not_found" });
      expect(await refused(read({ table: "sleep" }))).toMatchObject({
        code: "invalid_argument",
        detail: { reason: "linked_target_not_found", table: "health.sleep" },
      });
      // Cut by the provider at the rows or bytes asked: more than the limits, never complete.
      for (const truncated of ["rows", "bytes"] as const) {
        answer = async () => ({ outcome: "rows", rows: NIGHTS, filtered: [], truncated });
        expect(await refused(read({ table: "sleep" }))).toMatchObject({
          code: "too_large",
          detail: { reason: "linked", table: "health.sleep", limit_rows: 5_000 },
        });
      }
      answer = async () => ({ outcome: "key_refused" });
      expect((await refused(read({ table: "sleep" }))).problem).toBe("key_refused");
      answer = async () => {
        throw new Error("the provider's own words");
      };
      expect((await refused(read({ table: "sleep" }))).problem).toBe("provider_error");
      answer = async () => ({
        outcome: "rows",
        rows: Array.from({ length: 5_001 }, () => NIGHTS[0] as Any),
        filtered: [],
      });
      expect(await refused(read({ table: "sleep" }))).toMatchObject({
        code: "too_large",
        detail: { reason: "linked", table: "health.sleep", limit_rows: 5_000 },
      });
    },
    T,
  );

  it(
    "a row of the wrong type: the provider's defect, answer_shape",
    async () => {
      answer = async () => ({
        outcome: "rows",
        rows: [{ ...NIGHTS[0], minutes: "four hundred" }],
        filtered: [],
      });
      const e = await refused(read({ table: "sleep" }));
      expect(e).toBeInstanceOf(LinkedResolutionMalformed);
      expect((e as LinkedResolutionMalformed).problem).toBe("answer_shape");
    },
    T,
  );

  it(
    "fields withheld are said by the table's own field names, any other name dropped",
    async () => {
      answer = async () => ({
        outcome: "rows",
        rows: NIGHTS,
        filtered: [{ fields: ["deep", "heart_rate"], reason: "not shared with agents" }],
      });
      const r = await read({ table: "sleep" });
      expect(r.linked.filtered).toEqual([{ fields: ["deep"], reason: "not shared with agents" }]);
    },
    T,
  );

  it(
    "a table by day: the range's ends asked with the slot zone's offset, so each end's date is the slot's",
    async () => {
      answer = async () => ({
        outcome: "rows",
        rows: [{ day: "2026-12-01", steps: "8000" }],
        filtered: [],
      });
      const r = await read({ table: "steps", valid_during: ["2026-12-01", "2026-12-03"] });
      expect(asked[0].range).toEqual({
        from: "2026-12-01T00:00:00+08:00",
        to: "2026-12-03T00:00:00+08:00",
      });
      expect(r.linked.range).toEqual({
        from: "2026-11-30T16:00:00.000Z",
        to: "2026-12-02T16:00:00.000Z",
      });
      expect(r.rows).toHaveLength(1);
    },
    T,
  );

  it(
    "a table by day with no range: the default window is whole days of the slot's zone, today the last",
    async () => {
      answer = async () => ({
        outcome: "rows",
        rows: [
          { day: "2026-11-07", steps: "1000" },
          { day: "2026-11-08", steps: "2000" },
          { day: "2026-12-07", steps: "3000" },
        ],
        filtered: [],
      });
      const r = await read({ table: "steps" });
      // Now is 2026-12-07 11:00 in Shanghai; the kernel's 720 hours make 30 days: from 11-08
      // to the start of tomorrow, the same ends asked and kept.
      expect(asked[0].range).toEqual({
        from: "2026-11-08T00:00:00+08:00",
        to: "2026-12-08T00:00:00+08:00",
      });
      expect(r.rows.map((x: Any) => x.values.day)).toEqual(["2026-12-07", "2026-11-08"]);
      expect(r.linked).toEqual({
        table: "health.steps",
        range: { from: "2026-11-07T16:00:00.000Z", to: "2026-12-07T16:00:00.000Z" },
        default_window_hours: 720,
      });
    },
    T,
  );

  it(
    "valid_during on a table by day given moments: each taken to its day in the slot's zone, said, no day lost",
    async () => {
      answer = async () => ({
        outcome: "rows",
        rows: ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"].map((day) => ({
          day,
          steps: "1000",
        })),
        filtered: [],
      });
      const r = await read({
        table: "steps",
        valid_during: ["2026-12-01T12:00:00+08:00", "2026-12-05T12:00:00"],
      });
      expect(asked[0].range).toEqual({
        from: "2026-12-01T00:00:00+08:00",
        to: "2026-12-05T00:00:00+08:00",
      });
      expect(r.rows.map((x: Any) => x.values.day).sort()).toEqual([
        "2026-12-01",
        "2026-12-02",
        "2026-12-03",
        "2026-12-04",
      ]);
      expect(r.warnings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: "time_truncated",
            param: "valid_during/0",
            to: "2026-12-01",
          }),
          expect.objectContaining({ code: "timezone_assumed", param: "valid_during/1" }),
          expect.objectContaining({
            code: "time_truncated",
            param: "valid_during/1",
            to: "2026-12-05",
          }),
        ]),
      );
      // A table whose time is a moment, given dates: each its day's first moment, nothing said.
      asked.length = 0;
      const nights = await read({ table: "sleep", valid_during: ["2026-12-05", "2026-12-07"] });
      expect(asked[0].range).toEqual({
        from: "2026-12-04T16:00:00.000Z",
        to: "2026-12-06T16:00:00.000Z",
      });
      expect(nights).not.toHaveProperty("warnings");
    },
    T,
  );

  it(
    "at moves the default window's end, as in sql; malformed, refused",
    async () => {
      await read({ table: "sleep", at: "2026-12-01T03:00:00Z" });
      expect(asked[0].range).toEqual({
        from: "2026-11-17T03:00:00.000Z",
        to: "2026-12-01T03:00:00.000Z",
      });
      expect(await refused(read({ table: "sleep", at: "2026-12-01T03:00:00" }))).toMatchObject({
        code: "invalid_argument",
        detail: { reason: "malformed", param: "at" },
      });
    },
    T,
  );

  it(
    "row and entity: linked_table, before the provider is asked (its rows have no IDs)",
    async () => {
      for (const param of ["row", "entity"]) {
        const id = `${param === "row" ? "r" : "e"}_${"1".repeat(26)}`;
        expect(await refused(read({ table: "sleep", [param]: id })), param).toMatchObject({
          code: "invalid_argument",
          detail: { reason: "linked_table", param, table: "sleep" },
        });
      }
      expect(asked).toEqual([]);
    },
    T,
  );

  it(
    "valid_during's end is not in it: a row at its start is read, one at its end is not",
    async () => {
      const r = await read({
        table: "sleep",
        valid_during: ["2026-12-05T23:30:00+08:00", "2026-12-06T22:45:00+08:00"],
      });
      expect(r.rows.map((x: Any) => x.values.minutes)).toEqual(["380"]);
    },
    T,
  );

  it(
    "the table re-pointed between the fetch and the read: handle_expired, definition_changed",
    async () => {
      answer = async () => {
        // A draft re-pointing the table lands while the rows are on their way.
        await schemaDraft(
          s.store,
          ctx(),
          {
            document: {
              slot: "health",
              base_version: 1,
              timezone: "Asia/Shanghai",
              tables: [
                {
                  name: "sleep",
                  kind: "linked",
                  description: "nights, from the watch",
                  link: { provider: "channels", target: "watch/sleep-2" },
                },
              ],
            },
          },
          { linked: providers },
        );
        return { outcome: "rows", rows: NIGHTS, filtered: [] };
      };
      expect(await refused(read({ table: "sleep" }))).toMatchObject({
        code: "handle_expired",
        detail: { reason: "definition_changed" },
      });
    },
    T,
  );

  it(
    "valid_at is refused as on a base event table, with the same example; the provider not asked",
    async () => {
      expect(await refused(read({ table: "sleep", valid_at: "2026-12-05" }))).toMatchObject({
        code: "invalid_argument",
        detail: {
          reason: "event_table_valid_at",
          param: "valid_at",
          example: { valid_during: ["2026-12-05", "2026-12-06"] },
        },
      });
      // A moment: the example is the day holding it in the slot's zone, as valid_during. A where
      // alone would read only the default window, so a moment outside it would find nothing.
      expect(
        await refused(read({ table: "steps", valid_at: "2026-12-05T08:00:00+08:00" })),
      ).toMatchObject({
        code: "invalid_argument",
        detail: {
          reason: "event_table_valid_at",
          example: { valid_during: ["2026-12-05", "2026-12-06"] },
        },
      });
      for (const [valid_at, day, next] of [
        // Outside the default window, months before now.
        ["2026-06-05T23:00:00+08:00[Asia/Shanghai]", "2026-06-05", "2026-06-06"],
        // Another offset: the day is the slot's (Asia/Shanghai), not the moment's own.
        ["2026-12-05T23:30:00-05:00", "2026-12-06", "2026-12-07"],
        // UTC's day is 2026-06-05; the slot's (Asia/Shanghai) is already 2026-06-06.
        ["2026-06-05T16:00:00Z", "2026-06-06", "2026-06-07"],
      ]) {
        const e = (await refused(read({ table: "sleep", valid_at }))) as Any;
        expect(e.detail.reason).toBe("event_table_valid_at");
        expect(e.detail.example).toEqual({ valid_during: [day, next] });
      }
      // Not a calendar date: no longer rolled over into the next month, refused all the same.
      expect(await refused(read({ table: "steps", valid_at: "2026-02-31" }))).toMatchObject({
        code: "invalid_argument",
        detail: { reason: "event_table_valid_at", param: "valid_at" },
      });
      expect(asked).toEqual([]);
    },
    T,
  );

  it(
    "recorded at table level with the range read; no paging; history on it is linked_table",
    async () => {
      await read({ table: "sleep", valid_during: ["2026-12-05", "2026-12-08"] });
      const reads = (await readsList(s.store, ctx(), {})) as Any;
      const mine = reads.reads.find((x: Any) => x.operation === "query");
      expect(mine).toMatchObject({
        table: "health.sleep",
        coarse: [{ table: "health.sleep" }],
        valid: { during: ["2026-12-04T16:00:00.000Z", "2026-12-07T16:00:00.000Z"] },
        fetched_rows: 3,
      });
      expect(mine).not.toHaveProperty("rows");
      expect(await refused(read({ table: "sleep", position: "x" }))).toMatchObject({
        code: "invalid_argument",
        detail: { reason: "malformed", param: "position" },
      });
      expect(
        await refused(history(s.store, ctx(), { table: "sleep", mode: "changes" })),
      ).toMatchObject({ code: "invalid_argument", detail: { reason: "linked_table" } });
    },
    T,
  );
});

describe("catalog of linked tables", () => {
  const tables = async (o: Parameters<typeof catalog>[4] = { linked: providers }): Promise<Any> =>
    (
      (await catalog(
        s.store,
        ctx(),
        { level: "table", tables: ["sleep", "steps", "runs"] },
        undefined,
        o,
      )) as Any
    ).tables;
  const factsOf = (ts: Any[], name: string) => ts.find((t: Any) => t.table === name).link?.facts;

  it(
    "the provider asked once for all of them; its facts given as hints, moments in UTC",
    async () => {
      facts = async () => ({
        outcome: "catalog",
        entries: [
          {
            target: "watch/sleep",
            rows: 412,
            earliest: "2025-10-01T23:10:00+08:00",
            latest: "2026-12-06T22:45:00+08:00",
          },
          { target: "watch/steps", unavailable: true },
        ],
      });
      const ts = await tables();
      expect(asked).toEqual([
        {
          catalog: expect.objectContaining({
            targets: [
              { target: "watch/sleep", structure_version: "1" },
              { target: "watch/steps", structure_version: "1" },
            ],
          }),
        },
      ]);
      expect(factsOf(ts, "sleep")).toEqual({
        rows: 412,
        earliest: "2025-10-01T15:10:00.000Z",
        latest: "2026-12-06T14:45:00.000Z",
      });
      expect(factsOf(ts, "steps")).toEqual({ unavailable: true });
      expect(ts.find((t: Any) => t.table === "runs")).not.toHaveProperty("link");
      // The list asks nothing.
      asked.length = 0;
      await catalog(s.store, ctx(), {}, undefined, { linked: providers });
      expect(asked).toEqual([]);
    },
    T,
  );

  it(
    "two tables pointing at one target: the target asked once, its facts given on both",
    async () => {
      await schemaDraft(
        s.store,
        ctx(),
        {
          document: {
            slot: "health",
            base_version: 1,
            timezone: "Asia/Shanghai",
            tables: [
              {
                name: "nights",
                kind: "linked",
                description: "the same nights, by another name",
                link: { provider: "channels", target: "watch/sleep" },
              },
            ],
          },
        },
        { linked: providers },
      );
      facts = async () => ({
        outcome: "catalog",
        entries: [{ target: "watch/sleep", rows: 412 }],
      });
      asked.length = 0;
      const ts = (
        (await catalog(s.store, ctx(), { level: "table", tables: ["sleep", "nights"] }, undefined, {
          linked: providers,
        })) as Any
      ).tables;
      expect(asked).toEqual([
        {
          catalog: expect.objectContaining({
            targets: [{ target: "watch/sleep", structure_version: "1" }],
          }),
        },
      ]);
      expect([factsOf(ts, "sleep"), factsOf(ts, "nights")]).toEqual([{ rows: 412 }, { rows: 412 }]);
    },
    T,
  );

  it(
    "a target the answer leaves out, no provider, not reached, too old: unavailable, catalog answered",
    async () => {
      facts = async () => ({ outcome: "catalog", entries: [{ target: "watch/sleep", rows: 3 }] });
      expect(factsOf(await tables(), "steps")).toEqual({ unavailable: true });
      const ts = await tables({ linked: NO_LINKED_PROVIDERS });
      expect([factsOf(ts, "sleep"), factsOf(ts, "steps")]).toEqual([
        { unavailable: true },
        { unavailable: true },
      ]);
      for (const a of [
        { outcome: "unreachable", retry_after: 30 },
        { outcome: "unsupported" },
      ] as const) {
        facts = async () => a;
        const problems: string[] = [];
        const r = await tables({ linked: providers, onLinkedProblem: (p) => problems.push(p) });
        expect(factsOf(r, "sleep")).toEqual({ unavailable: true });
        expect(problems).toEqual([]);
      }
    },
    T,
  );

  it(
    "a provider at fault (key refused, not of its shape, a throw): unavailable, the problem told",
    async () => {
      const problems: string[] = [];
      for (const f of [
        async () => ({ outcome: "key_refused" as const }),
        async () => ({ outcome: "answer_shape" as const }),
        async () => {
          throw new Error("the provider's own words");
        },
      ]) {
        facts = f;
        const r = await tables({ linked: providers, onLinkedProblem: (p) => problems.push(p) });
        expect(factsOf(r, "sleep")).toEqual({ unavailable: true });
      }
      expect(problems).toEqual(["key_refused", "answer_shape", "provider_error"]);
    },
    T,
  );
});
