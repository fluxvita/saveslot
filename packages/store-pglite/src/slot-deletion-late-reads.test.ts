// A read's record written after its slot was deleted whole (02-architecture §7 «Durability of
// read_log»; 03-data-model/03-deletion «Deleting a whole slot», "Due execution"): the record is a
// transaction of its own after the read's, so a deletion can come between the two. What is written
// then is what the tombstone leaves of a record written before it. Fictional names and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  catalog,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  loadRsql,
  pending,
  previewSlotDeletion,
  query,
  type ReadEntry,
  readBufferOf,
  removeSlot,
  runDueDeletions,
  schemaDraft,
  sources,
  sql,
  type TenantStore,
  type Tx,
  write,
  writeReads,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TEST_BACKEND } from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"3".repeat(26)}`;
const table = (name: string, field: string) => ({
  name,
  kind: "base",
  description: `one row of ${name}`,
  time: { type: "none" },
  fields: [{ name: field, type: "text", required: true, description: "what it says" }],
});

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "tidy",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-12-01T09:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

beforeAll(async () => {
  await loadRsql();
  s = await openReusable("saveslot-slot-deletion-late-reads-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-late-reads-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  for (const [slot, t, field] of [
    ["diary", "notes", "what"],
    ["ledger", "spend", "amount"],
  ] as const) {
    await schemaDraft(s.store, ctx(), {
      document: { slot, base_version: null, timezone: "UTC", tables: [table(t, field)] },
    });
    await write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: `${field} as said` }],
      ops: [{ intent: "insert", table: `${slot}.${t}`, set: { [field]: "as said" } }],
    } as never);
  }
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const rows = <R>(text: string, params: unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query<R>(text, params as never)).rows);
const slotId = async (name: string) =>
  (await rows<{ id: string }>("SELECT id FROM slots WHERE name = $1", [name]))[0]?.id as string;
const tableOf = async (slot: string) =>
  (await rows<{ table_id: string }>("SELECT table_id FROM catalog WHERE slot_id = $1", [slot]))[0]
    ?.table_id as string;

/** The slot deleted whole, with no grace period: its tombstone is committed when this answers. */
async function deleteNow(slot: string, store: TenantStore = s.store): Promise<void> {
  const { binding } = await previewSlotDeletion(s.store, ctx(), { slot_id: slot });
  await confirmSlotDeletion(store, anchor, ctx(), {
    binding,
    handle: "dc_slot",
    immediate: true,
  } as never);
}

/** What the reads record, not written: taken out of the buffer of a store without `recordReads`. */
async function made(read: (store: TenantStore) => Promise<unknown>): Promise<ReadEntry[]> {
  const plain: TenantStore = {
    write: (fn) => s.store.write(fn),
    read: (fn) => s.store.read(fn),
    purgeResidue: (t) => s.store.purgeResidue(t),
    snapshot: () => s.store.snapshot(),
    formatVersion: s.store.formatVersion,
    close: () => s.store.close(),
  };
  await read(plain);
  return readBufferOf(plain).take();
}
/** Written as the backend writes a read's record: with no tenant lock where it has `recordReads`. */
const record = (entries: readonly ReadEntry[]) => {
  const fn = (tx: Tx) => writeReads(tx, entries);
  const store: TenantStore = s.store;
  return store.recordReads !== undefined ? store.recordReads(fn) : store.write(fn);
};

/** Everything the read records hold, by the read. */
const stored = async () => ({
  log: await rows(
    "SELECT read_id, operation, slot_id, table_id, shape, task FROM read_log ORDER BY read_id",
  ),
  rows: await rows("SELECT read_id, k, table_id, target FROM read_log_rows ORDER BY read_id, k"),
  last: await rows("SELECT target, kind, op, read_id FROM last_read ORDER BY kind, target"),
});

const READS: Record<string, (store: TenantStore) => Promise<unknown>> = {
  "a query of the slot": (x) => query(x, ctx(), { table: "diary.notes" }),
  "a query of the other slot": (x) => query(x, ctx(), { table: "ledger.spend" }),
  "a statement over both": (x) =>
    sql(x, ctx(), {
      sql: "SELECT what FROM diary.notes UNION ALL SELECT amount FROM ledger.spend",
    }),
  "the catalog of both": (x) => catalog(x, ctx(), {}),
  "the slot's own catalog": (x) => catalog(x, ctx(), { level: "schema", slot: "diary" }),
  "the sources of both": (x) => sources(x, ctx(), { mode: "list" }),
  "a search of both's sources": (x) => sources(x, ctx(), { mode: "search", q: "said" }),
  "the items of both": (x) => pending(x, ctx(), {}),
};

describe("a read's record written after its slot was deleted whole", () => {
  it.each(Object.keys(READS))(
    "%s: holds what the tombstone leaves of one written before it",
    async (name) => {
      const diary = await slotId("diary");
      const theirs = await tableOf(diary);
      const entries = await made(READS[name] as (typeof READS)[string]);
      expect(entries).toHaveLength(1);
      // The same read twice, but for its ID: one written in time, one late.
      const [e] = entries as [ReadEntry];
      const early = { ...e, read: `rd_${"0".repeat(16)}`, task: "early" } as ReadEntry;
      const late = { ...e, read: `rd_${"1".repeat(16)}`, task: "late" } as ReadEntry;
      await record([early]);
      await deleteNow(diary);
      await record([late]);
      const by = async (read: string) =>
        JSON.parse(
          JSON.stringify({
            log: await rows(
              "SELECT operation, slot_id, table_id, shape FROM read_log WHERE read_id = $1",
              [read],
            ),
            rows: await rows(
              "SELECT table_id, target, ver_op FROM read_log_rows WHERE read_id = $1 ORDER BY table_id, target",
              [read],
            ),
            last: await rows(
              "SELECT target, kind, op FROM last_read WHERE read_id = $1 ORDER BY kind, target",
              [read],
            ),
          }),
        );
      expect(await by(late.read)).toEqual(await by(early.read));
      const { log, ...others } = await stored();
      // A statement's shape keeps its tables' IDs and slots', as the tombstone leaves it (07 §7).
      const kept = name === "a statement over both" ? others : { log, ...others };
      for (const id of [diary, theirs]) expect(JSON.stringify(kept)).not.toContain(id);
      expect((await by(late.read)).log).toHaveLength(
        ["a query of the slot", "the slot's own catalog"].includes(name) ? 0 : 1,
      );
    },
    T,
  );

  it(
    "one of an empty slot removed since is written as it was",
    async () => {
      await schemaDraft(s.store, ctx(), {
        document: {
          slot: "spare",
          base_version: null,
          timezone: "UTC",
          tables: [table("bits", "x")],
        },
      });
      const spare = await slotId("spare");
      const entries = await made((x) => query(x, ctx(), { table: "spare.bits" }));
      await removeSlot(s.store, ctx(), { slot_id: spare } as never);
      await record(entries);
      expect((await stored()).log).toMatchObject([{ slot_id: spare, operation: "query" }]);
    },
    T,
  );
});

describe.skipIf(TEST_BACKEND !== "postgres")("the two at the same time, on two connections", () => {
  const soon = () => new Promise((r) => setTimeout(r, 400));

  it(
    "a record written and not committed: the deletion waits for it, and clears it",
    async () => {
      const diary = await slotId("diary");
      const entries = await made(READS["a statement over both"] as (typeof READS)[string]);
      entries.push(...(await made(READS["a query of the slot"] as (typeof READS)[string])));
      const other = await secondConnection(s.dir);
      try {
        let commit = () => {};
        const held = new Promise<void>((r) => {
          commit = r;
        });
        let written = () => {};
        const wrote = new Promise<void>((r) => {
          written = r;
        });
        const recording = other.write(async (tx) => {
          await writeReads(tx, entries);
          written();
          await held;
        });
        await wrote;
        let done = false;
        const deleting = deleteNow(diary).then(() => {
          done = true;
        });
        await soon();
        expect(done).toBe(false);
        commit();
        await recording;
        await deleting;
        const now = await stored();
        expect(now.log).toMatchObject([{ operation: "sql" }]);
        expect(JSON.stringify([now.rows, now.last])).not.toContain(diary);
        expect(now.last).toHaveLength(1);
      } finally {
        await other.close();
      }
    },
    T,
  );

  // A process that stops while writing a record: its transaction stays open.
  const stopped = async (entries: readonly ReadEntry[]) => {
    const other = await secondConnection(s.dir);
    let commit = () => {};
    const held = new Promise<void>((r) => {
      commit = r;
    });
    let written = () => {};
    const wrote = new Promise<void>((r) => {
      written = r;
    });
    const recording = other.write(async (tx) => {
      await writeReads(tx, entries);
      written();
      await held;
    });
    await wrote;
    return {
      release: async () => {
        commit();
        await recording;
      },
      close: () => other.close(),
    };
  };
  const spend = () =>
    write(s.store, ctx(), {
      sv: 1,
      ops: [{ intent: "insert", table: "ledger.spend", set: { amount: "3" } }],
    });

  it(
    "a record not committed for longer than the bound: the deletion is deferred, the tenant's writes go on, and the next run carries it out",
    async () => {
      const diary = await slotId("diary");
      const other = await stopped(
        await made(READS["a query of the slot"] as (typeof READS)[string]),
      );
      try {
        const { binding } = await previewSlotDeletion(s.store, ctx(), { slot_id: diary });
        const from = performance.now();
        const deleting = confirmSlotDeletion(s.store, anchor, ctx(), {
          binding,
          handle: "dc_slot",
          immediate: true,
        } as never);
        const receipt = await deleting;
        expect(receipt.execution).toBe("deferred");
        expect(performance.now() - from).toBeGreaterThan(4_000);
        expect(performance.now() - from).toBeLessThan(15_000);
        // Nothing changed, the record still not committed, and a write is not held up.
        expect(await rows("SELECT id FROM slots WHERE id = $1", [diary])).toHaveLength(1);
        const wrote = performance.now();
        await spend();
        expect(performance.now() - wrote).toBeLessThan(3_000);
        await other.release();
        const run = await runDueDeletions(s.store, anchor, {
          tenant: TENANT as never,
          now: ctx().now,
        });
        expect(run.executed.map((x) => x.id)).toEqual([receipt.deletion.id]);
        expect(await rows("SELECT id FROM slots WHERE id = $1", [diary])).toEqual([]);
        expect((await stored()).log).toEqual([]);
      } finally {
        await other.release();
        await other.close();
      }
    },
    T,
  );

  it(
    "an empty slot's removal gives up at the bound too, changing nothing, and goes through afterwards",
    async () => {
      await schemaDraft(s.store, ctx(), {
        document: {
          slot: "spare",
          base_version: null,
          timezone: "UTC",
          tables: [table("bits", "x")],
        },
      });
      const spare = await slotId("spare");
      const other = await stopped(await made((x) => query(x, ctx(), { table: "spare.bits" })));
      try {
        await expect(removeSlot(s.store, ctx(), { slot_id: spare } as never)).rejects.toMatchObject(
          { sqlState: "55P03" },
        );
        await spend();
        await other.release();
        await removeSlot(s.store, ctx(), { slot_id: spare } as never);
        expect(await rows("SELECT id FROM slots WHERE id = $1", [spare])).toEqual([]);
      } finally {
        await other.release();
        await other.close();
      }
    },
    T,
  );

  it.each([false, true])(
    "a tombstone written and not committed: the record waits for it, and holds nothing of the slot; rolled back (%s), the record is whole",
    async (fails) => {
      const diary = await slotId("diary");
      const entries = await made(READS["a query of the slot"] as (typeof READS)[string]);
      const other = await secondConnection(s.dir);
      try {
        let end = () => {};
        const held = new Promise<void>((r) => {
          end = r;
        });
        let reached = () => {};
        const purged = new Promise<void>((r) => {
          reached = r;
        });
        const holding = new Proxy(s.store, {
          get(target, key) {
            const v = Reflect.get(target, key) as unknown;
            if (key === "write")
              return (fn: (tx: Tx) => Promise<unknown>) =>
                target.write(async (tx) => {
                  const r = await fn(tx);
                  const there = await tx.query("SELECT 1 FROM slots WHERE id = $1", [diary]);
                  if (there.rows.length === 0) {
                    reached();
                    await held;
                    if (fails) throw new Error("the commit failed");
                  }
                  return r;
                });
            return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
          },
        });
        const deleting = deleteNow(diary, holding).catch(() => {});
        await purged;
        let done = false;
        const recording = other
          .write((tx) => writeReads(tx, entries))
          .then(() => {
            done = true;
          });
        await soon();
        expect(done).toBe(false);
        end();
        await deleting;
        await recording;
        expect(await rows("SELECT id FROM slots WHERE id = $1", [diary])).toHaveLength(
          fails ? 1 : 0,
        );
        expect((await stored()).log).toHaveLength(fails ? 1 : 0);
      } finally {
        await other.close();
      }
    },
    T,
  );
});
