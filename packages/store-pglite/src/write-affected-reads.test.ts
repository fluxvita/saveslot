// The impact query of a write on PGlite (docs/zh-CN/spec/03-data-model/02-integrity-and-records.md
// «Querying the reads a correction affects»; 04-contract §5.1 `affected_reads`): a correction, a
// revoke and a value change on a state table count the earlier reads they reach, by reason, leaving
// out the read the write's own `ver` came from; an update on an event table triggers nothing. Each
// read reached is marked on each target (`affected_marks`): the reading connection's later reads
// show `possibly_affected` there, with one reason, until the value holds again.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendOperation,
  applyEvents,
  cancelDeletion,
  compileNewSlot,
  confirmDeletion,
  createOpsContext,
  createTenant,
  eventsOf,
  executeDeletion,
  loadRsql,
  lookup,
  previewDeletion,
  query,
  resolve,
  sql,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { createSlotEvents, MARK_CAP, recordMarks, SLOT } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const A = `u_${"1".repeat(26)}`;
const B = `u_${"2".repeat(26)}`;

const DOCUMENT = {
  slot: "health",
  base_version: null,
  timezone: "UTC",
  tables: [
    {
      name: "runs",
      kind: "base",
      description: "one row per run",
      time: { type: "event", field: "day" },
      fields: [
        { name: "day", type: "date", required: true, description: "the day" },
        { name: "km", type: "integer", description: "distance" },
        { name: "note", type: "text", description: "a note" },
      ],
    },
    {
      name: "budgets",
      kind: "base",
      description: "a budget over time",
      time: { type: "state", granularity: "date" },
      fields: [
        { name: "category", type: "text", required: true, description: "category" },
        { name: "amount", type: "integer", description: "amount" },
      ],
      entity_key: ["category"],
    },
  ],
};

let s: ReusableStore;
let minute = 0;
const ctx = (actor: string = A, task: string | null = null, more: object = {}) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-05T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
    ...more,
  });
/** The web viewer's session: the user principal, its reads not recorded (13-web-viewer/02-sessions §1). */
const web = (actor: string) => ctx(actor, null, { reads_unrecorded: true });

type Receipt = {
  seq: number;
  ops: { target: { row?: string; entity?: string }; ver: string }[];
  affected_reads?: {
    count: number;
    by_reason: Record<string, number>;
    covered_since: string;
    possible?: number;
    not_covered: string[];
  };
  omitted?: string[];
};
const writing = async (ops: unknown[], as = A, more: object = {}) => {
  try {
    return (await write(s.store, ctx(as), { sv: 1, ops, ...more })) as unknown as Receipt;
  } catch (e) {
    throw new Error(JSON.stringify(e));
  }
};
type Rows = {
  rows: {
    row?: string;
    entity?: string;
    ver: string;
    valid?: { from: string; to: string | null };
    marks?: { possibly_affected?: { reason: string } };
  }[];
};
const reading = async (params: object, as = B, task: string | null = null) =>
  (await query(s.store, ctx(as, task), { ...params })) as unknown as Rows;

const run = async (day: string, km: number) =>
  (await writing([{ intent: "insert", table: "runs", set: { day, km } }])).ops[0] as {
    target: { row: string };
    ver: string;
  };

beforeAll(async () => {
  await loadRsql();
  s = await openReusable("saveslot-affected-reads-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  await createTenant(s.store, ctx());
  const compiled = compileNewSlot({
    document: structuredClone(DOCUMENT),
    slotId: SLOT,
    nextTableNumber: 1,
    nextRuleNumber: 1,
    existingSlotNames: [],
  });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.error));
  const events = createSlotEvents({
    compiled: compiled.compiled as never,
    changes: compiled.changes as never,
  });
  (events[0] as { blocks: Record<string, unknown> }).blocks["draft"] = structuredClone(DOCUMENT);
  await s.store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: A as never,
      now: "2026-11-05T00:00:30.000Z" as never,
      events,
    });
    await applyEvents(tx, eventsOf(op));
  });
}, T);

describe("affected_reads on an event table", () => {
  it(
    "a correction counts the other connection's read, not the writer's own locating read",
    async () => {
      const r = await run("2026-11-03", 15);
      await reading({ table: "runs" }, B);
      const mine = await reading({ table: "runs" }, A);
      const ver = mine.rows[0]?.ver;
      const w = await writing([
        { intent: "correct", table: "runs", row: r.target.row, ver, set: { km: 5 } },
      ]);
      expect(w.affected_reads).toMatchObject({
        count: 1,
        by_reason: { correct: 1 },
        not_covered: ["derived_reads"],
      });
      expect(w.affected_reads?.possible).toBeUndefined();
      // Reads are kept from the tenant's start: its genesis.
      const genesis = await s.store.read((tx) =>
        tx.query<{ at: string }>("SELECT at FROM log_events WHERE type = 'tenant.genesis'"),
      );
      expect(w.affected_reads?.covered_since).toBe(genesis.rows[0]?.at);
    },
    T,
  );

  it(
    "an update triggers nothing; a later correction does not reach a read of a value that was right",
    async () => {
      const r = await run("2026-11-03", 15);
      await reading({ table: "runs" }, B);
      const u = await writing([
        { intent: "update", table: "runs", row: r.target.row, ver: r.ver, set: { km: 12 } },
      ]);
      expect(u.affected_reads).toBeUndefined();
      // B read 15, then 12 became the value; 12 is the one corrected: B's read saw 15, not 12.
      const v = u.ops[0]?.ver;
      const w = await writing([
        { intent: "correct", table: "runs", row: r.target.row, ver: v, set: { km: 10 } },
      ]);
      expect(w.affected_reads).toMatchObject({ count: 0, by_reason: {} });
    },
    T,
  );

  it(
    "a correction of another field reaches a read whose version had the corrected value",
    async () => {
      const r = await run("2026-11-03", 15);
      const n = await writing([
        { intent: "update", table: "runs", row: r.target.row, ver: r.ver, set: { note: "easy" } },
      ]);
      // B reads after the note changed: the distance it saw is still the wrong 15.
      await reading({ table: "runs" }, B);
      const w = await writing([
        { intent: "correct", table: "runs", row: r.target.row, ver: n.ops[0]?.ver, set: { km: 5 } },
      ]);
      expect(w.affected_reads).toMatchObject({ count: 1, by_reason: { correct: 1 } });
    },
    T,
  );

  it(
    "a revoke reaches every read of the row; a restricted SQL read counts as possible",
    async () => {
      const r = await run("2026-11-03", 15);
      await reading({ table: "runs" }, B);
      await sql(s.store, ctx(B), { sql: "SELECT sum(km) FROM health.runs" });
      const w = await writing([{ intent: "revoke", table: "runs", row: r.target.row, ver: r.ver }]);
      expect(w.affected_reads).toMatchObject({ count: 2, by_reason: { revoke: 2 }, possible: 1 });
    },
    T,
  );
});

describe("a read made for an account an Artifact is shared with", () => {
  it(
    "is not the owner's: neither counted nor flagged, and the owner's own of the same row is",
    async () => {
      const both = await run("2026-11-03", 15);
      const theirs = await run("2026-11-04", 7);
      const own = { artifact: `ar_${"6".repeat(16)}`, rev: 3 };
      const shared = { ...own, share: `sh_${"7".repeat(16)}`, viewer: `vw_${"8".repeat(16)}` };
      const read = (km: number, origin: object) =>
        sql(
          s.store,
          ctx(B),
          { sql: `SELECT day FROM health.runs WHERE km = ${km}` },
          { origin: origin as never },
        );
      await read(15, own);
      await read(15, shared);
      await read(7, shared);
      const correct = (r: typeof both) =>
        writing([
          { intent: "correct", table: "runs", row: r.target.row, ver: r.ver, set: { km: 5 } },
        ]);
      // Two reads recorded under the owner's user, one of them the owner's.
      expect((await correct(both)).affected_reads).toMatchObject({ count: 1, possible: 1 });
      expect((await correct(theirs)).affected_reads?.count ?? 0).toBe(0);
      const flagged = (await reading({ table: "runs" }, B)).rows
        .filter((x) => x.marks?.possibly_affected !== undefined)
        .map((x) => x.row);
      expect(flagged).toEqual([both.target.row]);
    },
    T,
  );
});

describe("affected_reads in a replay", () => {
  it(
    "the same request again leaves affected_reads out and says so",
    async () => {
      const r = await run("2026-11-03", 15);
      await reading({ table: "runs" }, B);
      const op = {
        intent: "correct",
        table: "runs",
        row: r.target.row,
        ver: r.ver,
        set: { km: 5 },
      };
      const first = await writing([op], A, { idempotency_key: "fix" });
      expect(first.affected_reads).toMatchObject({ count: 1 });
      const again = (await writing([op], A, { idempotency_key: "fix" })) as Receipt & {
        replayed?: true;
      };
      expect(again.replayed).toBe(true);
      expect(again.affected_reads).toBeUndefined();
      expect(again.omitted).toContain("affected_reads");
    },
    T,
  );
});

describe("affected_reads on a state table", () => {
  it(
    "a change of the value read is retroactive; a change only after the day read is not counted",
    async () => {
      const e = await writing([
        {
          intent: "update",
          table: "budgets",
          entity_key: { category: "food" },
          set: { amount: 3000 },
          valid_from: "2026-10-01",
        },
      ]);
      const id = e.ops[0]?.target.entity as string;
      await reading({ table: "budgets", valid_at: "2026-10-15" }, B);
      const w = await writing([
        {
          intent: "update",
          table: "budgets",
          entity: id,
          ver: e.ops[0]?.ver,
          set: { amount: 5000 },
          valid_from: "2026-10-10",
        },
      ]);
      expect(w.affected_reads).toMatchObject({ count: 1, by_reason: { retroactive: 1 } });
      // A change from 12-01 on: B asked about 10-15, so this one does not reach it.
      const x = await writing([
        {
          intent: "update",
          table: "budgets",
          entity: id,
          ver: w.ops[0]?.ver,
          set: { amount: 6000 },
          valid_from: "2026-12-01",
        },
      ]);
      expect(x.affected_reads).toMatchObject({ count: 0 });
    },
    T,
  );
});

/** The reason a read shows on a row or entity, by its ID (undefined: none). */
const reasonOn = (rows: Rows, id: string) =>
  rows.rows.find((r) => (r.row ?? r.entity) === id)?.marks?.possibly_affected?.reason;

describe("possibly_affected marks", () => {
  it(
    "go on each target reached, only for the connection that read it, and per target off again",
    async () => {
      const a = await run("2026-11-03", 15);
      const b = await run("2026-11-04", 8);
      await reading({ table: "runs" }, B);
      const w = await writing([
        { intent: "correct", table: "runs", row: a.target.row, ver: a.ver, set: { km: 5 } },
        { intent: "correct", table: "runs", row: b.target.row, ver: b.ver, set: { km: 6 } },
      ]);
      // One read, two targets, one reason: counted once.
      expect(w.affected_reads).toMatchObject({ count: 1, by_reason: { correct: 1 } });
      const seen = await reading({ table: "runs" }, B);
      expect(reasonOn(seen, a.target.row)).toBe("correct");
      expect(reasonOn(seen, b.target.row)).toBe("correct");
      // The writer has no mark: it read nothing before.
      const own = await reading({ table: "runs" }, A);
      expect(reasonOn(own, a.target.row)).toBeUndefined();
      // Seen again, the mark stays (B may have passed on the first value). The first row back to
      // what B read: its mark goes, the second's stays.
      const back = await writing([
        { intent: "update", table: "runs", row: a.target.row, ver: w.ops[0]?.ver, set: { km: 15 } },
      ]);
      expect(back.affected_reads).toBeUndefined();
      const after = await reading({ table: "runs" }, B);
      expect(reasonOn(after, a.target.row)).toBeUndefined();
      expect(reasonOn(after, b.target.row)).toBe("correct");
    },
    T,
  );

  it(
    "give one reason per target: a revoke over a correction",
    async () => {
      const a = await run("2026-11-03", 15);
      await reading({ table: "runs" }, B);
      const c = await writing([
        { intent: "correct", table: "runs", row: a.target.row, ver: a.ver, set: { km: 5 } },
      ]);
      await writing([{ intent: "revoke", table: "runs", row: a.target.row, ver: c.ops[0]?.ver }]);
      const seen = await reading({ table: "runs", include_revoked: true }, B);
      expect(reasonOn(seen, a.target.row)).toBe("revoke");
    },
    T,
  );

  it(
    "count a read in sql's marks_summary",
    async () => {
      const a = await run("2026-11-03", 15);
      await run("2026-11-04", 8);
      await reading({ table: "runs" }, B);
      await writing([
        { intent: "correct", table: "runs", row: a.target.row, ver: a.ver, set: { km: 5 } },
      ]);
      const r = (await sql(s.store, ctx(B), { sql: "SELECT day, km FROM health.runs" })) as {
        marks_summary?: { possibly_affected?: number };
      };
      expect(r.marks_summary?.possibly_affected).toBe(1);
      const mine = (await sql(s.store, ctx(A), { sql: "SELECT day, km FROM health.runs" })) as {
        marks_summary?: { possibly_affected?: number };
      };
      expect(mine.marks_summary?.possibly_affected).toBeUndefined();
    },
    T,
  );

  it(
    "count the marked rows of a table sql reads whole, by the caller's marks only",
    async () => {
      const a = await run("2026-11-03", 15);
      await run("2026-11-04", 8);
      await reading({ table: "runs" }, B);
      await writing([
        { intent: "correct", table: "runs", row: a.target.row, ver: a.ver, set: { km: 5 } },
      ]);
      // A join is recorded whole (one record for the table, not its rows): its marks are counted
      // for the whole table, as the open items' flags are.
      const whole =
        "SELECT r.km FROM health.runs r LEFT JOIN health.budgets b ON b.category = 'none'";
      const summary = async (as: string) =>
        (
          (await sql(s.store, ctx(as), { sql: whole })) as {
            marks_summary?: { possibly_affected?: number };
          }
        ).marks_summary?.possibly_affected;
      expect(await summary(B)).toBe(1);
      expect(await summary(A)).toBeUndefined();
      // A table-level mark (one write's marks past the cap) stands for every row: all three, the
      // revoked one not read.
      const c = await run("2026-11-05", 3);
      await writing([{ intent: "revoke", table: "runs", row: c.target.row, ver: c.ver }]);
      await s.store.write((tx) =>
        tx.query(
          `INSERT INTO affected_marks (table_id, reason, since_op, actor, read_at)
           SELECT table_id, 'correct', 1, $2, '2026-11-05T03:00:00.000Z' FROM row_origins WHERE row_id = $1`,
          [a.target.row, A],
        ),
      );
      expect(await summary(A)).toBe(2);
      expect(await summary(B)).toBe(1);
    },
    T,
  );

  it(
    "are not shown to a web session, though the user session of the same principal read the row",
    async () => {
      const a = await run("2026-11-03", 15);
      await run("2026-11-04", 8);
      // The user session (principal B) reads; a correction reaches its read.
      await reading({ table: "runs" }, B);
      await writing([
        { intent: "correct", table: "runs", row: a.target.row, ver: a.ver, set: { km: 5 } },
      ]);
      const statement = { sql: "SELECT day, km FROM health.runs" };
      // The user session sees the mark, in each read that gives it.
      expect(reasonOn(await reading({ table: "runs" }, B), a.target.row)).toBe("correct");
      const own = (await sql(s.store, ctx(B), statement)) as {
        marks_summary?: { possibly_affected?: number };
      };
      expect(own.marks_summary?.possibly_affected).toBe(1);
      expect(JSON.stringify(await lookup(s.store, ctx(B), { about: "runs" }))).toContain(
        "possibly_affected",
      );
      // The web session of the same principal: none of them.
      const seen = (await query(s.store, web(B), { table: "runs" })) as unknown as Rows;
      expect(seen.rows.length).toBe(2);
      expect(reasonOn(seen, a.target.row)).toBeUndefined();
      const counted = (await sql(s.store, web(B), statement)) as {
        marks_summary?: { possibly_affected?: number };
      };
      expect(counted.marks_summary).toBeDefined();
      expect(counted.marks_summary?.possibly_affected).toBeUndefined();
      expect(JSON.stringify(await lookup(s.store, web(B), { about: "runs" }))).not.toContain(
        "possibly_affected",
      );
    },
    T,
  );

  it(
    "on a state table cover the stretch changed within the business time read, cut at the entry time",
    async () => {
      const e = await writing([
        {
          intent: "update",
          table: "budgets",
          entity_key: { category: "food" },
          set: { amount: 3000 },
          valid_from: "2026-10-01",
        },
      ]);
      const id = e.ops[0]?.target.entity as string;
      await reading({ table: "budgets", valid_during: ["2026-10-01", "2027-01-01"] }, B);
      // From 10-10 on, across the entry time (11-05): a past part and a future part.
      const w = await writing([
        {
          intent: "update",
          table: "budgets",
          entity: id,
          ver: e.ops[0]?.ver,
          set: { amount: 5000 },
          valid_from: "2026-10-10",
        },
      ]);
      expect(w.affected_reads).toMatchObject({
        count: 1,
        by_reason: { retroactive: 1, plan_changed: 1 },
      });
      const at = async (day: string) =>
        reasonOn(await reading({ table: "budgets", valid_at: day }, B), id);
      expect(await at("2026-10-05")).toBeUndefined();
      expect(await at("2026-10-20")).toBe("retroactive");
      // Read on 11-20, the segment shown is [10-10, …): it meets both parts, and the past one is
      // given (marks do not cut segments).
      expect(await at("2026-11-20")).toBe("retroactive");
      // A change from 12-01 on: a segment of its own, which only the future part meets.
      const later = await writing([
        {
          intent: "update",
          table: "budgets",
          entity: id,
          ver: w.ops[0]?.ver,
          set: { amount: 5500 },
          valid_from: "2026-12-01",
        },
      ]);
      expect(later.affected_reads).toMatchObject({ count: 1, by_reason: { plan_changed: 1 } });
      expect(await at("2026-12-15")).toBe("plan_changed");
    },
    T,
  );

  it(
    "on a state table go when the value read holds again over their stretch",
    async () => {
      const e = await writing([
        {
          intent: "update",
          table: "budgets",
          entity_key: { category: "food" },
          set: { amount: 3000 },
          valid_from: "2026-10-01",
        },
      ]);
      const id = e.ops[0]?.target.entity as string;
      await reading({ table: "budgets", valid_during: ["2026-10-01", "2027-01-01"] }, B);
      const w = await writing([
        {
          intent: "update",
          table: "budgets",
          entity: id,
          ver: e.ops[0]?.ver,
          set: { amount: 5000 },
          valid_from: "2026-10-10",
        },
      ]);
      const marks = () =>
        s.store.read((tx) => tx.query("SELECT reason FROM affected_marks ORDER BY reason"));
      expect((await marks()).rows).toEqual([{ reason: "plan_changed" }, { reason: "retroactive" }]);
      // Back to 3000 from 10-10: it overwrites a change point, so it waits to be confirmed.
      const back = await writing([
        {
          intent: "update",
          table: "budgets",
          entity: id,
          ver: w.ops[0]?.ver,
          set: { amount: 3000 },
          valid_from: "2026-10-10",
        },
      ]);
      const item = (back as unknown as { pending: { id: string; item_ver: string }[] }).pending[0];
      expect((await marks()).rows).toHaveLength(2);
      await resolve(s.store, ctx(), {
        id: item?.id,
        decision: "confirm",
        item_ver: item?.item_ver,
      });
      expect((await marks()).rows).toEqual([]);
      const seen = await reading({ table: "budgets", valid_at: "2026-10-20" }, B);
      expect(reasonOn(seen, id)).toBeUndefined();
    },
    T,
  );

  it(
    "on a state table cut a stretch restored in part to what still differs, adding none there",
    async () => {
      const e = await writing([
        {
          intent: "update",
          table: "budgets",
          entity_key: { category: "food" },
          set: { amount: 3000 },
          valid_from: "2026-10-01",
        },
      ]);
      const id = e.ops[0]?.target.entity as string;
      await reading({ table: "budgets", valid_during: ["2026-10-01", "2027-01-01"] }, B);
      const w = await writing([
        {
          intent: "update",
          table: "budgets",
          entity: id,
          ver: e.ops[0]?.ver,
          set: { amount: 5000 },
          valid_from: "2026-10-10",
        },
      ]);
      const stretches = async () =>
        (
          await s.store.read((tx) =>
            tx.query("SELECT reason, valid_from, valid_to FROM affected_marks ORDER BY valid_from"),
          )
        ).rows;
      // The entry time is 11-05: the past part and the future part.
      expect(await stretches()).toEqual([
        { reason: "retroactive", valid_from: "2026-10-10", valid_to: "2026-11-05" },
        { reason: "plan_changed", valid_from: "2026-11-05", valid_to: "2027-01-01" },
      ]);
      // 3000 again from 12-01: what B read holds there again. The future part is cut to 11-05 –
      // 12-01, and this write, which changed the value only where it is B's again, adds none.
      const back = await writing([
        {
          intent: "update",
          table: "budgets",
          entity: id,
          ver: w.ops[0]?.ver,
          set: { amount: 3000 },
          valid_from: "2026-12-01",
        },
      ]);
      expect(back.affected_reads).toMatchObject({ count: 0 });
      expect(await stretches()).toEqual([
        { reason: "retroactive", valid_from: "2026-10-10", valid_to: "2026-11-05" },
        { reason: "plan_changed", valid_from: "2026-11-05", valid_to: "2026-12-01" },
      ]);
      expect(
        reasonOn(await reading({ table: "budgets", valid_at: "2026-12-15" }, B), id),
      ).toBeUndefined();
    },
    T,
  );

  it(
    "count each read once, by_reason once per reason it got: the sum can exceed count",
    async () => {
      const e = await writing([
        {
          intent: "update",
          table: "budgets",
          entity_key: { category: "food" },
          set: { amount: 3000 },
          valid_from: "2026-10-01",
        },
      ]);
      const id = e.ops[0]?.target.entity as string;
      await reading({ table: "budgets", valid_during: ["2026-10-01", "2027-01-01"] }, B);
      await reading({ table: "budgets", valid_at: "2026-10-20" }, B);
      const w = await writing([
        {
          intent: "update",
          table: "budgets",
          entity: id,
          ver: e.ops[0]?.ver,
          set: { amount: 5000 },
          valid_from: "2026-10-10",
        },
      ]);
      // The first read gets both parts, the second the past one only: two reads, three under
      // by_reason.
      expect(w.affected_reads).toMatchObject({
        count: 2,
        by_reason: { retroactive: 2, plan_changed: 1 },
      });
    },
    T,
  );

  it(
    "past the cap on one write's marks, become one table-level mark per connection instance and table, on every row",
    async () => {
      const a = await run("2026-11-03", 15);
      // A connection that reads the same row again and again (the polling case, scaled down), and
      // one other connection's read.
      for (let i = 0; i < 3; i++) await reading({ table: "runs" }, B);
      await reading({ table: "runs" }, A);
      // A write flushes the buffered reads to read_log.
      const b = await run("2026-11-04", 8);
      const reads = (
        await s.store.read((tx) =>
          tx.query<{ n: unknown; read_id: string; actor: string; at: string }>(
            "SELECT n, read_id, actor, at FROM read_log WHERE operation = 'query' ORDER BY n",
          ),
        )
      ).rows;
      expect(reads).toHaveLength(4);
      const table = (
        await s.store.read((tx) =>
          tx.query<{ table_id: string }>("SELECT table_id FROM row_origins WHERE row_id = $1", [
            a.target.row,
          ]),
        )
      ).rows[0]?.table_id as never;
      const mark = (i: number, reason: "correct" | "revoke") => {
        const read = reads[i % reads.length];
        return {
          read: Number(read?.n),
          readId: read?.read_id as string,
          actor: read?.actor as string,
          readAt: read?.at as string,
          table,
          target: `r_${String(i).padStart(26, "0")}`,
          reason,
          possible: false,
        };
      };
      const marks = [
        ...Array.from({ length: MARK_CAP }, (_, i) => mark(i, "correct")),
        mark(MARK_CAP, "revoke"),
      ];
      await s.store.write((tx) => recordMarks(tx, 99 as never, { marks }));
      const stored = await s.store.read((tx) =>
        tx.query(
          "SELECT read_id, actor, read_at, target, reason, valid_from FROM affected_marks ORDER BY actor",
        ),
      );
      // However many reads: one per (connection instance, table), with the latest read's time.
      const latest = (who: string) =>
        reads
          .filter((r) => r.actor === who)
          .map((r) => r.at)
          .sort()
          .at(-1);
      expect(stored.rows).toEqual([
        {
          read_id: null,
          actor: A,
          read_at: latest(A),
          target: null,
          reason: "revoke",
          valid_from: null,
        },
        {
          read_id: null,
          actor: B,
          read_at: latest(B),
          target: null,
          reason: "revoke",
          valid_from: null,
        },
      ]);
      // On every row of the table, the one it names among them, for each of the two.
      for (const who of [A, B]) {
        const seen = await reading({ table: "runs" }, who);
        expect(reasonOn(seen, a.target.row)).toBe("revoke");
        expect(reasonOn(seen, b.target.row)).toBe("revoke");
      }
      // A table-level mark is not taken off by target: the row back to what was read, it stays.
      await writing([
        { intent: "update", table: "runs", row: a.target.row, ver: a.ver, set: { km: 15 } },
      ]);
      expect(reasonOn(await reading({ table: "runs" }, B), a.target.row)).toBe("revoke");
    },
    T,
  );
});

/** What a privacy deletion of the source that says `words` does to marks, with its anchor. */
describe("possibly_affected marks and a privacy deletion", () => {
  let dir: string;
  let anchor: ReturnType<typeof openFileAnchorStore>;
  let handles = 0;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "saveslot-affected-reads-anchor-"));
    anchor = openFileAnchorStore(join(dir, "anchor.json"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const said = (words: string) => ({ evidence: [{ kind: "user_message", text: words }] });
  /** Confirms the deletion of the source that says `words`; its ID. */
  const deleteSaid = async (words: string): Promise<string> => {
    const source = (
      await s.store.read((tx) =>
        tx.query<{ source_id: string }>(
          `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%${words}%`],
        ),
      )
    ).rows[0]?.source_id as string;
    const { binding } = await previewDeletion(s.store, { sources: [source] });
    const r = await confirmDeletion(s.store, anchor, ctx(), {
      binding,
      handle: `dc_${++handles}`,
    });
    return (r as unknown as { deletion: { id: string } }).deletion.id;
  };
  const cancel = (id: string) =>
    cancelDeletion(s.store, anchor, ctx() as never, { id, request: { content: "cancel" } });
  const execute = (id: string) =>
    executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: ctx().now } as never);
  const stored = async () =>
    (
      await s.store.read((tx) =>
        tx.query<{ lifted_by: string | null; since_op: unknown }>(
          "SELECT lifted_by, since_op FROM affected_marks ORDER BY id",
        ),
      )
    ).rows.map((x) => ({ lifted_by: x.lifted_by, since: Number(x.since_op) }));
  const shown = async (row: string) => reasonOn(await reading({ table: "runs" }, B), row);
  /** The marks one write stored (B's reads in between get marks of the writes after them). */
  const storedBy = async (seq: number) => (await stored()).filter((x) => x.since === seq);

  /** B read 5; A corrected it to 6, saying so: B's mark. */
  const readThenCorrected = async () => {
    const a = await run("2026-11-03", 5);
    await reading({ table: "runs" }, B);
    const w2 = await writing(
      [{ intent: "correct", table: "runs", row: a.target.row, ver: a.ver, set: { km: 6 } }],
      A,
      said("no, it was 6 km"),
    );
    expect(await shown(a.target.row)).toBe("correct");
    return { row: a.target.row, w2 };
  };

  it(
    "the value read back on its confirmation: set aside, not shown; cancelled, in effect as before",
    async () => {
      const { row, w2 } = await readThenCorrected();
      const id = await deleteSaid("no, it was 6 km");
      // 5 again, what B read: set aside for this deletion, in no read result.
      expect(await stored()).toEqual([{ lifted_by: id, since: w2.seq }]);
      expect(await shown(row)).toBeUndefined();
      const counted = (await sql(s.store, ctx(B), { sql: "SELECT day, km FROM health.runs" })) as {
        marks_summary?: { possibly_affected?: number };
      };
      expect(counted.marks_summary?.possibly_affected).toBeUndefined();
      // Cancelled: 6 again, and the same mark back, none added.
      await cancel(id);
      expect(await stored()).toEqual([{ lifted_by: null, since: w2.seq }]);
      expect(await shown(row)).toBe("correct");
    },
    T,
  );

  it(
    "set aside, then another write in the grace period makes it 7: in effect; carried out, it stays",
    async () => {
      const { row, w2 } = await readThenCorrected();
      const id = await deleteSaid("no, it was 6 km");
      expect(await storedBy(w2.seq)).toEqual([{ lifted_by: id, since: w2.seq }]);
      // Every change that reaches the target compares its marks, those set aside included.
      const ver = (await reading({ table: "runs" }, A)).rows.find((r) => r.row === row)?.ver;
      await writing([{ intent: "correct", table: "runs", row, ver, set: { km: 7 } }]);
      expect(await storedBy(w2.seq)).toEqual([{ lifted_by: null, since: w2.seq }]);
      expect(await shown(row)).toBe("correct");
      // The execution compares nothing: the mark in effect stays.
      await execute(id);
      expect(await storedBy(w2.seq)).toEqual([{ lifted_by: null, since: w2.seq }]);
      expect(await shown(row)).toBe("correct");
    },
    T,
  );

  it(
    "set aside by a later deletion, then an earlier one cancelled: compared, in effect again",
    async () => {
      // B read 5; W2 makes it 6, W3 7, each saying so. B reads nothing more until the end.
      const a = await run("2026-11-03", 5);
      await reading({ table: "runs" }, B);
      const w2 = await writing(
        [{ intent: "correct", table: "runs", row: a.target.row, ver: a.ver, set: { km: 6 } }],
        A,
        said("no, it was 6 km"),
      );
      await writing(
        [
          {
            intent: "correct",
            table: "runs",
            row: a.target.row,
            ver: w2.ops[0]?.ver,
            set: { km: 7 },
          },
        ],
        A,
        said("seven km in the end"),
      );
      expect(await stored()).toEqual([{ lifted_by: null, since: w2.seq }]);
      // D1 deletes W2's source: still 7, the mark stays. D2 deletes W3's: 5 again, set aside.
      const d1 = await deleteSaid("no, it was 6 km");
      expect(await stored()).toEqual([{ lifted_by: null, since: w2.seq }]);
      const d2 = await deleteSaid("seven km in the end");
      expect(await stored()).toEqual([{ lifted_by: d2, since: w2.seq }]);
      // D1, not the deletion in lifted_by, cancelled: 6, not 5.
      await cancel(d1);
      expect(await stored()).toEqual([{ lifted_by: null, since: w2.seq }]);
      expect(await shown(a.target.row)).toBe("correct");
    },
    T,
  );

  it(
    "on a state table a deletion that restores part of a stretch: split, that part set aside; cancelled, in effect again",
    async () => {
      const e = await writing([
        {
          intent: "update",
          table: "budgets",
          entity_key: { category: "food" },
          set: { amount: 3000 },
          valid_from: "2026-10-01",
        },
      ]);
      const entity = e.ops[0]?.target.entity as string;
      await reading({ table: "budgets", valid_during: ["2026-10-01", "2026-11-01"] }, B);
      // W2 makes it 5000 from 10-10, W3 7000 from 10-20: B's marks from both.
      const w2 = await writing(
        [
          {
            intent: "update",
            table: "budgets",
            entity,
            ver: e.ops[0]?.ver,
            set: { amount: 5000 },
            valid_from: "2026-10-10",
          },
        ],
        A,
        said("five thousand from the tenth"),
      );
      const w3 = await writing([
        {
          intent: "update",
          table: "budgets",
          entity,
          ver: w2.ops[0]?.ver,
          set: { amount: 7000 },
          valid_from: "2026-10-20",
        },
      ]);
      const spans = async () =>
        (
          await s.store.read((tx) =>
            tx.query<{
              since_op: unknown;
              valid_from: string;
              valid_to: string | null;
              lifted_by: string | null;
            }>(
              "SELECT since_op, valid_from, valid_to, lifted_by FROM affected_marks ORDER BY since_op, valid_from",
            ),
          )
        ).rows.map((x) => ({
          since: Number(x.since_op),
          from: x.valid_from,
          to: x.valid_to,
          lifted_by: x.lifted_by,
        }));
      expect(await spans()).toEqual([
        { since: w2.seq, from: "2026-10-10", to: "2026-11-01", lifted_by: null },
        { since: w3.seq, from: "2026-10-20", to: "2026-11-01", lifted_by: null },
      ]);
      // W2's source deleted: 3000 again from 10-10 to 10-20, still 7000 after.
      const id = await deleteSaid("five thousand from the tenth");
      expect(await spans()).toEqual([
        { since: w2.seq, from: "2026-10-10", to: "2026-10-20", lifted_by: id },
        { since: w2.seq, from: "2026-10-20", to: "2026-11-01", lifted_by: null },
        { since: w3.seq, from: "2026-10-20", to: "2026-11-01", lifted_by: null },
      ]);
      // Cancelled: 5000 again where it was set aside, so in effect there as before.
      await cancel(id);
      expect(await spans()).toEqual([
        { since: w2.seq, from: "2026-10-10", to: "2026-10-20", lifted_by: null },
        { since: w2.seq, from: "2026-10-20", to: "2026-11-01", lifted_by: null },
        { since: w3.seq, from: "2026-10-20", to: "2026-11-01", lifted_by: null },
      ]);
    },
    T,
  );

  it(
    "set aside by two deletions: the first cancelled moves it to the second; that one cancelled, in effect again",
    async () => {
      const a = await run("2026-11-03", 5);
      await reading({ table: "runs" }, B);
      // One correction said twice: deleting either source takes it away.
      const w2 = await writing(
        [{ intent: "correct", table: "runs", row: a.target.row, ver: a.ver, set: { km: 6 } }],
        A,
        {
          evidence: [
            { kind: "user_message", text: "no, it was 6 km" },
            { kind: "user_message", text: "six km, really" },
          ],
        },
      );
      expect(await stored()).toEqual([{ lifted_by: null, since: w2.seq }]);
      const first = await deleteSaid("no, it was 6 km");
      const second = await deleteSaid("six km, really");
      expect(await stored()).toEqual([{ lifted_by: first, since: w2.seq }]);
      // The second still takes 6 away: 5 holds, and the mark waits on it.
      await cancel(first);
      expect(await stored()).toEqual([{ lifted_by: second, since: w2.seq }]);
      expect(await shown(a.target.row)).toBeUndefined();
      await cancel(second);
      expect(await stored()).toEqual([{ lifted_by: null, since: w2.seq }]);
      expect(await shown(a.target.row)).toBe("correct");
    },
    T,
  );

  it(
    "set aside, and the deletion carried out: gone",
    async () => {
      const { row } = await readThenCorrected();
      const id = await deleteSaid("no, it was 6 km");
      await execute(id);
      expect(await stored()).toEqual([]);
      expect(await shown(row)).toBeUndefined();
    },
    T,
  );

  it(
    "a confirmation and a cancellation add no mark where a read's value changed with none on it",
    async () => {
      const a = await run("2026-11-03", 5);
      await writing(
        [{ intent: "correct", table: "runs", row: a.target.row, ver: a.ver, set: { km: 6 } }],
        A,
        said("no, it was 6 km"),
      );
      // B read 6; the deletion takes 6 away and its cancellation brings it back.
      await reading({ table: "runs" }, B);
      const id = await deleteSaid("no, it was 6 km");
      expect(await stored()).toEqual([]);
      expect(await shown(a.target.row)).toBeUndefined();
      await cancel(id);
      expect(await stored()).toEqual([]);
      expect(await shown(a.target.row)).toBeUndefined();
    },
    T,
  );

  it(
    "carried out with the value still not the one read: the mark stays; a later write it cannot be compared with leaves it",
    async () => {
      const a = await run("2026-11-03", 5);
      const w2 = await writing(
        [{ intent: "correct", table: "runs", row: a.target.row, ver: a.ver, set: { km: 6 } }],
        A,
        said("no, it was 6 km"),
      );
      // B read 6, the value the deleted write gave; W3 makes it 7.
      await reading({ table: "runs" }, B);
      const w3 = await writing([
        {
          intent: "correct",
          table: "runs",
          row: a.target.row,
          ver: w2.ops[0]?.ver,
          set: { km: 7 },
        },
      ]);
      expect(await stored()).toEqual([{ lifted_by: null, since: w3.seq }]);
      const id = await deleteSaid("no, it was 6 km");
      // Still 7, not 6: the mark stays through the confirmation and the execution.
      expect(await stored()).toEqual([{ lifted_by: null, since: w3.seq }]);
      await execute(id);
      expect(await stored()).toEqual([{ lifted_by: null, since: w3.seq }]);
      // 6 again: what B read is in a stretch of history the execution erased, so the mark stays.
      const ver = (await reading({ table: "runs" }, A)).rows.find(
        (r) => r.row === a.target.row,
      )?.ver;
      await writing([{ intent: "update", table: "runs", row: a.target.row, ver, set: { km: 6 } }]);
      expect(await stored()).toEqual([{ lifted_by: null, since: w3.seq }]);
      expect(await shown(a.target.row)).toBe("correct");
    },
    T,
  );

  it(
    "a read whose version an execution erased: a later write that leaves no value does not take its mark off",
    async () => {
      // The entity has a value for September only. W1 gives 5 for October, saying so (filling a
      // gap waits for confirmation); B reads 5; W2 corrects it to 6: B's mark.
      const w0 = await writing([
        {
          intent: "update",
          table: "budgets",
          entity_key: { category: "food" },
          set: { amount: 3 },
          valid_from: "2026-09-01",
          valid_to: "2026-10-01",
        },
      ]);
      const entity = w0.ops[0]?.target.entity as string;
      const w1 = (await writing(
        [
          {
            intent: "update",
            table: "budgets",
            entity,
            ver: w0.ops[0]?.ver,
            set: { category: "food", amount: 5 },
            valid_from: "2026-10-01",
            valid_to: "2026-11-01",
          },
        ],
        A,
        said("five for october"),
      )) as Receipt & { pending: { id: string; item_ver: string }[] };
      const item = w1.pending[0];
      await resolve(s.store, ctx(), {
        id: item?.id,
        decision: "confirm",
        item_ver: item?.item_ver,
      });
      const october = async (as: string) =>
        (await reading({ table: "budgets", valid_at: "2026-10-15" }, as)).rows.find(
          (r) => r.entity === entity,
        );
      expect((await october(B)) as unknown).toMatchObject({ values: { amount: "5" } });
      const w2 = await writing([
        {
          intent: "correct",
          table: "budgets",
          entity,
          ver: (await october(A))?.ver,
          set: { amount: 6 },
          valid_from: "2026-10-01",
          valid_to: "2026-11-01",
        },
      ]);
      expect(await storedBy(w2.seq)).toEqual([{ lifted_by: null, since: w2.seq }]);
      // W1's source deleted and the deletion carried out: what B read is erased history.
      await execute(await deleteSaid("five for october"));
      expect(await storedBy(w2.seq)).toEqual([{ lifted_by: null, since: w2.seq }]);
      // W2 undone: October has no value. That is not what B read (5), which cannot be compared.
      await writing([{ table: "budgets", entity, revert: { undo: w2.seq } }]);
      expect(await october(A)).toBeUndefined();
      expect(await storedBy(w2.seq)).toEqual([{ lifted_by: null, since: w2.seq }]);
    },
    T,
  );

  it(
    "a read whose version an execution erased: a later correction of what it read reaches it",
    async () => {
      // km 8; an update adds a note from another source; B reads the row.
      const a = await run("2026-11-03", 8);
      await writing(
        [{ intent: "update", table: "runs", row: a.target.row, ver: a.ver, set: { note: "easy" } }],
        A,
        said("it felt easy"),
      );
      await reading({ table: "runs" }, B);
      // The note's source deleted and the deletion carried out: B's version is erased history.
      await execute(await deleteSaid("it felt easy"));
      const ver = (await reading({ table: "runs" }, A)).rows.find(
        (r) => r.row === a.target.row,
      )?.ver;
      expect(ver).toBeDefined();
      // A corrects km from 8 to 7: B read the wrong 8.
      const w = await writing([
        { intent: "correct", table: "runs", row: a.target.row, ver, set: { km: 7 } },
      ]);
      expect(w.affected_reads).toMatchObject({ count: 1, by_reason: { correct: 1 } });
      expect(await storedBy(w.seq)).toEqual([{ lifted_by: null, since: w.seq }]);
      expect(await shown(a.target.row)).toBe("correct");
    },
    T,
  );
});
