// The internal operation `purgeResidue` (02-architecture §4 «Contract operations and internal operations», §7 «Physical erasure on time»):
// which tables it hands the backend for the tombstones after the progress, that the progress moves
// only when the backend says done, the back-off while it is not done, and the shutdown rule.
//
// No deletion is executed in this version (`expireDeletions` is not there yet): the tombstones are
// stand-ins, a `deletion.executed` event and its `positions` block appended to the log, listing
// blocks of real writes. The backend is the real one, or a stand-in in front of it where a case
// needs an outcome it cannot be made to give (not done, a missing grant, a crash). Each case gives
// the kernel a store object of its own (a proxy of the reusable store), as an open does: what the
// kernel keeps in memory about the clean-up is kept by store object. Fictional names.

import { readFileSync } from "node:fs";
import {
  createOpsContext,
  createTenant,
  KERNEL_TABLES,
  nextRetryDelay,
  type PurgeOptions,
  type PurgeOutcome,
  PurgePermissionError,
  PurgeRunningError,
  planOf,
  RESIDUE_KERNEL_TABLES,
  RESIDUE_PURGED_KERNEL_TABLES,
  RETRY_FIRST_MS,
  RETRY_MAX_MS,
  residueStatus,
  runResidueCleanUp,
  SLOT_TOMBSTONE_RESIDUE_TABLES,
  schemaDraft,
  slotTableOf,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const NOTES = {
  name: "notes",
  kind: "base",
  description: "timeless notes",
  time: { type: "none" },
  fields: [{ name: "b", type: "text", required: true, description: "the note" }],
};
const SPEND = {
  name: "spend",
  kind: "base",
  description: "one row per expense",
  time: { type: "event", field: "date" },
  fields: [
    { name: "date", type: "date", required: true, description: "the day" },
    { name: "note", type: "text", description: "what for" },
  ],
};
const BUDGETS = {
  name: "budgets",
  kind: "base",
  description: "a budget over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "category", type: "text", required: true, description: "kind" },
    { name: "amount", type: "integer", description: "how much" },
  ],
};
const TOTALS = {
  name: "totals",
  kind: "derived",
  description: "expenses a day",
  fields: [
    { name: "date", description: "the day" },
    { name: "n", description: "how many" },
  ],
  rule: {
    sql: "SELECT date, count(note) AS n FROM spend GROUP BY date",
    time_dependency: "bucketed",
  },
};

let s: ReusableStore;
let minute = 0;
let key = 0;
const now = () => `2026-11-20T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
const system = (at: string, trigger = "purgeResidue") =>
  createOpsContext({
    tenant: TENANT,
    actor: "system",
    trigger,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 0,
    idempotency_key_window: 0,
    now: at,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx) => tx.query(q, params as never))).rows as Record<string, unknown>[];
const w = (ops: unknown[], sv = 1): Promise<Any> =>
  write(s.store, ctx(), { sv, idempotency_key: `k-${++key}`, ops });

/** The physical tables of every slot table, by slot name. */
async function physicalOf(slot: string): Promise<string[]> {
  const ids = new Set(
    (
      await rows(
        "SELECT DISTINCT c.table_id AS id FROM catalog c JOIN slots s ON s.id = c.slot_id WHERE s.name = $1",
        [slot],
      )
    ).map((r) => r["id"] as string),
  );
  return (await tables()).filter((n) => {
    const id = slotTableOf(n);
    return id !== undefined && ids.has(id);
  });
}
async function tables(): Promise<string[]> {
  return (
    await rows(
      "SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY relname",
    )
  ).map((r) => r["name"] as string);
}
const slotId = async (name: string) =>
  (await rows("SELECT id FROM slots WHERE name = $1", [name]))[0]?.["id"] as string;

/**
 * A stand-in tombstone of `slot` listing `positions`, the latest event: a `deletion.executed` head
 * event and its `positions` block. Its seq.
 */
async function tombstone(slot: string | null, positions: { seq: number; path: string }[]) {
  return s.store.write(async (tx) => {
    const seq = Number(
      (await tx.query<{ n: string }>("SELECT max(seq) + 1 AS n FROM log_events")).rows[0]?.n,
    );
    await tx.query(
      `INSERT INTO log_events (seq, header, header_hash_text, type, actor, at, op, slot)
       VALUES ($1, '{}', 'h', 'deletion.executed', 'system', '2026-11-20T04:00:00.000Z', $1, $2)`,
      [seq, slot],
    );
    await tx.query(
      "INSERT INTO log_content (seq, path, body, checksum_text) VALUES ($1, 'positions', $2, 'x')",
      [seq, JSON.stringify(positions)],
    );
    return seq;
  });
}
const progress = async () =>
  (await rows("SELECT tombstone_seq::int AS seq FROM residue_progress"))[0]?.["seq"];

type Purge = (tables: readonly string[], opts?: PurgeOptions) => Promise<PurgeOutcome>;
/**
 * A store object of its own over the reusable store (as an open gives), whose `purgeResidue` is
 * `purge` given the real one; each call's tables are kept in `calls`.
 */
function opened(
  purge?: (real: Purge, tables: readonly string[], opts?: PurgeOptions) => Promise<PurgeOutcome>,
) {
  const calls: (readonly string[])[] = [];
  const real: Purge = (t, o) => s.store.purgeResidue(t, o);
  const store = new Proxy(s.store, {
    get(target, p) {
      if (p === "purgeResidue") {
        return (t: readonly string[], o?: PurgeOptions) => {
          calls.push(t);
          return purge === undefined ? real(t, o) : purge(real, t, o);
        };
      }
      const v = Reflect.get(target, p, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  }) as TenantStore;
  return { store, calls };
}
const answering = (outcome: PurgeOutcome) => opened(async () => outcome);

/** Blocks written by the writes made in `beforeEach`: two in `ledger`, one in `other`. */
let ledgerWrite: number;
let ledgerUpdate: number;
let otherWrite: number;

beforeAll(async () => {
  s = await openReusable("saveslot-purge-progress-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  const d = (await schemaDraft(s.store, ctx(), {
    document: {
      slot: "ledger",
      base_version: null,
      timezone: "Asia/Shanghai",
      tables: [NOTES, SPEND, BUDGETS, TOTALS],
    },
  })) as Any;
  expect(d.outcome).toBe("applied");
  const o = (await schemaDraft(s.store, ctx(), {
    document: { slot: "other", base_version: null, timezone: "Asia/Shanghai", tables: [NOTES] },
  })) as Any;
  expect(o.outcome).toBe("applied");
  // A switch of other.notes before it is written: an optional field added, a new physical table;
  // the old one stays.
  const notes = (
    await rows(
      "SELECT c.table_id AS id FROM catalog c JOIN slots s ON s.id = c.slot_id WHERE s.name = 'other'",
    )
  )[0]?.["id"] as string;
  const sw = (await schemaDraft(s.store, ctx(), {
    document: {
      slot: "other",
      base_version: 1,
      timezone: "Asia/Shanghai",
      tables: [
        {
          ...NOTES,
          id: notes,
          fields: [
            { ...NOTES.fields[0], id: "f1" },
            { name: "c", type: "text", description: "more" },
          ],
        },
      ],
    },
  })) as Any;
  expect(sw).toMatchObject({ outcome: "applied", sv: 2 });
  const a = await w([{ intent: "insert", table: "ledger.notes", set: { b: "XMARK one" } }]);
  ledgerWrite = a.seq;
  await w([
    { intent: "insert", table: "ledger.spend", set: { date: "2026-11-01", note: "lunch" } },
  ]);
  await w([
    {
      intent: "insert",
      table: "ledger.budgets",
      set: { category: "food", amount: 3 },
      valid_from: "2026-11-01",
    },
  ]);
  ledgerUpdate = (
    await w([
      {
        intent: "update",
        table: "ledger.notes",
        row: a.ops[0].target.row,
        set: { b: "XMARK two" },
      },
    ])
  ).seq;
  otherWrite = (await w([{ intent: "insert", table: "other.notes", set: { b: "XMARK three" } }], 2))
    .seq;
}, T);

describe("the tables", () => {
  it("every kernel table is classified, and every table whose DDL marks content is purged", () => {
    const kernel = KERNEL_TABLES.map((t) => t.name).sort();
    expect(Object.keys(RESIDUE_KERNEL_TABLES).sort()).toEqual(kernel);
    // The format marks a column holding user content with "content" after `--`, `;` or `,`
    // (format-v1.ts); "the latest content change" is not one.
    const content = KERNEL_TABLES.filter((t) => /--(?:[^\n]*[;,])?\s*content\b/.test(t.ddl)).map(
      (t) => t.name,
    );
    expect(content.length).toBeGreaterThan(0);
    for (const n of content) expect([n, RESIDUE_KERNEL_TABLES[n]]).toEqual([n, "purge"]);
  });

  it("every kernel table is handed over after a whole slot's tombstone, or left out for a reason; every table its apply deletes from is handed over", () => {
    // 02-architecture «Physical erasure on time», «The tables handed to `purgeResidue`»; 09-event-format
    // «Deleting a whole slot», the tombstone's `apply`. A table added to the format must be put on
    // one side or the other: one keyed by a slot, a table or a read is a whole slot's to clear.
    const LEFT_OUT: Readonly<Record<string, string>> = {
      log_events: "event headers are not changed",
      principals: "a connection's range keeps the slot ID, filtered out on reads",
      deleted_slot_ids: "the tombstone adds a row of IDs and numbers only",
      meta: "local, not written by a tombstone",
      task_cursors: "local, not written by a tombstone",
      activity_last_seen: "local, principals and instants only",
      residue_progress: "local, not written by a tombstone",
    };
    const handed = new Set(SLOT_TOMBSTONE_RESIDUE_TABLES);
    for (const n of Object.keys(LEFT_OUT)) expect([n, handed.has(n)]).toEqual([n, false]);
    expect([...handed, ...Object.keys(LEFT_OUT)].sort()).toEqual(
      KERNEL_TABLES.map((t) => t.name).sort(),
    );
    // What the tombstone's apply deletes from (apply.ts `purgeSlot` and `purgeReads`), and the log's
    // blocks it empties.
    const apply = readFileSync(new URL("../../kernel/src/apply/apply.ts", import.meta.url), "utf8");
    const body = (name: string) => {
      const from = apply.indexOf(`async function ${name}(`);
      expect(from, name).toBeGreaterThan(0);
      return apply.slice(from, apply.indexOf("\n}\n", from));
    };
    const deleted = new Set(
      [body("purgeSlot"), body("purgeReads")].flatMap((b) =>
        [...b.matchAll(/DELETE FROM (\w+)/g)].map((m) => m[1] as string),
      ),
    );
    expect(deleted.size).toBeGreaterThan(20);
    for (const n of [...deleted, "log_content", "deletions", "table_activity"])
      expect([n, handed.has(n)]).toEqual([n, true]);
  });

  it(
    "every table of the store is a classified kernel table, or a slot table's physical table the plan takes with its slot",
    async () => {
      const all = await tables();
      const kernel = new Set(Object.keys(RESIDUE_KERNEL_TABLES));
      const ledger = await physicalOf("ledger");
      const other = await physicalOf("other");
      // Every table is accounted for: one more table of the store, of neither kind, fails here.
      expect(
        all.filter((n) => !kernel.has(n) && !ledger.includes(n) && !other.includes(n)),
      ).toEqual([]);
      // Version tables and the derived table in ledger; the switched table's two versions in other.
      expect(ledger.some((n) => n.endsWith("__ver"))).toBe(true);
      expect(ledger.some((n) => n.startsWith("d_"))).toBe(true);
      expect(other.some((n) => /_v1$/.test(n))).toBe(true);
      expect(other.some((n) => /_v2$/.test(n))).toBe(true);

      const { store, calls } = opened();
      await tombstone(await slotId("ledger"), [{ seq: ledgerWrite, path: "fields/f1/0" }]);
      expect(await runResidueCleanUp(store, system(now()))).toMatchObject({ outcome: "done" });
      expect([...(calls[0] ?? [])].sort()).toEqual(
        [...RESIDUE_PURGED_KERNEL_TABLES.filter((n) => all.includes(n)), ...ledger].sort(),
      );
    },
    T,
  );

  it(
    "a tombstone of no slot, or listing a block of an event of no slot, takes every slot's tables",
    async () => {
      const all = await tables();
      const every = [...(await physicalOf("ledger")), ...(await physicalOf("other"))];
      const kernel = RESIDUE_PURGED_KERNEL_TABLES.filter((n) => all.includes(n));
      const { store, calls } = answering({ ok: true });
      await tombstone(null, [{ seq: ledgerWrite, path: "fields/f1/0" }]);
      await runResidueCleanUp(store, system(now()));
      expect([...(calls[0] ?? [])].sort()).toEqual([...kernel, ...every].sort());
      // The genesis event belongs to no slot.
      await tombstone(await slotId("ledger"), [{ seq: 1, path: "target" }]);
      await runResidueCleanUp(store, system(now()));
      expect([...(calls[1] ?? [])].sort()).toEqual([...kernel, ...every].sort());
    },
    T,
  );

  it(
    "a physical table no catalog row names any more (its slot removed since): taken all the same",
    async () => {
      const orphan = `t_${"9".repeat(26)}_v1`;
      await s.store.write((tx) => tx.exec(`CREATE TABLE ${orphan} (id text)`));
      try {
        await tombstone(await slotId("ledger"), [{ seq: ledgerWrite, path: "fields/f1/0" }]);
        const plan = await s.store.read((tx) => planOf(tx));
        expect(plan?.tables).toContain(orphan);
      } finally {
        await s.store.write((tx) => tx.exec(`DROP TABLE ${orphan}`));
      }
    },
    T,
  );
});

describe("the progress", () => {
  it(
    "nothing after the progress: the backend is not called",
    async () => {
      const { store, calls } = opened();
      expect(await runResidueCleanUp(store, system(now()))).toEqual({ outcome: "nothing" });
      expect(calls).toEqual([]);
      expect(await progress()).toBeUndefined();
    },
    T,
  );

  it(
    "done: the progress moves to the last tombstone, and the next run has nothing to do",
    async () => {
      const ledger = await slotId("ledger");
      const t1 = await tombstone(ledger, [{ seq: ledgerWrite, path: "fields/f1/0" }]);
      const t2 = await tombstone(ledger, [{ seq: ledgerUpdate, path: "fields/f1/0" }]);
      const { store, calls } = opened();
      expect(await runResidueCleanUp(store, system(now()))).toMatchObject({
        outcome: "done",
        upTo: t2,
      });
      expect(t1).toBeLessThan(t2);
      expect(calls.length).toBe(1);
      expect(await progress()).toBe(t2);
      expect(await runResidueCleanUp(store, system(now()))).toEqual({ outcome: "nothing" });
      expect(calls.length).toBe(1);
    },
    T,
  );

  it(
    "not done: the progress does not move, from the first tombstone after it",
    async () => {
      const ledger = await slotId("ledger");
      const t1 = await tombstone(ledger, [{ seq: ledgerWrite, path: "fields/f1/0" }]);
      await tombstone(ledger, [{ seq: ledgerUpdate, path: "fields/f1/0" }]);
      // Each reason kept with what tells the operator more: the holders, the view, the step.
      const holders = [{ kind: "session", database: "elsewhere", pid: 7 }] as const;
      for (const [outcome, detail] of [
        [{ ok: false, why: "snapshot_timeout", holders }, { holders }],
        [
          { ok: false, why: "horizon_unreadable", view: "pg_prepared_xacts", sqlState: "42501" },
          { view: "pg_prepared_xacts", sqlState: "42501" },
        ],
        [{ ok: false, why: "lock_timeout", step: "rewrite" }, { step: "rewrite" }],
      ] as const) {
        const { store } = answering(outcome);
        const at = now();
        expect(await runResidueCleanUp(store, system(at))).toMatchObject({
          outcome: "not_done",
          why: outcome.why,
          ...detail,
          fromSeq: t1,
          at,
        });
        expect(await progress()).toBeUndefined();
        expect(residueStatus(store)).toMatchObject({ why: outcome.why, ...detail, fromSeq: t1 });
      }
    },
    T,
  );

  it(
    "a progress behind: every tombstone after it is done again, in one run",
    async () => {
      const ledger = await slotId("ledger");
      const t1 = await tombstone(ledger, [{ seq: ledgerWrite, path: "fields/f1/0" }]);
      const t2 = await tombstone(await slotId("other"), [{ seq: otherWrite, path: "fields/f1/0" }]);
      const t3 = await tombstone(ledger, [{ seq: ledgerUpdate, path: "fields/f1/0" }]);
      await s.store.write((tx) =>
        tx.query("INSERT INTO residue_progress (id, tombstone_seq) VALUES (1, $1)", [t1]),
      );
      const { store, calls } = answering({ ok: true });
      expect(await runResidueCleanUp(store, system(now()))).toMatchObject({
        outcome: "done",
        upTo: t3,
      });
      // From t2 on: the other slot's tables are taken (t2), as well as ledger's (t3).
      const taken = calls[0] ?? [];
      for (const n of [...(await physicalOf("other")), ...(await physicalOf("ledger"))])
        expect(taken).toContain(n);
      expect(await progress()).toBe(t3);
      // The progress lost (the (c) table emptied): all of them again.
      await s.store.write((tx) => tx.query("DELETE FROM residue_progress"));
      const again = answering({ ok: false, why: "snapshot_timeout", holders: [] });
      expect(await runResidueCleanUp(again.store, system(now()))).toMatchObject({ fromSeq: t1 });
      expect(t2).toBeGreaterThan(t1);
    },
    T,
  );

  it(
    "a statement that fails throws, the progress does not move, and the next open does it all again",
    async () => {
      const ledger = await slotId("ledger");
      await tombstone(ledger, [{ seq: ledgerWrite, path: "fields/f1/0" }]);
      const t2 = await tombstone(ledger, [{ seq: ledgerUpdate, path: "fields/f1/0" }]);
      const crashed = opened(async () => {
        throw new Error("the worker ended");
      });
      await expect(runResidueCleanUp(crashed.store, system(now()))).rejects.toThrow(
        "the worker ended",
      );
      expect(await progress()).toBeUndefined();
      // Opened again: the clean-up runs at the open, with the same tables, on the real backend.
      const reopened = opened();
      expect(await runResidueCleanUp(reopened.store, system(now(), "openTenant"))).toMatchObject({
        outcome: "done",
        upTo: t2,
      });
      expect(reopened.calls).toEqual(crashed.calls);
      expect(await progress()).toBe(t2);
    },
    T,
  );

  it(
    "a missing grant: not done, purge_permission naming what is missing, no time to try again; the backend not asked again on this store",
    async () => {
      const t1 = await tombstone(await slotId("ledger"), [
        { seq: ledgerWrite, path: "fields/f1/0" },
      ]);
      const { store, calls } = opened(async () => {
        throw new PurgePermissionError("not in place here", "grants", {
          missing: ["pg_maintain", "wal_recycle"],
        });
      });
      const refused = {
        outcome: "not_done",
        why: "purge_permission",
        step: "grants",
        missing: ["pg_maintain", "wal_recycle"],
        fromSeq: t1,
        nextAt: null,
      };
      expect(await runResidueCleanUp(store, system(now()))).toMatchObject(refused);
      // Asked again on the same store object: the same, the backend not called.
      expect(await runResidueCleanUp(store, system(now()))).toMatchObject(refused);
      expect(calls).toHaveLength(1);
      expect(await progress()).toBeUndefined();
      // Opened again (a new store object): asked afresh.
      const reopened = opened(async () => ({ ok: true }));
      expect(await runResidueCleanUp(reopened.store, system(now()))).toMatchObject({
        outcome: "done",
      });
    },
    T,
  );

  it(
    "the progress only moves forward: a run planned to a lower tombstone, ending last, leaves it at the higher",
    async () => {
      const ledger = await slotId("ledger");
      const t1 = await tombstone(ledger, [{ seq: ledgerWrite, path: "fields/f1/0" }]);
      // A: planned up to t1, held in the backend until B is done.
      let release = () => {};
      const held = new Promise<void>((f) => {
        release = f;
      });
      const a = opened(async () => {
        await held;
        return { ok: true };
      });
      const first = runResidueCleanUp(a.store, system(now()));
      await expect.poll(() => a.calls.length).toBe(1);
      // A tombstone lands; B, another store object (another process), cleans up to it.
      const t2 = await tombstone(ledger, [{ seq: ledgerUpdate, path: "fields/f1/0" }]);
      const b = opened(async () => ({ ok: true }));
      expect(await runResidueCleanUp(b.store, system(now()))).toMatchObject({
        outcome: "done",
        upTo: t2,
      });
      expect(await progress()).toBe(t2);
      release();
      expect(await first).toMatchObject({ outcome: "done", upTo: t1 });
      expect(await progress()).toBe(t2);
    },
    T,
  );

  it(
    "another clean-up on the backend, through another store object: running, nothing done",
    async () => {
      await tombstone(await slotId("ledger"), [{ seq: ledgerWrite, path: "fields/f1/0" }]);
      const { store } = opened(async () => {
        throw new PurgeRunningError();
      });
      expect(await runResidueCleanUp(store, system(now()))).toEqual({ outcome: "running" });
      expect(await progress()).toBeUndefined();
    },
    T,
  );

  it(
    "one at a time on a store: a second call while one runs does nothing",
    async () => {
      await tombstone(await slotId("ledger"), [{ seq: ledgerWrite, path: "fields/f1/0" }]);
      let release = () => {};
      const held = new Promise<void>((f) => {
        release = f;
      });
      const { store, calls } = opened(async () => {
        await held;
        return { ok: true };
      });
      const first = runResidueCleanUp(store, system(now()));
      await new Promise((f) => setTimeout(f, 50));
      expect(await runResidueCleanUp(store, system(now()))).toEqual({ outcome: "running" });
      release();
      expect(await first).toMatchObject({ outcome: "done" });
      expect(calls.length).toBe(1);
    },
    T,
  );

  it("refused outside the background tasks", async () => {
    await expect(runResidueCleanUp(s.store, system(now(), "flushReads"))).rejects.toMatchObject({
      code: "internal",
    });
  });
});

describe("the back-off", () => {
  it("1 minute, doubling, at most 1 hour", () => {
    const waits: number[] = [];
    let d: number | null = null;
    for (let i = 0; i < 9; i++) {
      d = nextRetryDelay(d);
      waits.push(d / 60_000);
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 32, 60, 60, 60]);
    expect([RETRY_FIRST_MS, RETRY_MAX_MS]).toEqual([60_000, 3_600_000]);
  });

  it(
    "each run not done waits twice as long, from its own moment; one done clears it; a new store starts afresh",
    async () => {
      const t1 = await tombstone(await slotId("ledger"), [
        { seq: ledgerWrite, path: "fields/f1/0" },
      ]);
      let outcome: PurgeOutcome = { ok: false, why: "snapshot_timeout", holders: [] };
      const { store } = opened(async () => outcome);
      const base = Date.parse("2026-11-21T00:00:00.000Z");
      const at = (ms: number) => new Date(base + ms).toISOString();
      let clock = 0;
      const nexts: number[] = [];
      for (let i = 0; i < 8; i++) {
        const r = (await runResidueCleanUp(store, system(at(clock)))) as Any;
        expect(r).toMatchObject({ outcome: "not_done", fromSeq: t1, at: at(clock) });
        const wait = Date.parse(r.nextAt) - (base + clock);
        nexts.push(wait / 60_000);
        clock += wait;
      }
      expect(nexts).toEqual([1, 2, 4, 8, 16, 32, 60, 60]);
      // A store object of its own (an open): from 1 minute again.
      const fresh = opened(async () => outcome);
      const r = (await runResidueCleanUp(fresh.store, system(at(clock)))) as Any;
      expect(Date.parse(r.nextAt) - (base + clock)).toBe(60_000);
      outcome = { ok: true };
      expect(await runResidueCleanUp(store, system(at(clock)))).toMatchObject({ outcome: "done" });
      expect(residueStatus(store)).toBeUndefined();
    },
    T,
  );
});

describe("shutdown", () => {
  it(
    "aborted before it starts: the backend is not called, the progress does not move",
    async () => {
      await tombstone(await slotId("ledger"), [{ seq: ledgerWrite, path: "fields/f1/0" }]);
      const { store, calls } = opened();
      const stop = new AbortController();
      stop.abort();
      expect(await runResidueCleanUp(store, system(now()), { signal: stop.signal })).toEqual({
        outcome: "stopped",
      });
      expect(calls).toEqual([]);
      expect(await progress()).toBeUndefined();
    },
    T,
  );

  it(
    "aborted while the backend runs: stopped, the progress does not move, nothing kept for the reminder",
    async () => {
      await tombstone(await slotId("ledger"), [{ seq: ledgerWrite, path: "fields/f1/0" }]);
      const stop = new AbortController();
      // The real backend, aborted as its call starts: it runs none of its steps after the check.
      const { store, calls } = opened((real, t, o) => {
        stop.abort();
        return real(t, o);
      });
      expect(await runResidueCleanUp(store, system(now()), { signal: stop.signal })).toEqual({
        outcome: "stopped",
      });
      expect(calls.length).toBe(1);
      expect(await progress()).toBeUndefined();
      expect(residueStatus(store)).toBeUndefined();
      // Not stopped, the next run does it.
      expect(await runResidueCleanUp(store, system(now()))).toMatchObject({ outcome: "done" });
    },
    T,
  );
});
