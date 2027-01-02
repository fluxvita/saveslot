// A whole slot's deletion carried out (03-data-model/03-deletion.md «Deleting a whole slot», "Due
// execution", "What is deleted, what is kept", "Immediately"; 02-architecture «Physical erasure on
// time»; 09-event-format «Deleting a whole slot»), on logs the operations make: the due-time scan
// carrying it out (`runDueDeletions` → `executeSlotDeletion`), its tombstone and what it leaves,
// the privacy deletions of the slot carried out with it, the register, the drop that does not get
// its lock in time (rolled back, deferred, tried again at the next run), the confirmation with
// `immediate` and its replay, the residue clean-up's tables; and `overdueDeletions`, the read
// behind the overdue line of `saveslot status` and `saveslot doctor`. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  catalog,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  executeSlotDeletion,
  flushReads,
  issueConnection,
  loadRsql,
  overdueDeletions,
  pending,
  pending as pendingItems,
  planOf,
  previewDeletion,
  previewSlotDeletion,
  query,
  RESIDUE_PURGED_KERNEL_TABLES,
  readEvents,
  reconcileDeletionRegistry,
  reconcileLog,
  runDueDeletions,
  type SlotDeletionBinding,
  schemaDraft,
  sources,
  sql,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"3".repeat(26)}`;
const DAY = 24 * 60 * 60 * 1000;
// biome-ignore lint/suspicious/noExplicitAny: receipts read as JSON
type Any = any;

const NOTES = {
  name: "notes",
  kind: "base",
  description: "one row per note",
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
};
const MOODS = {
  name: "moods",
  kind: "base",
  description: "one row per mood",
  time: { type: "none" },
  fields: [{ name: "how", type: "text", required: true, description: "how it felt" }],
};
const SPEND = {
  name: "spend",
  kind: "base",
  description: "one row per purchase",
  time: { type: "none" },
  fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
};

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () => `2026-12-01T09:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctxFields = () => ({
  tenant: TENANT,
  actor: USER,
  trigger: null,
  task: "tidy",
  visibility: { kind: "all" } as const,
  idempotency_window: 600_000,
  idempotency_key_window: 86_400_000,
  now: now(),
  confirmation: null,
});
const ctx = () => createOpsContext(ctxFields());
const at = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();

beforeAll(async () => {
  await loadRsql();
  s = await openReusable("saveslot-slot-deletion-execute-");
  scratch = await openReusable("saveslot-slot-deletion-execute-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-execute-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  for (const [slot, tables] of [
    ["diary", [NOTES, MOODS]],
    ["ledger", [SPEND]],
  ] as const) {
    await schemaDraft(s.store, ctx(), {
      document: { slot, base_version: null, timezone: "UTC", tables },
    });
  }
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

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
const physicalOf = async (tables: readonly string[]) =>
  (
    await rows<{ name: string }>(
      "SELECT tablename AS name FROM pg_tables WHERE tablename LIKE ANY($1) ORDER BY tablename",
      [tables.flatMap((t) => [`t\\_${t}\\_v%`, `d\\_${t}\\_v%`])],
    )
  ).map((x) => x.name);
const lastSeq = async () =>
  Number((await rows<{ seq: unknown }>("SELECT max(seq) AS seq FROM log_events"))[0]?.seq);
const stateOf = async (id: string) =>
  (await rows<{ state: string }>("SELECT state FROM deletions WHERE id = $1", [id]))[0]?.state;
const registered = async (id: string) =>
  (await anchor.read(TENANT as never)).deletions.find((e) => e.deletion === id)?.state;
const note = (what: string, said: string): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: said }],
    ops: [{ intent: "insert", table: "diary.notes", set: { what } }],
  });
const spend = (amount: string): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    ops: [{ intent: "insert", table: "ledger.spend", set: { amount } }],
  });
const sourceId = async (text: string) =>
  (
    await rows<{ source_id: string }>(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    )
  )[0]?.source_id as string;
/** A privacy deletion of the source said as `text`, confirmed: its receipt. */
const privacy = async (text: string): Promise<Any> => {
  const { binding } = await previewDeletion(s.store, { sources: [await sourceId(text)] });
  return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${text}` });
};
const preview = async (slot: string) => previewSlotDeletion(s.store, ctx(), { slot_id: slot });
const confirm = (
  binding: SlotDeletionBinding,
  o: {
    immediate?: boolean;
    store?: TenantStore;
    onDeferred?: (why: string, error?: unknown) => void;
  } = {},
) =>
  confirmSlotDeletion(o.store ?? s.store, anchor, ctx(), {
    binding,
    handle: "dc_whole",
    ...(o.immediate !== undefined ? { immediate: o.immediate } : {}),
    ...(o.onDeferred !== undefined ? { onDeferred: o.onDeferred } : {}),
  });
/** Previews and confirms the whole slot's deletion: its receipt. */
const deleteWhole = async (slot: string, o: Parameters<typeof confirm>[1] = {}) =>
  confirm((await preview(slot)).binding, o);
const run = (when: string, store: TenantStore = s.store) =>
  runDueDeletions(store, anchor, { tenant: TENANT as never, now: when });
const replaysTheSame = async () => {
  await scratch.reset();
  expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
};

/**
 * The store with another process holding a read on the slot's tables past the drop's wait: its
 * write transactions' bounded statements (`Tx.execBounded`) fail as PostgreSQL's would, with
 * SQLSTATE 55P03 (or 40P01, a deadlock), the transaction left to roll back. `held` false lets them run. Counts the store's
 * write transactions and records each bound handed over.
 */
const holding = (sqlState: "55P03" | "40P01" = "55P03") => {
  const o = { held: true, writes: 0, bounds: [] as number[] };
  const store = new Proxy(s.store, {
    get(target, k) {
      if (k === "write") {
        return <R>(fn: (tx: never) => Promise<R>) => {
          o.writes++;
          return target.write((tx) =>
            fn(
              new Proxy(tx, {
                get(t, m) {
                  if (m === "execBounded")
                    return async (statements: readonly string[], ms: number) => {
                      o.bounds.push(ms);
                      // The drop is held, not the lock on the slot's row before it.
                      if (o.held && statements.some((x) => x.startsWith("DROP TABLE")))
                        throw Object.assign(new Error("canceling statement due to lock timeout"), {
                          sqlState,
                        });
                      for (const sql of statements) await t.exec(sql);
                    };
                  const v = Reflect.get(t, m);
                  return typeof v === "function" ? v.bind(t) : v;
                },
              }) as never,
            ),
          );
        };
      }
      const v = Reflect.get(target, k);
      return typeof v === "function" ? v.bind(target) : v;
    },
  }) as TenantStore;
  return { store, o };
};

/** The tombstone at `seq`: its header and its blocks. */
const eventAt = async (seq: number) => {
  const [ev] = await s.store.read((tx) => readEvents(tx, seq as never, seq as never));
  if (ev === undefined) throw new Error(`no event ${seq}`);
  return {
    header: ev.header as Any,
    blocks: Object.fromEntries(
      [...ev.blocks].map(([path, b]) => [path, b.state === "present" ? b.value : b.state]),
    ) as Any,
  };
};

describe('due execution (03-deletion «Deleting a whole slot», "Due execution")', () => {
  it(
    "not before its due time; at it, its tombstone: the slot, its tables and every row of it gone, its blocks cleared, the four tenant-level things left",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      await note("rain", "it rained all day");
      await spend("12");
      const tables = await tablesOf(diary);
      expect(tables).toHaveLength(2);
      expect(await physicalOf(tables)).not.toEqual([]);
      const r = await deleteWhole(diary);
      const due = r.deletion.expires_at;
      const upto = await lastSeq();
      expect(await run(at(due, -1))).toEqual({ executed: [], failed: [] });
      expect(await stateOf(r.deletion.id)).toBe("pending");

      const done = await run(due);
      const tomb = await lastSeq();
      expect(done).toEqual({ executed: [{ id: r.deletion.id, seq: tomb }], failed: [] });
      const ev = await eventAt(tomb);
      expect({
        type: ev.header.type,
        v: ev.header.v,
        actor: ev.header.actor,
        trigger: ev.header.trigger,
        slot: ev.header.slot,
        at: ev.header.at,
      }).toEqual({
        type: "deletion.executed",
        v: 2,
        actor: "system",
        trigger: "deletion_expiry",
        slot: diary,
        at: due,
      });
      expect(ev.blocks).toEqual({
        target: { deletion: r.deletion.id, reason: "expiry", upto },
        positions: [],
        confirmed: { seq: r.seq, due_at: due },
        max_ids: { table: tables.at(-1), rule: null },
      });
      // Its tables dropped, everything of it out of the materialized state.
      expect(await physicalOf(tables)).toEqual([]);
      expect(await rows("SELECT 1 FROM slots WHERE id = $1", [diary])).toEqual([]);
      for (const t of ["schema_versions", "catalog", "sources", "pending_items"])
        expect(await rows(`SELECT 1 FROM ${t} WHERE slot_id = $1`, [diary])).toEqual([]);
      for (const t of ["counts", "row_origins", "table_activity"])
        expect(await rows(`SELECT 1 FROM ${t} WHERE table_id = ANY($1)`, [tables])).toEqual([]);
      // Every data block of the slot up to `upto` cleared by it; its metadata kept.
      const held = await rows<{ n: unknown }>(
        `SELECT count(*) AS n FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE e.slot = $1 AND e.seq <= $2 AND c.body IS NOT NULL AND c.path IN ('text', 'compiled')`,
        [diary, upto],
      );
      expect(Number(held[0]?.n)).toBe(0);
      // The slot policy is metadata, codes and numbers only (09 §5.4): kept as it was.
      const policies = await rows<{ body: string | null; removed_by: unknown }>(
        `SELECT c.body, c.removed_by FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE e.slot = $1 AND e.type = 'slot.policy_set' AND c.path = 'policy'`,
        [diary],
      );
      expect(policies.length).toBeGreaterThan(0);
      for (const p of policies) {
        expect(p.removed_by).toBeNull();
        expect(JSON.parse(p.body as string)).toMatchObject({ policy_version: 1 });
      }
      // The four: its row executed, the slot ID used, the numbering floor.
      expect(
        await rows("SELECT kind, state, due_at, slot_id, closed_by FROM deletions WHERE id = $1", [
          r.deletion.id,
        ]),
      ).toEqual([
        { kind: "slot", state: "executed", due_at: due, slot_id: diary, closed_by: null },
      ]);
      expect(await rows("SELECT slot_id, max_table, max_rule FROM deleted_slot_ids")).toEqual([
        { slot_id: diary, max_table: tables.at(-1), max_rule: null },
      ]);
      expect(await registered(r.deletion.id)).toBe("executed");
      // The other slot as it was; a new slot of the name numbered above the slot's tables.
      expect(await slotId("ledger")).toBe(ledger);
      await schemaDraft(s.store, ctx(), {
        document: { slot: "diary", base_version: null, timezone: "UTC", tables: [NOTES] },
      });
      const again = await slotId("diary");
      expect(again).not.toBe(diary);
      const [next] = await tablesOf(again);
      expect(Number(next?.slice(1))).toBeGreaterThan(Number(tables.at(-1)?.slice(1)));
      await replaysTheSame();
      // Nothing left to carry out.
      expect(await run(at(due, DAY))).toEqual({ executed: [], failed: [] });
    },
    T,
  );

  it(
    "a held privacy deletion of the slot is carried out with it, before its heldUntil; the key gone",
    async () => {
      const diary = await slotId("diary");
      await note("rain", "it rained all day");
      const p = await privacy("it rained all day");
      const r = await deleteWhole(diary);
      const due = r.deletion.expires_at;
      const entryOf = async () =>
        (await anchor.read(TENANT as never)).deletions.find((e) => e.deletion === p.deletion.id);
      const entry = await entryOf();
      if (entry === undefined) throw new Error("no registry entry");
      await anchor.putDeletion(TENANT as never, { ...entry, heldUntil: at(due, DAY) as never });
      // The privacy deletion is due long before the slot's, and waits.
      expect(await run(p.deletion.expires_at)).toEqual({ executed: [], failed: [] });
      const done = await run(due);
      expect(done.failed).toEqual([]);
      expect(done.executed.map((x) => x.id)).toEqual([r.deletion.id]);
      expect(await stateOf(p.deletion.id)).toBe("executed");
      const after = await entryOf();
      expect(after?.state).toBe("executed");
      expect(after).not.toHaveProperty("heldUntil");
    },
    T,
  );

  it(
    "a privacy deletion of the slot still pending is carried out with it: listed executed, no tombstone of its own, executed in the table and the register; a cancelled one listed cancelled",
    async () => {
      const diary = await slotId("diary");
      await note("rain", "it rained all day");
      await note("sun", "the sun came out");
      const p = await privacy("it rained all day");
      const q = await privacy("the sun came out");
      await cancelDeletion(s.store, anchor, ctx(), {
        id: q.deletion.id,
        request: { content: `cancel ${q.deletion.id}` },
      });
      expect(await stateOf(q.deletion.id)).toBe("cancelled");
      const r = await deleteWhole(diary);
      // Carried out before the privacy deletion's own due time comes round: called with the
      // whole slot's due time only, as the scan does for it.
      const due = r.deletion.expires_at;
      expect(Date.parse(p.deletion.expires_at)).toBeLessThan(Date.parse(due));
      const done = await executeSlotDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: r.deletion.id,
        now: due,
        ifDueBy: due,
      });
      const tomb = await lastSeq();
      expect(done).toEqual({ execution: "executed", seq: tomb, alsoExecuted: [p.deletion.id] });
      const ev = await eventAt(tomb);
      expect(ev.blocks["deletions/0"]).toEqual({
        deletion: p.deletion.id,
        kind: "privacy",
        seq: p.seq,
        due_at: p.deletion.expires_at,
        state: "executed",
      });
      expect(ev.blocks["deletions/1"]).toEqual({
        deletion: q.deletion.id,
        kind: "privacy",
        seq: q.seq,
        due_at: q.deletion.expires_at,
        state: "cancelled",
      });
      expect(
        await rows<{ n: unknown }>(
          "SELECT count(*)::int AS n FROM log_events WHERE type = 'deletion.executed'",
        ),
      ).toEqual([{ n: 1 }]);
      expect(
        await rows("SELECT id, state, closed_by FROM deletions WHERE kind = 'privacy' ORDER BY id"),
      ).toEqual(
        [
          { id: p.deletion.id, state: "executed", closed_by: r.deletion.id },
          { id: q.deletion.id, state: "cancelled", closed_by: r.deletion.id },
        ].sort((a, b) => (a.id < b.id ? -1 : 1)),
      );
      expect(await registered(r.deletion.id)).toBe("executed");
      expect(await registered(p.deletion.id)).toBe("executed");
      // The scan later finds nothing of either due.
      expect(await run(at(due, DAY))).toEqual({ executed: [], failed: [] });
      await replaysTheSame();
    },
    T,
  );

  it(
    "the read records: a read of the slot only goes; a read of both slots keeps its other slot's part",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      const sRow = (await note("rain", "it rained")).ops[0].target.row as string;
      const kRow = (await spend("12")).ops[0].target.row as string;
      const [mine] = await tablesOf(diary);
      const [theirs] = await tablesOf(ledger);
      // As reads would leave them (../../kernel/src/audit/reads.ts).
      await s.store.write(async (tx) => {
        const read = (id: string, slot: string | null, table: string | null, op: string) =>
          tx.query(
            `INSERT INTO read_log (read_id, actor, at, pos, operation, slot_id, table_id)
             VALUES ($1, $2, '2026-12-01T09:00:00.000Z', 1, $5, $3, $4)`,
            [id, USER, slot, table, op],
          );
        const row = (id: string, k: number, table: string, target: string) =>
          tx.query(
            "INSERT INTO read_log_rows (read_id, k, table_id, target, ver_op) VALUES ($1, $2, $3, $4, 1)",
            [id, k, table, target],
          );
        await read("rd_a", diary, mine as string, "query");
        await row("rd_a", 0, mine as string, sRow);
        await read("rd_b", null, null, "sql");
        await row("rd_b", 0, mine as string, sRow);
        await row("rd_b", 1, theirs as string, kRow);
      });
      const r = await deleteWhole(diary);
      await run(r.deletion.expires_at);
      expect(await rows("SELECT read_id FROM read_log ORDER BY read_id")).toEqual([
        { read_id: "rd_b" },
      ]);
      expect(await rows("SELECT read_id, table_id, target FROM read_log_rows")).toEqual([
        { read_id: "rd_b", table_id: theirs, target: kRow },
      ]);
    },
    T,
  );

  it(
    "read records the operations leave: a read of the slot only goes; a sql read of both, the other's table empty, keeps its record and the other slot's last read",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      await note("rain", "it rained");
      // ledger.spend has no row: the sql read records rows of diary's table only. It is the last
      // read of ledger's `sv`, a read of ledger alone before it.
      await query(s.store, ctx(), { table: "ledger.spend" });
      await query(s.store, ctx(), { table: "diary.notes" });
      await sql(s.store, ctx(), {
        sql: "SELECT what FROM diary.notes UNION ALL SELECT amount FROM ledger.spend",
      });
      await flushReads(
        s.store,
        createOpsContext({ ...ctxFields(), actor: "system", task: null, trigger: "flushReads" }),
      );
      const reads = await rows<{ read_id: string; operation: string; slot_id: string | null }>(
        "SELECT read_id, operation, slot_id FROM read_log ORDER BY n",
      );
      expect(reads.map((x) => [x.operation, x.slot_id])).toEqual([
        ["query", ledger],
        ["query", diary],
        ["sql", null],
      ]);
      const [theirs, mine, both] = reads.map((x) => x.read_id);
      expect(
        await rows("SELECT target, kind, read_id FROM last_read WHERE kind = 'sv' ORDER BY target"),
      ).toEqual(
        [
          { target: diary, kind: "sv", read_id: both },
          { target: ledger, kind: "sv", read_id: both },
        ].sort((a, b) => (a.target < b.target ? -1 : 1)),
      );
      expect(
        await rows("SELECT DISTINCT read_id FROM read_log_rows WHERE read_id = $1", [both]),
      ).toEqual([{ read_id: both }]);
      const dropped = await tablesOf(diary);
      const r = await deleteWhole(diary);
      await run(r.deletion.expires_at);
      // Only the read of diary alone goes; the sql read stays, with nothing of diary.
      expect(await rows("SELECT read_id FROM read_log ORDER BY n")).toEqual([
        { read_id: theirs },
        { read_id: both },
      ]);
      expect(mine).toBeDefined();
      expect(await rows("SELECT 1 FROM read_log_rows WHERE table_id = ANY($1)", [dropped])).toEqual(
        [],
      );
      // The other slot's read history as it was: its `sv` last read, whichever read gave it.
      expect(
        await rows("SELECT target, kind, read_id FROM last_read ORDER BY kind, target"),
      ).toEqual([{ target: ledger, kind: "sv", read_id: both }]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "reads of the slot only with no slot asked for (a connection whose range is the slot): pending, sources' list and search go with it; the user's, over both slots, stay",
    async () => {
      const diary = await slotId("diary");
      await note("rain", "it rained all day");
      const c = (await issueConnection(s.store, ctx(), {
        name: "diary agent",
        scopes: ["saveslot.read"],
        slots: [diary],
        via: "token",
      } as never)) as Any;
      const agent = createOpsContext({
        ...ctxFields(),
        actor: c.id,
        visibility: { kind: "scoped", slots: [{ slot: diary }] },
      });
      await pendingItems(s.store, agent, {});
      await sources(s.store, agent, { mode: "list" });
      await sources(s.store, agent, { mode: "search", q: "rained" });
      // The user's, over both slots: kept, less what is of diary.
      await pendingItems(s.store, ctx(), {});
      await sources(s.store, ctx(), { mode: "list" });
      await flushReads(
        s.store,
        createOpsContext({ ...ctxFields(), actor: "system", task: null, trigger: "flushReads" }),
      );
      const recorded = await rows<{ actor: string; operation: string; slot_id: string | null }>(
        "SELECT actor, operation, slot_id FROM read_log ORDER BY n",
      );
      expect(recorded.map((x) => [x.actor === c.id, x.operation, x.slot_id])).toEqual([
        [true, "pending", diary],
        [true, "sources", diary],
        [true, "sources", diary],
        [false, "pending", null],
        [false, "sources", null],
      ]);
      const r = await deleteWhole(diary);
      await run(r.deletion.expires_at);
      expect(await rows("SELECT actor, operation FROM read_log ORDER BY n")).toEqual([
        { actor: USER, operation: "pending" },
        { actor: USER, operation: "sources" },
      ]);
    },
    T,
  );

  it(
    "reads recorded with no slot before 0.6.0: an ambiguous lookup's of the slot only goes, one of both loses the slot from its shape; pending's and sources' stay as they were",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      const mine = await tablesOf(diary);
      const [theirs] = await tablesOf(ledger);
      // As 0.5.x recorded them (../../kernel/src/read/lookup.ts, pending.ts, sources.ts then): no
      // slot, the shape as it stood; an ambiguous lookup is recorded as `catalog`.
      const shape = (x: unknown) => JSON.stringify(x);
      await s.store.write(async (tx) => {
        const read = (id: string, op: string, sh: string) =>
          tx.query(
            `INSERT INTO read_log (read_id, actor, task, at, pos, operation, slot_id, shape)
             VALUES ($1, $2, 'tidy', '2026-11-05T03:00:00.000Z', 1, $3, NULL, $4)`,
            [id, USER, op, sh],
          );
        await read("rd_lookup_one", "catalog", shape({ slots: [diary], tables: [...mine].sort() }));
        await read(
          "rd_lookup_two",
          "catalog",
          shape({ slots: [diary, ledger].sort(), tables: [...mine, theirs].sort() }),
        );
        await read(
          "rd_pending",
          "pending",
          shape({ list: true, slot: null, status: "open", type: null }),
        );
        await read("rd_sources", "sources", shape({ mode: "list" }));
      });
      const r = await deleteWhole(diary);
      await run(r.deletion.expires_at);
      expect(
        await rows("SELECT read_id, operation, task, shape FROM read_log ORDER BY read_id"),
      ).toEqual([
        {
          read_id: "rd_lookup_two",
          operation: "catalog",
          task: "tidy",
          shape: shape({ slots: [ledger], tables: [theirs] }),
        },
        {
          read_id: "rd_pending",
          operation: "pending",
          task: "tidy",
          shape: shape({ list: true, slot: null, status: "open", type: null }),
        },
        {
          read_id: "rd_sources",
          operation: "sources",
          task: "tidy",
          shape: shape({ mode: "list" }),
        },
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a catalog read of both slots stays, its shape without the slot's ID and its tables' IDs",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      await catalog(s.store, ctx(), {});
      await flushReads(
        s.store,
        createOpsContext({ ...ctxFields(), actor: "system", task: null, trigger: "flushReads" }),
      );
      const before = await rows<{ read_id: string; slot_id: string | null; shape: string }>(
        "SELECT read_id, slot_id, shape FROM read_log WHERE operation = 'catalog'",
      );
      expect(before).toHaveLength(1);
      expect(before[0]?.slot_id).toBeNull();
      const was = JSON.parse(before[0]?.shape as string);
      expect(was.slots).toEqual([diary, ledger].sort());
      const theirs = await tablesOf(ledger);
      const r = await deleteWhole(diary);
      await run(r.deletion.expires_at);
      expect(await rows("SELECT read_id, shape FROM read_log WHERE operation = 'catalog'")).toEqual(
        [
          {
            read_id: before[0]?.read_id,
            shape: JSON.stringify({ ...was, slots: [ledger], tables: theirs }),
          },
        ],
      );
    },
    T,
  );

  it(
    "lists of items and of sources over both slots stay, their shape without the slot's ID; over the slot and nothing else, they go",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      const flush = () =>
        flushReads(
          s.store,
          createOpsContext({ ...ctxFields(), actor: "system", task: null, trigger: "flushReads" }),
        );
      await pending(s.store, ctx(), {});
      await sources(s.store, ctx(), { mode: "list" } as never);
      await sources(s.store, ctx(), { mode: "search", q: "tea" } as never);
      await pending(s.store, ctx(), { slot: "diary" } as never);
      await flush();
      const r = await deleteWhole(diary);
      await run(r.deletion.expires_at);
      const left = await rows<{ operation: string; slot_id: string | null; shape: string }>(
        "SELECT operation, slot_id, shape FROM read_log WHERE operation IN ('pending', 'sources') ORDER BY n",
      );
      expect(left.map((x) => ({ ...x, shape: JSON.parse(x.shape) }))).toEqual([
        {
          operation: "pending",
          slot_id: null,
          shape: { list: true, slot: null, slots: [ledger], status: "open", type: null },
        },
        { operation: "sources", slot_id: null, shape: { mode: "list", slots: [ledger] } },
        { operation: "sources", slot_id: null, shape: { mode: "search", slots: [ledger] } },
      ]);
    },
    T,
  );

  it(
    "a registry entry pending and due that the log has pending too is carried out, the registry not reconciled",
    async () => {
      const diary = await slotId("diary");
      const r = await deleteWhole(diary);
      // One write transaction: the tombstone's (a reconciliation would be another).
      const { store, o } = holding();
      o.held = false;
      expect(await run(r.deletion.expires_at, store)).toEqual({
        executed: [{ id: r.deletion.id, seq: await lastSeq() }],
        failed: [],
      });
      expect(o.writes).toBe(1);
      expect(o.bounds).toEqual([5_000, 5_000]);
    },
    T,
  );
});

describe("the drop not getting its lock (02-architecture «Dropping a table waits a bounded time»)", () => {
  it(
    "ended for a deadlock: deferred the same way, nothing changed; carried out by the next run",
    async () => {
      const diary = await slotId("diary");
      const r = await deleteWhole(diary);
      const due = r.deletion.expires_at;
      const before = await lastSeq();
      const { store, o } = holding("40P01");
      expect(await run(due, store)).toEqual({
        executed: [],
        failed: [{ id: r.deletion.id, reason: "drop_waited" }],
      });
      expect(await lastSeq()).toBe(before);
      expect(await stateOf(r.deletion.id)).toBe("pending");
      o.held = false;
      expect((await run(at(due, 60_000), store)).failed).toEqual([]);
      expect(await stateOf(r.deletion.id)).toBe("executed");
    },
    T,
  );

  it(
    "rolled back with nothing changed, deferred (drop_waited), overdue; the next run, the lock let go, carries it out",
    async () => {
      const diary = await slotId("diary");
      await note("rain", "it rained all day");
      const tables = await tablesOf(diary);
      const r = await deleteWhole(diary);
      const due = r.deletion.expires_at;
      const before = await lastSeq();
      const { store, o } = holding();
      expect(await run(due, store)).toEqual({
        executed: [],
        failed: [{ id: r.deletion.id, reason: "drop_waited" }],
      });
      // The tombstone's transaction rolled back whole: the log, the slot, its tables, the register.
      expect(o.bounds).toEqual([5_000, 5_000]);
      expect(o.writes).toBe(1);
      expect(await lastSeq()).toBe(before);
      expect(await stateOf(r.deletion.id)).toBe("pending");
      expect(await rows("SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
        { frozen_by: r.deletion.id },
      ]);
      expect(await physicalOf(tables)).not.toEqual([]);
      expect(await rows("SELECT 1 FROM deleted_slot_ids")).toEqual([]);
      expect(await registered(r.deletion.id)).toBe("pending");
      const later = at(due, 60_000);
      expect(await s.store.read((tx) => overdueDeletions(tx, later))).toEqual([
        { id: r.deletion.id, kind: "slot", slotId: diary, dueAt: due },
      ]);
      // A minute later, the lock let go.
      o.held = false;
      expect((await run(later, store)).executed.map((x) => x.id)).toEqual([r.deletion.id]);
      expect(await physicalOf(tables)).toEqual([]);
      expect(await registered(r.deletion.id)).toBe("executed");
      expect(await s.store.read((tx) => overdueDeletions(tx, later))).toEqual([]);
      await replaysTheSame();
    },
    T,
  );
});

describe('immediately (03-deletion «Deleting a whole slot», "Immediately")', () => {
  it(
    "due at the instant of confirmation and carried out at once: execution executed, no name, no cancel_with, the states after it",
    async () => {
      const diary = await slotId("diary");
      await note("rain", "it rained all day");
      const tables = await tablesOf(diary);
      const r = (await deleteWhole(diary, { immediate: true })) as Any;
      const confirmedAt = (await eventAt(r.seq)).header.at;
      expect(r.execution).toBe("executed");
      expect(r.slot).toEqual({ slot_id: diary });
      expect(r.deletion).toEqual({ id: r.deletion.id, expires_at: confirmedAt });
      expect(Object.keys(r).slice(0, 5)).toEqual(["deletion", "seq", "kind", "slot", "execution"]);
      expect(await stateOf(r.deletion.id)).toBe("executed");
      expect(await registered(r.deletion.id)).toBe("executed");
      expect(await physicalOf(tables)).toEqual([]);
      const tomb = await lastSeq();
      expect((await eventAt(tomb)).blocks.confirmed).toEqual({ seq: r.seq, due_at: confirmedAt });
      // The states read after the tombstone: physically erased.
      expect(r.states.find((x: Any) => x.place === "store")?.state).toBe("physically_deleted");
      await replaysTheSame();
    },
    T,
  );

  it(
    "deferred when the drop does not get its lock: the confirmation stands, execution deferred, the name given, no cancel_with, told to onDeferred; the next run carries it out",
    async () => {
      const diary = await slotId("diary");
      await note("rain", "it rained all day");
      const { store } = holding();
      const told: unknown[] = [];
      const r = (await deleteWhole(diary, {
        immediate: true,
        store,
        onDeferred: (why, error) => told.push([why, error]),
      })) as Any;
      expect(r.execution).toBe("deferred");
      expect(r.slot).toEqual({ slot_id: diary, name: "diary" });
      expect(r.deletion.cancel_with).toBeUndefined();
      expect(told).toEqual([["drop_waited", undefined]]);
      expect(await stateOf(r.deletion.id)).toBe("pending");
      expect(await registered(r.deletion.id)).toBe("pending");
      // Overdue from its confirmation; the scan carries it out.
      expect(
        (await s.store.read((tx) => overdueDeletions(tx, r.deletion.expires_at))).map((x) => x.id),
      ).toEqual([r.deletion.id]);
      expect((await run(at(r.deletion.expires_at, 60_000))).executed.map((x) => x.id)).toEqual([
        r.deletion.id,
      ]);
    },
    T,
  );

  it(
    "carried out, then the read after it fails: no error of a confirmation that is committed, execution deferred, told to onDeferred; its replay says executed",
    async () => {
      const diary = await slotId("diary");
      const gone = new Error("the connection is gone");
      let executed = false;
      const store = new Proxy(s.store, {
        get(target, k) {
          if (k === "read" && executed)
            return async () => {
              throw gone;
            };
          const v = Reflect.get(target, k);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      const { binding } = await preview(diary);
      const told: unknown[] = [];
      const o = { binding, handle: "dc_whole", immediate: true } as const;
      const r = (await confirmSlotDeletion(store, anchor, ctx(), {
        ...o,
        onExecuted: () => {
          executed = true;
        },
        onDeferred: (why, error) => told.push([why, error]),
      })) as Any;
      expect(executed).toBe(true);
      expect(r.execution).toBe("deferred");
      expect(told).toEqual([["error", gone]]);
      expect(await stateOf(r.deletion.id)).toBe("executed");
      expect(await confirmSlotDeletion(s.store, anchor, ctx(), o)).toMatchObject({
        replayed: true,
        execution: "executed",
      });
    },
    T,
  );

  it(
    "its register entry still intent (the confirming process not yet past its commit): another process's due run neither reports it nor carries it out up to 15 minutes after the confirmation; past them it moves the entry to pending and carries it out",
    async () => {
      const diary = await slotId("diary");
      // The confirming process's move to pending after its commit not made (yet): the entry
      // stays intent, the confirmation committed, due at once; its own execution deferred.
      const stuck: AnchorStore = new Proxy(anchor, {
        get(target, k) {
          if (k === "putDeletion")
            return async (t: never, e: { state: string }) => {
              if (e.state === "pending") throw new Error("not yet");
              return target.putDeletion(t, e as never);
            };
          const v = Reflect.get(target, k);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      const { store } = holding();
      const { binding } = await preview(diary);
      const r = (await confirmSlotDeletion(store, stuck, ctx(), {
        binding,
        handle: "dc_whole",
        immediate: true,
      })) as Any;
      expect(r.execution).toBe("deferred");
      expect(await registered(r.deletion.id)).toBe("intent");
      const later = at(r.deletion.expires_at, 60_000);
      expect(await run(later)).toEqual({ executed: [], failed: [] });
      expect(await run(at(r.deletion.expires_at, 15 * 60_000))).toEqual({
        executed: [],
        failed: [],
      });
      expect(await stateOf(r.deletion.id)).toBe("pending");
      expect(await registered(r.deletion.id)).toBe("intent");
      // Past the limit after its confirmation: the confirming process went down before the move;
      // the run's own reconciliation makes it, and the deletion is carried out in that run.
      const past = await run(at(r.deletion.expires_at, 15 * 60_000 + 1));
      expect(past.failed).toEqual([]);
      expect(past.executed.map((x) => x.id)).toEqual([r.deletion.id]);
      expect(await registered(r.deletion.id)).toBe("executed");
    },
    T,
  );

  it(
    "a privacy deletion of the slot pending is carried out with it",
    async () => {
      const diary = await slotId("diary");
      await note("rain", "it rained all day");
      const p = await privacy("it rained all day");
      const r = (await deleteWhole(diary, { immediate: true })) as Any;
      expect(r.execution).toBe("executed");
      expect(await stateOf(p.deletion.id)).toBe("executed");
      expect(await registered(p.deletion.id)).toBe("executed");
    },
    T,
  );

  it(
    "the schema_draft that created the slot, sent again within its window, creates a new slot of the name",
    async () => {
      const draft = {
        document: { slot: "garden", base_version: null, timezone: "UTC", tables: [NOTES] },
      };
      const c = ctx();
      const first = (await schemaDraft(s.store, c, draft)) as Any;
      const garden = await slotId("garden");
      // The same request again, before the deletion: its first receipt.
      expect(((await schemaDraft(s.store, c, draft)) as Any).slot_id).toBe(first.slot_id);
      await deleteWhole(garden, { immediate: true });
      const again = (await schemaDraft(s.store, c, draft)) as Any;
      const now = await slotId("garden");
      expect(now).toBeDefined();
      expect(now).not.toBe(garden);
      expect(again.replayed).toBeUndefined();
    },
    T,
  );

  it(
    "its replay with the same dc_ after the execution: the same deletion, execution executed now, no name; a deferred one's replay deferred, with the name, until it is carried out",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      await note("rain", "it rained all day");
      await spend("12");
      const { store, o } = holding();
      const { binding } = await preview(diary);
      const first = (await confirm(binding, { immediate: true, store })) as Any;
      expect(first.execution).toBe("deferred");
      // While deferred: deferred, the slot's name given.
      const again = (await confirm(binding, { immediate: true })) as Any;
      expect(again).toMatchObject({
        replayed: true,
        seq: first.seq,
        execution: "deferred",
        slot: { slot_id: diary, name: "diary" },
        deletion: { id: first.deletion.id, expires_at: first.deletion.expires_at },
      });
      expect(again.deletion.cancel_with).toBeUndefined();
      o.held = false;
      await run(at(first.deletion.expires_at, 60_000), store);
      // Its request key went with the slot: known by the deletion's row.
      expect(await rows("SELECT 1 FROM request_keys WHERE op = $1", [first.seq])).toEqual([]);
      const after = (await confirm(binding, { immediate: true })) as Any;
      expect(after).toMatchObject({
        replayed: true,
        seq: first.seq,
        execution: "executed",
        slot: { slot_id: diary },
        deletion: { id: first.deletion.id, expires_at: first.deletion.expires_at },
        items_closed: first.items_closed,
        items_closed_total: first.items_closed_total,
      });
      expect(after.slot.name).toBeUndefined();
      expect(await slotId("ledger")).toBe(ledger);
    },
    T,
  );

  it(
    "its replay when an earlier event's instant is later than the confirmation's now (a clock behind): still immediate, executed, no cancel_with",
    async () => {
      const diary = await slotId("diary");
      const later = "2026-12-01T11:00:02.000Z";
      const behind = "2026-12-01T11:00:00.000Z";
      await write(s.store, createOpsContext({ ...ctxFields(), now: later }), {
        sv: 1,
        ops: [{ intent: "insert", table: "ledger.spend", set: { amount: "3" } }],
      });
      const c = createOpsContext({ ...ctxFields(), now: behind });
      const { binding } = await previewSlotDeletion(s.store, c, { slot_id: diary });
      const send = () =>
        confirmSlotDeletion(s.store, anchor, createOpsContext({ ...ctxFields(), now: behind }), {
          binding,
          handle: "dc_whole",
          immediate: true,
        }) as Promise<Any>;
      const first = await send();
      expect(first.execution).toBe("executed");
      expect(first.deletion).toEqual({ id: first.deletion.id, expires_at: behind });
      // The log's instant is not the confirmation's now: the previous event's is later.
      expect((await eventAt(first.seq)).header.at).toBe(later);
      const again = await send();
      expect(again).toMatchObject({
        replayed: true,
        execution: "executed",
        slot: { slot_id: diary },
      });
      expect(again.deletion).toEqual({ id: first.deletion.id, expires_at: behind });
    },
    T,
  );

  it(
    "an immediate deletion's replay after it was carried out at once: execution executed, the items it closed with their types",
    async () => {
      const diary = await slotId("diary");
      // An open item in the slot: a draft awaiting confirmation (a schema_change item).
      const doc = {
        slot: "diary",
        base_version: 1,
        timezone: "UTC",
        tables: [NOTES],
        drop_tables: ["moods"],
      };
      await note("rain", "it rained all day");
      const d = (await schemaDraft(s.store, ctx(), { document: doc })) as Any;
      expect(d.outcome).toBe("pending");
      const { binding } = await preview(diary);
      const first = (await confirm(binding, { immediate: true })) as Any;
      expect(first.execution).toBe("executed");
      expect(first.items_closed).toEqual([{ item: d.item.id, type: "schema_change" }]);
      const again = (await confirm(binding, { immediate: true })) as Any;
      expect(again).toMatchObject({
        replayed: true,
        execution: "executed",
        slot: { slot_id: diary },
        items_closed: [{ item: d.item.id, type: "schema_change" }],
        items_closed_total: 1,
      });
    },
    T,
  );
});

describe("a deletion with its grace period, replayed after it was carried out", () => {
  it(
    "the same deletion, no name, its cancel_with as the first receipt gave it, no execution",
    async () => {
      const diary = await slotId("diary");
      const { binding } = await preview(diary);
      const first = (await confirm(binding)) as Any;
      await run(first.deletion.expires_at);
      const again = (await confirm(binding)) as Any;
      expect(again).toMatchObject({
        replayed: true,
        seq: first.seq,
        slot: { slot_id: diary },
        deletion: first.deletion,
      });
      expect(again.slot.name).toBeUndefined();
      expect(again.execution).toBeUndefined();
    },
    T,
  );
});

describe("the residue clean-up after a whole slot's tombstone (02-architecture «Physical erasure on time»)", () => {
  // 09-event-format «Deleting a whole slot», the tombstone's `apply`: the tenant-level tables it
  // deletes or changes the slot's rows of, `log_content` too; not `log_events`, `deleted_slot_ids`
  // or `principals`.
  const FIXED = [
    "affected_marks",
    "base_sources",
    "block_deps",
    "catalog",
    "counts",
    "deletion_versions",
    "deletions",
    "derived_reads",
    "entity_keys",
    "erased_stretches",
    "external_keys",
    "field_name_usage",
    "flags",
    "last_read",
    "log_content",
    "migrations",
    "partitions",
    "pending_blocks",
    "pending_entries",
    "pending_items",
    "premise_decls",
    "premise_edges",
    "read_log",
    "read_log_rows",
    "request_keys",
    "row_origins",
    "schema_versions",
    "slots",
    "sources",
    "table_activity",
  ];

  it(
    "hands the fixed set, with the other slots' tables as for any tombstone, and none of the dropped tables",
    async () => {
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      await note("rain", "it rained all day");
      const dropped = await tablesOf(diary);
      const r = await deleteWhole(diary);
      await run(r.deletion.expires_at);
      const plan = await s.store.read((tx) => planOf(tx));
      const tomb = await lastSeq();
      expect(plan?.fromSeq).toBe(tomb);
      expect(plan?.upTo).toBe(tomb);
      const kernel = (plan?.tables ?? []).filter((t) => !/^[td]_/.test(t));
      expect(kernel).toEqual([...new Set([...FIXED, ...RESIDUE_PURGED_KERNEL_TABLES])].sort());
      for (const t of ["log_events", "deleted_slot_ids", "principals"])
        expect(kernel).not.toContain(t);
      const physical = (plan?.tables ?? []).filter((t) => /^[td]_/.test(t));
      for (const t of dropped) expect(physical.some((p) => p.startsWith(`t_${t}_`))).toBe(false);
      expect(await tablesOf(ledger)).not.toEqual([]);
    },
    T,
  );

  it(
    "a privacy deletion's tombstone alone hands no table of the fixed set but those it rewrites anyway",
    async () => {
      await note("rain", "it rained all day");
      const p = await privacy("it rained all day");
      await run(p.deletion.expires_at);
      const plan = await s.store.read((tx) => planOf(tx));
      const kernel = (plan?.tables ?? []).filter((t) => !/^[td]_/.test(t));
      expect(kernel).toEqual([...RESIDUE_PURGED_KERNEL_TABLES].sort());
    },
    T,
  );
});

describe("overdueDeletions", () => {
  it("is empty with no deletion", async () => {
    expect(await s.store.read((tx) => overdueDeletions(tx, "2027-01-01T00:00:00.000Z"))).toEqual(
      [],
    );
  });

  it(
    "gives a pending whole slot's deletion from its due time on, not before; none once carried out or cancelled",
    async () => {
      const diary = await slotId("diary");
      const r = await deleteWhole(diary);
      const due = r.deletion.expires_at;
      const overdue = (when: string) => s.store.read((tx) => overdueDeletions(tx, when));
      expect(await overdue(at(due, -1))).toEqual([]);
      const one = [{ id: r.deletion.id, kind: "slot", slotId: diary, dueAt: due }];
      expect(await overdue(due)).toEqual(one);
      expect(await overdue(at(due, DAY))).toEqual(one);
      await run(due);
      expect(await overdue(at(due, DAY))).toEqual([]);
    },
    T,
  );

  it(
    "gives a privacy deletion past its due time too, with its slot, the earliest due first",
    async () => {
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "bought a lamp" }],
        ops: [{ intent: "insert", table: "ledger.spend", set: { amount: "lamp" } }],
      });
      const p = await privacy("bought a lamp");
      const diary = await slotId("diary");
      const ledger = await slotId("ledger");
      const r = await deleteWhole(diary);
      const due = r.deletion.expires_at;
      const privacyDue = p.deletion.expires_at;
      expect(Date.parse(privacyDue)).toBeLessThan(Date.parse(due));
      const overdue = (when: string) => s.store.read((tx) => overdueDeletions(tx, when));
      expect(await overdue(privacyDue)).toEqual([
        { id: p.deletion.id, kind: "privacy", slotId: ledger, dueAt: privacyDue },
      ]);
      expect(await overdue(due)).toEqual([
        { id: p.deletion.id, kind: "privacy", slotId: ledger, dueAt: privacyDue },
        { id: r.deletion.id, kind: "slot", slotId: diary, dueAt: due },
      ]);
    },
    T,
  );
});
