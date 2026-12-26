// `reads.list` a page at a time (04-contract §17 `reads.list`, §15): every page, its reads, their
// order, `total` and `next_position`, as the whole read (../../kernel/src/read/reads-list-whole.
// fixture.ts) gives it, over read records of every kind (a read of a thousand rows and more, table-
// level records, a business time asked, reads of each connection and task, several at one moment),
// under each filter and limit; and each call reading from `read_log` at most a page and one more,
// and from `read_log_rows` at most the rows a page shows and its table-level records. Fictional data.

import {
  catalog,
  createOpsContext,
  createTenant,
  issueConnection,
  type ReadEntry,
  revokeConnection,
  schemaDraft,
  writeReads,
} from "@fluxvita/saveslot-kernel";
import { scratchAnchorStore } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readsListInTx } from "../../kernel/src/read/reads-list.ts";
import { readsListWholeInTx } from "../../kernel/src/read/reads-list-whole.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"5".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const NOW = "2026-12-14T09:00:00.000Z";
const ARTIFACT_A = "ar_0123456789ABCDEF";
const ARTIFACT_B = "ar_FEDCBA9876543210";
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: NOW,
    confirmation: null,
  });

const table = (name: string, time: unknown) => ({
  name,
  kind: "base",
  description: `the ${name}`,
  time,
  fields: [
    { name: "date", type: "date", required: true, description: "the day" },
    { name: "note", type: "text", description: "a note" },
  ],
});

let s: ReusableStore;
/** The slots' and tables' IDs by name (`health`, `health.weights`, …). */
const ids = new Map<string, string>();
const connections: { id: string; name: string }[] = [];

/** How many rows each table gave back to one call, counted on the transaction it reads with. */
async function counted(params: unknown) {
  return s.store.read(async (tx) => {
    const read = { log: 0, rows: 0 };
    const counting = Object.assign(Object.create(tx) as typeof tx, {
      query: async (sql: string, p?: unknown[]) => {
        const r = await tx.query(sql, p as never);
        // By the statement's first table: a subquery's further on (EXISTS …) is not what it reads.
        const from = /\bFROM\s+([a-z_]+)/.exec(sql)?.[1];
        if (from === "read_log_rows") read.rows += r.rows.length;
        else if (from === "read_log") read.log += r.rows.length;
        return r;
      },
    });
    const result = await readsListInTx(counting, { actor: USER, now: NOW, params });
    return { result, read };
  });
}

const whole = (params: unknown) =>
  s.store.read((tx) => readsListWholeInTx(tx, { actor: USER, now: NOW, params }));

beforeAll(async () => {
  s = await openReusable("saveslot-reads-list-");
  await s.reset();
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "health",
      base_version: null,
      timezone: "UTC",
      tables: [
        table("weights", { type: "event", field: "date" }),
        table("steps", { type: "none" }),
      ],
    },
  });
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "ledger",
      base_version: null,
      timezone: "UTC",
      // `receipts`: only ever in table-level records below, never a read's own table or a row's.
      tables: [
        table("expenses", { type: "event", field: "date" }),
        table("receipts", { type: "none" }),
      ],
    },
  });
  const listed = (await catalog(s.store, ctx(), { level: "schema", slot: "health" })) as Any;
  const other = (await catalog(s.store, ctx(), { level: "schema", slot: "ledger" })) as Any;
  for (const d of [listed.document, other.document])
    for (const t of d.tables) ids.set(`${d.slot}.${t.name}`, t.id);
  // The slots' IDs, as the slot list gives them.
  for (const x of ((await catalog(s.store, ctx(), {})) as Any).slots) ids.set(x.slot, x.slot_id);
  for (const name of ["desk", "phone"]) {
    const c = await issueConnection(s.store, ctx(), { name, via: "token" });
    connections.push({ id: c.id, name });
  }
  // 240 read records: each actor, task and slot in turn, two at some moments, rows across tables,
  // table-level records, a business time asked; one read of 1,200 rows.
  const actorsOf = [USER, ...connections.map((c) => c.id)];
  const tables = ["health.weights", "health.steps", "ledger.expenses"];
  const entries: ReadEntry[] = [];
  // Of the reads that have no slot of their own, by turns: a statement over both slots, whose
  // tables may have given no row; a catalog of both, or of one; a list, which names none.
  const shapeOf = (i: number): Partial<ReadEntry> => {
    if (i % 6 !== 0) return {};
    const [health, ledger] = [ids.get("health"), ids.get("ledger")];
    const from = (slot: string | undefined, t: string, as: string) =>
      `SELECT "${as}"."f1" FROM "${slot}"."${ids.get(t)}" AS "${as}"`;
    return [
      {
        operation: "sql" as const,
        shape: `(${from(health, "health.steps", "t1")}) UNION ALL (${from(ledger, "ledger.receipts", "t2")})`,
      },
      {
        operation: "catalog" as const,
        shape: JSON.stringify({ level: "list", slots: [health, ledger], tables: [] }),
      },
      {
        operation: "catalog" as const,
        shape: JSON.stringify({ slots: [ledger], tables: [ids.get("ledger.receipts")] }),
      },
      { operation: "pending" as const, shape: '{"list":true,"slot":null}' },
    ][(i / 6) % 4] as Partial<ReadEntry>;
  };
  for (let i = 0; i < 240; i++) {
    const t = tables[i % 3] as string;
    const tid = ids.get(t) as never;
    const slot = ids.get(t.slice(0, t.indexOf("."))) as never;
    const many = i === 101 ? 1200 : i % 4 === 0 ? 0 : (i % 5) + 1;
    const rows = Array.from({ length: many }, (_, k) => ({
      table: (k % 7 === 6 ? ids.get(tables[(i + 1) % 3] as string) : tid) as never,
      target: `r_${String(i).padStart(4, "0")}${String(k).padStart(12, "0")}`,
      ...(k % 3 === 0 ? {} : { ver: { op: (k + 1) as never, restoreCount: 0 } }),
    }));
    entries.push({
      read: `rd_${String(i).padStart(26, "0")}` as never,
      actor: actorsOf[i % 3] as never,
      task: i % 5 === 0 ? null : `t${i % 3}`,
      at: `2026-12-1${1 + Math.floor(i / 80)}T${String(Math.floor(i / 4) % 24).padStart(2, "0")}:00:00.000Z` as never,
      pos: (10 + i) as never,
      operation: "query",
      ...(i % 6 === 0 ? {} : { slot, table: tid, sv: 1 }),
      ...shapeOf(i),
      ...(i % 9 === 0 ? { valid: { at: "2026-12-01" } as never } : {}),
      // A linked table's read, with the rows its provider gave; a source read in full.
      ...(i % 11 === 7 ? { fetchedRows: 40 + (i % 5) } : {}),
      ...(i % 13 === 4 ? { source: `s_${String(i).padStart(26, "0")}` as never } : {}),
      // Reads made for an Artifact: two Artifacts, some of them a trial run at saving.
      ...(i % 7 === 2
        ? { origin: { artifact: ARTIFACT_A, rev: (i % 3) + 1 } as never }
        : i % 7 === 5
          ? { origin: { artifact: ARTIFACT_B, rev: 0, trial: true } as never }
          : {}),
      rows,
      // Table-level records: a table read past the threshold, with or without rows of another.
      coarse:
        i % 8 === 3
          ? [tid]
          : i % 8 === 5
            ? [ids.get("ledger.expenses") as never]
            : i % 8 === 7
              ? [ids.get("ledger.receipts") as never]
              : [],
      lastRead: [],
    });
  }
  await s.store.write((tx) => writeReads(tx, entries));
}, T);

afterAll(async () => {
  await s?.close();
}, T);

describe("reads.list a page at a time", () => {
  const filters: [string, () => Record<string, unknown>][] = [
    ["no filter", () => ({})],
    ["a connection by name", () => ({ connection: "desk" })],
    ["a connection by ID", () => ({ connection: connections[1]?.id })],
    ["a task", () => ({ of_task: "t1" })],
    ["since and until", () => ({ since: "2026-12-11T05:00:00Z", until: "2026-12-12T07:00:00Z" })],
    ["a slot", () => ({ slot: "health" })],
    ["another slot", () => ({ slot: "ledger" })],
    ["a slot and a table", () => ({ slot: "health", table: "ledger.receipts" })],
    ["a table by its bare name", () => ({ table: "weights" })],
    ["a table by its qualified name", () => ({ table: "ledger.expenses" })],
    ["a connection and a table", () => ({ connection: "phone", table: "weights" })],
    ["a table only in table-level records", () => ({ table: "receipts" })],
    ["the Artifact a read was made for", () => ({ origin_artifact: ARTIFACT_A })],
    ["an Artifact's trial runs", () => ({ origin_artifact: ARTIFACT_B })],
    ["an Artifact and a connection", () => ({ origin_artifact: ARTIFACT_A, connection: "desk" })],
  ];

  it.each(filters)(
    "%s: every page as the whole read gives it, at limits 1, 7, 20 and 200",
    async (_, f) => {
      for (const limit of [1, 7, undefined, 200]) {
        const base = { ...f(), ...(limit !== undefined ? { limit } : {}) };
        let position: string | undefined;
        let pages = 0;
        do {
          const params = { ...base, ...(position !== undefined ? { position } : {}) };
          const { result, read } = await counted(params);
          expect(result).toEqual(await whole(params));
          // Each filter keeps some and leaves some: a filter keeping none would compare equal too.
          if (pages === 0) {
            expect(result.total).toBeGreaterThan(0);
            if (Object.keys(f()).length > 0) expect(result.total).toBeLessThan(240);
          }
          const n = limit ?? 20;
          // A page and one more of read_log (a page's records, then whether more follow; a count;
          // the latest number; a read record's position); of read_log_rows, the rows a page shows
          // (at most 50 a read) and its table-level records, and the counts.
          expect(read.log).toBeLessThanOrEqual(n + 4);
          const shown = (result.reads as Any[]).reduce(
            (k: number, r: Any) => k + (r.rows?.length ?? 0) + (r.coarse?.length ?? 0) + 1,
            0,
          );
          expect(read.rows).toBeLessThanOrEqual(shown);
          position = result.next_position;
          pages++;
        } while (position !== undefined && pages < 400);
        expect(position).toBeUndefined();
      }
    },
    T,
  );

  it("the records compared include linked reads, source reads and a table only in table-level records", async () => {
    const all = (await whole({ limit: 200 })).reads as Any[];
    expect(all.some((r) => r.fetched_rows !== undefined)).toBe(true);
    expect(all.some((r) => r.source !== undefined)).toBe(true);
    // But the statements, whose shape names it.
    const receipts = ((await whole({ limit: 200, table: "receipts" })).reads as Any[]).filter(
      (r) => r.operation !== "sql",
    );
    expect(receipts.length).toBeGreaterThan(0);
    for (const r of receipts) {
      expect(r.table).not.toBe("ledger.receipts");
      expect((r.rows ?? []).some((x: Any) => x.target.table === "ledger.receipts")).toBe(false);
      expect((r.coarse as Any[]).some((x) => x.table === "ledger.receipts")).toBe(true);
    }
  });

  it("a read of 1,200 rows: 50 shown, rows_total 1,200; the rest not read", async () => {
    const all = await whole({ limit: 200, connection: "phone" });
    const big = (all.reads as Any[]).find((r) => r.rows_total === 1200);
    expect(big?.rows).toHaveLength(50);
    const { result, read } = await counted({ limit: 200, connection: "phone" });
    expect(result).toEqual(all);
    expect(read.rows).toBeLessThan(1200);
  });
});

describe("reads.list per_connection", () => {
  /** Every read the filters keep, newest first, as the whole read gives them page by page. */
  async function everyRead(f: Record<string, unknown>): Promise<Any[]> {
    const all: Any[] = [];
    let position: string | undefined;
    do {
      const r = await whole({ ...f, limit: 200, ...(position !== undefined ? { position } : {}) });
      all.push(...(r.reads as Any[]));
      position = r.next_position;
    } while (position !== undefined);
    return all;
  }
  /** Of those, each reader's latest n, in the same order. */
  const latestOfEach = (all: Any[], n: number) => {
    const seen = new Map<string, number>();
    return all.filter((r) => {
      const k = seen.get(r.actor.id) ?? 0;
      seen.set(r.actor.id, k + 1);
      return k < n;
    });
  };

  const filters: [string, Record<string, unknown>][] = [
    ["no filter", {}],
    ["a connection", { connection: "desk" }],
    ["a table", { table: "weights" }],
    ["a slot", { slot: "health" }],
    ["a task and since", { of_task: "t1", since: "2026-12-12T00:00:00Z" }],
  ];

  it.each(filters)(
    "%s: each reader's latest n, newest first, in one call, at n 1, 3, 20 and 50",
    async (_, f) => {
      const all = await everyRead(f);
      for (const n of [1, 3, 20, 50]) {
        const { result, read } = await counted({ ...f, per_connection: n });
        const expected = latestOfEach(all, n);
        expect(result.reads).toEqual(expected);
        expect(result.total).toBe(expected.length);
        expect(result.next_position).toBeUndefined();
        expect(result.covered_since).toBe((await whole(f)).covered_since);
        // Read records of each reader: at most n of each, and a few more (a count, the latest).
        const readers = new Set(all.map((r) => r.actor.id)).size;
        expect(read.log).toBeLessThanOrEqual(n * readers + 4);
      }
    },
    T,
  );

  it("the user session's own reads are one reader, beside each connection", async () => {
    const { result } = await counted({ per_connection: 2 });
    const by = new Map<string, number>();
    for (const r of result.reads as Any[]) by.set(r.actor.id, (by.get(r.actor.id) ?? 0) + 1);
    expect([...by.keys()].sort()).toEqual([USER, ...connections.map((c) => c.id)].sort());
    expect([...by.values()]).toEqual([2, 2, 2]);
  });

  it.each([0, 51, 2.5, "3", -1])("per_connection %j: invalid_argument (malformed)", async (n) => {
    await expect(counted({ per_connection: n })).rejects.toMatchObject({
      code: "invalid_argument",
      detail: { reason: "malformed", param: "per_connection" },
    });
  });

  it("with limit or a position: invalid_argument (mutually_exclusive), naming the other", async () => {
    await expect(counted({ per_connection: 5, limit: 5 })).rejects.toMatchObject({
      code: "invalid_argument",
      detail: { reason: "mutually_exclusive", param: "limit" },
    });
    const first = await whole({ limit: 1 });
    await expect(
      counted({ per_connection: 5, position: first.next_position }),
    ).rejects.toMatchObject({
      code: "invalid_argument",
      detail: { reason: "mutually_exclusive", param: "position" },
    });
  });

  // Last: it revokes a connection and records a read of an actor no principal is.
  it(
    "the readers are the tenant's registered principals: a revoked connection still one, an actor that is none not grouped",
    async () => {
      const phone = connections.find((c) => c.name === "phone")?.id as string;
      await revokeConnection(s.store, scratchAnchorStore(), ctx(), { id: phone as never });
      const stranger = `ci_${"9".repeat(26)}`;
      await s.store.write((tx) =>
        writeReads(tx, [
          {
            read: `rd_${"9".repeat(26)}` as never,
            actor: stranger as never,
            task: null,
            at: "2026-12-13T23:59:00.000Z" as never,
            pos: 999 as never,
            operation: "query",
            rows: [],
            coarse: [],
            lastRead: [],
          },
        ]),
      );
      // Listed a page at a time, as any read is …
      expect((await everyRead({})).some((r) => r.actor.id === stranger)).toBe(true);
      // … but with per_connection, only the principals' reads, each at most n.
      const { result } = await counted({ per_connection: 3 });
      const by = new Map<string, number>();
      for (const r of result.reads as Any[]) by.set(r.actor.id, (by.get(r.actor.id) ?? 0) + 1);
      expect([...by.keys()].sort()).toEqual([USER, ...connections.map((c) => c.id)].sort());
      expect([...by.values()]).toEqual([3, 3, 3]);
    },
    T,
  );
});
