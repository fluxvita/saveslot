// `catalog` at the list level with `counts` (04-contract-types §4.2 `CatalogParams`, `CatalogList`),
// and `table_id` on each table of the list: a slot with a base table of each kind and a derived
// table, open items on two of them, read by the user and by a connection that sees part of the
// slot. Each slot's `rows` is the sum of the table level's `profile.rows` of its base tables, the
// derived table not counted; `pending` is what `pending`'s default list counts for the same caller.
// Fictional data.

import {
  catalog,
  createOpsContext,
  createTenant,
  type FirstWriteReceipt,
  pending,
  query,
  readBufferOf,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asFirst } from "./testing/as-first.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const OTHER = `ci_${"2".repeat(26)}`;

const DOCUMENT = {
  slot: "meals",
  base_version: null,
  timezone: "UTC",
  tables: [
    {
      name: "meals",
      kind: "base",
      description: "one row per meal",
      time: { type: "event", field: "date" },
      fields: [
        { name: "date", type: "date", required: true, description: "the day" },
        { name: "kcal", type: "integer", required: true, description: "energy" },
      ],
    },
    {
      name: "daily",
      kind: "derived",
      description: "energy per day",
      rule: {
        sql: "SELECT date, sum(kcal) AS total FROM meals GROUP BY date",
        time_dependency: "bucketed",
      },
      fields: [
        { name: "date", description: "the day" },
        { name: "total", description: "energy that day" },
      ],
    },
    {
      name: "notes",
      kind: "base",
      description: "timeless notes",
      time: { type: "none" },
      fields: [{ name: "b", type: "text", required: true, description: "the note" }],
    },
    {
      name: "places",
      kind: "base",
      description: "where over time",
      time: { type: "state", granularity: "date" },
      fields: [{ name: "b", type: "text", required: true, description: "the place" }],
    },
  ],
};

let s: ReusableStore;
let minute = 0;
const ctx = (o: { actor?: string; visibility?: unknown } = {}) =>
  createOpsContext({
    tenant: TENANT,
    actor: o.actor ?? USER,
    trigger: null,
    task: null,
    visibility: (o.visibility ?? { kind: "all" }) as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-05T0${Math.floor(++minute / 60) % 10}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
type Receipt = FirstWriteReceipt;
const w = (ops: Record<string, unknown>[], actor = USER): Promise<Receipt> =>
  write(s.store, ctx({ actor }), { sv: 1, ops }).then(asFirst);
const ver = (r: Receipt) => r.ops[0]?.ver as string;
const target = (r: Receipt) => r.ops[0]?.target as { row?: string; entity?: string };
type Listed = {
  slots: {
    slot: string;
    slot_id: string;
    counts?: { rows: number; pending: number };
    tables: { table: string; table_id: string; kind: string }[];
  }[];
};
const list = (params: Record<string, unknown>, o: Parameters<typeof ctx>[0] = {}) =>
  catalog(s.store, ctx(o), params) as unknown as Promise<Listed>;
async function refused(
  run: () => Promise<unknown>,
): Promise<Record<string, unknown> & { code: string }> {
  try {
    await run();
  } catch (e) {
    const x = e as { code?: string; detail?: Record<string, unknown> };
    if (x.code === undefined) throw e;
    return { code: x.code, ...(x.detail ?? {}) };
  }
  throw new Error("not refused");
}

/** The table level's profile rows of each base table, as the caller sees them. */
async function baseRows(o: Parameters<typeof ctx>[0] = {}): Promise<Record<string, number>> {
  const shown = (await list({}, o)).slots.flatMap((x) => x.tables);
  const r = (await catalog(s.store, ctx(o), {
    level: "table",
    tables: shown.filter((t) => t.kind === "base").map((t) => t.table),
  })) as unknown as { tables: { table: string; profile: { rows: number } }[] };
  return Object.fromEntries(r.tables.map((t) => [t.table, t.profile.rows]));
}

/** What `pending`'s default list counts for the caller. */
const pendingTotal = async (o: Parameters<typeof ctx>[0] = {}) =>
  ((await pending(s.store, ctx(o), {})) as unknown as { total: number }).total;

beforeAll(async () => {
  s = await openReusable("saveslot-catalog-counts-", { buffered: true });
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  readBufferOf(s.store).take();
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
  await registerActors(s.store, [OTHER]);
  await schemaDraft(s.store, ctx(), { document: structuredClone(DOCUMENT) });
  // Meals on two days, one revoked: 2 rows; the derived table holds 2 rows of its own.
  await w([{ intent: "insert", table: "meals", set: { date: "2026-11-01", kcal: 500 } }]);
  await w([{ intent: "insert", table: "meals", set: { date: "2026-11-02", kcal: 700 } }]);
  const gone = await w([
    { intent: "insert", table: "meals", set: { date: "2026-11-02", kcal: 100 } },
  ]);
  await w([{ intent: "revoke", table: "meals", row: target(gone).row }]);
  // Two conflicts on notes: two notes, each changed by another writer, then written on its first
  // version.
  for (const b of ["a", "b"]) {
    const a = await w([{ intent: "insert", table: "notes", set: { b } }]);
    const row = target(a).row as string;
    await w([{ intent: "update", table: "notes", row, ver: ver(a), set: { b: `${b}2` } }], OTHER);
    await w([{ intent: "update", table: "notes", row, ver: ver(a), set: { b: `${b}3` } }]);
  }
  // One conflict on a place, over a stretch changed since.
  const a = await w([
    { intent: "insert", table: "places", valid_from: "2026-11-01", set: { b: "x" } },
  ]);
  const entity = target(a).entity as string;
  await w(
    [
      {
        intent: "update",
        table: "places",
        entity,
        ver: ver(a),
        valid_from: "2026-11-10",
        set: { b: "y" },
      },
    ],
    OTHER,
  );
  await w([
    {
      intent: "update",
      table: "places",
      entity,
      ver: ver(a),
      valid_from: "2026-11-05",
      valid_to: "2026-11-15",
      set: { b: "z" },
    },
  ]);
}, T);

describe("counts (04-contract-types §4.2 `CatalogList`)", () => {
  it("rows: the base tables' profile rows summed, the derived table not counted; pending: as pending's default list", async () => {
    const r = await list({ counts: true });
    const [slot] = r.slots;
    const rows = await baseRows();
    // Fixed: 2 meals (one revoked), 2 notes, the place's segments; three open conflicts.
    expect(rows["meals"]).toBe(2);
    expect(rows["notes"]).toBe(2);
    const sum = Object.values(rows).reduce((n, x) => n + x, 0);
    expect(slot?.counts).toEqual({ rows: sum, pending: 3 });
    expect(await pendingTotal()).toBe(3);
    // The derived table has rows of its own, which the count leaves out.
    const derived = (await query(s.store, ctx(), { table: "daily" })) as unknown as {
      rows: unknown[];
    };
    expect(derived.rows.length).toBe(2);
    // An item resolved is not counted, as the default list (status open) does not list it.
    const listed = (await pending(s.store, ctx(), {})) as unknown as { items: { id: string }[] };
    const id = listed.items[0]?.id as string;
    const detail = (await pending(s.store, ctx(), { id })) as unknown as { item_ver: string };
    await resolve(s.store, ctx(), {
      id,
      decision: "keep_effective",
      item_ver: detail.item_ver,
    } as never);
    expect(await pendingTotal()).toBe(2);
    expect((await list({ counts: true })).slots[0]?.counts?.pending).toBe(2);
  });

  it("a connection that sees part of the slot: its tables' rows, and fewer pending items, as its own list counts them", async () => {
    const all = (await list({})).slots[0]?.tables ?? [];
    const id = (name: string) => all.find((t) => t.table === name)?.table_id as string;
    const only = {
      kind: "scoped",
      slots: [
        {
          slot: (await list({})).slots[0]?.slot_id,
          tables: [{ table: id("meals") }, { table: id("places") }],
        },
      ],
    };
    const o = { actor: OTHER, visibility: only };
    const r = await list({ counts: true }, o);
    expect(r.slots[0]?.tables.map((t) => t.table)).toEqual(["meals", "places"]);
    const rows = await baseRows(o);
    expect(Object.keys(rows)).toEqual(["meals", "places"]);
    expect(r.slots[0]?.counts).toEqual({
      rows: (rows["meals"] ?? 0) + (rows["places"] ?? 0),
      pending: await pendingTotal(o),
    });
    // The notes' two conflicts are out of its range: one item left.
    expect(r.slots[0]?.counts?.pending).toBe(1);
  });

  it("not given without counts, or with false; given on every page the slot is on", async () => {
    for (const params of [{}, { counts: false }]) {
      for (const x of (await list(params)).slots) expect(x).not.toHaveProperty("counts");
    }
    const p1 = await list({ counts: true, limit: 1 });
    const p2 = await list({
      counts: true,
      limit: 1,
      position: (p1 as unknown as { next_position: string }).next_position,
    });
    expect(p2.slots[0]?.counts).toEqual(p1.slots[0]?.counts);
  });

  it("with include_profiles: the same counts, the tables off the page counted too", async () => {
    const counts = (await list({ counts: true })).slots[0]?.counts;
    for (const limit of [1, 4])
      expect(
        (await list({ counts: true, include_profiles: true, limit })).slots[0]?.counts,
        `limit ${limit}`,
      ).toEqual(counts);
  });

  it("counts not a boolean: malformed; not taken at the table level", async () => {
    expect(await refused(() => catalog(s.store, ctx(), { counts: "yes" }))).toEqual({
      code: "invalid_argument",
      reason: "malformed",
      param: "counts",
    });
    expect(
      await refused(() =>
        catalog(s.store, ctx(), { level: "table", tables: ["meals"], counts: true }),
      ),
    ).toMatchObject({ code: "invalid_argument", reason: "malformed", param: "counts" });
  });
});

describe("table_id (04-contract-types §4.2 `CatalogList`, `CatalogTables`)", () => {
  it("each table of the list carries its ID, without counts as with it, the table level's own", async () => {
    const r = await list({});
    const listed = r.slots.flatMap((x) => x.tables);
    expect(listed.map((t) => t.table)).toEqual(["meals", "daily", "notes", "places"]);
    for (const t of listed) expect(t.table_id).toMatch(/^t\d+$/);
    expect(new Set(listed.map((t) => t.table_id)).size).toBe(4);
    const tables = (await catalog(s.store, ctx(), {
      level: "table",
      tables: listed.map((t) => t.table),
    })) as unknown as { tables: { table: string; table_id: string }[] };
    expect(tables.tables.map((t) => [t.table, t.table_id])).toEqual(
      listed.map((t) => [t.table, t.table_id]),
    );
    expect((await list({ counts: true })).slots.flatMap((x) => x.tables)).toEqual(listed);
  });
});

describe("row and entity on a derived table (04-contract-types §4.3 `QueryParams`)", () => {
  it("are derived_table: a derived row has neither ID; both given, mutually_exclusive first", async () => {
    const q = (params: Record<string, unknown>) => () =>
      query(s.store, ctx(), { table: "daily", ...params });
    expect(await refused(q({ row: `r_${"1".repeat(26)}` }))).toEqual({
      code: "invalid_argument",
      reason: "derived_table",
      param: "row",
    });
    expect(await refused(q({ entity: `e_${"1".repeat(26)}` }))).toEqual({
      code: "invalid_argument",
      reason: "derived_table",
      param: "entity",
    });
    expect(await refused(q({ row: `r_${"1".repeat(26)}`, entity: `e_${"1".repeat(26)}` }))).toEqual(
      { code: "invalid_argument", reason: "mutually_exclusive", param: "entity" },
    );
  });
});
