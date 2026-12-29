// Cancelling a deletion that took some of the fields of a conflict's candidate (03-deletion
// «Cancelling a deletion and the grace period»; 09-event-format «item.refreshed»; #1534). A field
// group written by one stale write, each field citing its own source: the deletion gives the
// candidate again with the fields left, and the cancellation gives it back whole. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  pending,
  previewDeletion,
  query,
  type ReadTx,
  reconcileLog,
  resolve as resolve$,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const fields = [
  { name: "amount", type: "text", required: true, description: "what it cost" },
  { name: "place", type: "text", description: "where to" },
];
const TABLES = [
  { name: "trips", time: { type: "none" } },
  { name: "plans", time: { type: "state", granularity: "date" } },
].map((t) => ({
  ...t,
  kind: "base",
  description: "a price and what it is for, changed together",
  fields,
  together: [["amount", "place"]],
}));
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const PLACE = "to the coast";
const AMOUNT = "it was 30";
const LAKE = "to the lake";
const FEWER = "it was 20";

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
/** The `ver` of the first write, which the later ones carry. */
let seenFirst = "";
let n = 0;
beforeAll(async () => {
  s = await openReusable("saveslot-cancel-part-");
  scratch = await openReusable("saveslot-cancel-part-scratch-");
  dir = mkdtempSync(join(tmpdir(), "saveslot-cancel-part-anchor-"));
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString(),
    confirmation: null,
  });
const rows = async (q: string, params: unknown[] = []): Promise<Any[]> =>
  (await s.store.read((tx: ReadTx) => tx.query(q, params as never))).rows as Any[];

/** 45 / home; 35 / hill seen it; 30 / coast seen the first only, each field from its own words. */
async function candidate(table: string, dates = "until december") {
  await s.reset();
  anchor = openFileAnchorStore(join(dir, `anchor-${++n}.json`));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: TABLES },
  } as never);
  const isState = table === "plans";
  const w = (op: Record<string, unknown>, ...texts: string[]): Promise<Any> =>
    write(s.store, ctx(), {
      sv: 1,
      evidence: texts.map((text) => ({ kind: "user_message", text })),
      ops: [{ table, ...op }],
    } as never);
  const a = await w(
    {
      intent: "insert",
      ...(isState ? { valid_from: "2026-10-01" } : {}),
      set: { amount: "45", place: "home" },
    },
    "45 for home",
  );
  const { row, entity } = a.ops[0].target;
  seenFirst = a.ops[0].ver;
  const by = {
    intent: "update",
    ...(isState ? { entity } : { row }),
    ver: a.ops[0].ver,
    ...(isState ? { valid_from: "2026-10-01", valid_to: "2026-12-01" } : {}),
  };
  await w({ ...by, set: { amount: "35", place: "hill" } }, "35 for the hill");
  await w(
    {
      ...by,
      set: { amount: "30", place: "coast" },
      evidence_by_field: {
        amount: [0],
        place: [1],
        ...(isState ? { valid: [dates === AMOUNT ? 0 : 2] } : {}),
      },
    },
    "it was 30",
    "to the coast",
    "until december",
  );
}
/** Another candidate of the same item: 20 / lake, each from its own words. */
async function second(table: string) {
  const isState = table === "plans";
  const [first] = await rows("SELECT target_row FROM pending_items WHERE type = 'conflict'");
  await write(s.store, ctx(), {
    sv: 1,
    evidence: [FEWER, LAKE].map((text) => ({ kind: "user_message", text })),
    ops: [
      {
        intent: "update",
        table,
        ...(isState ? { entity: first.target_row } : { row: first.target_row }),
        ver: seenFirst,
        ...(isState ? { valid_from: "2026-10-01", valid_to: "2026-12-01" } : {}),
        set: { amount: "20", place: "lake" },
        evidence_by_field: { amount: [0], place: [1], ...(isState ? { valid: [0] } : {}) },
      },
    ],
  } as never);
}
const remove = async (...texts: string[]): Promise<string> => {
  const sources: string[] = [];
  for (const text of texts)
    sources.push(
      (
        await rows(
          `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%${JSON.stringify(text)}%`],
        )
      )[0].id,
    );
  const { binding } = await previewDeletion(s.store, { sources: sources as never });
  const d: Any = await confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++n}` });
  return d.deletion.id;
};
const cancel = (id: string): Promise<Any> =>
  cancelDeletion(s.store, anchor, ctx(), {
    id,
    request: { content: JSON.stringify({ id, decision: "cancel" }) },
  });
/** What a person sees: the row, and the open items with their candidates. */
async function shown(table: string) {
  const at = table === "plans" ? { valid_at: "2026-10-15" } : {};
  const r: Any = await query(s.store, ctx(), { table, ...at } as never);
  const items: Any[] = [];
  for (const { id } of await rows(
    "SELECT id FROM pending_items WHERE state = 'open' AND type <> 'deletion' ORDER BY id",
  )) {
    const i: Any = await pending(s.store, ctx(), { id });
    items.push({ id, type: i.type, candidates: i.candidates, previous: i.previous });
  }
  return { values: r.rows.map((x: Any) => x.values), items };
}
const sameFromEmpty = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};

describe.each(["trips", "plans"])("a candidate of a field group, table %s", (table) => {
  it.each([
    { name: "the place", words: [PLACE], left: { amount: "30" } },
    { name: "the amount", words: [AMOUNT], left: { place: "coast" } },
  ])(
    "$name deleted, then cancelled: the candidate is whole again",
    async ({ words, left }) => {
      await candidate(table);
      const before = await shown(table);
      expect(before.items).toHaveLength(1);
      const id = await remove(...words);
      const during = await shown(table);
      expect(during.items.map((i) => i.id)).toEqual(before.items.map((i) => i.id));
      expect(JSON.stringify(during.items[0].candidates)).toContain(Object.values(left)[0]);
      expect(during.items[0].candidates).not.toEqual(before.items[0].candidates);
      await cancel(id);
      expect(await shown(table)).toEqual(before);
      await sameFromEmpty();
      // Again, from what the cancellation gave.
      await cancel(await remove(...words));
      expect(await shown(table)).toEqual(before);
      await sameFromEmpty();
    },
    T,
  );

  it.each([
    { first: PLACE, second: AMOUNT },
    { first: AMOUNT, second: PLACE },
  ])(
    "both deleted one after the other ($first, $second): the later cancelled first, both come back",
    async ({ first, second }) => {
      await candidate(table);
      const before = await shown(table);
      const a = await remove(first);
      const between = await shown(table);
      const b = await remove(second);
      expect((await shown(table)).items).toEqual([]);
      await cancel(b);
      expect(await shown(table)).toEqual(between);
      await sameFromEmpty();
      await cancel(a);
      expect(await shown(table)).toEqual(before);
      await sameFromEmpty();
    },
    T,
  );

  it.each([
    { first: PLACE, second: AMOUNT },
    { first: AMOUNT, second: PLACE },
  ])(
    "both deleted one after the other ($first, $second): the earlier cancelled first, the item as with the later alone",
    async ({ first, second }) => {
      await candidate(table);
      const before = await shown(table);
      const alone = await remove(second);
      const want = await shown(table);
      await cancel(alone);
      const a = await remove(first);
      const b = await remove(second);
      await cancel(a);
      expect(await shown(table)).toEqual(want);
      await sameFromEmpty();
      await cancel(b);
      expect(await shown(table)).toEqual(before);
      await sameFromEmpty();
    },
    T,
  );
});

it(
  "the dates cited with the amount: the place deleted, then the amount, cancelled in either order",
  async () => {
    const got: Any[] = [];
    for (const lastFirst of [true, false]) {
      await candidate("plans", AMOUNT);
      const before = await shown("plans");
      const a = await remove(PLACE);
      const b = await remove(AMOUNT);
      const said: string[] = [];
      for (const id of lastFirst ? [b, a] : [a, b]) {
        said.push(
          await cancel(id).then(
            () => "cancelled",
            (e) => `${e.detail?.kind ?? e.message}`,
          ),
        );
        await sameFromEmpty();
      }
      const same = JSON.stringify(await shown("plans")) === JSON.stringify(before);
      got.push({ lastFirst, said, same });
    }
    expect(got).toEqual([
      { lastFirst: true, said: ["cancelled", "cancelled"], same: true },
      { lastFirst: false, said: ["cancelled", "cancelled"], same: true },
    ]);
  },
  T,
);

// The candidate all gone (dropped from the item), and then the item superseded with its other
// candidate: what the cancellation of the last deletion puts back is the item with both.
it.each([
  { name: "its fields in two deletions", split: true },
  { name: "all of it in one", split: false },
])(
  "one of two candidates deleted ($name), then the other: cancelled in the order deleted or the latest first, both come back",
  async ({ split }) => {
    for (const table of ["trips", "plans"]) {
      const isState = table === "plans";
      const last = [LAKE, FEWER, ...(isState ? ["until december"] : [])];
      const deletions = split ? [[PLACE], [AMOUNT], last] : [[PLACE, AMOUNT], last];
      for (const latestFirst of [true, false]) {
        await candidate(table);
        await second(table);
        const before = await shown(table);
        expect(before.items[0].candidates.map((c: Any) => c.index)).toEqual([0, 1]);
        const left: string[] = [];
        for (const words of deletions) left.push(await remove(...words));
        expect((await shown(table)).items).toEqual([]);
        const tried: string[] = [];
        // In turn; one refused is tried again once the others are cancelled.
        for (let n = 0; left.length > 0 && n < 6; n++) {
          const id = (latestFirst ? left.pop() : left.shift()) as string;
          const kind = await cancel(id).then(
            () => "cancelled",
            (e) => `${e.detail?.kind ?? e.message}`,
          );
          tried.push(kind);
          if (kind !== "cancelled") latestFirst ? left.unshift(id) : left.push(id);
          await sameFromEmpty();
        }
        expect({ table, latestFirst, tried, left, shown: await shown(table) }).toEqual({
          table,
          latestFirst,
          tried: expect.not.arrayContaining([expect.stringMatching(/ /)]),
          left: [],
          shown: before,
        });
      }
    }
  },
  T,
);

it(
  "the table dropped in the grace period: the deletion can still be cancelled, its item not opened again (03-deletion «Rows of a table dropped since»)",
  async () => {
    await candidate("trips");
    const id = await remove(PLACE);
    const open = () => rows("SELECT type FROM pending_items WHERE state = 'open'");
    // What is left of the candidate stands against the row's value.
    expect(await open()).toEqual([{ type: "conflict" }]);
    await schemaDraft(s.store, ctx(), {
      document: {
        slot: "home",
        base_version: 1,
        timezone: "UTC",
        tables: TABLES.filter((t) => t.name !== "trips"),
        drop_tables: ["trips"],
      },
    } as never);
    const [item] = await rows("SELECT id FROM pending_items WHERE type = 'schema_change'");
    const i: Any = await pending(s.store, ctx(), { id: item.id });
    const dropped: Any = await resolve$(s.store, ctx(), {
      id: item.id,
      item_ver: i.item_ver,
      decision: "confirm",
    } as never);
    expect(dropped.schema.switched).toBe(true);
    expect(await open()).toEqual([]);
    await sameFromEmpty();
    await cancel(id);
    expect(await open()).toEqual([]);
    await sameFromEmpty();
  },
  T,
);
