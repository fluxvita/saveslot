// A key written again in a deletion's grace period, and that deletion cancelled: two entities hold
// one key (03-deletion «Cancelling a deletion and the grace period», 05-time «Writing by
// `entity_key`»). The cancellation's receipt names them while both have a value; a write, a revoke,
// a premise and `history` by the key take the only one with a value, else the one with the latest version, and
// are refused with the entities when both have one. Every case ends with the log replayed into an
// empty storage. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyEvents,
  cancelDeletion,
  history,
  loadRsql,
  query,
  readEvents,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { toFormat7InTx } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { AFTER_DUE, type Any, DeletionHistory } from "./testing/deletion-history.fixture.ts";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 120_000;
const h = new DeletionHistory();

const BUDGETS = {
  name: "budgets",
  kind: "base",
  description: "a budget by category over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "category", type: "text", required: true, description: "the category" },
    { name: "place", type: "text", required: true, description: "where" },
    { name: "amount", type: "integer", description: "how much" },
  ],
  entity_key: ["category", "place"],
};

const FOOD = { category: "food", place: "home" };
const document = { slot: "money", base_version: null, timezone: "UTC", tables: [BUDGETS] };
let said = 0;
const w = (ops: unknown[], text = `said ${++said}`, store: TenantStore = h.store): Promise<Any> =>
  write(store, h.ctx(), { sv: 1, evidence: [{ kind: "user_message", text }], ops } as Any);
const put = (amount: number, more: object = {}) => ({
  intent: "update",
  table: "budgets",
  entity_key: FOOD,
  set: { amount },
  valid_from: "2026-11-01",
  ...more,
});
const revoke = (more: object) => ({ intent: "revoke", table: "budgets", ...more });
const read = () => query(h.store, h.ctx(), { table: "money.budgets" } as Any) as Promise<Any>;
/** The amounts now, by entity. */
const amounts = async (): Promise<Record<string, unknown>> =>
  Object.fromEntries((await read()).rows.map((r: Any) => [r.entity, r.values.amount]));
const byKey = () =>
  history(h.store, h.ctx(), { table: "money.budgets", entity_key: FOOD } as Any) as Promise<Any>;
const cancel = (id: string, content = "cancel"): Promise<Any> =>
  cancelDeletion(h.store, h.anchor, h.ctx(), { id, request: { content } }) as Promise<Any>;
const refused = async (p: Promise<unknown>): Promise<Any> => {
  try {
    await p;
  } catch (e) {
    return { code: (e as Any).code, detail: (e as Any).detail };
  }
  throw new Error("not refused");
};
const shared = (param: string, entities: string[]) => ({
  code: "invalid_argument",
  detail: { reason: "entity_key_shared", param, entities: [...entities].sort() },
});

/** The first entity (300) deleted, the key written again (500), the deletion not cancelled yet. */
async function rewritten(): Promise<{ first: string; second: string; id: string }> {
  const a = await w([put(300)], "the first budget");
  const { id, error } = await h.privacy("the first budget");
  expect(error).toBeUndefined();
  const b = await w([put(500)], "the budget again");
  const [first, second] = [a.ops[0].target.entity, b.ops[0].target.entity];
  expect(second).not.toBe(first);
  return { first, second, id };
}

/** Two entities with the key, both with a value, both read. */
async function two(): Promise<{ first: string; second: string }> {
  const { first, second, id } = await rewritten();
  await cancel(id);
  expect(await amounts()).toEqual({ [first]: "300", [second]: "500" });
  return { first, second };
}

beforeAll(async () => {
  await loadRsql();
  await h.open();
}, T);
afterAll(() => h.close(), T);
beforeEach(async () => {
  await h.begin();
  await schemaDraft(h.store, h.ctx(), { document } as Any);
}, T);
afterEach(async () => {
  try {
    await h.consistent();
  } finally {
    h.end();
  }
}, T);

describe("the cancellation's receipt", () => {
  it(
    "names the key and its entities; sent again, says the lists are left out",
    async () => {
      const { first, second, id } = await rewritten();
      const r = await cancel(id);
      expect(r.cancelled.same_key).toEqual([
        { table: "budgets", key: FOOD, entities: [first, second].sort() },
      ]);
      const again = await cancel(id);
      expect(again.replayed).toBe(true);
      expect(again.cancelled).not.toHaveProperty("same_key");
      expect(again.omitted).toContain("lists");
    },
    T,
  );

  it(
    "names none when the key was not written again",
    async () => {
      await w([put(300)], "the first budget");
      const alone = await h.privacy("the first budget");
      expect((await cancel(alone.id)).cancelled).not.toHaveProperty("same_key");
    },
    T,
  );

  it(
    "names none when the second was revoked before the cancellation: the key locates the first",
    async () => {
      const { first, second, id } = await rewritten();
      await read();
      await w([revoke({ entity: second })]);
      expect((await cancel(id)).cancelled).not.toHaveProperty("same_key");
      await read();
      expect((await w([put(400)])).ops[0].target.entity).toBe(first);
    },
    T,
  );
});

describe("a write resting on the key that changes which entity it locates, sent again", () => {
  const rent = put(1, {
    entity_key: { category: "rent", place: "home" },
    premises: [{ table: "budgets", entity_key: FOOD }],
  });
  const valued = (entity: string, amount: number) => ({
    intent: "update",
    table: "budgets",
    entity,
    set: { ...FOOD, amount },
    valid_from: "2026-11-01",
  });
  /** Only the first has a value, as read. */
  const onlyFirst = async () => {
    const both = await two();
    await w([revoke({ entity: both.second })]);
    await read();
    return both;
  };
  /** The write, and sent again at once: its receipt. */
  const twice = async (ops: unknown[]) => {
    const r = await w(ops, "once");
    expect(r.replayed).toBeUndefined();
    expect(await w(ops, "once")).toMatchObject({ seq: r.seq, replayed: true });
    return r;
  };

  it(
    "one of two revoked before the premise: its receipt; once the other has changed since, not",
    async () => {
      const { first, second } = await two();
      const ops = [revoke({ entity: first }), rent];
      await twice(ops);
      await w([valued(second, 510)]);
      const later = await w(ops, "once").catch((e) => ({ code: (e as Any).code }) as Any);
      expect(later.replayed).toBeUndefined();
    },
    T,
  );

  it.each([
    ["the first", 0],
    ["the second", 1],
  ] as const)(
    "the other given a value after the premise: two hold the key, and its receipt all the same; once %s has changed since, not",
    async (_, i) => {
      const { first, second } = await onlyFirst();
      const both = [first, second];
      const ops = [rent, valued(second, 500)];
      await twice(ops);
      expect(await refused(byKey())).toEqual(shared("entity_key", both));
      await w([valued(both[i] as string, 510)]);
      await read();
      expect(await refused(w(ops, "once"))).toEqual(shared("ops/0/premises/0/entity_key", both));
    },
    T,
  );

  it(
    "another write gives the other a value: two hold the key, refused",
    async () => {
      const { first, second } = await onlyFirst();
      await twice([rent]);
      await w([valued(second, 500)]);
      await read();
      expect(await refused(w([rent], "once"))).toEqual(
        shared("ops/0/premises/0/entity_key", [first, second]),
      );
    },
    T,
  );

  it(
    "a deletion cancelled since brings the other back: two hold the key, refused",
    async () => {
      const { first, second, id } = await rewritten();
      await read();
      await twice([rent]);
      await cancel(id);
      await read();
      expect(await refused(w([rent], "once"))).toEqual(
        shared("ops/0/premises/0/entity_key", [first, second]),
      );
    },
    T,
  );

  it(
    "the entity it revoked before the premise given a value again by another write: revoked again",
    async () => {
      const { first, second } = await two();
      const ops = [revoke({ entity: first }), rent];
      const r = await twice(ops);
      await w([valued(first, 310)]);
      await read();
      const again = await w(ops, "once");
      expect(again.replayed).toBeUndefined();
      expect(again.seq).toBeGreaterThan(r.seq);
      expect((await byKey()).target.entity).toBe(second);
    },
    T,
  );

  it(
    "its entity revoked and the other given a value after the premise: the key locates the other, and its receipt; once that one has changed since, not",
    async () => {
      const { first, second } = await onlyFirst();
      const ops = [rent, revoke({ entity: first }), valued(second, 500)];
      await twice(ops);
      expect((await byKey()).target.entity).toBe(second);
      await w([valued(second, 510)]);
      const later = await w(ops, "once").catch((e) => ({ code: (e as Any).code }) as Any);
      expect(later.replayed).toBeUndefined();
    },
    T,
  );
});

describe("by the key", () => {
  it(
    "both with a value: a write, a revoke, a premise and history are refused with the entities; by ID, written",
    async () => {
      const { first, second } = await two();
      const both = [first, second];
      expect(await refused(w([put(900)]))).toEqual(shared("ops/0/entity_key", both));
      expect(await refused(w([revoke({ entity_key: FOOD })]))).toEqual(
        shared("ops/0/entity_key", both),
      );
      const rent = put(1, {
        entity_key: { category: "rent", place: "home" },
        premises: [{ table: "budgets", entity_key: FOOD }],
      });
      expect(await refused(w([rent]))).toEqual(shared("ops/0/premises/0/entity_key", both));
      expect(await refused(byKey())).toEqual(shared("entity_key", both));
      const byId = await w([
        { intent: "update", table: "budgets", entity: first, set: { amount: 310 } },
      ]);
      expect(byId.ops[0].target.entity).toBe(first);
    },
    T,
  );

  it(
    "one with a value: that one, for a write, a premise, history and a revoke",
    async () => {
      const { first, second } = await two();
      await w([revoke({ entity: first })]);
      await read();
      expect((await byKey()).target.entity).toBe(second);
      const r = await w([
        put(900),
        put(1, {
          entity_key: { category: "rent", place: "home" },
          premises: [{ table: "budgets", entity_key: FOOD }],
        }),
      ]);
      expect(r.ops[0].target.entity).toBe(second);
      expect(r.ops[0].created_entity).toBeUndefined();
      await read();
      expect((await w([revoke({ entity_key: FOOD })])).ops[0].target.entity).toBe(second);
    },
    T,
  );

  it.each([
    ["the first", 0],
    ["the second", 1],
  ] as const)(
    "none with a value, both revoked after the cancellation: the one revoked last, %s",
    async (_, last) => {
      const { first, second } = await two();
      const both = [first, second];
      await w([revoke({ entity: both[1 - last] })]);
      await read();
      await w([revoke({ entity: both[last] })]);
      await read();
      expect((await byKey()).target.entity).toBe(both[last]);
      expect((await w([put(900)])).ops[0].target.entity).toBe(both[last]);
    },
    T,
  );

  it(
    "none with a value, both revoked before the cancellation: the one it brought back, not the last written",
    async () => {
      const first = (await w([put(300)], "the first budget")).ops[0].target.entity;
      await read();
      await w([revoke({ entity: first })]);
      const { id, error } = await h.privacy("the first budget");
      expect(error).toBeUndefined();
      const second = (await w([put(500)])).ops[0].target.entity;
      expect(second).not.toBe(first);
      await read();
      await w([revoke({ entity: second })]);
      expect((await cancel(id)).cancelled.same_key).toBeUndefined();
      expect((await byKey()).target.entity).toBe(first);
      expect((await w([put(900)])).ops[0].target.entity).toBe(first);
    },
    T,
  );

  it(
    "as the request's earlier ops leave them: one revoked, then written by the key; both revoked; one given a value again",
    async () => {
      const { first, second } = await two();
      const r = await w([
        revoke({ entity: second }),
        put(310),
        put(1, {
          entity_key: { category: "rent", place: "home" },
          premises: [{ table: "budgets", entity_key: FOOD }],
        }),
      ]);
      expect(r.ops[1].target.entity).toBe(first);
      expect(await amounts()).toMatchObject({ [first]: "310" });
      // The second again, by its ID, then the key: both have a value within the request.
      const back = {
        intent: "update",
        table: "budgets",
        entity: second,
        set: { ...FOOD, amount: 500 },
      };
      expect(
        await refused(w([{ ...back, valid_from: "2026-11-01" }, put(1, { set: { amount: 2 } })])),
      ).toEqual(shared("ops/1/entity_key", [first, second]));
      // The first revoked too: none has a value, the one this request wrote last.
      const none = await w([revoke({ entity: first }), put(320)]);
      expect(none.ops[1].target.entity).toBe(first);
    },
    T,
  );

  it(
    "after the second's source is deleted: the first, in the grace period and once carried out",
    async () => {
      const { first } = await two();
      expect((await h.privacy("the budget again")).error).toBeUndefined();
      await read();
      expect((await byKey()).target.entity).toBe(first);
      expect((await w([put(310)])).ops[0].target.entity).toBe(first);
      expect((await h.due(AFTER_DUE)).failed).toEqual([]);
      expect((await byKey()).target.entity).toBe(first);
    },
    T,
  );
});

it(
  "a restore puts a cancellation back over a key written again: it goes through, and the key locates as above",
  async () => {
    await w([put(300)], "the first budget");
    const { id } = await h.privacy("the first budget");
    const before = await h.backup();
    await w([put(500)], "the budget again");
    const after = await h.backup();
    await h.restore(before);
    await h.withdraw(id);
    await h.restore(after);
    const now = await amounts();
    expect(Object.values(now).sort()).toEqual(["300", "500"]);
    const entities = Object.keys(now);
    expect(await refused(w([put(900)]))).toEqual(shared("ops/0/entity_key", entities));
    await w([revoke({ entity: entities[0] })]);
    await read();
    expect((await w([put(900)])).ops[0].target.entity).toBe(entities[1]);
  },
  T,
);

it(
  "a store of format 7 (0.5.4) that has two entities with one key: once upgraded, one is revoked by ID and the key locates the other",
  async () => {
    const { first, second } = await two();
    const log = await h.backup();
    const root = mkdtempSync(join(tmpdir(), "saveslot-entity-key-shared-"));
    const ref = { kind: "pglite", dir: join(root, "tenant") } as const;
    try {
      const old = await testBackend().open(ref, { create: true });
      await old.write(async (tx) => {
        await insertRows(tx, "log_events", log.events);
        await insertRows(tx, "log_content", log.content);
        await applyEvents(tx, await readEvents(tx, 1, log.upto as never));
        await toFormat7InTx(tx);
      });
      await old.close();
      const upgraded = await testBackend().open(ref);
      try {
        const format = await upgraded.read((tx) =>
          tx.query<{ value: string }>("SELECT value FROM meta WHERE key = 'storage_format'"),
        );
        expect(Number(format.rows[0]?.value)).toBeGreaterThan(7);
        expect(await refused(w([put(900)], "again", upgraded))).toEqual(
          shared("ops/0/entity_key", [first, second]),
        );
        await w([revoke({ entity: second })], "not that one", upgraded);
        await query(upgraded, h.ctx(), { table: "money.budgets" } as Any);
        const r = await w([put(900)], "the food budget is 900", upgraded);
        expect(r.ops[0].target.entity).toBe(first);
      } finally {
        await upgraded.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  T,
);
