// Display names on a slot compiled from a real document and stored (docs/zh-CN/spec/03-data-model/
// 07-schema-evolution.md «Display names»; 09-event-format §5.5, §7): the event that books one, the
// catalog that gives it back, `change_labels` taking effect at once, a display name not resolving
// as a name, and the log replayed into an empty storage giving the same state. Fictional names.

import {
  applyEvents,
  catalog,
  createOpsContext,
  createTenant,
  KERNEL_TABLES,
  loadRsql,
  readEvents,
  readTail,
  schemaDraft,
  sql,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore, snapshot } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const DOCUMENT = {
  slot: "fitness",
  base_version: null,
  timezone: "Asia/Shanghai",
  tables: [
    {
      name: "runs",
      kind: "base",
      description: "one row per run",
      label: { "zh-CN": "跑步记录", en: "Runs" },
      time: { type: "event", field: "date" },
      fields: [
        { name: "date", type: "date", required: true, description: "the day" },
        {
          name: "distance",
          type: "decimal",
          description: "how far, in km",
          label: { "zh-CN": "距离" },
        },
      ],
    },
  ],
};

let s: ReusableStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-05T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const draft = (params: unknown): Promise<Any> => schemaDraft(s.store, ctx(), params);
const read = (params: unknown): Promise<Any> => catalog(s.store, ctx(), params);
const tail = async () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const rows = async (sql: string) =>
  (await s.store.read((tx) => tx.query(sql))).rows as Record<string, unknown>[];
/** The `schema.compiled` events as `apply` reads them: their `v`, definition and changes. */
const compiledEvents = async (): Promise<Any[]> => {
  const last = await tail();
  const all = (await s.store.read((tx) => readEvents(tx, 1, last))) as Any[];
  return all
    .filter((e) => e.header.type === "schema.compiled")
    .map((e) => ({
      v: e.header.v,
      compiled: e.blocks.get("compiled")?.value,
      changes: e.blocks.get("changes")?.value,
    }));
};
/** A copy of the document without the display names of `runs` and its `distance`. */
const withoutLabels = (d: Any): Any => {
  const { label: _t, ...table } = d.tables[0];
  const fields = table.fields.map(({ label: _f, ...f }: Any) => f);
  return { ...d, tables: [{ ...table, fields }, ...d.tables.slice(1)] };
};

beforeAll(async () => {
  await loadRsql();
  s = await openReusable("saveslot-labels-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(
    s.store,
    createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_key_window: 86_400_000,
      idempotency_window: 600_000,
      now: "2026-11-05T00:00:00.000Z",
      confirmation: null,
    }),
  );
}, T);

describe("display names, stored", () => {
  it(
    "booked by schema.compiled at v = 5 (compiler 5), given back by every level of catalog",
    async () => {
      await draft({ document: structuredClone(DOCUMENT) });
      const [created] = await compiledEvents();
      expect(created.v).toBe(5);
      expect(created.compiled.compiler).toBe(5);
      expect(created.compiled.tables[0].label).toEqual({ "zh-CN": "跑步记录", en: "Runs" });

      const list = await read({ level: "list" });
      expect(list.slots[0].tables[0]).toMatchObject({ table: "runs", label: { en: "Runs" } });
      const table = await read({ level: "table", tables: ["fitness.runs"] });
      expect(table.tables[0].label).toEqual({ "zh-CN": "跑步记录", en: "Runs" });
      expect(table.tables[0].fields[1]).toMatchObject({ label: { "zh-CN": "距离" } });
      expect(table.tables[0].fields[0]).not.toHaveProperty("label");
      // The schema document carries them: submitted as it is, nothing changes.
      const schema = await read({ level: "schema", slot: "fitness" });
      expect(schema.document.tables[0].label).toEqual({ "zh-CN": "跑步记录", en: "Runs" });
      const before = await tail();
      await expect(draft({ document: schema.document })).rejects.toMatchObject({
        detail: { reason: "no_change", param: "document" },
      });
      expect(await tail()).toBe(before);
    },
    T,
  );

  it(
    "a slot with none keeps its bytes: v = 1, compiler 1, no label key",
    async () => {
      await draft({ document: withoutLabels(structuredClone(DOCUMENT)) });
      const [created] = await compiledEvents();
      expect(created.v).toBe(1);
      expect(created.compiled.compiler).toBe(1);
      expect(JSON.stringify(created.compiled)).not.toContain('"label"');
    },
    T,
  );

  it(
    "changed by change_labels, at once by the default policy; removed the same way",
    async () => {
      await draft({ document: structuredClone(DOCUMENT) });
      const doc = (await read({ level: "schema", slot: "fitness" })).document;
      doc.tables[0].label = { "zh-CN": "跑步", en: "Runs" };
      const changed = await draft({ document: doc });
      expect(changed).toMatchObject({ outcome: "applied" });
      expect(changed.changes.map((c: Any) => [c.change, c.auto])).toEqual([
        ["change_labels", true],
      ]);
      expect((await read({ level: "table", tables: ["fitness.runs"] })).tables[0].label).toEqual({
        "zh-CN": "跑步",
        en: "Runs",
      });
      // The full text: a table written without its display names loses them.
      const next = withoutLabels((await read({ level: "schema", slot: "fitness" })).document);
      const removed = await draft({ document: next });
      expect(removed.changes.map((c: Any) => c.change)).toEqual(["change_labels", "change_labels"]);
      const events = await compiledEvents();
      const last = events[events.length - 1];
      // The change is a v = 5 one; the definition, with no label left, is compiler 1 again.
      expect(last.v).toBe(5);
      expect(last.compiled.compiler).toBe(1);
      const after = await read({ level: "table", tables: ["fitness.runs"] });
      expect(after.tables[0]).not.toHaveProperty("label");
    },
    T,
  );

  it(
    "is not a name: a write by a display name is refused as an unknown table",
    async () => {
      await draft({ document: structuredClone(DOCUMENT) });
      await expect(
        write(s.store, ctx(), {
          sv: 1,
          ops: [{ intent: "insert", table: "跑步记录", set: { date: "2026-11-01" } }],
        }),
      ).rejects.toMatchObject({ code: "unknown_table" });
      await write(s.store, ctx(), {
        sv: 1,
        ops: [{ intent: "insert", table: "runs", set: { date: "2026-11-01", distance: "5.2" } }],
      });
    },
    T,
  );

  it(
    "sql: a column that is a declared field taken as it is gives its display name; others none",
    async () => {
      await draft({ document: structuredClone(DOCUMENT) });
      await write(s.store, ctx(), {
        sv: 1,
        ops: [{ intent: "insert", table: "runs", set: { date: "2026-11-01", distance: "5.2" } }],
      });
      const r = (await sql(s.store, ctx(), {
        sql: "SELECT date, distance, distance AS km, distance * 2 AS twice FROM runs",
      })) as Any;
      expect(r.columns).toEqual([
        { name: "date", type: "date" },
        { name: "distance", type: "decimal", label: { "zh-CN": "距离" } },
        { name: "km", type: "decimal" },
        { name: "twice", type: "decimal" },
      ]);
      expect(r.rows).toHaveLength(1);
    },
    T,
  );

  it(
    "sql: the display name of the version the read uses, the current one, a past `at` included",
    async () => {
      await draft({ document: structuredClone(DOCUMENT) });
      await write(s.store, ctx(), {
        sv: 1,
        ops: [{ intent: "insert", table: "runs", set: { date: "2026-11-01", distance: "5.2" } }],
      });
      const doc = (await read({ level: "schema", slot: "fitness" })).document;
      doc.tables[0].fields[1].label = { en: "Distance" };
      await draft({ document: doc });
      const statement = { sql: "SELECT distance FROM runs" };
      const now = (await sql(s.store, ctx(), statement)) as Any;
      expect(now.columns[0].label).toEqual({ en: "Distance" });
      // Read as of before the change: the rows then, the definition the read uses now.
      const past = (await sql(s.store, ctx(), {
        ...statement,
        at: "2026-11-05T03:01:30.000Z",
      })) as Any;
      expect(past.columns[0].label).toEqual({ en: "Distance" });
    },
    T,
  );

  it(
    "is rebuilt as it was: the log replayed into an empty storage gives the same state",
    async () => {
      await draft({ document: structuredClone(DOCUMENT) });
      const doc = (await read({ level: "schema", slot: "fitness" })).document;
      doc.tables[0].fields[0].label = { en: "Day" };
      await draft({ document: doc });
      await write(s.store, ctx(), {
        sv: 2,
        ops: [{ intent: "insert", table: "runs", set: { date: "2026-11-01" } }],
      });
      const replica = await openReusable("saveslot-labels-replica-");
      try {
        const last = await tail();
        const events = await rows("SELECT * FROM log_events ORDER BY seq");
        const content = await rows("SELECT * FROM log_content ORDER BY seq, path");
        await replica.store.write(async (tx) => {
          for (const [table, all] of [
            ["log_events", events],
            ["log_content", content],
          ] as const) {
            for (const e of all) {
              const cols = Object.keys(e);
              const marks = cols.map((_, i) => `$${i + 1}`).join(", ");
              await tx.query(
                `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${marks})`,
                Object.values(e) as never,
              );
            }
          }
          await applyEvents(tx, await readEvents(tx, 1, last));
        });
        const kept = new Set(
          KERNEL_TABLES.filter((t) => t.class !== "materialized").map((t) => t.name),
        );
        const state = async (store: typeof s.store) =>
          Object.fromEntries(
            Object.entries(await store.read(snapshot)).filter(([name]) => !kept.has(name)),
          );
        const replayed = await state(replica.store);
        expect(replayed).toEqual(await state(s.store));
        expect(JSON.stringify(replayed["catalog"])).toContain("Day");
      } finally {
        await replica.close();
      }
    },
    T,
  );
});
