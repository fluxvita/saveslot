// How many times applying one write reads its operation's events back from the log. Applying a
// `write.base` may need its own op's block of the `write.head` (`ops/<i>/target.key_from`, 09 §5.7;
// a state table's `ops/<i>/valid`): read once per operation, not once per op, or a request of N ops
// costs N reads of a head that grows with N, and its apply grows as N². Counted, not timed: the
// statements reading events (`readEvents`) a write sends, for one op and for many, of each shape
// that may read the head (rows by hand, keys added to them, rows created by key, a state table).

import { createOpsContext, createTenant, schemaDraft, write } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PgliteTenantStore } from "./backend.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: receipts as the kernel returns them
type Any = any;

const DOCUMENT = {
  slot: "food",
  base_version: null,
  timezone: "Asia/Shanghai",
  tables: [
    {
      name: "meals",
      kind: "base",
      description: "a meal",
      time: { type: "none" },
      fields: [
        { name: "origin", type: "text", description: "the source system" },
        { name: "external_id", type: "text", description: "its ID there" },
        { name: "energy", type: "integer", description: "kcal" },
      ],
      external_key: ["origin", "external_id"],
    },
    {
      name: "weight",
      kind: "base",
      description: "body weight over time",
      time: { type: "state", granularity: "date" },
      fields: [{ name: "kg", type: "integer", description: "kg" }],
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
    visibility: { kind: "all" } as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-05T0${Math.floor(++minute / 60) % 10}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

/** The statements reading events back (`readEvents`) that `fn` sends through the store. */
async function eventReadsOf(store: PgliteTenantStore, fn: () => Promise<unknown>) {
  let reads = 0;
  const counted = (tx: Any): Any =>
    new Proxy(tx, {
      get(target, key, receiver) {
        const v = Reflect.get(target, key, receiver);
        if (key !== "query") return v;
        return (sql: string, ...rest: unknown[]) => {
          if (/^\s*SELECT seq, header FROM log_events WHERE seq BETWEEN/.test(sql)) reads++;
          return v.call(target, sql, ...rest);
        };
      },
    });
  const own = { write: store.write, read: store.read };
  const writable = store as unknown as Record<keyof typeof own, Any>;
  writable.write = (f: Any) => own.write.call(store, (tx: Any) => f(counted(tx)));
  writable.read = (f: Any) => own.read.call(store, (tx: Any) => f(counted(tx)));
  try {
    await fn();
  } finally {
    Object.assign(writable, own);
  }
  return reads;
}

/** The event reads of one write of `ops`, which must be saved. */
async function readsOf(ops: unknown[]) {
  let receipt: Any;
  const reads = await eventReadsOf(s.store, async () => {
    receipt = await write(s.store, ctx(), { sv: 1, ops });
  });
  expect(receipt.status).toBe("saved");
  return { reads, receipt };
}

const N = 24;
const hand = (i: number) => ({ intent: "insert", table: "meals", set: { energy: i } });
const key = (i: number) => ({ origin: "band", external_id: `m-${i}` });

beforeAll(async () => {
  s = await openReusable("saveslot-apply-head-reads-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), { document: structuredClone(DOCUMENT) });
}, T);

describe("a write's events read back while applying it: as many for N ops as for one", () => {
  it(
    "rows written by hand",
    async () => {
      const one = await readsOf([hand(0)]);
      const many = await readsOf([...Array(N).keys()].map(hand));
      expect({ many: many.reads }).toEqual({ many: one.reads });
    },
    T,
  );

  it(
    "keys added to rows written by hand",
    async () => {
      const rows = (await readsOf([...Array(N + 1).keys()].map(hand))).receipt.ops as Any[];
      const add = (o: Any, i: number) => ({
        intent: "update",
        table: "meals",
        row: o.target.row,
        ver: o.ver,
        external_key: key(i),
      });
      const one = await readsOf([add(rows[0], 0)]);
      const many = await readsOf(rows.slice(1).map((o, i) => add(o, i + 1)));
      expect({ many: many.reads }).toEqual({ many: one.reads });
    },
    T,
  );

  it(
    "rows created by key",
    async () => {
      const byKey = (i: number) => ({
        intent: "update",
        table: "meals",
        external_key: key(i),
        set: { energy: i },
      });
      const one = await readsOf([byKey(0)]);
      const many = await readsOf([...Array(N).keys()].map((i) => byKey(i + 1)));
      expect({ many: many.reads }).toEqual({ many: one.reads });
    },
    T,
  );

  it(
    "entities of a state table",
    async () => {
      const entity = (i: number) => ({
        intent: "insert",
        table: "weight",
        valid_from: "2026-11-01",
        set: { kg: 60 + i },
      });
      const one = await readsOf([entity(0)]);
      const many = await readsOf([...Array(N).keys()].map(entity));
      expect({ many: many.reads }).toEqual({ many: one.reads });
    },
    T,
  );
});
