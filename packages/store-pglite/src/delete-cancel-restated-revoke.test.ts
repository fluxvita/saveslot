// A deletion cancelled while another pending deletion takes a revoke away that a third one
// restated (09-event-format §5.9 «deletion.cancelled»: what an item was last given is the last block
// still readable, a restatement another pending deletion lists not being one). The revoke does not
// come back with the cancellation: in every order of the deletions, where the cancellation is made,
// where the log is replayed, imported, and restored from a backup. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendImportEvent,
  applyEvents,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  exportLog,
  importIntoStaging,
  previewDeletion,
  query,
  readEvents,
  readTail,
  reconcileLog,
  restoreTenant,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 300_000;
const TENANT = `tn_${"4".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const PLANS = {
  name: "plans",
  kind: "base",
  description: "a plan over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "x", type: "text", required: true, description: "one line" },
    { name: "y", type: "text", description: "another line" },
  ],
};

let s: ReusableStore;
let other: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let second = 0;
let n = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++second * 1000).toISOString(),
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-cancel-revoke-");
  other = await openReusable("saveslot-cancel-revoke-other-");
  scratch = await openReusable("saveslot-cancel-revoke-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await other?.close();
  await scratch?.close();
}, T);
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-cancel-revoke-anchor-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

type Op = Record<string, unknown>;
const first = (valid_from: string): Op => ({
  intent: "insert",
  valid_from,
  set: { x: "a", y: "a" },
});
const x = (valid_from: string, value: string): Op => ({
  intent: "update",
  valid_from,
  set: { x: value },
});
const revoke = (valid_from: string): Op => ({ intent: "revoke", valid_from });
/** No end given: each stops where another begins, and its end moves when that one is deleted. */
const WRITES = [
  first("2025-04-22"),
  x("2025-09-04", "b"),
  x("2025-01-04", "c"),
  revoke("2025-01-13"),
];
/** The other sample found, its writes in another order in time. */
const OTHER = [
  first("2025-01-04"),
  x("2025-01-22", "b"),
  x("2025-03-04", "c"),
  revoke("2025-02-22"),
];

let ids: Map<number, string>;
let entity: string;
/** A tenant anew with `ops` on one entity, each citing its own words. */
async function written(ops: readonly Op[]) {
  await s.reset();
  ids = new Map();
  anchor = openFileAnchorStore(join(dir, `${++n}.json`));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [PLANS] },
  });
  let ver: unknown;
  for (const [i, op] of ops.entries()) {
    const r = (await write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: `WORDS-${i}-SAID` }],
      idempotency_key: `k-${++n}`,
      ops: [{ table: "plans", ...(i === 0 ? {} : { entity, ver }), ...op }],
    } as never)) as Any;
    if (i === 0) entity = r.ops[0].target.entity;
    ver = r.ops[0].ver ?? ver;
  }
}
async function remove(i: number) {
  const source = await s.store.read(
    async (tx) =>
      (
        await tx.query<{ source_id: string }>(
          `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%WORDS-${i}-SAID%`],
        )
      ).rows[0]?.source_id as string,
  );
  const { binding } = await previewDeletion(s.store, { sources: [source] });
  const handle = `dc_${++n}`;
  const d = (await confirmDeletion(s.store, anchor, ctx(), { binding, handle })) as Any;
  ids.set(i, d.deletion.id);
}
async function cancel(i: number) {
  const id = ids.get(i) as string;
  await cancelDeletion(s.store, anchor, ctx() as never, {
    id,
    request: { content: JSON.stringify({ id, decision: "cancel" }) },
  });
  ids.delete(i);
}
const rowsOf = async (store: TenantStore = s.store) =>
  (
    (await query(store, ctx(), {
      table: "plans",
      valid_during: ["2024-01-01", null],
    } as never)) as Any
  ).rows
    .map((r: Any) => [r.valid_from, r.valid_to ?? null, r.values.x, r.values.y])
    .sort();
/** `store`'s tables are what its log gives, replayed from empty. */
async function replays(store: TenantStore = s.store) {
  await scratch.reset();
  expect((await reconcileLog({ live: store, scratch: scratch.store })).mismatches).toEqual([]);
}

const perms = (xs: readonly number[]): number[][] =>
  xs.length === 0
    ? [[]]
    : xs.flatMap((a) => perms(xs.filter((b) => b !== a)).map((r) => [a, ...r]));
const SETS = [
  [0, 1],
  [0, 2],
  [0, 3],
  [1, 2],
  [1, 3],
  [2, 3],
  [0, 1, 2],
  [0, 1, 3],
  [0, 2, 3],
  [1, 2, 3],
];

describe("every order of two or three deletions, one of them cancelled first", () => {
  it.each(SETS.map((x) => [x]))(
    "the deletions of %j",
    async (set) => {
      const done: string[] = [];
      for (const order of perms(set))
        for (const back of set) {
          await written(WRITES);
          const was = await rowsOf();
          for (const i of order) await remove(i);
          await cancel(back);
          // The rest of them the other way round, each cancellation the one before it left.
          for (const i of [...order].reverse()) if (ids.has(i)) await cancel(i);
          expect({ order, back, rows: await rowsOf() }).toEqual({ order, back, rows: was });
          await replays();
          done.push(`${order} ${back}`);
        }
      expect(done).toHaveLength(set.length === 2 ? 4 : 18);
    },
    T,
  );
});

// The orders that failed; what the row holds once `back` is cancelled is worked out by hand.
const ALONE = {
  0: [
    ["2025-01-04", "2025-04-22", "c", null],
    ["2025-04-22", null, "a", "a"],
  ],
  1: [
    ["2025-01-04", "2025-09-04", "c", null],
    ["2025-09-04", null, "b", null],
  ],
};
/** W0 and W1 kept, W2 and the revoke deleted. */
const FROM_APRIL = [
  ["2025-04-22", "2025-09-04", "a", "a"],
  ["2025-09-04", null, "b", "a"],
];
const FAILED: [number[], number, unknown][] = [
  [[0, 1, 3], 0, ALONE[0]],
  [[0, 1, 3], 1, ALONE[1]],
  [[1, 0, 3], 1, ALONE[1]],
  [[0, 3, 1], 1, ALONE[1]],
  [[0, 2, 3], 0, FROM_APRIL],
  [
    [0, 2, 3],
    2,
    [
      ["2025-01-04", "2025-09-04", "c", null],
      ["2025-09-04", null, "b", null],
    ],
  ],
  [
    [0, 3, 2],
    2,
    [
      ["2025-01-04", "2025-09-04", "c", null],
      ["2025-09-04", null, "b", null],
    ],
  ],
  [
    [2, 0, 3],
    2,
    [
      ["2025-01-04", "2025-09-04", "c", null],
      ["2025-09-04", null, "b", null],
    ],
  ],
];

const taken = (store: TenantStore) =>
  store.read(async (tx) => ({
    end: (await readTail(tx))?.seq as number,
    events: (await tx.query("SELECT * FROM log_events ORDER BY seq")).rows,
    content: (await tx.query("SELECT * FROM log_content ORDER BY seq, path")).rows,
  }));
/** The tenant put back from a backup, the deletion registry gone on. */
async function restored(from: Awaited<ReturnType<typeof taken>>) {
  await other.reset();
  await other.store.write(async (tx) => {
    await insertRows(tx, "log_events", from.events);
    await insertRows(tx, "log_content", from.content);
    await applyEvents(tx, await readEvents(tx, 1, from.end));
  });
  await restoreTenant({ store: other.store, anchor, tenant: TENANT as never, now: ctx().now });
  return other.store;
}

describe.each(FAILED)("%j deleted, %i cancelled", (order, back, rows) => {
  it(
    "the row, replayed, imported, restored, and once the others are carried out",
    async () => {
      await written(WRITES);
      for (const i of order) await remove(i);
      const before = await taken(s.store);
      await cancel(back);
      expect(await rowsOf()).toEqual(rows);
      await replays();
      // An import of the export, the pending deletions' content in it or not.
      for (const include_pending_deletion of [false, true]) {
        const lines: string[] = [];
        await exportLog(s.store, ctx(), { include_pending_deletion } as never, async (l) => {
          lines.push(l.replace(/\n$/, ""));
        });
        await other.reset();
        const staged = await importIntoStaging({ staging: other.store, body: bodyOf(lines) });
        await appendImportEvent(other.store, {
          user: `u_${"2".repeat(26)}`,
          tenant: `tn_${"8".repeat(26)}`,
          manifest: staged.manifest,
          placeholders: staged.placeholders,
          now: ctx().now,
        } as never);
        expect(await rowsOf(other.store)).toEqual(rows);
        await replays(other.store);
      }
      // A backup taken after the cancellation, and one taken before it: the registry has it.
      for (const from of [await taken(s.store), before]) {
        const store = await restored(from);
        expect(await rowsOf(store)).toEqual(rows);
        await replays(store);
      }
      for (const i of order)
        if (ids.has(i)) {
          await executeDeletion(s.store, anchor, {
            tenant: TENANT as never,
            id: ids.get(i) as string,
            now: ctx().now,
          });
          expect(await rowsOf()).toEqual(rows);
          await replays();
        }
    },
    T,
  );
});

it(
  "the other sample: the revoke in the middle, each cancelled first",
  async () => {
    for (const order of perms([0, 1, 3]))
      for (const back of order) {
        await written(OTHER);
        const was = await rowsOf();
        for (const i of order) await remove(i);
        await cancel(back);
        await replays();
        for (const i of order) if (ids.has(i)) await cancel(i);
        expect({ order, back, rows: await rowsOf() }).toEqual({ order, back, rows: was });
      }
  },
  T,
);
