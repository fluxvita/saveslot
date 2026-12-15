// `query` on a table of no time type pushed down to SQL (kernel read/query.ts; 04-contract §10
// `query`, the default order: the row's `ver` descending, then its ID; §15): its order key is the
// business table's `last_ver`, set by `apply` from the same definition the rows' `ver` has
// (../../kernel/src/store/version-ops.ts `rowVer`; process/decisions/table-indexes-format-6.md §3).
// Each page is held to the whole read (`full`), first and later, in the default order (ties on
// `ver` from one write broken by the row ID), in an order asked for, with revoked rows, and with
// writes between pages; the pushed-down path is shown to be the one taken (one statement on the
// business table with ORDER BY and LIMIT, at most a page and one more). `last_ver` is held to
// `rowVer` on every row, and to the log replayed from empty (`reconcileLog`): through inserts,
// updates, a revoke and its undo, and a schema switch, whose cells give no version. Fictional data.

import {
  catalog,
  createOpsContext,
  createTenant,
  type ReadTx,
  reconcileLog,
  resolve,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { queryInTx } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rowVer, versionOps } from "../../kernel/src/store/version-ops.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const NOW = "2026-12-14T08:00:00.000Z";
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let s: ReusableStore;
let scratch: ReusableStore;
let minute = 0;
let key = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-12-14T07:${String(minute++ % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
let sv = 1;
const w = (ops: unknown[]): Promise<Any> =>
  write(s.store, ctx(), { sv, idempotency_key: `k-${++key}`, ops }) as Promise<Any>;

/** The notes' row IDs, in the order written. */
const rows: string[] = [];
/** The business table of `notes`, its physical name. */
let table = "";

/** `last_ver` against `rowVer` on every row of the table: equal, or the row named. */
async function lastVerAgrees(store: TenantStore): Promise<void> {
  const physical = await store.read(async (tx) =>
    (
      await tx.query<{ t: string }>(
        `SELECT table_name AS t FROM information_schema.columns
           WHERE table_schema = 'public' AND column_name = 'last_ver' AND table_name LIKE 't\\_%' ORDER BY 1`,
      )
    ).rows.map((x) => x.t),
  );
  expect(physical.length).toBeGreaterThan(0);
  for (const t of physical) {
    const r = await store.read((tx) =>
      tx.query<{ row_id: string; last_ver: string | null; ver: string | null }>(
        `SELECT b.row_id, b.last_ver::text AS last_ver,
           (SELECT ${rowVer("v", t, "b.row_id")} FROM "${t}__ver" v
             WHERE v.row_id = b.row_id AND ${versionOps("v", t).where})::text AS ver
         FROM "${t}" b ORDER BY b.row_id`,
      ),
    );
    expect(r.rows.length).toBeGreaterThan(0);
    for (const x of r.rows)
      expect({ t, row: x.row_id, last_ver: x.last_ver }).toEqual({
        t,
        row: x.row_id,
        last_ver: x.ver,
      });
  }
}

beforeAll(async () => {
  s = await openReusable("saveslot-query-timeless-");
  scratch = await openReusable("saveslot-query-timeless-scratch-");
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "notes",
          kind: "base",
          description: "notes with no time",
          time: { type: "none" },
          fields: [
            { name: "title", type: "text", required: true, description: "what it is" },
            { name: "n", type: "integer", description: "a count" },
          ],
        },
      ],
    },
  });
  // Five in one write: one `ver` for them all, ties the row ID breaks.
  const five = await w(
    [1, 2, 3, 4, 5].map((i) => ({
      intent: "insert",
      table: "notes",
      set: { title: `batch ${i}`, ...(i % 2 === 0 ? { n: i } : {}) },
    })),
  );
  for (const o of five.ops) rows.push(o.target.row);
  for (const i of [6, 7, 8, 9, 10, 11]) {
    const r = await w([
      { intent: "insert", table: "notes", set: { title: `one ${i}`, ...(i % 3 ? { n: i } : {}) } },
    ]);
    rows.push(r.ops[0].target.row);
  }
  // Changed later: their `ver` moves ahead of rows written after them.
  await w([{ intent: "update", table: "notes", row: rows[0], set: { n: 40 } }]);
  await w([{ intent: "update", table: "notes", row: rows[7], set: { title: "changed" } }]);
  // A revoke, and another undone.
  await w([{ intent: "revoke", table: "notes", row: rows[2] }]);
  const gone = await w([{ intent: "revoke", table: "notes", row: rows[9] }]);
  await w([{ table: "notes", row: rows[9], revert: { undo: gone.seq } }]);
  // A schema switch (a field added): its cells are no version of any row.
  const doc = ((await catalog(s.store, ctx(), { level: "schema", slot: "home" })) as Any).document;
  doc.tables[0].fields.push({ name: "tag", type: "text", description: "a tag" });
  // It waits as an item (a field added to a table written), confirmed here.
  const d = (await schemaDraft(s.store, ctx(), { document: doc })) as Any;
  await resolve(s.store, ctx(), { id: d.item.id, decision: "confirm", item_ver: d.item.item_ver });
  sv = 2;
  await w([{ intent: "update", table: "notes", row: rows[4], set: { tag: "after" } }]);
  table = await s.store.read(
    async (tx) =>
      (
        await tx.query<{ t: string }>(
          `SELECT table_name AS t FROM information_schema.columns
           WHERE table_schema = 'public' AND column_name = 'last_ver' AND table_name LIKE 't\\_%' ORDER BY 1 DESC LIMIT 1`,
        )
      ).rows[0]?.t as string,
  );
}, T);

afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);

/** A read transaction that keeps the statements sent through it. */
function recording(tx: ReadTx, sent: string[]): ReadTx {
  return {
    query: (sql, params) => {
      sent.push(sql);
      return tx.query(sql, params);
    },
  };
}

type Out = Awaited<ReturnType<typeof queryInTx>>;

/** One page both ways: pushed down (with the statements it sent, the rows they gave) and whole. */
async function both(params: Record<string, unknown>) {
  const sent: string[] = [];
  const input = (full: boolean) => ({
    actor: USER as never,
    task: null,
    now: NOW as never,
    visibility: { kind: "all" } as const,
    params,
    read: "rd_0000000000000000" as never,
    ...(full ? { full: true as const } : {}),
  });
  const pushed = await s.store.read((tx) => queryInTx(recording(tx, sent), input(false)));
  const full = await s.store.read((tx) => queryInTx(tx, input(true)));
  return { pushed, full, sent };
}

/** The statements that read the business table, the count left out. */
const onTable = (sent: readonly string[]) =>
  sent.filter((x) => x.includes(`FROM "${table}"`) && !x.includes("count(*)"));

/** Every page, both ways, each equal; each read of the business table a page and one more. */
async function pages(params: Record<string, unknown>, between?: (page: number) => Promise<void>) {
  const out: Out[] = [];
  let position: string | undefined;
  for (let i = 0; i < 30; i++) {
    const { pushed, full, sent } = await both({
      ...params,
      ...(position !== undefined ? { position } : {}),
    });
    expect({ page: i, ...pushed }).toEqual({ page: i, ...full });
    const reads = onTable(sent);
    expect({ page: i, reads: reads.length }).toEqual({ page: i, reads: 1 });
    expect(reads[0]).toMatch(/ ORDER BY .* LIMIT \$\d+::bigint$/);
    out.push(pushed);
    position = pushed.result.next_position;
    if (position === undefined) break;
    await between?.(i);
  }
  return out;
}

const ids = (o: Out) => o.result.rows.map((r) => (r as { row?: string }).row);

describe("query on a table of no time type, pushed down", () => {
  it("last_ver is each row's ver, and what the log replayed from empty gives", async () => {
    await lastVerAgrees(s.store);
    await scratch.reset();
    expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
    await lastVerAgrees(scratch.store);
  });

  it("every page in the default order as the whole read: ties on ver by row ID, at limits 1, 3 and 20", async () => {
    // Two of the five written together and left as they were: one ver, so in row ID order.
    const tied = rows
      .slice(1, 4)
      .filter((r) => r !== rows[2])
      .sort();
    for (const limit of [1, 3, 20]) {
      const got = (await pages({ table: "notes", limit })).flatMap(ids);
      expect(got).toHaveLength(10);
      const at = tied.map((r) => got.indexOf(r));
      expect(at).toEqual([...at].sort((a, b) => a - b));
    }
  });

  it("every page in an order asked for, both ways, empties last; with revoked rows", async () => {
    for (const dir of ["asc", "desc"] as const)
      for (const limit of [2, 5])
        await pages({ table: "notes", order: [{ field: "n", dir }], limit });
    const all = (await pages({ table: "notes", include_revoked: true, limit: 4 })).flatMap(ids);
    expect(all).toContain(rows[2]);
    expect(all).toHaveLength(11);
  });

  it("later pages with writes between them: each as the whole read as of the first page", async () => {
    const live = rows.filter((r) => r !== rows[2]);
    let n = 0;
    const got = await pages({ table: "notes", limit: 3 }, async () => {
      n++;
      await w([
        // Any row but the one revoked.
        { intent: "update", table: "notes", row: live[n % live.length], set: { n: 100 + n } },
      ]);
      await w([{ intent: "insert", table: "notes", set: { title: `between ${n}` } }]);
    });
    expect(got.length).toBeGreaterThan(2);
    await lastVerAgrees(s.store);
  });
});

/** The path a later page took, by the statements it sent (as query-pages.prop reads them). */
function pathOf(sent: readonly string[]): "pushed" | "whole" {
  const whole = sent.some(
    (x) => /FROM "t_[^"]*__ver"/.test(x) && x.includes("rec_from <= $1") && !x.includes("ANY("),
  );
  const pushed = sent.some(
    (x) => /FROM "t_[^"]*"/.test(x) && !x.includes("__ver") && x.includes(" LIMIT "),
  );
  if (whole === pushed) throw new Error(`no single path: ${JSON.stringify(sent)}`);
  return whole ? "whole" : "pushed";
}

describe("a later page and changedLimit, on a table of no time type", () => {
  it(
    "C at changedLimit (1,000 rows at limit 1): pushed down; one more: the whole read; both as the whole read gives it",
    async () => {
      // A slot of its own, made before the first page (a schema switch since it would be read
      // whole whatever C is).
      await schemaDraft(s.store, ctx(), {
        document: {
          slot: "bulk",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "items",
              kind: "base",
              description: "many rows",
              time: { type: "none" },
              fields: [{ name: "k", type: "integer", required: true, description: "a number" }],
            },
          ],
        },
      });
      let k = 0;
      /** `n` rows inserted, 250 to a write. */
      const insert = async (n: number) => {
        for (let left = n; left > 0; left -= 250)
          await write(s.store, ctx(), {
            sv: 1,
            idempotency_key: `bulk-${++key}`,
            ops: Array.from({ length: Math.min(250, left) }, () => ({
              intent: "insert",
              table: "items",
              set: { k: ++k },
            })),
          });
      };
      await insert(2);
      const first = await both({ table: "items", limit: 1 });
      const position = first.pushed.result.next_position as string;
      expect(position).toBeDefined();
      const later = async () => {
        const sent: string[] = [];
        const input = (full: boolean) => ({
          actor: USER as never,
          task: null,
          now: NOW as never,
          visibility: { kind: "all" } as const,
          params: { table: "items", limit: 1, position },
          read: "rd_0000000000000000" as never,
          ...(full ? { full: true as const } : {}),
        });
        const pushed = await s.store.read((tx) => queryInTx(recording(tx, sent), input(false)));
        const full = await s.store.read((tx) => queryInTx(tx, input(true)));
        expect(pushed).toEqual(full);
        return pathOf(sent);
      };
      // 1,000 rows changed since the first page: as many as changedLimit(1) takes.
      await insert(1000);
      expect(await later()).toBe("pushed");
      // One more: past it.
      await insert(1);
      expect(await later()).toBe("whole");
    },
    T,
  );
});
