// Read records on PGlite (02-architecture §7 «Durability of read_log», §8 `read_log`, `read_log_rows`,
// `last_read`): what writing a read leaves in the three tables, the latest version read per actor
// and task, and the internal operation `flushReads` (written in its own transaction; put back into
// the buffer when that fails).

import {
  createOpsContext,
  flushReads,
  lastRead,
  newReadId,
  type ReadEntry,
  readBufferOf,
  type TenantStore,
  writeReads,
} from "@fluxvita/saveslot-kernel";
import fc from "fast-check";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const A = `ci_${"A".repeat(26)}` as ReadEntry["actor"];
const E1 = `e_${"1".repeat(26)}`;
const R1 = `r_${"2".repeat(26)}`;
const SLOT = `sl_${"3".repeat(16)}` as ReadEntry["slot"] & string;
const T1 = "t1" as ReadEntry["rows"][number]["table"];
type TableId = typeof T1;

const ctx = (trigger: string | null, actor: string = "system") =>
  createOpsContext({
    tenant: `tn_${"4".repeat(26)}`,
    actor,
    trigger,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 0,
    idempotency_key_window: 0,
    now: "2026-11-15T08:00:00.000Z",
    confirmation: null,
  });

function entry(o: Partial<ReadEntry> = {}): ReadEntry {
  return {
    read: newReadId(),
    actor: A,
    task: null,
    at: "2026-11-15T08:00:00.000Z" as ReadEntry["at"],
    pos: 12 as ReadEntry["pos"],
    operation: "query",
    slot: SLOT,
    sv: 1,
    table: T1,
    shape: '{"table":"t1","where":[{"field":"f1","op":"=","value":"?"}]}',
    valid: { at: "2026-11-15" },
    rows: [
      { table: T1, target: E1, ver: { op: 9 as never, restoreCount: 0 } },
      { table: T1, target: R1, ver: { op: 11 as never, restoreCount: 0 } },
    ],
    coarse: [],
    lastRead: [
      { kind: "ver", target: E1, op: 9, restoreCount: 0 },
      { kind: "sv", target: SLOT, op: 1, restoreCount: 0 },
    ],
    ...o,
  };
}

let rs: ReusableStore;
let store: TenantStore;
// Opening PGlite takes seconds, more under a full parallel run.
beforeAll(async () => {
  rs = await openReusable("saveslot-audit-");
  store = rs.store;
}, 120_000);
afterAll(() => rs?.close(), 120_000);
beforeEach(async () => {
  await rs.reset();
  readBufferOf(store).take();
}, 120_000);

const rowsOf = (sql: string) =>
  store.read(async (tx) =>
    (await tx.query(sql)).rows.map((r) =>
      JSON.parse(JSON.stringify(r, (_, v) => (typeof v === "bigint" ? Number(v) : v))),
    ),
  );

describe("writeReads", () => {
  it("writes one row per read, its rows in order, table-level records, and last_read", async () => {
    const e = entry({ coarse: ["t2" as TableId] });
    await store.write((tx) => writeReads(tx, [e]));
    expect(await rowsOf("SELECT * FROM read_log")).toEqual([
      {
        read_id: e.read,
        n: 1,
        actor: A,
        task: null,
        at: "2026-11-15T08:00:00.000Z",
        pos: 12,
        operation: "query",
        selfcheck: false,
        historical: false,
        slot_id: SLOT,
        sv: 1,
        table_id: "t1",
        shape: e.shape,
        valid: '{"at":"2026-11-15"}',
        source_id: null,
        rule_version: null,
        evaluated_at: null,
        // Only a linked table's read has rows fetched.
        fetched_rows: null,
        // Only a read made for an Artifact has a read origin.
        origin: null,
      },
    ]);
    expect(await rowsOf("SELECT * FROM read_log_rows ORDER BY k")).toEqual([
      { read_id: e.read, k: 0, table_id: "t1", target: E1, ver_op: 9, ver_restore_count: 0 },
      { read_id: e.read, k: 1, table_id: "t1", target: R1, ver_op: 11, ver_restore_count: 0 },
      {
        read_id: e.read,
        k: 2,
        table_id: "t2",
        target: null,
        ver_op: null,
        ver_restore_count: null,
      },
    ]);
    expect(await rowsOf("SELECT * FROM last_read ORDER BY kind")).toEqual([
      { actor: A, task: "", target: SLOT, kind: "sv", op: 1, restore_count: 0, read_id: e.read },
      { actor: A, task: "", target: E1, kind: "ver", op: 9, restore_count: 0, read_id: e.read },
    ]);
  });

  it("writes more rows than one statement takes", async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => ({
      table: T1,
      target: `r_${String(i).padStart(26, "0")}`,
      ver: { op: 1 as never, restoreCount: 0 },
    }));
    await store.write((tx) => writeReads(tx, [entry({ rows })]));
    const [c] = await rowsOf("SELECT count(*)::int AS n, max(k) AS k FROM read_log_rows");
    expect(c).toEqual({ n: 2500, k: 2499 });
  });

  it("keeps the latest read per actor, task and target, the later of a batch winning", async () => {
    const first = entry();
    const later = entry({ lastRead: [{ kind: "ver", target: E1, op: 15, restoreCount: 0 }] });
    const tasked = entry({
      task: "t1",
      lastRead: [{ kind: "ver", target: E1, op: 20, restoreCount: 0 }],
    });
    await store.write((tx) => writeReads(tx, [first, later, tasked]));
    const q = { actor: A, task: null, kind: "ver" as const, target: E1 };
    const empty = readBufferOf({});
    expect(await store.read((tx) => lastRead(tx, empty, q))).toEqual({
      op: 15,
      restoreCount: 0,
      read: later.read,
    });
    expect(await store.read((tx) => lastRead(tx, empty, { ...q, task: "t1" }))).toEqual({
      op: 20,
      restoreCount: 0,
      read: tasked.read,
    });
    expect(await store.read((tx) => lastRead(tx, empty, { ...q, task: "t2" }))).toBeUndefined();
  });
});

describe("the versions last read, written together", () => {
  /** The statements `writeReads` sends for `entries` that write `last_read`. */
  const sent = async (entries: readonly ReadEntry[]) => {
    const out: (readonly unknown[])[] = [];
    await store.write((tx) =>
      writeReads(
        {
          exec: (sql) => tx.exec(sql),
          query: (sql, params) => {
            if (sql.includes("INTO last_read")) out.push(params ?? []);
            return tx.query(sql, params);
          },
        },
        entries,
      ),
    );
    return out;
  };
  const version = (n: number) => ({
    kind: "ver" as const,
    target: `e_${String(n).padStart(26, "0")}`,
    op: 20,
    restoreCount: 0,
  });

  it("50 rows and their slot take one statement, in the order of their keys", async () => {
    const rows = Array.from({ length: 50 }, (_, i) => version(50 - i));
    const statements = await sent([
      entry({
        rows: [],
        lastRead: [...rows, { kind: "sv", target: SLOT, op: 1, restoreCount: 0 }],
      }),
    ]);
    expect(statements).toHaveLength(1);
    const targets = (statements[0] ?? []).filter((_, i) => i % 7 === 2);
    expect(targets).toEqual([SLOT, ...rows.map((r) => r.target).sort()]);
    expect(await rowsOf("SELECT target FROM last_read")).toHaveLength(51);
  });

  it("more than one statement takes are written in several, none lost", async () => {
    const rows = Array.from({ length: 2001 }, (_, i) => version(i));
    expect(await sent([entry({ rows: [], lastRead: rows })])).toHaveLength(3);
    expect(await rowsOf("SELECT target FROM last_read")).toHaveLength(2001);
  });

  it("leaves what writing each in turn leaves: a target twice, a position going back, an equal one, one there already", async () => {
    const inTurn = (entries: readonly ReadEntry[]) =>
      store.write(async (tx) => {
        for (const e of entries)
          for (const x of e.lastRead)
            await tx.query(
              `INSERT INTO last_read (actor, task, target, kind, op, restore_count, read_id)
               VALUES ($1, $2, $3, $4, $5, $6, $7)
               ON CONFLICT (actor, task, target, kind)
               DO UPDATE SET op = EXCLUDED.op, restore_count = EXCLUDED.restore_count,
                 read_id = EXCLUDED.read_id
               WHERE (last_read.restore_count, last_read.op) <= (EXCLUDED.restore_count, EXCLUDED.op)`,
              [e.actor, e.task ?? "", x.target, x.kind, x.op, x.restoreCount, e.read],
            );
      });
    const all = "SELECT * FROM last_read ORDER BY actor, task, kind, target";
    // The tables written here only: a whole reset for each of 60 samples takes minutes on PostgreSQL.
    const emptied = () =>
      store.write(async (tx) => {
        for (const t of ["last_read", "read_log"]) await tx.query(`DELETE FROM ${t}`);
      });
    const reads = fc.array(
      fc.record({
        task: fc.constantFrom(null, "", "t"),
        lastRead: fc.array(
          fc.record({
            kind: fc.constantFrom("ver" as const, "item" as const),
            target: fc.constantFrom("e_a", "e_B", "e_c"),
            op: fc.integer({ min: 1, max: 4 }),
            restoreCount: fc.integer({ min: 0, max: 1 }),
          }),
          { minLength: 1, maxLength: 6 },
        ),
      }),
      { minLength: 1, maxLength: 4 },
    );
    let twice = 0;
    await fc.assert(
      fc.asyncProperty(reads, reads, async (given1, given2) => {
        const before = given1.map((r) => entry({ rows: [], ...r }));
        const now = given2.map((r) => entry({ rows: [], ...r }));
        const keys = now.flatMap((e) =>
          e.lastRead.map((x) => `${e.task ?? ""} ${x.kind} ${x.target}`),
        );
        if (new Set(keys).size < keys.length) twice++;
        await emptied();
        await inTurn(before);
        await inTurn(now);
        const expected = await rowsOf(all);
        await emptied();
        await store.write((tx) => writeReads(tx, before));
        await store.write((tx) => writeReads(tx, now));
        expect(await rowsOf(all)).toEqual(expected);
      }),
      { seed: 20261226, numRuns: 60 },
    );
    expect(twice).toBeGreaterThan(20);
  }, 120_000);
});

describe("lastRead", () => {
  it("takes a buffered read before a written one", async () => {
    await store.write((tx) => writeReads(tx, [entry()]));
    const buffered = entry({ lastRead: [{ kind: "ver", target: E1, op: 30, restoreCount: 0 }] });
    readBufferOf(store).record(buffered);
    expect(
      await store.read((tx) =>
        lastRead(tx, readBufferOf(store), { actor: A, task: null, kind: "ver", target: E1 }),
      ),
    ).toEqual({ op: 30, restoreCount: 0, read: buffered.read });
  });
});

describe("flushReads", () => {
  it("writes the buffered reads and empties the buffer", async () => {
    const [e1, e2] = [entry(), entry()];
    readBufferOf(store).record(e1);
    readBufferOf(store).record(e2);
    expect(await flushReads(store, ctx("flushReads"))).toEqual({ flushed: 2 });
    expect(readBufferOf(store).size).toBe(0);
    expect((await rowsOf("SELECT read_id FROM read_log ORDER BY n")).map((r) => r.read_id)).toEqual(
      [e1.read, e2.read],
    );
    expect(await flushReads(store, ctx("closeTenant"))).toEqual({ flushed: 0 });
  });

  it("puts the reads back when the transaction fails", async () => {
    // A statement of the flush fails: nothing commits.
    const failing = {
      // A store of its own as far as buffers go (not the real store's identity): its write goes
      // through the real store, whose own buffer is empty.
      write: (fn: (tx: never) => Promise<unknown>) =>
        store.write((tx) =>
          fn({
            query: (sql: string, params?: unknown[]) =>
              sql.includes("INSERT INTO read_log_rows")
                ? Promise.reject(new Error("statement failed"))
                : tx.query(sql, params as never),
          } as never),
        ),
    } as unknown as TenantStore;
    const e = entry();
    readBufferOf(failing).record(e);
    const later = entry();
    await expect(flushReads(failing, ctx("flushReads"))).rejects.toThrow("statement failed");
    readBufferOf(failing).record(later);
    expect(
      readBufferOf(failing)
        .take()
        .map((x) => x.read),
    ).toEqual([e.read, later.read]);
    expect(await rowsOf("SELECT count(*)::int AS n FROM read_log")).toEqual([{ n: 0 }]);
  });

  it("puts the reads back when the commit fails after writing", async () => {
    const e = entry();
    const failing = {
      // A store of its own as far as buffers go (not the real store's identity): its write goes
      // through the real store, whose own buffer is empty.
      write: (fn: (tx: never) => Promise<unknown>) =>
        store.write(async (tx) => {
          await fn(tx as never);
          throw new Error("commit failed");
        }),
    } as unknown as TenantStore;
    readBufferOf(failing).record(e);
    await expect(flushReads(failing, ctx("flushReads"))).rejects.toThrow("commit failed");
    expect(readBufferOf(failing).take()).toEqual([e]);
    expect(await rowsOf("SELECT count(*)::int AS n FROM read_log")).toEqual([{ n: 0 }]);
  });

  it("a COMMIT that went through, answered with an error: the reads put back are written once, and the next flush goes through", async () => {
    // The flush commits, then its caller is told it failed (a commit record written, the answer
    // lost): the reads are put back, though written.
    const committedThenFailed = {
      // A store of its own as far as buffers go (not the real store's identity): its write goes
      // through the real store, whose own buffer is empty.
      write: async (fn: (tx: never) => Promise<unknown>) => {
        await store.write(fn as never);
        throw new Error("an answer that did not come back");
      },
    } as unknown as TenantStore;
    const [e1, e2] = [entry(), entry()];
    readBufferOf(committedThenFailed).record(e1);
    readBufferOf(committedThenFailed).record(e2);
    await expect(flushReads(committedThenFailed, ctx("flushReads"))).rejects.toThrow(
      "did not come back",
    );
    const back = readBufferOf(committedThenFailed).take();
    expect(back.map((x) => x.read)).toEqual([e1.read, e2.read]);
    // The next flush, as a write's own flush before it: with them and a read recorded since.
    const later = entry();
    for (const x of [...back, later]) readBufferOf(store).record(x);
    expect(await flushReads(store, ctx("flushReads"))).toEqual({ flushed: 3 });
    expect(readBufferOf(store).size).toBe(0);
    expect(
      await rowsOf(
        "SELECT read_id, count(*)::int AS copies FROM read_log GROUP BY read_id ORDER BY min(n)",
      ),
    ).toEqual([e1, e2, later].map((x) => ({ read_id: x.read, copies: 1 })));
    expect(await rowsOf("SELECT count(*)::int AS n FROM read_log_rows")).toEqual([{ n: 6 }]);
    // And a write after it goes through.
    await store.write(async () => {});
  });

  it("a buffered read whose ID another read has stored: not written, and logged; one stored as it is: not logged", async () => {
    const [mine, again] = [entry(), entry()];
    // Another read with the first one's ID (another actor), and the second one stored as it is.
    const other = `ci_${"B".repeat(26)}` as ReadEntry["actor"];
    await store.write((tx) =>
      writeReads(tx, [{ ...entry(), read: mine.read, actor: other }, again]),
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      readBufferOf(store).record(mine);
      readBufferOf(store).record(again);
      expect(await flushReads(store, ctx("flushReads"))).toEqual({ flushed: 2 });
      expect(logged.mock.calls.map((c) => String(c[0]))).toEqual([
        expect.stringContaining(mine.read),
      ]);
    } finally {
      logged.mockRestore();
    }
    expect(await rowsOf("SELECT actor FROM read_log ORDER BY n")).toEqual([
      { actor: other },
      { actor: A },
    ]);
  });

  it("runs only as the flushReads or closeTenant task", async () => {
    await expect(flushReads(store, ctx(null, A))).rejects.toThrow(/flushReads/);
    await expect(flushReads(store, ctx("openTenant"))).rejects.toThrow(/flushReads/);
  });
});
