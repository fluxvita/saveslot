// apply's rows of a change are inserted a batch to a statement: a write whose second such
// statement fails leaves none of the first, the transaction rolled back whole (02-architecture §7:
// a write is one transaction). The failure is injected at the second `INSERT INTO base_sources` of
// the write, after the first row's business, version and source rows are in.
// Fictional names and values.

import {
  createOpsContext,
  createTenant,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" } as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: "2026-12-10T02:00:00.000Z",
    confirmation: null,
  });

let s: ReusableStore;
beforeAll(async () => {
  s = await openReusable("saveslot-apply-batch-rollback-");
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "shop",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "items",
          kind: "base",
          description: "one row per item",
          time: { type: "none" },
          fields: [
            { name: "sku", type: "text", description: "the item", required: true },
            { name: "price", type: "decimal", scale: 2, description: "its price" },
            { name: "note", type: "text", description: "a note" },
          ],
        },
      ],
    },
  });
}, T);
afterAll(async () => {
  await s?.close();
}, T);

/** The store, its write transactions failing at the `nth` statement starting with `prefix`. */
function failingAt(
  store: TenantStore,
  nth: number,
  prefix = "INSERT INTO base_sources",
): TenantStore {
  return new Proxy(store, {
    get(target, key, receiver) {
      if (key !== "write") return Reflect.get(target, key, receiver);
      return (f: (tx: Any) => Promise<unknown>) =>
        target.write((tx: Any) => {
          let seen = 0;
          const wrapped = new Proxy(tx, {
            get(t, k, r) {
              if (k !== "query") return Reflect.get(t, k, r);
              return (sql: string, params?: unknown[]) => {
                if (sql.startsWith(prefix) && ++seen === nth)
                  throw new Error(`injected: statement ${nth} of ${prefix} fails`);
                return t.query(sql, params);
              };
            },
          });
          return f(wrapped);
        });
    },
  }) as TenantStore;
}

const counts = () =>
  s.store.read(async (tx) => ({
    events: Number(
      (await tx.query<{ n: unknown }>("SELECT count(*) AS n FROM log_events")).rows[0]?.n,
    ),
    blocks: Number(
      (await tx.query<{ n: unknown }>("SELECT count(*) AS n FROM log_content")).rows[0]?.n,
    ),
    rows: Number((await tx.query<{ n: unknown }>("SELECT count(*) AS n FROM t_t1_v1")).rows[0]?.n),
    versions: Number(
      (await tx.query<{ n: unknown }>("SELECT count(*) AS n FROM t_t1_v1__ver")).rows[0]?.n,
    ),
    sources: Number(
      (await tx.query<{ n: unknown }>("SELECT count(*) AS n FROM base_sources")).rows[0]?.n,
    ),
    counted: Number(
      (await tx.query<{ n: unknown }>("SELECT row_count AS n FROM counts WHERE table_id = 't1'"))
        .rows[0]?.n,
    ),
    present: Number(
      (await tx.query<{ n: unknown }>("SELECT count(*) AS n FROM t_t1_v1 WHERE NOT revoked"))
        .rows[0]?.n,
    ),
  }));

describe("apply's rows of a change inserted a batch to a statement", () => {
  it(
    "a write whose second insert of source rows fails leaves none of the first: the write refused, the tables as they were",
    async () => {
      const ops = Array.from({ length: 20 }, (_, i) => ({
        table: "shop.items",
        intent: "insert",
        set: { sku: `sku-${i}`, price: `${(i % 40) + 1}.50`, note: `n ${i}` },
      }));
      const before = await counts();
      const e = await write(failingAt(s.store, 2), ctx(), { sv: 1, ops }).then(
        () => undefined,
        (x: unknown) => x,
      );
      expect(String(e)).toContain("injected: statement 2 of INSERT INTO base_sources fails");
      expect(await counts()).toEqual(before);
      // The same write, not failing: every row and block in.
      await write(s.store, ctx(), { sv: 1, ops });
      const after = await counts();
      expect(after.rows).toBe(before.rows + 20);
      expect(after.versions).toBeGreaterThan(before.versions);
      expect(after.sources).toBeGreaterThan(before.sources);
    },
    T,
  );

  it(
    "a write's count changes, written once after its rows: a failure there leaves no row, no event and the count as it was",
    async () => {
      const ops = Array.from({ length: 12 }, (_, i) => ({
        table: "shop.items",
        intent: "insert",
        set: { sku: `cnt-${i}`, price: "2.00" },
      }));
      const before = await counts();
      expect(before.counted).toBe(before.present);
      const e = await write(
        failingAt(s.store, 1, "UPDATE counts SET row_count = row_count +"),
        ctx(),
        {
          sv: 1,
          ops,
        },
      ).then(
        () => undefined,
        (x: unknown) => x,
      );
      expect(String(e)).toContain("injected: statement 1 of UPDATE counts");
      expect(await counts()).toEqual(before);
      await write(s.store, ctx(), { sv: 1, ops });
      const after = await counts();
      expect(after.rows).toBe(before.rows + 12);
      expect(after.counted).toBe(after.present);
    },
    T,
  );

  it(
    "inserts and revokes in one write: the count summed over them is the rows not revoked",
    async () => {
      const made = await write(s.store, ctx(), {
        sv: 1,
        ops: Array.from({ length: 3 }, (_, i) => ({
          table: "shop.items",
          intent: "insert",
          set: { sku: `rev-${i}`, price: "3.00" },
        })),
      });
      const before = await counts();
      const r = (made as Any).ops as Any[];
      await write(s.store, ctx(), {
        sv: 1,
        ops: [
          ...r.slice(0, 2).map((o) => ({
            table: "shop.items",
            intent: "revoke",
            row: o.target.row,
            ver: o.ver,
          })),
          ...Array.from({ length: 5 }, (_, i) => ({
            table: "shop.items",
            intent: "insert",
            set: { sku: `new-${i}`, price: "4.00" },
          })),
        ],
      });
      const after = await counts();
      expect(after.present).toBe(before.present + 3);
      expect(after.counted).toBe(after.present);
    },
    T,
  );
});
