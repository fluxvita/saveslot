// A write sent again after the source of another write its receipt refers to was deleted
// (04-contract §14 «A replay after a deletion»): each part of the receipt is as the first one gave it,
// or is left out and `omitted` has `deleted_content`; the result codes stay. Pending and carried out
// alike; once the deletion is cancelled, the receipt is whole again. The histories are fixed here;
// random ones are in replay-after-deletion.prop.test.ts. Fictional names.

import { query, schemaDraft, write } from "@fluxvita/saveslot-kernel";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AFTER_DUE, type Any, DeletionHistory } from "./testing/deletion-history.fixture.ts";
import { expectSameOrLeftOut } from "./testing/replayed-receipt.fixture.ts";

const T = 120_000;
const h = new DeletionHistory();

const BUDGETS = {
  name: "budgets",
  kind: "base",
  description: "one row per budget",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "category", type: "text", required: true, description: "what it is for" },
    { name: "amount", type: "integer", description: "a month" },
    { name: "note", type: "text", description: "a remark" },
  ],
  entity_key: ["category"],
};
const MEALS = {
  name: "meals",
  kind: "base",
  description: "one row per meal",
  time: { type: "none" },
  fields: [
    { name: "amount", type: "integer", required: true, description: "what it cost" },
    { name: "place", type: "text", description: "where" },
  ],
};

beforeAll(() => h.open(), T);
afterAll(() => h.close(), T);
beforeEach(async () => {
  await h.begin();
  await schemaDraft(h.store, h.ctx(), {
    document: { slot: "money", base_version: null, timezone: "UTC", tables: [BUDGETS, MEALS] },
  } as Any);
}, T);
afterEach(async () => {
  try {
    await h.consistent();
  } finally {
    h.end();
  }
}, T);

const send = (text: string, op: object, more: object = {}): Promise<Any> =>
  write(h.store, h.ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text }],
    ops: [{ intent: "update", table: "budgets", ...op }],
    ...more,
  } as Any);
const FOOD = { entity_key: { category: "food" } };
const read = () => query(h.store, h.ctx(), { table: "money.budgets" } as Any) as Promise<Any>;
/** The write under test: under a key of its own, so that it can be sent again after the due time. */
const under = (op: object) => () => send("the write itself", op, { idempotency_key: "again" });
const base = async () => {
  const r = await send("the food budget", {
    ...FOOD,
    set: { category: "food", amount: 5000 },
    valid_from: "2026-11-01",
  });
  await read();
  return r;
};

/** The write's receipt; then sent again with the source said as `gone` pending, and carried out. */
async function replays(again: () => Promise<Any>, gone: string) {
  const first = await again();
  const whole = await again();
  expect(whole.replayed).toBe(true);
  expect(whole.omitted).toBeUndefined();
  expectSameOrLeftOut(first, whole);
  const { id, error } = await h.privacy(gone);
  expect(error).toBeUndefined();
  const pending = await again();
  expectSameOrLeftOut(first, pending);
  await h.withdraw(id);
  const back = await again();
  // An item the deletion superseded can stay so: its state is the one now (04-contract §14).
  expect(back.ops).toEqual(whole.ops);
  expect(back.omitted).toBeUndefined();
  expect((await h.privacy(gone)).error).toBeUndefined();
  expect((await again()).ops).toEqual(pending.ops);
  await h.due(AFTER_DUE);
  const carried = await again();
  expectSameOrLeftOut(first, carried);
  for (const r of [pending, carried]) {
    expect(r.replayed).toBe(true);
    expect(r.original_deleted).toBeUndefined();
    expect(r.omitted).toEqual(["deleted_content"]);
  }
  return { first, pending: pending.ops[0], carried: carried.ops[0] };
}

describe("an interval that stopped at a write deleted since", () => {
  const stretch = () =>
    send("a stretch apart", {
      ...FOOD,
      set: { amount: 777 },
      valid_from: "2026-11-20",
      valid_to: "2026-11-26",
    });

  it(
    "a default end: the part and its value, without the interval",
    async () => {
      await base();
      await stretch();
      await read();
      const r = await replays(
        under({ ...FOOD, set: { amount: 6000 }, valid_from: "2026-11-10" }),
        "a stretch apart",
      );
      expect(r.first.ops[0].resolved.amount.next_change).toEqual({
        at: "2026-11-20",
        value: "777",
      });
      for (const op of [r.pending, r.carried]) {
        expect(op.fields.amount).toEqual([{ result: "applied", after: "6000" }]);
        expect(op.resolved).toBeUndefined();
        expect(op.ver).toBe(r.first.ops[0].ver);
      }
    },
    T,
  );

  it(
    "a revoke given only a start",
    async () => {
      await base();
      await stretch();
      await read();
      const r = await replays(
        under({ ...FOOD, intent: "revoke", valid_from: "2026-11-10" }),
        "a stretch apart",
      );
      for (const op of [r.pending, r.carried])
        expect(op.fields).toEqual({ "*": [{ result: "applied" }] });
    },
    T,
  );

  it(
    "a correction over the stretch it corrects",
    async () => {
      await base();
      await send("a stretch apart", {
        ...FOOD,
        set: { amount: 777 },
        valid_from: "2026-11-20",
        valid_to: "2026-12-26",
      });
      await read();
      const r = await replays(
        under({ ...FOOD, intent: "correct", set: { amount: 778 } }),
        "a stretch apart",
      );
      for (const op of [r.pending, r.carried])
        expect(op.fields.amount).toEqual([{ result: "applied", after: "778" }]);
    },
    T,
  );
});

it(
  "the value next to it, deleted since: neither it nor its date",
  async () => {
    await base();
    await send("the note after", {
      ...FOOD,
      set: { note: "between us" },
      valid_from: "2026-11-12",
      valid_to: "2026-11-16",
    });
    await read();
    const r = await replays(
      under({ ...FOOD, set: { note: "k" }, valid_from: "2026-11-01", valid_to: "2026-11-12" }),
      "the note after",
    );
    expect(r.first.ops[0].resolved.note.next_change.value).toBe("between us");
    for (const op of [r.pending, r.carried]) {
      expect(JSON.stringify(op)).not.toContain("between us");
      expect(op.resolved.note.next_change).toBeUndefined();
      expect(op.fields).toEqual(r.first.ops[0].fields);
    }
  },
  T,
);

describe("a candidate", () => {
  it.each([
    ["the write it met", "the amount since", true],
    ["the write it was based on", "the food budget", false],
  ] as const)(
    "%s deleted: its result, value and interval; the item among `pending`",
    async (_, gone, keyed) => {
      const first = await base();
      await send("the amount since", {
        ...FOOD,
        set: { amount: 777 },
        valid_from: "2026-11-01",
      });
      const r = await replays(
        under({
          ...FOOD,
          ver: first.ops[0].ver,
          set: { amount: 9 },
          valid_from: "2026-11-01",
        }),
        gone,
      );
      expect(r.first.ops[0].fields.amount[0]).toMatchObject({
        result: "candidate",
        effective: "777",
      });
      for (const op of [r.pending, r.carried]) {
        expect(op.fields.amount).toEqual([
          { result: "candidate", after: "9", valid: { valid_from: "2026-11-01", valid_to: null } },
        ]);
        expect(op.target.entity_key).toEqual(keyed ? { category: "food" } : undefined);
      }
      expect(r.pending.ver).toBe(r.first.ops[0].ver);
      // The version it met is told by the version table only, which is erased then.
      expect(r.carried.ver).toBeUndefined();
    },
    T,
  );
});

describe("an undo that wrote back a value deleted since", () => {
  it(
    "awaiting: the part stays, without the value",
    async () => {
      await base();
      const w = await send("a change", { ...FOOD, set: { amount: 777 }, valid_from: "2026-11-20" });
      await read();
      const r = await replays(
        under({
          intent: "correct",
          entity: w.ops[0].target.entity,
          revert: { undo: w.seq },
        }),
        "the food budget",
      );
      for (const op of [r.pending, r.carried]) {
        expect(op.fields.amount).toHaveLength(1);
        expect(op.fields.amount[0]).toMatchObject({ result: "awaiting" });
        expect(op.fields.amount[0].after).toBeUndefined();
      }
    },
    T,
  );

  it(
    "applied: the part stays, without the value",
    async () => {
      const row = (
        await send("a meal", {
          intent: "insert",
          table: "meals",
          set: { amount: 1, place: "x" },
        })
      ).ops[0].target.row;
      const meals = () => query(h.store, h.ctx(), { table: "money.meals" } as Any);
      await meals();
      await send("the place said", { table: "meals", row, set: { place: "the station" } });
      await meals();
      const w = await send("the place moved", { table: "meals", row, set: { place: "home" } });
      await meals();
      const r = await replays(
        under({ intent: "correct", table: "meals", row, revert: { undo: w.seq } }),
        "the place said",
      );
      expect(r.first.ops[0].fields.place).toEqual({ result: "applied", after: "the station" });
      for (const op of [r.pending, r.carried]) {
        expect(op.fields.place).toEqual({ result: "applied" });
      }
      expect(r.pending.ver).toBe(r.first.ops[0].ver);
      // Whether it gave the row a value is in the content taken.
      expect(r.carried.ver).toBeUndefined();
    },
    T,
  );
});

it(
  "the entity's first write deleted: no key, and no stretch said to have been filled",
  async () => {
    await base();
    const r = await replays(
      under({ ...FOOD, set: { note: "n" }, valid_from: "2026-11-05" }),
      "the food budget",
    );
    expect(r.first.ops[0].resolved.note.filled).toBeUndefined();
    for (const op of [r.pending, r.carried]) {
      expect(op.target).toEqual({ table: "money.budgets", entity: r.first.ops[0].target.entity });
      expect(op.resolved.note.filled).toBeUndefined();
    }
  },
  T,
);

it(
  "a gap filled, the revoke that left it deleted: the gap is left out",
  async () => {
    await base();
    await send("not in those days", {
      ...FOOD,
      intent: "revoke",
      valid_from: "2026-11-10",
      valid_to: "2026-11-15",
    });
    await read();
    const r = await replays(
      under({
        ...FOOD,
        set: { category: "food", amount: 6 },
        valid_from: "2026-11-08",
        valid_to: "2026-11-20",
      }),
      "not in those days",
    );
    for (const op of [r.pending, r.carried]) {
      expect(op.fields.amount).toHaveLength(1);
      expect(JSON.stringify(op)).not.toContain("filled");
    }
  },
  T,
);

it(
  "a deletion confirmed before the write and carried out after: the version it moved is left out",
  async () => {
    const first = await base();
    await write(h.store, h.ctx(), {
      sv: 1,
      evidence: ["the amount", "it once more"].map((text) => ({ kind: "user_message", text })),
      ops: [
        {
          intent: "update",
          table: "budgets",
          ...FOOD,
          set: { amount: 1 },
          valid_from: "2026-11-01",
        },
      ],
    } as Any);
    await read();
    await send("not any more", { ...FOOD, intent: "revoke", valid_from: "2026-11-01" });
    // One of two pieces of evidence: nothing of the entity changes, nor does its version.
    expect((await h.privacy("it once more")).error).toBeUndefined();
    const again = under({
      ...FOOD,
      ver: first.ops[0].ver,
      set: { amount: 1 },
      valid_from: "2026-11-01",
    });
    const r = await again();
    const { ver, fields } = r.ops[0];
    expect(fields.amount[0]).toMatchObject({ result: "candidate", current_ver: ver });
    expect(expectSameOrLeftOut(r, await again())).toEqual([]);
    await h.due(AFTER_DUE);
    expect(expectSameOrLeftOut(r, await again()).sort()).toEqual([
      "/ops/0/fields/amount/0/current_ver",
      "/ops/0/ver",
    ]);
  },
  T,
);

it(
  "an undo that took effect on a row with nothing left: its version is not taken for the undo's",
  async () => {
    const { row } = (await send("a meal", { intent: "insert", table: "meals", set: { amount: 1 } }))
      .ops[0].target;
    const meals = () => query(h.store, h.ctx(), { table: "money.meals" } as Any);
    await meals();
    const gone = await send("not eaten", { intent: "revoke", table: "meals", row });
    expect((await h.privacy("a meal")).error).toBeUndefined();
    await meals();
    const again = under({ intent: "correct", table: "meals", row, revert: { undo: gone.seq } });
    const first = await again();
    expect(first.ops[0].fields["*"].result).toBe("applied");
    expect(first.ops[0].ver).not.toBe(`v${first.seq}.0`);
    expect(expectSameOrLeftOut(first, await again())).toEqual([]);
    await h.due(AFTER_DUE);
    expect(expectSameOrLeftOut(first, await again())).toEqual(["/ops/0/ver"]);
  },
  T,
);

it(
  "the version of the first receipt, written with again: merged while the deletion is pending; carried out, refused until the entity is read",
  async () => {
    await base();
    await send("a stretch apart", {
      ...FOOD,
      set: { amount: 777 },
      valid_from: "2026-11-20",
      valid_to: "2026-11-26",
    });
    await read();
    const again = under({ ...FOOD, set: { amount: 6000 }, valid_from: "2026-11-10" });
    const { ver } = (await again()).ops[0];
    const { id, error } = await h.privacy("a stretch apart");
    expect(error).toBeUndefined();
    const op = { ...FOOD, set: { note: "one" }, valid_from: "2026-11-10" };
    // The deletion gave the entity a new version, and changed no note: merged.
    const pending = await send("with that version", { ...op, ver });
    expect(pending.ops[0].fields.note[0]).toMatchObject({ result: "applied", merged: true });
    await h.due(AFTER_DUE);
    // The replay gives the version all the same: it is the one of then, and judged as one.
    expect((await again()).ops[0].ver).toBe(ver);
    // What the deletion changed can no longer be told: never merged over unseen (07-scope-v1 §3.4).
    await expect(
      send("with it once more", { ...op, set: { note: "two" }, ver }),
    ).rejects.toMatchObject({
      code: "internal",
      detail: { kind: "executed_deletion_on_row", deletions: [id] },
    });
    await read();
    const r = await send("having read it", { ...op, set: { note: "three" } });
    expect(r.ops[0].fields.note[0]).toMatchObject({ result: "applied" });
  },
  T,
);
