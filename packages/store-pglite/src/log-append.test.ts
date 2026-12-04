// Appending an operation to the log on a real store:
// the events and blocks go in as a few multi-row statements, and what is stored is byte for byte
// what the operation was built as, whatever characters a block holds; the log verifies. Fictional
// IDs and data.

import {
  appendOperation,
  createOpsContext,
  createTenant,
  LOG_INSERT_ROWS,
  type NewOperation,
  type PreparedOperation,
  verifyLog,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const CONN = `ci_${"2".repeat(26)}`;
const SLOT = `sl_${"3".repeat(16)}`;
const ROW = (i: number) => `r_${String(i).padStart(26, "6")}`;

let s: ReusableStore;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" } as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    // Before the operations below: the log's times do not go back.
    now: "2026-11-10T04:00:00.000Z",
    confirmation: null,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-log-append-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  await createTenant(s.store, ctx());
}, T);

// Values a block's text must keep exactly: the characters an array literal, a CSV or a quoting
// layer between the driver and the database could take apart.
const AWKWARD: unknown[] = [
  'a "quoted" word',
  "back\\slash and \\\\ two",
  "{braces}, [brackets], (parens)",
  "comma, separated, values",
  "NULL",
  "null",
  "",
  " leading and trailing spaces ",
  "new\nline\ttab\rreturn",
  "记录 ✓ 🙂",
  '{"a": "}", "b": ["\\""]}',
  { nested: { "key with spaces": ["x", null, 1.5, true] } },
  null,
];

/**
 * A write: its head event with `ops` ops (a target and a value block each), then `bases` base
 * events (a target and a value block each), the values cycling through AWKWARD.
 */
const operation = (ops: number, bases: number, now: string): NewOperation => ({
  actor: CONN as never,
  now: now as never,
  events: [
    {
      type: "write.head",
      slot: SLOT,
      blocks: {
        ctx: {
          now,
          today: now.slice(0, 10),
          ruleset_version: 1,
          policy_version: 1,
          literal_checker: "literal@1",
        },
        request: { ops },
        ...Object.fromEntries(
          Array.from({ length: ops }, (_, i) => [
            [`ops/${i}/target`, { table: "t1", row: ROW(i), intent: "create" }],
            [`ops/${i}/set/f2`, AWKWARD[i % AWKWARD.length]],
          ]).flat(),
        ),
      },
    },
    ...Array.from({ length: bases }, (_, i) => ({
      type: "write.base",
      slot: SLOT,
      blocks: {
        target: { table: "t1", row: ROW(i), intent: "create" },
        "fields/f2/0": { value: AWKWARD[(i + 3) % AWKWARD.length], status: "applied" },
      },
    })),
  ] as never,
});

/** Appends `op` in one transaction, counting the INSERT statements per table. */
async function append(op: NewOperation) {
  const inserts: Record<string, number> = {};
  const prepared = await s.store.write(async (tx) => {
    const counting = new Proxy(tx, {
      get(target, prop, recv) {
        const v = Reflect.get(target, prop, recv);
        if (prop !== "query" || typeof v !== "function")
          return typeof v === "function" ? v.bind(target) : v;
        return (sql: string, params?: unknown) => {
          const m = /^\s*INSERT INTO (\w+)/i.exec(sql);
          if (m?.[1] !== undefined) inserts[m[1]] = (inserts[m[1]] ?? 0) + 1;
          return v.call(target, sql, params);
        };
      },
    });
    return appendOperation(counting, op);
  });
  return { prepared: prepared as PreparedOperation, inserts };
}

/** The stored rows of the events and blocks `prepared` appended, as the database holds them. */
async function stored(prepared: PreparedOperation) {
  const seqs = prepared.events.map((e) => e.seq);
  return s.store.read(async (tx) => {
    const ev = await tx.query<Record<string, unknown>>(
      `SELECT seq, header, header_hash, type, actor, at, op, slot, target_table, target_row, target_event
       FROM events WHERE seq = ANY($1) ORDER BY seq`,
      [seqs] as never,
    );
    const co = await tx.query<Record<string, unknown>>(
      `SELECT seq, path, body, checksum, removed_by, key_id, placeholder_of
       FROM content WHERE seq = ANY($1) ORDER BY seq, path COLLATE "C"`,
      [seqs] as never,
    );
    return { events: ev.rows, content: co.rows };
  });
}

const num = (v: unknown) => (v === null ? null : Number(v));

describe("appending an operation to the log", () => {
  it(
    "stores each event and block exactly as built, with awkward characters, and the log verifies",
    async () => {
      const { prepared } = await append(
        operation(AWKWARD.length, AWKWARD.length, "2026-11-10T04:10:00.000Z"),
      );
      const got = await stored(prepared);

      expect(
        got.events.map((r) => ({
          ...r,
          seq: num(r["seq"]),
          op: num(r["op"]),
          target_event: num(r["target_event"]),
        })),
      ).toEqual(
        prepared.events.map((e) => ({
          seq: e.seq,
          header: e.header,
          header_hash: e.hash,
          type: e.type,
          actor: e.actor,
          at: e.at,
          op: e.op,
          slot: e.slot,
          target_table: e.target.table,
          target_row: e.target.row,
          target_event: e.target.event,
        })),
      );
      const want = prepared.events
        .flatMap((e) =>
          e.blocks.map((b) => ({
            seq: e.seq,
            path: b.path,
            body: b.body,
            checksum: b.checksum,
            removed_by: null,
            key_id: null,
            placeholder_of: null,
          })),
        )
        .sort((a, b) => a.seq - b.seq || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      expect(got.content.map((r) => ({ ...r, seq: num(r["seq"]) }))).toEqual(want);
      // Every awkward value is among the stored texts as built.
      for (const v of AWKWARD) expect(want.some((b) => b.body === JSON.stringify(v))).toBe(true);

      const v = await s.store.read((tx) => verifyLog(tx));
      expect(v.chain).toEqual({ intact: true });
      expect(v.checksum_mismatch).toEqual([]);
      expect(v.index_mismatch).toEqual([]);
    },
    T,
  );

  it(
    "takes one INSERT for the events and one for the blocks, whatever their number",
    async () => {
      const { prepared, inserts } = await append(operation(200, 3, "2026-11-10T04:11:00.000Z"));
      expect(prepared.events.length).toBe(4);
      expect(prepared.events.reduce((n, e) => n + e.blocks.length, 0)).toBeGreaterThan(400);
      expect(inserts).toEqual({ events: 1, content: 1 });
    },
    T,
  );

  it(
    "splits events and blocks past LOG_INSERT_ROWS into several INSERTs and stores every one",
    async () => {
      // More events than LOG_INSERT_ROWS, and their blocks more than twice as many.
      const { prepared, inserts } = await append(
        operation(10, LOG_INSERT_ROWS + 1, "2026-11-10T04:12:00.000Z"),
      );
      const events = prepared.events.length;
      const blocks = prepared.events.reduce((n, e) => n + e.blocks.length, 0);
      expect(events).toBe(LOG_INSERT_ROWS + 2);
      expect(blocks).toBe(2 + 2 * 10 + 2 * (LOG_INSERT_ROWS + 1));
      expect(inserts).toEqual({
        events: Math.ceil(events / LOG_INSERT_ROWS),
        content: Math.ceil(blocks / LOG_INSERT_ROWS),
      });
      const got = await stored(prepared);
      expect(got.events.length).toBe(events);
      expect(got.content.length).toBe(blocks);
      const v = await s.store.read((tx) => verifyLog(tx));
      expect(v.checksum_mismatch).toEqual([]);
    },
    T,
  );
});
