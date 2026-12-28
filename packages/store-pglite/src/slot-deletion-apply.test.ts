// A whole slot's deletion in the log, as apply takes it (09-event-format «Deleting a whole slot»; 02-architecture
// «Events after physical erasure»): the confirmation freezes the slot, the cancellation unfreezes it, the tombstone
// clears the slot's data blocks and takes everything of it out of the materialized state, leaving
// the tenant-level four: the deletions' rows, the slot ID as used and the numbering floor. No
// operation writes these events yet, so the tests append them by hand. Fictional IDs and data.

import {
  appendOperation,
  applyEvents,
  catalog,
  changeConnectionSlots,
  clearSlotBlocks,
  createOpsContext,
  createTenant,
  eventsOf,
  isMetaBlock,
  issueConnection,
  type NewEvent,
  query,
  readEvents,
  readMetaBlocks,
  reconcileLog,
  removeSlot,
  schemaDraft,
  verifyLog,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { scratchAnchorStore } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { confirmDeletion } from "./testing/deletion.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const DEL = `pi_${"A".repeat(16)}`;
const DEL_OTHER = `pi_${"B".repeat(16)}`;
// biome-ignore lint/suspicious/noExplicitAny: receipts read loosely in a test
type Any = any;

const table = (name: string) => ({
  name,
  kind: "base",
  description: `the ${name}`,
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
});
const doc = (slot: string, ...tables: string[]) => ({
  slot,
  base_version: null,
  timezone: "Asia/Shanghai",
  tables: tables.map(table),
});

let s: ReusableStore;
let scratch: ReusableStore;
let minute = 0;
const now = () => `2026-11-05T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" } as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-slot-deletion-apply-");
  scratch = await openReusable("saveslot-slot-deletion-apply-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  await scratch.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), { document: doc("diary", "notes", "moods") });
  await schemaDraft(s.store, ctx(), { document: doc("ledger", "spend") });
}, T);

const rows = <R>(sql: string, params: unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query<R>(sql, params as never)).rows);
const slotId = async (name: string) =>
  (await rows<{ id: string }>("SELECT id FROM slots WHERE name = $1", [name]))[0]?.id as string;
const tablesOf = async (slot: string) =>
  (
    await rows<{ table_id: string }>(
      "SELECT DISTINCT table_id FROM catalog WHERE slot_id = $1 ORDER BY table_id",
      [slot],
    )
  ).map((x) => x.table_id);
const note = (what: string) =>
  write(s.store, ctx(), {
    sv: 1,
    ops: [{ intent: "insert", table: "diary.notes", set: { what } }],
  });

/** Appends one operation and applies it, as an operation would. */
const appendApply = (events: NewEvent[]) =>
  s.store.write(async (tx) => {
    const op = await appendOperation(tx, { actor: USER as never, now: now() as never, events });
    await applyEvents(tx, eventsOf(op));
    return op;
  });
const lastSeq = async () =>
  Number((await rows<{ seq: unknown }>("SELECT max(seq) AS seq FROM log_events"))[0]?.seq);

const confirm = async (
  slot: string,
  deletion = DEL,
  maxIds = { table: "t2", rule: null },
  extra: Record<string, unknown> = {},
) => {
  const seq = (await lastSeq()) + 1;
  const t = now();
  return appendApply([
    {
      type: "deletion.confirmed",
      v: 2,
      slot: slot as never,
      blocks: {
        ctx: { now: t, today: t.slice(0, 10), ruleset_version: 1, policy_version: 1 },
        target: {
          deletion,
          kind: "slot",
          due_at: "2026-11-12T03:00:00.000Z",
          sources: [],
          origin: "request",
          upto: seq,
        },
        positions: [],
        max_ids: maxIds,
        deletions: [],
        ...extra,
      },
    },
  ]);
};
const cancel = (slot: string, deletion = DEL) => {
  const t = now();
  return appendApply([
    {
      type: "deletion.cancelled",
      slot: slot as never,
      blocks: {
        ctx: { now: t, today: t.slice(0, 10), ruleset_version: 1, policy_version: 1 },
        target: { deletion, origin: "request" },
      },
    },
  ]);
};
const tombstone = (
  slot: string,
  o: {
    upto: number;
    confirmed: number;
    deletion?: string;
    maxIds?: object;
    listed?: object[];
    dueAt?: string;
  },
) =>
  s.store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: "system" as never,
      now: now() as never,
      events: [
        {
          type: "deletion.executed",
          v: 2,
          slot: slot as never,
          trigger: "deletion_expiry",
          blocks: {
            target: { deletion: o.deletion ?? DEL, reason: "expiry", upto: o.upto },
            positions: [],
            confirmed: { seq: o.confirmed, due_at: o.dueAt ?? "2026-11-12T03:00:00.000Z" },
            max_ids: (o.maxIds ?? { table: "t2", rule: null }) as never,
            ...Object.fromEntries((o.listed ?? []).map((d, k) => [`deletions/${k}`, d])),
          },
        },
      ],
    });
    await applyEvents(tx, eventsOf(op));
    return op;
  });

describe("a whole slot's deletion, applied", () => {
  it(
    "the confirmation freezes the slot and records the deletion with its slot; the cancellation unfreezes it",
    async () => {
      const diary = await slotId("diary");
      await confirm(diary);
      expect(await rows("SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
        { frozen_by: DEL },
      ]);
      expect(
        await rows("SELECT kind, state, slot_id, closed_by FROM deletions WHERE id = $1", [DEL]),
      ).toEqual([{ kind: "slot", state: "pending", slot_id: diary, closed_by: null }]);
      await cancel(diary);
      expect(await rows("SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
        { frozen_by: null },
      ]);
      expect(await rows("SELECT state FROM deletions WHERE id = $1", [DEL])).toEqual([
        { state: "cancelled" },
      ]);
    },
    T,
  );

  it(
    "a second confirmation on a frozen slot, and a tombstone of another deletion, stop apply",
    async () => {
      const diary = await slotId("diary");
      await confirm(diary);
      await expect(confirm(diary, DEL_OTHER)).rejects.toThrow(/frozen by/);
      const c = await lastSeq();
      await expect(
        tombstone(diary, { upto: c, confirmed: c, deletion: DEL_OTHER }),
      ).rejects.toThrow(/not frozen by/);
    },
    T,
  );

  it(
    "the tombstone clears the slot's data blocks, keeps its headers and metadata, and the log verifies",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      const r = (await note("a quiet morning")) as Any;
      expect(r.status).toBe("saved");
      await write(s.store, ctx(), {
        sv: 1,
        ops: [{ intent: "insert", table: "ledger.spend", set: { what: "coffee" } }],
      });
      const events = await lastSeq();
      const c = (await confirm(diary)).events[0]?.seq as number;
      const tb = (await tombstone(diary, { upto: c, confirmed: c })).events[0]?.seq as number;

      const left = await rows<{ type: string; path: string; removed_by: unknown; held: boolean }>(
        `SELECT e.type, c.path, c.removed_by, (c.body IS NOT NULL) AS held FROM log_content c
         JOIN log_events e ON e.seq = c.seq WHERE e.slot = $1 AND e.seq <= $2 ORDER BY c.seq, c.path`,
        [diary, c],
      );
      // Every data block of the slot cleared by the tombstone; metadata kept (target, ctx, ...).
      // Data and metadata as the spec's vocabulary has them (09 §1.1).
      const data = left.filter((b) => !isMetaBlock(b.type, b.path));
      const meta = left.filter((b) => isMetaBlock(b.type, b.path));
      expect(data.some((b) => b.type === "write.base" && b.path.startsWith("fields/"))).toBe(true);
      expect(data.some((b) => b.type === "schema.compiled" && b.path === "compiled")).toBe(true);
      for (const b of meta) expect(b).toMatchObject({ held: true, removed_by: null });
      expect(data.length).toBeGreaterThan(0);
      for (const b of data)
        expect({ ...b, removed_by: Number(b.removed_by) }).toMatchObject({
          held: false,
          removed_by: tb,
        });
      expect(left.some((b) => b.path === "target" && b.held)).toBe(true);
      // The other slot's blocks are as they were.
      const other = await rows<{ n: unknown }>(
        `SELECT count(*) AS n FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE e.slot = $1 AND c.removed_by IS NOT NULL`,
        [ledger],
      );
      expect(Number(other[0]?.n)).toBe(0);
      expect(events).toBeLessThan(c);

      const v = await s.store.read((tx) => verifyLog(tx));
      expect(v.chain).toEqual({ intact: true });
      expect(v.checksum_mismatch).toEqual([]);
      expect(v.removed).toBe(data.length);
    },
    T,
  );

  it(
    "a data block whose checksum the store keeps as text (upper case, from format 5): the tombstone clears it whole, no checksum text left",
    async () => {
      // `checksum_text` holds a checksum the kernel did not write as 64 lowercase hex characters
      // (02-architecture §8 «Storage format v1»): an upgraded or imported store can hold one. Clearing a
      // block empties its value with both checksum columns, as a tombstone by source does.
      const diary = await slotId("diary");
      await note("a quiet morning");
      const block = (
        await rows<{ seq: unknown; path: string }>(
          `SELECT c.seq, c.path FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.slot = $1 AND e.type = 'write.base' AND c.path LIKE 'fields/%' AND c.body IS NOT NULL
           ORDER BY c.seq, c.path LIMIT 1`,
          [diary],
        )
      )[0];
      if (block === undefined) throw new Error("no data block");
      await s.store.write((tx) =>
        tx.query(
          `UPDATE log_content SET checksum_text = upper(encode(checksum, 'hex')), checksum = NULL
            WHERE seq = $1 AND path = $2`,
          [block.seq, block.path] as never,
        ),
      );
      const c = (await confirm(diary)).events[0]?.seq as number;
      await tombstone(diary, { upto: c, confirmed: c });
      const after = await rows(
        "SELECT body, checksum, checksum_text FROM log_content WHERE seq = $1 AND path = $2",
        [block.seq, block.path],
      );
      expect(after).toEqual([{ body: null, checksum: null, checksum_text: null }]);
    },
    T,
  );

  it(
    "the tombstone takes the slot and its tables out of the materialized state, the other slot unchanged",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      await note("rain");
      const tables = await tablesOf(diary);
      expect(tables.length).toBe(2);
      const before = await query(s.store, ctx(), { table: "ledger.spend" });
      const c = (await confirm(diary)).events[0]?.seq as number;
      await tombstone(diary, {
        upto: c,
        confirmed: c,
        maxIds: { table: tables.at(-1), rule: null },
      });

      expect(await rows("SELECT 1 FROM slots WHERE id = $1", [diary])).toEqual([]);
      for (const t of ["schema_versions", "catalog", "sources", "migrations"])
        expect(await rows(`SELECT 1 FROM ${t} WHERE slot_id = $1`, [diary])).toEqual([]);
      for (const t of ["counts", "row_origins", "flags", "external_keys"])
        expect(await rows(`SELECT 1 FROM ${t} WHERE table_id = ANY($1)`, [tables])).toEqual([]);
      const physical = await rows<{ name: string }>(
        `SELECT tablename AS name FROM pg_tables WHERE tablename LIKE ANY($1)`,
        [tables.map((t) => `t\\_${t}\\_v%`)],
      );
      expect(physical).toEqual([]);
      expect(await rows("SELECT slot_id, max_table, max_rule FROM deleted_slot_ids")).toEqual([
        { slot_id: diary, max_table: tables.at(-1), max_rule: null },
      ]);
      expect(
        await rows(
          "SELECT id, kind, state, slot_id, closed_by, confirmed_seq FROM deletions WHERE id = $1",
          [DEL],
        ),
      ).toMatchObject([
        { id: DEL, kind: "slot", state: "executed", slot_id: diary, closed_by: null },
      ]);
      expect(await query(s.store, ctx(), { table: "ledger.spend" })).toEqual(before);
      expect(await slotId("ledger")).toBe(ledger);
    },
    T,
  );

  it(
    "the tombstone clears the slot's rows of the local read and field tables, the other slot's kept",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      const [mine] = await tablesOf(diary);
      const [theirs] = await tablesOf(ledger);
      // No operation writes these two yet: rows as a read and a field use would leave them.
      await s.store.write(async (tx) => {
        for (const [slot, table] of [
          [diary, mine],
          [ledger, theirs],
        ] as const) {
          await tx.query(
            `INSERT INTO read_log (read_id, actor, at, pos, operation, slot_id, table_id)
             VALUES ($1, $2, '2026-11-05T03:00:00.000Z', 1, 'query', $3, $4)`,
            [`rd_${slot.slice(3)}`, USER, slot, table as string],
          );
          await tx.query(
            `INSERT INTO affected_marks (read_id, table_id, target, reason, since_op)
             VALUES ($1, $2, 'r_1', 'correct', 1)`,
            [`rd_${slot.slice(3)}`, table as string],
          );
          // A read of the other slot with a mark on this slot's table: it goes with the table.
          if (slot === diary)
            await tx.query(
              `INSERT INTO affected_marks (read_id, table_id, target, reason, since_op)
               VALUES ($1, $2, 'r_2', 'correct', 1)`,
              [`rd_${ledger.slice(3)}`, table as string],
            );
          await tx.query(
            `INSERT INTO field_name_usage (actor, table_id, field_id, last_at, uses)
             VALUES ($1, $2, 'f1', '2026-11-05T03:00:00.000Z', 1)`,
            [USER, table as string],
          );
        }
      });
      const c = (await confirm(diary)).events[0]?.seq as number;
      await tombstone(diary, { upto: c, confirmed: c });
      expect(await rows("SELECT table_id FROM field_name_usage")).toEqual([{ table_id: theirs }]);
      expect(
        await rows(
          "SELECT r.slot_id, m.table_id FROM affected_marks m JOIN read_log r ON r.read_id = m.read_id",
        ),
      ).toEqual([{ slot_id: ledger, table_id: theirs }]);
    },
    T,
  );

  it(
    "the tombstone removes the slot's read records: a read of it only whole, a read of both only its part",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      const sRow = ((await note("one")) as Any).ops[0].target.row as string;
      const kRow = (
        (await write(s.store, ctx(), {
          sv: 1,
          ops: [{ intent: "insert", table: "ledger.spend", set: { what: "tea" } }],
        })) as Any
      ).ops[0].target.row as string;
      const [mine] = await tablesOf(diary);
      const [theirs] = await tablesOf(ledger);
      await s.store.write(async (tx) => {
        const read = (id: string, slot: string | null, table: string | null, op: string) =>
          tx.query(
            `INSERT INTO read_log (read_id, actor, at, pos, operation, slot_id, table_id)
             VALUES ($1, $2, '2026-11-05T03:00:00.000Z', 1, $5, $3, $4)`,
            [id, USER, slot, table, op],
          );
        const row = (id: string, k: number, table: string, target: string) =>
          tx.query(
            "INSERT INTO read_log_rows (read_id, k, table_id, target, ver_op) VALUES ($1, $2, $3, $4, 1)",
            [id, k, table, target],
          );
        const last = (target: string, kind: string, id: string) =>
          tx.query(
            `INSERT INTO last_read (actor, target, kind, op, restore_count, read_id)
             VALUES ($1, $2, $3, 1, 0, $4)`,
            [USER, target, kind, id],
          );
        await read("rd_a", diary, mine as string, "query");
        await row("rd_a", 0, mine as string, sRow);
        // One sql read of both slots.
        await read("rd_b", null, null, "sql");
        await row("rd_b", 0, mine as string, sRow);
        await row("rd_b", 1, theirs as string, kRow);
        await read("rd_c", ledger, theirs as string, "query");
        await row("rd_c", 0, theirs as string, kRow);
        await last(diary, "sv", "rd_a");
        await last(sRow, "ver", "rd_b");
        await last(kRow, "ver", "rd_c");
        await last(ledger, "sv", "rd_c");
      });
      const c = (await confirm(diary)).events[0]?.seq as number;
      await tombstone(diary, { upto: c, confirmed: c });
      expect(await rows("SELECT read_id FROM read_log ORDER BY read_id")).toEqual([
        { read_id: "rd_b" },
        { read_id: "rd_c" },
      ]);
      expect(
        await rows("SELECT read_id, table_id, target FROM read_log_rows ORDER BY read_id, k"),
      ).toEqual([
        { read_id: "rd_b", table_id: theirs, target: kRow },
        { read_id: "rd_c", table_id: theirs, target: kRow },
      ]);
      expect(await rows("SELECT target, kind FROM last_read ORDER BY kind, target")).toEqual([
        { target: ledger, kind: "sv" },
        { target: kRow, kind: "ver" },
      ]);
    },
    T,
  );

  it(
    "the tombstone writes a row for each deletion it lists, closed by it, inserted or updated",
    async () => {
      const diary = await slotId("diary");
      const c = (await confirm(diary)).events[0]?.seq as number;
      const listed = [
        {
          deletion: DEL_OTHER,
          kind: "privacy",
          seq: 3,
          due_at: "2026-11-06T03:00:00.000Z",
          state: "executed",
        },
        {
          deletion: `pi_${"C".repeat(16)}`,
          kind: "slot",
          seq: 2,
          due_at: "2026-11-04T03:00:00.000Z",
          state: "cancelled",
        },
      ];
      await tombstone(diary, { upto: c, confirmed: c, listed });
      expect(
        await rows(
          "SELECT id, kind, state, due_at, slot_id, closed_by FROM deletions WHERE closed_by IS NOT NULL ORDER BY id",
        ),
      ).toEqual([
        {
          id: DEL_OTHER,
          kind: "privacy",
          state: "executed",
          due_at: "2026-11-06T03:00:00.000Z",
          slot_id: diary,
          closed_by: DEL,
        },
        {
          id: `pi_${"C".repeat(16)}`,
          kind: "slot",
          state: "cancelled",
          due_at: "2026-11-04T03:00:00.000Z",
          slot_id: diary,
          closed_by: DEL,
        },
      ]);
    },
    T,
  );

  it(
    "after it, new table numbers are above the highest the slot used, compared by their number",
    async () => {
      const diary = await slotId("diary");
      const c = (await confirm(diary)).events[0]?.seq as number;
      // The floor above every number in use: t12 is above t9 by its number, not by its text.
      await tombstone(diary, { upto: c, confirmed: c, maxIds: { table: "t12", rule: "r7" } });
      await schemaDraft(s.store, ctx(), { document: doc("garden", "plants") });
      const garden = await slotId("garden");
      expect(await tablesOf(garden)).toEqual(["t13"]);
    },
    T,
  );

  it(
    "a tombstone of a slot not in the materialized state leaves the deletions' rows and the floor, and does not stop",
    async () => {
      const gone = `sl_${"9".repeat(16)}`;
      const c = await lastSeq();
      await tombstone(gone, { upto: c, confirmed: c });
      expect(await rows("SELECT slot_id FROM deleted_slot_ids")).toEqual([{ slot_id: gone }]);
      expect(await rows("SELECT state, slot_id FROM deletions WHERE id = $1", [DEL])).toEqual([
        { state: "executed", slot_id: gone },
      ]);
    },
    T,
  );
});

describe("replaying a log with a whole slot's deletion (K12)", () => {
  const spend = (what: string) =>
    write(s.store, ctx(), {
      sv: 1,
      ops: [{ intent: "insert", table: "ledger.spend", set: { what } }],
    });
  const replayed = async () =>
    (await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches;

  it(
    "executed: the slot's events, interleaved with another's, are not applied, and the state is the live one",
    async () => {
      const diary = await slotId("diary");
      await note("one");
      await spend("tea");
      await note("two");
      // A change of the slot's schema before its deletion: a second version, more tables.
      await schemaDraft(s.store, ctx(), {
        document: { ...doc("diary", "notes", "moods", "dreams"), base_version: 1 },
      });
      await spend("bread");
      const tables = await tablesOf(diary);
      const c = (await confirm(diary)).events[0]?.seq as number;
      await spend("milk");
      await tombstone(diary, {
        upto: c,
        confirmed: c,
        maxIds: { table: tables.at(-1), rule: null },
      });
      await spend("eggs");
      expect(await replayed()).toEqual([]);
    },
    T,
  );

  it(
    "in the grace period: replayed as written, the slot frozen",
    async () => {
      const diary = await slotId("diary");
      await note("one");
      await confirm(diary);
      await spend("tea");
      expect(await replayed()).toEqual([]);
    },
    T,
  );

  it(
    "cancelled: replayed as written, the slot back",
    async () => {
      const diary = await slotId("diary");
      await note("one");
      await confirm(diary);
      await cancel(diary);
      await note("two");
      expect(await replayed()).toEqual([]);
    },
    T,
  );
});

describe("a frozen slot in its grace period", () => {
  it(
    "a write to another slot that checks a row's ver reads past a deletion by source confirmed in the frozen slot",
    async () => {
      const diary = await slotId("diary");
      const said = "a quiet walk by the river";
      // biome-ignore lint/suspicious/noExplicitAny: receipts read loosely in a test
      const walk: any = await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: said }],
        ops: [{ intent: "insert", table: "diary.notes", set: { what: "walk" } }],
      });
      // biome-ignore lint/suspicious/noExplicitAny: receipts read loosely in a test
      const coffee: any = await write(s.store, ctx(), {
        sv: 1,
        ops: [{ intent: "insert", table: "ledger.spend", set: { what: "coffee" } }],
      });
      const source = (
        await rows<{ seq: unknown }>(
          `SELECT c.seq FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.type = 'source.recorded' AND c.path = 'text' AND position($1 in c.body) > 0`,
          [said],
        )
      ).map((x) => Number(x.seq));
      const compiled = (
        await rows<{ body: string }>(
          `SELECT c.body FROM schema_versions v
           JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
           WHERE v.state = 'current' AND v.slot_id = $1`,
          [diary],
        )
      )[0]?.body as string;
      // biome-ignore lint/suspicious/noExplicitAny: a compiled schema read loosely in a test
      const notes = (JSON.parse(compiled).tables as any[]).find((t) => t.name === "notes");
      await confirmDeletion(s.store, {
        slot: diary,
        table: notes,
        row: walk.ops[0].target.row,
        sources: source,
        id: DEL_OTHER,
        actor: USER,
        now: now(),
      });
      await confirm(diary, DEL, undefined, {
        deletions: [{ deletion: DEL_OTHER, kind: "privacy" }],
      });
      // The deletion by source is metadata of the log, read as it is though its slot is frozen.
      const tea = await write(s.store, ctx(), {
        sv: 1,
        ops: [
          {
            intent: "update",
            table: "ledger.spend",
            row: coffee.ops[0].target.row,
            ver: coffee.ops[0].ver,
            set: { what: "tea" },
          },
        ],
      });
      expect(tea.status).toBe("saved");
    },
    T,
  );

  it(
    "is no slot to reads, writes and the catalog; its name stays taken; cancelled, it is back",
    async () => {
      const diary = await slotId("diary");
      await note("one");
      const before = await query(s.store, ctx(), { table: "diary.notes" });
      await confirm(diary);
      await expect(query(s.store, ctx(), { table: "diary.notes" })).rejects.toThrow();
      await expect(note("two")).rejects.toThrow();
      const list = JSON.stringify(await catalog(s.store, ctx(), {}));
      expect(list).not.toContain("diary");
      expect(list).toContain("ledger");
      // The name stays taken: no second slot of that name.
      await schemaDraft(s.store, ctx(), { document: doc("diary", "other") }).catch(() => undefined);
      expect(await rows("SELECT id FROM slots WHERE name = 'diary'")).toEqual([{ id: diary }]);
      await cancel(diary);
      expect(await query(s.store, ctx(), { table: "diary.notes" })).toEqual(before);
    },
    T,
  );

  it(
    "its data blocks read as pending from the confirmation on, its metadata blocks as they are",
    async () => {
      const diary = await slotId("diary");
      await note("one");
      const w = await lastSeq();
      const c = (await confirm(diary)).events[0]?.seq as number;
      const [ev] = await s.store.read((tx) => readEvents(tx, w as never, w as never));
      const states = [...(ev?.blocks ?? [])].map(([path, b]) => [
        path,
        b.state,
        isMetaBlock(String(ev?.header["type"]), path),
      ]);
      expect(states.length).toBeGreaterThan(0);
      for (const [path, state, meta] of states)
        expect({ path, state }).toEqual({ path, state: meta ? "present" : "pending" });
      expect(states.some(([, , meta]) => !meta)).toBe(true);
      expect(states.some(([, , meta]) => meta)).toBe(true);
      const pending = [...(ev?.blocks.values() ?? [])].find((b) => b.state === "pending");
      expect(pending).toEqual({ state: "pending", by: c });
    },
    T,
  );

  it(
    "the metadata reader returns no data block, of a frozen slot or any other",
    async () => {
      const diary = await slotId("diary");
      await note("one");
      await write(s.store, ctx(), {
        sv: 1,
        ops: [{ intent: "insert", table: "ledger.spend", set: { what: "tea" } }],
      });
      await confirm(diary);
      const all = await rows<{ seq: unknown }>("SELECT seq FROM log_events ORDER BY seq");
      const seqs = all.map((x) => Number(x.seq));
      const meta = await s.store.read((tx) => readMetaBlocks(tx, seqs as never));
      const types = new Map(
        (await rows<{ seq: unknown; type: string }>("SELECT seq, type FROM log_events")).map(
          (x) => [Number(x.seq), x.type],
        ),
      );
      let n = 0;
      for (const [seq, blocks] of meta)
        for (const path of blocks.keys()) {
          n++;
          expect({ seq, path, meta: isMetaBlock(types.get(seq) as string, path) }).toEqual({
            seq,
            path,
            meta: true,
          });
        }
      expect(n).toBeGreaterThan(0);
      // A path the vocabulary does not know is data, never metadata.
      expect(isMetaBlock("write.base", "zz/unknown")).toBe(false);
      expect(isMetaBlock("no.such_type", "target")).toBe(false);
    },
    T,
  );
});

describe("found in review", () => {
  const replayed = async (batch?: number) =>
    (await reconcileLog({ live: s.store, scratch: scratch.store, ...(batch ? { batch } : {}) }))
      .mismatches;

  it(
    "a connection's range naming a wholly deleted slot: replayed, and changed again after the tombstone",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      const c = (await issueConnection(s.store, ctx(), {
        name: "laptop",
        via: "token",
      } as never)) as Any;
      await changeConnectionSlots(s.store, scratchAnchorStore(), ctx(), {
        id: c.id,
        slots: [diary, ledger].sort(),
      } as never);
      const conf = (await confirm(diary)).events[0]?.seq as number;
      await tombstone(diary, { upto: conf, confirmed: conf });
      // The range still names it; changed again, the whole range is stated again.
      await changeConnectionSlots(s.store, scratchAnchorStore(), ctx(), {
        id: c.id,
        slots: [ledger],
      } as never);
      await changeConnectionSlots(s.store, scratchAnchorStore(), ctx(), {
        id: c.id,
        slots: [diary, ledger].sort(),
      } as never).catch(() => undefined);
      expect(await replayed()).toEqual([]);
    },
    T,
  );

  it(
    "a cancellation's own request key, in a later batch than the confirmation, is replayed as written",
    async () => {
      const diary = await slotId("diary");
      await note("one");
      await confirm(diary);
      const t = now();
      await appendApply([
        {
          type: "deletion.cancelled",
          slot: diary as never,
          blocks: {
            ctx: { now: t, today: t.slice(0, 10), ruleset_version: 1, policy_version: 1 },
            request_key: { key: "cancel-1" },
            target: { deletion: DEL, origin: "request" },
          },
        },
      ]);
      expect(await rows("SELECT count(*)::int AS n FROM request_keys")).not.toEqual([{ n: 0 }]);
      // One operation a batch: the cancellation is read after the confirmation froze the slot.
      expect(await replayed(1)).toEqual([]);
    },
    T,
  );

  it(
    "an export in the grace period writes the slot's data blocks as placeholders, its metadata as it is",
    async () => {
      const diary = await slotId("diary");
      await note("one");
      const w = await lastSeq();
      const c = (await confirm(diary)).events[0]?.seq as number;
      const lines: string[] = [];
      await s.store.read((tx) =>
        writeExport(tx, { exportedAt: now() as never }, async (l) => {
          lines.push(l);
        }),
      );
      const ev = lines.map((l) => JSON.parse(l) as Any).find((x) => x.h?.seq === w);
      const blocks = Object.entries(ev.c as Record<string, Any>);
      expect(blocks.length).toBeGreaterThan(0);
      for (const [path, b] of blocks) {
        const meta = isMetaBlock(ev.h.type, path);
        expect({ path, placeholder: "pending_deletion" in b }).toEqual({
          path,
          placeholder: !meta,
        });
        if (!meta) expect(b).toEqual({ pending_deletion: c });
      }
    },
    T,
  );

  it(
    "log.reconcile stops, to be run again, when a slot is wholly deleted while it runs",
    async () => {
      const diary = await slotId("diary");
      await note("one");
      const conf = (await confirm(diary)).events[0]?.seq as number;
      // The tombstone lands after the first read of the live log (its end, and the set), before
      // the first batch is read.
      let reads = 0;
      const live = new Proxy(s.store, {
        get(target, k) {
          if (k === "read")
            return async (fn: never) => {
              if (++reads === 2) await tombstone(diary, { upto: conf, confirmed: conf });
              return target.read(fn);
            };
          const v = Reflect.get(target, k);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      await expect(reconcileLog({ live, scratch: scratch.store })).rejects.toThrow(
        /wholly deleted while it ran/,
      );
    },
    T,
  );

  it(
    "a confirmation of a slot not in the materialized state does nothing; a cancellation or tombstone in another slot than its deletion's stops",
    async () => {
      const gone = `sl_${"7".repeat(16)}`;
      await confirm(gone);
      expect(await rows("SELECT slot_id, state FROM deletions WHERE id = $1", [DEL])).toEqual([
        { slot_id: gone, state: "pending" },
      ]);
      // A cancellation or a tombstone naming in its header a slot the deletion is not of stops.
      const diary = await slotId("diary");
      await confirm(diary, DEL_OTHER);
      await expect(cancel(diary, DEL)).rejects.toThrow(/is of slot/);
      const c = await lastSeq();
      await expect(tombstone(`sl_${"6".repeat(16)}`, { upto: c, confirmed: c })).rejects.toThrow(
        /is of slot/,
      );
      expect(await rows("SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
        { frozen_by: DEL_OTHER },
      ]);
      expect(await rows("SELECT slot_id, state FROM deletions WHERE id = $1", [DEL])).toEqual([
        { slot_id: gone, state: "pending" },
      ]);
    },
    T,
  );

  it(
    "clearing a slot's blocks again clears nothing: each block keeps the first tombstone",
    async () => {
      const diary = await slotId("diary");
      await note("one");
      const conf = (await confirm(diary)).events[0]?.seq as number;
      const tb = (await tombstone(diary, { upto: conf, confirmed: conf })).events[0]?.seq as number;
      const again = await s.store.write((tx) =>
        clearSlotBlocks(tx, (tb + 100) as never, diary, conf as never),
      );
      expect(again).toBe(0);
      expect(
        await rows(
          "SELECT DISTINCT removed_by::int AS by FROM log_content WHERE removed_by IS NOT NULL",
        ),
      ).toEqual([{ by: tb }]);
    },
    T,
  );

  it(
    "a frozen slot cannot be put in a connection's range, nor removed",
    async () => {
      const diary = await slotId("diary");
      await confirm(diary);
      const c = (await issueConnection(s.store, ctx(), {
        name: "phone",
        via: "token",
      } as never)) as Any;
      await expect(
        changeConnectionSlots(s.store, scratchAnchorStore(), ctx(), {
          id: c.id,
          slots: [diary],
        } as never),
      ).rejects.toThrow(/no slot/);
      await expect(removeSlot(s.store, ctx(), { slot_id: diary } as never)).rejects.toThrow(
        /no such slot/,
      );
    },
    T,
  );
});

describe("a request key used again past its window", () => {
  const at = (iso: string) =>
    createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" } as never,
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: iso,
      confirmation: null,
    });
  const keyed = (iso: string, table: string, what: string, key = "k1") =>
    write(s.store, at(iso), {
      sv: 1,
      idempotency_key: key,
      ops: [{ intent: "insert", table, set: { what } }],
    }) as Promise<Any>;
  // Rows of explicit idempotency keys: the only ones with a content fingerprint (one key here).
  const keys = () =>
    rows<{ key: string; op: unknown }>(
      "SELECT key, op FROM request_keys WHERE fingerprint IS NOT NULL ORDER BY op",
    );

  it(
    "within its window: sent again it gives the first receipt; with other content it is refused",
    async () => {
      const a = await keyed("2026-11-06T03:00:00.000Z", "ledger.spend", "tea");
      const again = await keyed("2026-11-06T05:00:00.000Z", "ledger.spend", "tea");
      expect(again.replayed).toBe(true);
      expect(again.ops[0].target.row).toBe(a.ops[0].target.row);
      await expect(keyed("2026-11-06T06:00:00.000Z", "ledger.spend", "milk")).rejects.toThrow(
        /used for another request/,
      );
      expect((await keys()).length).toBe(1);
    },
    T,
  );

  it(
    "past its window: a new operation takes it, the earlier one's row stays, and the latest is the one met",
    async () => {
      await keyed("2026-11-06T03:00:00.000Z", "ledger.spend", "tea");
      const b = await keyed("2026-11-08T03:00:00.000Z", "ledger.spend", "milk");
      expect(b.replayed).not.toBe(true);
      expect((await keys()).length).toBe(2);
      const again = await keyed("2026-11-08T04:00:00.000Z", "ledger.spend", "milk");
      expect(again.replayed).toBe(true);
      expect(again.ops[0].target.row).toBe(b.ops[0].target.row);
    },
    T,
  );

  it(
    "taken by a slot that is then wholly deleted: the other slot's row stays, and the replay is the live state",
    async () => {
      const diary = await slotId("diary");
      await keyed("2026-11-06T03:00:00.000Z", "ledger.spend", "tea");
      await keyed("2026-11-08T03:00:00.000Z", "diary.notes", "rain");
      const [first] = await keys();
      // A later minute than the writes above for the deletion events.
      minute = 60 * 24 * 5;
      const c = (await confirm(diary)).events[0]?.seq as number;
      await tombstone(diary, { upto: c, confirmed: c });
      expect(await keys()).toEqual([first]);
      expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual(
        [],
      );
    },
    T,
  );
});

describe("the tombstone against its confirmation, and what it clears", () => {
  it(
    "the confirming operation's own task and idempotency key are cleared, its request key row gone",
    async () => {
      const diary = await slotId("diary");
      await note("one");
      const c = (
        await confirm(diary, DEL, undefined, {
          task: "tidy-up",
          idempotency: { key: "delete-diary-1", fingerprint: "a".repeat(64) },
        })
      ).events[0]?.seq as number;
      expect(await rows("SELECT key FROM request_keys WHERE op = $1", [c])).toEqual([
        { key: "delete-diary-1" },
      ]);
      const tb = (await tombstone(diary, { upto: c, confirmed: c })).events[0]?.seq as number;
      expect(
        await rows<{ path: string; by: number; held: boolean }>(
          `SELECT path, removed_by::int AS by, (body IS NOT NULL) AS held FROM log_content
           WHERE seq = $1 AND path IN ('task', 'idempotency') ORDER BY path`,
          [c],
        ),
      ).toEqual([
        { path: "idempotency", by: tb, held: false },
        { path: "task", by: tb, held: false },
      ]);
      expect(await rows("SELECT key FROM request_keys WHERE op = $1", [c])).toEqual([]);
      const v = await s.store.read((tx) => verifyLog(tx));
      expect(v.checksum_mismatch).toEqual([]);
    },
    T,
  );

  it(
    "log.verify finds a data block of the slot, up to upto, that the tombstone left held",
    async () => {
      const diary = await slotId("diary");
      await note("one");
      const w = await lastSeq();
      const [kept] = await rows<{ path: string; body: string; checksum: string }>(
        `SELECT path, body, checksum FROM log_content WHERE seq = $1 AND path LIKE 'fields/%'`,
        [w],
      );
      expect(kept).toBeDefined();
      const c = (await confirm(diary)).events[0]?.seq as number;
      await tombstone(diary, { upto: c, confirmed: c });
      expect((await s.store.read((tx) => verifyLog(tx))).checksum_mismatch).toEqual([]);
      // Put one cleared block back, with its own checksum: only the tombstone says it should be gone.
      await s.store.write((tx) =>
        tx.query(
          "UPDATE log_content SET body = $3, checksum = $4, removed_by = NULL WHERE seq = $1 AND path = $2",
          [w, kept?.path, kept?.body, kept?.checksum] as never,
        ),
      );
      expect((await s.store.read((tx) => verifyLog(tx))).checksum_mismatch).toEqual([
        { seq: w, path: kept?.path },
      ]);
    },
    T,
  );

  it(
    "a tombstone whose upto, confirmed seq or due time is not its confirmation's stops apply, nothing changed",
    async () => {
      const diary = await slotId("diary");
      await note("one");
      const c = (await confirm(diary)).events[0]?.seq as number;
      // Another slot written in the grace period: a position after the confirmation.
      await write(s.store, ctx(), {
        sv: 1,
        ops: [{ intent: "insert", table: "ledger.spend", set: { what: "tea" } }],
      });
      const before = await lastSeq();
      for (const o of [
        { upto: c + 1, confirmed: c },
        { upto: c, confirmed: c - 1 },
        { upto: c, confirmed: c, dueAt: "2026-11-13T03:00:00.000Z" },
      ])
        await expect(tombstone(diary, o)).rejects.toThrow(/does not name its confirmation/);
      expect(await lastSeq()).toBe(before);
      expect(await rows("SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
        { frozen_by: DEL },
      ]);
      await tombstone(diary, { upto: c, confirmed: c });
      expect(await rows("SELECT 1 FROM slots WHERE id = $1", [diary])).toEqual([]);
    },
    T,
  );
});
