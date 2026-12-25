// Derived rules over linked tables (06-derived «Time dependence»; 04-contract «Reading linked tables»), with a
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
  linkedProviders,
  loadRsql,
  NO_LINKED_PROVIDERS,
  query,
  resolve,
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
/** What the provider resolves each target to: the source's structure, as a case changes it. */
let resolutions: (target: string) => LinkedResolution;
const asked: Any[] = [];
const provider: LinkedProvider = {
  ...unsupportedProvider(),
  resolve: async (input) => ({ outcome: "resolved", resolution: resolutions(input.target) }),
  read: async (input) => {
    asked.push(input);
    return answer();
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
  resolutions = () => SLEEP;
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
    "parameters refused whatever the rows are: before the provider is asked, one that cannot be reached included (#1417)",
    async () => {
      answer = async () => ({ outcome: "unreachable", retry_after: 12 });
      const row = `r_${"1".repeat(26)}`;
      const entity = `e_${"1".repeat(26)}`;
      const read = (more: object) =>
        refused(
          query(s.store, ctx(), { table: "sleep_total", ...more }, undefined, {
            linked: providers,
          }),
        );
      for (const [more, reason, param] of [
        [{ row }, "derived_table", "row"],
        [{ entity }, "derived_table", "entity"],
        [{ row, entity }, "mutually_exclusive", "entity"],
        [{ valid_at: "2026-10-01" }, "derived_table", "valid_at"],
        [{ valid_during: ["2026-10-01", "2026-10-08"] }, "derived_table", "valid_during"],
        [{ clip: true }, "not_state_table", "clip"],
        [{ coalesce: true }, "not_state_table", "coalesce"],
        [{ at: "yesterday" }, "malformed", "at"],
        [{ detail: "all" }, "malformed", "detail"],
        [{ fields: [] }, "malformed", "fields"],
        [{ order: [{ field: "nights", dir: "up" }] }, "malformed", "order/0/dir"],
        [{ limit: 0 }, "malformed", "limit"],
        [{ no_such: 1 }, "malformed", "no_such"],
        [{ position: "p" }, "malformed", "position"],
      ] as const)
        expect(await read(more), JSON.stringify(more)).toMatchObject({
          code: "invalid_argument",
          detail: { reason, param },
        });
      for (const more of [
        { fields: ["no_such"] },
        { where: [{ field: "no_such", op: "=", value: "1" }] },
      ])
        expect(await read(more), JSON.stringify(more)).toMatchObject({
          message: 'unknown field "no_such"',
        });
      expect(asked).toEqual([]);
      // Without them the provider is asked, and is not reached.
      expect(await read({})).toMatchObject({
        code: "unavailable",
        detail: { reason: "linked_unreachable" },
      });
      expect(asked).toHaveLength(1);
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
      // Said as fetched whole, with no range: not as a table with no time (04-contract-types
      // `LinkedRead`).
      // The direct reference with no time clause keeps its default window: said with it.
      expect(r.linked).toEqual([{ table: "health.sleep", whole: true, default_window_hours: 336 }]);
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
    "sql through it, over a linked table's limits: too_large naming the derived table too",
    async () => {
      answer = async () => ({
        outcome: "rows",
        rows: Array.from({ length: 5_001 }, () => NIGHTS[1] as Any),
        filtered: [],
      });
      expect(
        await refused(
          sql(
            s.store,
            ctx(),
            { sql: "SELECT nights FROM health.sleep_total" },
            { linked: providers },
          ),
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
    "sql: another slot's rule made to read a linked table between the fetch and the statement: handle_expired",
    async () => {
      const work = (tables: unknown[], base: number | null) => ({
        document: { slot: "work", base_version: base, timezone: "UTC", tables },
      });
      const TASKS = {
        name: "tasks",
        kind: "base",
        description: "one row per task",
        time: { type: "none" },
        fields: [{ name: "n", type: "integer", description: "how many" }],
      };
      const FOCUS = { ...SLEEP_TABLE, name: "focus", description: "focus, from the watch" };
      await schemaDraft(
        s.store,
        ctx(),
        work(
          [TASKS, FOCUS, derived("done", "SELECT count(n) AS n FROM tasks", ["n"], "none")],
          null,
        ),
        { linked: providers },
      );
      let once = false;
      answer = async () => {
        if (!once) {
          once = true;
          // `done` is a stored rule when the statement is read; now it reads `focus`, a linked
          // table the call did not fetch.
          const d = (await schemaDraft(
            s.store,
            ctx(),
            work([derived("done", "SELECT count(minutes) AS n FROM focus", ["n"])], 1),
            { linked: providers },
          )) as Any;
          if (d.outcome === "pending")
            await resolve(s.store, ctx(), {
              id: d.item.id,
              decision: "confirm",
              item_ver: d.item.item_ver,
            } as never);
        }
        return { outcome: "rows", rows: NIGHTS, filtered: [] };
      };
      expect(
        await refused(
          sql(
            s.store,
            ctx(),
            {
              sql: "SELECT (SELECT count(*) FROM health.sleep) AS a, (SELECT n FROM work.done) AS b",
            },
            { linked: providers },
          ),
        ),
      ).toMatchObject({ code: "handle_expired", detail: { reason: "definition_changed" } });
      // Asked again, it reads both.
      const r = (await sql(
        s.store,
        ctx(),
        { sql: "SELECT (SELECT count(*) FROM health.sleep) AS a, (SELECT n FROM work.done) AS b" },
        { linked: providers },
      )) as Any;
      expect(r.rows).toEqual([["3", "4"]]);
    },
    T,
  );

  it(
    "query, a definition changed between the first look and the read so that the table now needs a fetch: handle_expired",
    async () => {
      const TASKS = {
        name: "tasks",
        kind: "base",
        description: "one row per task",
        time: { type: "none" },
        fields: [{ name: "n", type: "integer", description: "how many" }],
      };
      await schemaDraft(
        s.store,
        ctx(),
        document(
          [
            RUNS,
            SLEEP_TABLE,
            TASKS,
            derived("done", "SELECT count(n) AS n FROM tasks", ["n"], "none"),
          ],
          1,
        ),
        { linked: providers },
      );
      // The store, its first read (the table's first look) followed by changes, each a draft
      // confirmed: a table dropped, then one of its name added that needs a fetch (a derived table
      // over the linked table; a linked table).
      // Each change confirmed: the slot's version one more (the cases above leave it at 2).
      let sv = 2;
      const change = async (tables: unknown[], extra: Record<string, unknown> = {}) => {
        const d = (await schemaDraft(
          s.store,
          ctx(),
          { document: { ...document(tables, sv).document, ...extra } },
          { linked: providers },
        )) as Any;
        if (d.outcome === "pending")
          await resolve(s.store, ctx(), {
            id: d.item.id,
            decision: "confirm",
            item_ver: d.item.item_ver,
          } as never);
        sv += 1;
      };
      const afterFirstRead = (then: () => Promise<void>) => {
        let first = true;
        return new Proxy(s.store, {
          get(target, key, receiver) {
            if (key !== "read") return Reflect.get(target, key, receiver);
            return async (f: (tx: never) => Promise<unknown>) => {
              const r = await target.read(f as never);
              if (first) {
                first = false;
                await then();
              }
              return r;
            };
          },
        });
      };
      const read = (store: typeof s.store, table: string) =>
        refused(query(store, ctx(), { table }, undefined, { linked: providers }));
      const dropThenAdd = (name: string, table: unknown) => async () => {
        await change([], { drop_tables: [name] });
        await change([table]);
      };
      expect(
        await read(
          afterFirstRead(
            dropThenAdd("done", derived("done", "SELECT count(minutes) AS n FROM sleep", ["n"])),
          ),
          "done",
        ),
      ).toMatchObject({ code: "handle_expired", detail: { reason: "definition_changed" } });
      expect(
        await read(
          afterFirstRead(
            dropThenAdd("tasks", {
              ...SLEEP_TABLE,
              name: "tasks",
              description: "tasks, from the watch",
            }),
          ),
          "tasks",
        ),
      ).toMatchObject({ code: "handle_expired", detail: { reason: "definition_changed" } });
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
          query(s.store, ctx(), { table: "sleep_total" }, undefined, {
            linked: NO_LINKED_PROVIDERS,
          }),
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

// 07 «Changes to linked tables»: re-pointed or resolved again, the derived rules reading the table follow
// «Dependent side» in the draft, as for a base table whose fields change.
describe("a linked table read by derived rules, re-pointed or resolved again", () => {
  const WITHOUT_MINUTES: LinkedResolution = {
    ...SLEEP,
    fields: [SLEEP.fields[0] as LinkedResolution["fields"][number]],
    structure_version: "2",
  };
  const MINUTES_AS = (to: Record<string, unknown>): LinkedResolution => ({
    ...SLEEP,
    fields: SLEEP.fields.map((f) => (f.name === "minutes" ? ({ ...f, ...to } as typeof f) : f)),
    structure_version: "3",
  });
  const sleepWith = (link: Record<string, unknown>) => ({
    ...SLEEP_TABLE,
    link: { ...SLEEP_TABLE.link, ...link },
  });
  const draft = (tables: unknown[], extra: Record<string, unknown> = {}) =>
    schemaDraft(
      s.store,
      ctx(),
      { document: { ...document(tables, 1).document, ...extra } },
      {
        linked: providers,
      },
    ) as Promise<Any>;

  it(
    "refresh dropping a field rules read: still_referenced at link/refresh, naming the rules",
    async () => {
      resolutions = () => WITHOUT_MINUTES;
      const e = await refused(draft([RUNS, sleepWith({ refresh: true })]));
      expect(e).toMatchObject({ code: "validation_failed" });
      expect(e.detail.details).toEqual([
        {
          path: "tables/1/link/refresh",
          code: "still_referenced",
          referenced_by: ["sleep_total", "long_nights"],
        },
      ]);
    },
    T,
  );

  it(
    "re-pointed to a target without it: still_referenced at link/target",
    async () => {
      resolutions = (target) => (target === "watch/sleep-2" ? WITHOUT_MINUTES : SLEEP);
      const e = await refused(draft([RUNS, sleepWith({ target: "watch/sleep-2" })]));
      expect(e.detail.details).toEqual([
        {
          path: "tables/1/link/target",
          code: "still_referenced",
          referenced_by: ["sleep_total", "long_nights"],
        },
      ]);
    },
    T,
  );

  it(
    "the rules dropped or changed in the same draft: accepted, the changed one compiled on what is left",
    async () => {
      resolutions = () => WITHOUT_MINUTES;
      const r = await draft(
        [
          RUNS,
          sleepWith({ refresh: true }),
          derived("sleep_total", "SELECT count(start_at) AS nights FROM sleep", ["nights"]),
        ],
        { drop_tables: ["long_nights"] },
      );
      expect(r.changes.map((c: Any) => c.change).sort()).toEqual([
        "change_link_target",
        "change_rule",
        "drop_table",
      ]);
      // A changed rule still reading the field gone: refused at the rule, as any rule is.
      const e = await refused(
        draft(
          [
            RUNS,
            sleepWith({ refresh: true }),
            derived("sleep_total", "SELECT sum(minutes) AS minutes FROM sleep", ["minutes"]),
          ],
          { drop_tables: ["long_nights"] },
        ),
      );
      expect(e).toMatchObject({ code: "validation_failed" });
      expect(e.detail.details).toEqual([
        expect.objectContaining({
          code: "rule_sql_rejected",
          path: expect.stringMatching(/^tables\/2\//),
        }),
      ]);
    },
    T,
  );

  it(
    "a field rules read changing type: every rule reading the table compiled again, change_rule where its outputs change",
    async () => {
      resolutions = () => MINUTES_AS({ type: "decimal", scale: 1 });
      const r = await draft([RUNS, sleepWith({ refresh: true })]);
      // sum(minutes) is a decimal now: sleep_total's outputs changed, change_rule; long_nights'
      // did not, compiled again with no change of its own listed.
      expect(r.changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ change: "change_link_target", auto: false }),
          expect.objectContaining({ change: "change_rule", auto: false }),
        ]),
      );
      expect(r.changes).toHaveLength(2);
    },
    T,
  );

  it(
    "a field rules read changing type so that the rules no longer compile: rule_sql_rejected at the key",
    async () => {
      resolutions = () => MINUTES_AS({ type: "text" });
      const e = await refused(draft([RUNS, sleepWith({ refresh: true })]));
      expect(e).toMatchObject({ code: "validation_failed" });
      // Both rules read it, neither listed in the draft: each reported at the key that resolved
      // the table again (sum over text; text compared with a number).
      expect(e.detail.details).toEqual([
        expect.objectContaining({ code: "rule_sql_rejected", path: "tables/1/link/refresh" }),
        expect.objectContaining({ code: "rule_sql_rejected", path: "tables/1/link/refresh" }),
      ]);
    },
    T,
  );

  it(
    "every field still there as it was: the rules as they are, the change applied",
    async () => {
      resolutions = () => ({ ...SLEEP, structure_version: "1b" });
      const moved = await draft([RUNS, sleepWith({ target: "watch/sleep-2" })]);
      expect(moved.changes.map((c: Any) => [c.change, c.auto])).toEqual([
        ["change_link_target", true],
      ]);
      const q = (await query(s.store, ctx(), { table: "sleep_total" }, undefined, {
        linked: providers,
      })) as Any;
      expect(q.rows[0].values).toEqual({ minutes: "1755", nights: "4" });
    },
    T,
  );
});
