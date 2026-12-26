// A `schema.switched` that rebuilds tables, applied on a log the write path makes (09-event-format
// §5.5; 03-data-model/08-schema-migration «The physical approach»; 07-schema-evolution «How deterministic conversions are replayed»;
// the decision record schema-change-p4.md §2). Confirming such a draft is not open yet, so the
// switch is appended to the log as a migration would write it. Fixed cases: a unit changed, a field
// dropped and one added on an event-less table; a precision lowered and a required field added with
// a constant on a state table. Each case that applies ends with the log replayed into an empty
// storage. Fictional names.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ApplyError,
  appendOperation,
  applyEvents,
  confirmDeletion,
  createOpsContext,
  createTenant,
  eventsOf,
  executeDeletion,
  pending,
  previewDeletion,
  query,
  type ReadTx,
  history as readHistory,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { startMigrationForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { endsMayBeUnnamed } from "../../test-backend/src/interval-ends-off.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const RUNS = {
  name: "runs",
  kind: "base",
  description: "one row per run",
  time: { type: "none" },
  fields: [
    {
      name: "distance",
      type: "quantity",
      required: true,
      description: "how far",
      unit: "km",
      scale: 3,
    },
    { name: "note", type: "text", description: "how it went" },
  ],
};
const BUDGET = {
  name: "budget",
  kind: "base",
  description: "the monthly budget over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "amount", type: "decimal", required: true, description: "how much", scale: 2 },
    { name: "note", type: "text", description: "why" },
  ],
};
/** Version 2: runs in metres, its note dropped, a shoe added; the budget to one decimal, with an owner. */
const RUNS_2 = {
  ...RUNS,
  fields: [
    { ...RUNS.fields[0], unit: "m" },
    { name: "shoe", type: "text", description: "which shoe" },
  ],
  drop_fields: ["note"],
};
const BUDGET_2 = {
  ...BUDGET,
  fields: [
    { ...BUDGET.fields[0], scale: 1 },
    BUDGET.fields[1],
    {
      name: "owner",
      type: "text",
      required: true,
      description: "whose",
      backfill: { const: "me" },
    },
  ],
};

const TXT = (name: string) => ({ name, type: "text", description: name });
const K = (scale: number) => ({ name: "k", type: "decimal", description: "k", scale });
/** No field required: a row exists where some field has a value. */
const NOTES = {
  name: "notes",
  kind: "base",
  description: "notes",
  time: { type: "none" },
  fields: [TXT("a"), TXT("b"), K(2)],
};
const PLAN = {
  name: "plan",
  kind: "base",
  description: "a plan over time",
  time: { type: "state", granularity: "date" },
  fields: [TXT("a"), TXT("b"), K(2)],
};

let s: ReusableStore;
const OWNER = {
  name: "owner",
  type: "text",
  required: true,
  description: "whose",
  backfill: { const: "me" },
};
let scratch: ReusableStore;
let minute = 0;
const now = () => `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let n = 0;
const w = (op: Record<string, unknown>, sv = 1): Promise<Any> =>
  write(s.store, ctx(), {
    sv,
    evidence: [{ kind: "user_message", text: `said ${++n}` }],
    idempotency_key: `k-${n}`,
    ops: [op],
  });
const rows = (table: string): Promise<Any[]> =>
  query(s.store, ctx(), {
    table,
    ...(table === "budget" ? { valid_during: ["2026-01-01", null] } : {}),
  } as never).then((r: Any) => r.rows);
const read = <R>(fn: (tx: ReadTx) => Promise<R>) => s.store.read(fn);
const replaysTheSame = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};

beforeAll(async () => {
  s = await openReusable("saveslot-schema-rebuild-switch-");
  scratch = await openReusable("saveslot-schema-rebuild-switch-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [RUNS, BUDGET, NOTES, PLAN],
    },
  });
}, T);

/** Writes on both tables in version 1. */
async function history() {
  const r1 = await w({
    table: "runs",
    intent: "insert",
    set: { distance: { value: "5.123", unit: "km" }, note: "easy" },
  });
  const r2 = await w({
    table: "runs",
    intent: "insert",
    set: { distance: { value: "10", unit: "km" }, note: "long" },
  });
  const run1 = r1.ops[0].target.row as string;
  const run2 = r2.ops[0].target.row as string;
  const u1 = await w({
    table: "runs",
    intent: "update",
    row: run1,
    ver: r1.ops[0].ver,
    set: { note: "hard" },
  });
  await w({ table: "runs", intent: "revoke", row: run2, ver: r2.ops[0].ver });
  const b1 = await w({
    table: "budget",
    intent: "insert",
    valid_from: "2026-10-01",
    set: { amount: "100.25" },
  });
  const entity = b1.ops[0].target.entity as string;
  const b2 = await w({
    table: "budget",
    intent: "update",
    entity,
    ver: b1.ops[0].ver,
    valid_from: "2026-11-01",
    set: { amount: "90.5" },
  });
  const b3 = await w({
    table: "budget",
    intent: "update",
    entity,
    ver: b2.ops[0].ver,
    valid_from: "2026-11-15",
    set: { note: "tight" },
  });
  return { run1, run2, u1, entity, b1, b3, r1seq: r1.seq as number };
}

/** The draft of version 2, submitted and pending: its draft ID and compiled definition. */
async function draft2() {
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: 1, timezone: "UTC", tables: [RUNS_2, BUDGET_2] },
  });
  return read(async (tx) => {
    const r = await tx.query<{ draft_id: string; slot_id: string; body: string }>(
      `SELECT v.draft_id, v.slot_id, c.body FROM schema_versions v
       JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
       WHERE v.sv = 2 AND v.state = 'pending'`,
    );
    const x = r.rows[0] as { draft_id: string; slot_id: string; body: string };
    return { draft: x.draft_id, slot: x.slot_id, compiled: JSON.parse(x.body) as Any };
  });
}

/** Appends one operation as a migration writes its switch, and applies it. */
const append = (events: unknown[]) => {
  endsMayBeUnnamed("the switch's stretches are written by hand, on days no write stated");
  return s.store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: "system" as never,
      now: now() as never,
      events: events as never,
    });
    await applyEvents(tx, eventsOf(op));
    return op;
  });
};

const MIGRATION = `m_${"7".repeat(16)}`;

/** An anchor store of its own, for a deletion to confirm; its directory removed after the case. */
const anchorDirs: string[] = [];
const anchorStore = () => {
  const dir = mkdtempSync(join(tmpdir(), "saveslot-rebuild-anchor-"));
  anchorDirs.push(dir);
  return openFileAnchorStore(join(dir, "anchor.json"));
};
afterEach(() => {
  for (const d of anchorDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** JCS of the values these checks hold: objects (keys sorted), strings, null. */
const jcs = (v: unknown): string =>
  v === null || typeof v !== "object"
    ? JSON.stringify(v)
    : `{${Object.keys(v)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${jcs((v as Record<string, unknown>)[k])}`)
        .join(",")}}`;

/**
 * A table's check as 09 §5.13 has it, from the logical rows the test expects: each as
 * `{id, valid?, fields}`, by `id` then `valid.from`, JCS joined by newlines, SHA-256.
 */
const check = (
  rows: { id: string; valid?: { from: string; to?: string }; fields: Record<string, unknown> }[],
) => ({
  rows: rows.length,
  checksum: createHash("sha256")
    .update(
      [...rows]
        .sort((a, b) =>
          a.id < b.id
            ? -1
            : a.id > b.id
              ? 1
              : (a.valid?.from ?? "") < (b.valid?.from ?? "")
                ? -1
                : 1,
        )
        .map((r) => jcs(r))
        .join("\n"),
    )
    .digest("hex"),
});

/** The confirmation starting the migration, then (by the caller) its switch. */
const start = (slot: string) =>
  s.store.write((tx) =>
    startMigrationForTests(tx, { slot, from: 1, to: 2, id: MIGRATION, actor: USER, now: now() }),
  );

const switched = (slot: string, draft: string, blocks: Record<string, unknown>) => ({
  type: "schema.switched",
  slot,
  trigger: "migration",
  blocks: {
    target: {
      draft_id: draft,
      from_version: 1,
      to_version: 2,
      migration_id: MIGRATION,
      rebuilt_tables: ["t1", "t2"],
    },
    ...blocks,
  },
});

/** A draft changing the slot from version `base`, pending: its draft ID and compiled definition. */
async function draftFrom(base: number, tables: unknown[]) {
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: base, timezone: "UTC", tables },
  });
  return read(async (tx) => {
    const r = await tx.query<{ draft_id: string; slot_id: string; body: string }>(
      `SELECT v.draft_id, v.slot_id, c.body FROM schema_versions v
       JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
       WHERE v.sv = $1 AND v.state = 'pending'`,
      [base + 1],
    );
    const x = r.rows[0] as { draft_id: string; slot_id: string; body: string };
    return { draft: x.draft_id, slot: x.slot_id, compiled: JSON.parse(x.body) as Any };
  });
}

/** Version `from` to `from + 1` through migration `id`: started, then switched with `blocks`. */
async function migrate(
  d: { draft: string; slot: string },
  from: number,
  id: string,
  rebuilt: string[],
  blocks: Record<string, unknown>,
) {
  await s.store.write((tx) =>
    startMigrationForTests(tx, { slot: d.slot, from, to: from + 1, id, actor: USER, now: now() }),
  );
  return append([
    {
      type: "schema.switched",
      slot: d.slot,
      trigger: "migration",
      blocks: {
        target: {
          draft_id: d.draft,
          from_version: from,
          to_version: from + 1,
          migration_id: id,
          rebuilt_tables: rebuilt,
        },
        ...blocks,
      },
    },
  ]);
}

describe("a switch rebuilding tables", () => {
  it(
    "converts, drops, adds and fills: the new tables, the rows' ver, the version table's history; replayed the same",
    async () => {
      const h = await history();
      const before = { runs: await rows("runs"), budget: await rows("budget") };
      const { draft, slot, compiled } = await draft2();
      const runsT = compiled.tables.find((t: Any) => t.id === "t1");
      const budgetT = compiled.tables.find((t: Any) => t.id === "t2");
      expect([runsT.physical.table, budgetT.physical.table]).toEqual(["t_t1_v2", "t_t2_v2"]);
      const owner = budgetT.fields.find((f: Any) => f.name === "owner").id;
      const id = (t: Any, name: string) => t.fields.find((f: Any) => f.name === name).id;
      const t1 = check([
        {
          id: h.run1,
          fields: {
            [id(runsT, "distance")]: { value: "5123", unit: "m" },
            [id(runsT, "shoe")]: null,
          },
        },
      ]);
      const fields = (amount: string, note: string | null) => ({
        [id(budgetT, "amount")]: amount,
        [id(budgetT, "note")]: note,
        [owner]: "me",
      });
      const t2 = check([
        {
          id: h.entity,
          valid: { from: "2026-10-01", to: "2026-11-01" },
          fields: fields("100.3", null),
        },
        {
          id: h.entity,
          valid: { from: "2026-11-01", to: "2026-11-15" },
          fields: fields("90.5", null),
        },
        { id: h.entity, valid: { from: "2026-11-15" }, fields: fields("90.5", "tight") },
      ]);
      await start(slot);
      // The owner filled where the entity exists: from 10-01 on.
      const sw = await append([
        switched(slot, draft, {
          "tables/t1": t1,
          "tables/t2": t2,
          [`backfill/t2/${owner}/0`]: {
            entity: h.entity,
            valid: { from: "2026-10-01" },
            deps: [{ event: h.b1.seq + 2, existence: 0 }],
          },
        }),
      ]);

      // Runs: in metres, no note, no shoe; the revoked run not listed; its ver back at the insert.
      const runs = await rows("runs");
      expect(runs.map((r: Any) => [r.entity ?? r.row, r.values])).toEqual([
        [h.run1, { distance: { value: "5123", unit: "m" }, shoe: null }],
      ]);
      const run1Before = before.runs.find((r: Any) => r.row === h.run1);
      expect(run1Before.ver).toBe(h.u1.ops[0].ver);
      expect(runs[0].ver).not.toBe(run1Before.ver);
      expect(Number(runs[0].ver.slice(1).split(".")[0])).toBeLessThan(
        Number(run1Before.ver.slice(1).split(".")[0]),
      );

      // Budget: one decimal (half up), the owner everywhere it exists; its ver unchanged.
      const budget = await rows("budget");
      expect(budget.map((r: Any) => [r.valid_from, r.valid_to, r.values])).toEqual([
        ["2026-10-01", "2026-11-01", { amount: "100.3", note: null, owner: "me" }],
        ["2026-11-01", "2026-11-15", { amount: "90.5", note: null, owner: "me" }],
        ["2026-11-15", null, { amount: "90.5", note: "tight", owner: "me" }],
      ]);
      expect(budget.map((r: Any) => r.ver)).toEqual(before.budget.map((r: Any) => r.ver));

      // The version tables: every cell carried, the note's gone, the constant's opened at the switch.
      const cells = await read(async (tx) => ({
        oldRuns: (
          await tx.query<Any>(`SELECT field_id, rec_from, rec_to FROM "t_t1_v1__ver" ORDER BY 1, 2`)
        ).rows,
        newRuns: (
          await tx.query<Any>(
            `SELECT field_id, rec_from, rec_to, intent FROM "t_t1_v2__ver" ORDER BY 1, 2`,
          )
        ).rows,
        newBudget: (
          await tx.query<Any>(
            `SELECT field_id, valid_from::text AS vf, rec_from, rec_to, intent FROM "t_t2_v2__ver" ORDER BY 1, 3, 2`,
          )
        ).rows,
        oldBudget: (await tx.query<Any>(`SELECT count(*)::int AS n FROM "t_t2_v1__ver"`)).rows[0].n,
      }));
      const note = runsT.fields.find((f: Any) => f.name === "distance").id === "f1" ? "f2" : "f1";
      // Every cell carried but the note's; the shoe, added and empty, gets no cell from the switch
      // (a switch makes no version but its constants'), and reads as empty.
      expect(cells.newRuns.map((c: Any) => [c.field_id, c.rec_from, c.rec_to])).toEqual(
        cells.oldRuns
          .filter((c: Any) => c.field_id !== note)
          .map((c: Any) => [c.field_id, c.rec_from, c.rec_to]),
      );
      const asOf: Any = await readHistory(s.store, ctx(), {
        table: "runs",
        row: h.run1,
        mode: "as_of",
        as_of: sw.op,
      } as never);
      expect(asOf.rows.map((r: Any) => r.values)).toEqual([
        { distance: { value: "5123", unit: "m" }, shoe: null },
      ]);
      const filled = cells.newBudget.filter((c: Any) => c.field_id === owner);
      expect(filled.map((c: Any) => [c.vf, c.rec_to, c.intent])).toEqual([
        ["2026-10-01", null, "schema_switch"],
      ]);
      expect(cells.newBudget.length).toBe(cells.oldBudget + 1);
      // A cell closed before the switch is converted too: 100.25 from 10-01 on, closed when 90.5
      // from 11-01 cut it, is 100.3 at one decimal.
      const amountId = id(budgetT, "amount");
      const closed = await read(
        async (tx) =>
          (
            await tx.query<Any>(
              `SELECT valid_to::text AS vt, f_${amountId}::text AS v FROM "t_t2_v2__ver"
               WHERE field_id = $1 AND valid_from = '2026-10-01' AND rec_to IS NOT NULL ORDER BY rec_from`,
              [amountId],
            )
          ).rows,
      );
      expect(closed[0]).toEqual({ vt: null, v: "100.3" });

      // The source table: the constant's item, of the switch, kind schema_const.
      const consts = await read(
        async (tx) =>
          (
            await tx.query<Any>(
              "SELECT row_id, field_id, source_kind, schema_const_sv FROM base_sources WHERE source_kind = 'schema_const'",
            )
          ).rows,
      );
      expect(consts).toEqual([
        { row_id: h.entity, field_id: owner, source_kind: "schema_const", schema_const_sv: 2 },
      ]);
      // Counts as the new tables have them.
      const counts = await read(
        async (tx) =>
          (await tx.query<Any>("SELECT table_id, row_count::int AS n FROM counts ORDER BY 1")).rows,
      );
      expect(counts.filter((c: Any) => c.table_id === "t1" || c.table_id === "t2")).toEqual([
        { table_id: "t1", n: 1 },
        { table_id: "t2", n: 3 },
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "as_of before, at and after the switch: each answered by the version in effect then, from its own physical table, with its sv",
    async () => {
      const h = await history();
      const { draft, slot, compiled } = await draft2();
      const runsT = compiled.tables.find((t: Any) => t.id === "t1");
      const budgetT = compiled.tables.find((t: Any) => t.id === "t2");
      const owner = budgetT.fields.find((f: Any) => f.name === "owner").id;
      const id = (t: Any, name: string) => t.fields.find((f: Any) => f.name === name).id;
      const fields = (amount: string, note: string | null) => ({
        [id(budgetT, "amount")]: amount,
        [id(budgetT, "note")]: note,
        [owner]: "me",
      });
      await start(slot);
      const sw = await append([
        switched(slot, draft, {
          "tables/t1": check([
            {
              id: h.run1,
              fields: {
                [id(runsT, "distance")]: { value: "5123", unit: "m" },
                [id(runsT, "shoe")]: null,
              },
            },
          ]),
          "tables/t2": check([
            {
              id: h.entity,
              valid: { from: "2026-10-01", to: "2026-11-01" },
              fields: fields("100.3", null),
            },
            {
              id: h.entity,
              valid: { from: "2026-11-01", to: "2026-11-15" },
              fields: fields("90.5", null),
            },
            { id: h.entity, valid: { from: "2026-11-15" }, fields: fields("90.5", "tight") },
          ]),
          [`backfill/t2/${owner}/0`]: {
            entity: h.entity,
            valid: { from: "2026-10-01" },
            deps: [{ event: h.b1.seq + 2, existence: 0 }],
          },
        }),
      ]);
      const asOf = (target: Record<string, unknown>, at: number): Promise<Any> =>
        readHistory(s.store, ctx(), { ...target, mode: "as_of", as_of: at } as never);
      const run = (at: number) => asOf({ table: "runs", row: h.run1 }, at);

      // Before the switch: version 1, in kilometres, with the note it had then; the shoe is not a
      // field of that version.
      const first = await run(h.r1seq);
      expect(first.sv).toBe(1);
      expect(first.rows.map((r: Any) => r.values)).toEqual([
        { distance: { value: "5.123", unit: "km" }, note: "easy" },
      ]);
      const updated = await run(h.u1.seq);
      expect(updated.sv).toBe(1);
      expect(updated.rows.map((r: Any) => r.values)).toEqual([
        { distance: { value: "5.123", unit: "km" }, note: "hard" },
      ]);
      // At the switch, and after it: version 2, in metres, the note gone, the shoe empty.
      for (const at of [sw.op, sw.op + 5]) {
        const now = await run(at);
        expect(now.sv).toBe(2);
        expect(now.rows.map((r: Any) => r.values)).toEqual([
          { distance: { value: "5123", unit: "m" }, shoe: null },
        ]);
      }
      // A state table whose precision the switch lowered: before it, two decimal places, no owner.
      const budgetBefore = await asOf(
        { table: "budget", entity: h.entity, valid_at: "2026-10-15" },
        h.b3.seq,
      );
      expect(budgetBefore.sv).toBe(1);
      expect(budgetBefore.rows.map((r: Any) => r.values)).toEqual([
        { amount: "100.25", note: null },
      ]);
      const budgetAfter = await asOf(
        { table: "budget", entity: h.entity, valid_at: "2026-10-15" },
        sw.op,
      );
      expect(budgetAfter.sv).toBe(2);
      expect(budgetAfter.rows.map((r: Any) => r.values)).toEqual([
        { amount: "100.3", note: null, owner: "me" },
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a check the rebuilt table does not match stops apply with nothing written",
    async () => {
      await history();
      const { draft, slot } = await draft2();
      await start(slot);
      const wrong = { rows: 9, checksum: "0".repeat(64) };
      const e = await append([
        switched(slot, draft, { "tables/t1": wrong, "tables/t2": wrong }),
      ]).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(ApplyError);
      expect((e as ApplyError).message).toMatch(/table t1 rebuilt to 1 rows/);
      const sv = await read(
        async (tx) => (await tx.query<Any>("SELECT current_sv FROM slots")).rows[0].current_sv,
      );
      expect(Number(sv)).toBe(1);
    },
    T,
  );
  it(
    "two switches: the first's constant converted by the second, which tightens a field it converts, with a constant",
    async () => {
      const h = await history();
      // Version 2: a limit added, required, with a constant of two decimals.
      const LIMIT = {
        name: "limit",
        type: "decimal",
        required: true,
        description: "at most",
        scale: 2,
      };
      const B2 = {
        ...BUDGET,
        fields: [...BUDGET.fields, { ...LIMIT, backfill: { const: "12.34" } }],
      };
      const d2 = await draftFrom(1, [B2]);
      const t2v2 = d2.compiled.tables.find((t: Any) => t.id === "t2");
      const id = (t: Any, name: string) => t.fields.find((f: Any) => f.name === name).id;
      const [amount, note, limit] = ["amount", "note", "limit"].map((x) => id(t2v2, x));
      const row = (a: string, nt: string | null, l: string) => ({
        [amount]: a,
        [note]: nt,
        [limit]: l,
      });
      const stretches = [
        { from: "2026-10-01", to: "2026-11-01" },
        { from: "2026-11-01", to: "2026-11-15" },
        { from: "2026-11-15" },
      ];
      const dep = [{ event: h.b1.seq + 2, existence: 0 }];
      await migrate(d2, 1, `m_${"1".repeat(16)}`, ["t2"], {
        "tables/t2": check(
          [
            row("100.25", null, "12.34"),
            row("90.5", null, "12.34"),
            row("90.5", "tight", "12.34"),
          ].map((fields, i) => ({ id: h.entity, valid: stretches[i] as never, fields })),
        ),
        [`backfill/t2/${limit}/0`]: { entity: h.entity, valid: { from: "2026-10-01" }, deps: dep },
      });
      const v2 = await rows("budget");

      // Version 3: the limit and the amount to fewer decimals; the amount at least 95, filled with 95
      // where its value, rounded, is below it (from 11-01 on: 90.5 rounds to 91).
      const B3 = {
        ...BUDGET,
        fields: [
          { ...BUDGET.fields[0], scale: 0, min: 95, backfill: { const: "95" } },
          BUDGET.fields[1],
          { ...LIMIT, scale: 1 },
        ],
      };
      const d3 = await draftFrom(2, [B3]);
      expect(d3.compiled.tables.find((t: Any) => t.id === "t2").physical.table).toBe("t_t2_v3");
      await migrate(d3, 2, `m_${"2".repeat(16)}`, ["t2"], {
        "tables/t2": check(
          [row("100", null, "12.3"), row("95", null, "12.3"), row("95", "tight", "12.3")].map(
            (fields, i) => ({ id: h.entity, valid: stretches[i] as never, fields }),
          ),
        ),
        [`backfill/t2/${amount}/0`]: { entity: h.entity, valid: { from: "2026-11-01" }, deps: dep },
      });
      const v3 = await rows("budget");
      expect(v3.map((r: Any) => [r.valid_from, r.valid_to, r.values])).toEqual([
        ["2026-10-01", "2026-11-01", { amount: "100", note: null, limit: "12.3" }],
        ["2026-11-01", "2026-11-15", { amount: "95", note: null, limit: "12.3" }],
        ["2026-11-15", null, { amount: "95", note: "tight", limit: "12.3" }],
      ]);
      // Neither switch changes a ver.
      expect(v3.map((r: Any) => r.ver)).toEqual(v2.map((r: Any) => r.ver));
      // The constants: the limit's of version 2 (converted, still of that switch), the amount's of 3.
      const consts = await read(
        async (tx) =>
          (
            await tx.query<Any>(
              "SELECT field_id, schema_const_sv FROM base_sources WHERE source_kind = 'schema_const' ORDER BY 2",
            )
          ).rows,
      );
      expect(consts).toEqual([
        { field_id: limit, schema_const_sv: 2 },
        { field_id: amount, schema_const_sv: 3 },
      ]);
      // The amount's converted cell from 11-01 closed at the second switch, the constant's opened.
      const amountCells = await read(
        async (tx) =>
          (
            await tx.query<Any>(
              `SELECT valid_from::text AS vf, f_${amount}::text AS v, rec_to IS NULL AS open, intent
               FROM "t_t2_v3__ver" WHERE field_id = $1 ORDER BY rec_from, valid_from`,
              [amount],
            )
          ).rows,
      );
      expect(amountCells.filter((c: Any) => c.open)).toEqual([
        { vf: "2026-10-01", v: "100", open: true, intent: "update" },
        { vf: "2026-11-01", v: "95", open: true, intent: "schema_switch" },
      ]);
      expect(amountCells).toContainEqual({
        vf: "2026-11-01",
        v: "91",
        open: false,
        intent: "update",
      });
      // Closed before either switch (100.25 from 10-01 on, cut at 11-01): 100.25 → 100.25 → 100.
      expect(amountCells).toContainEqual({
        vf: "2026-10-01",
        v: "100",
        open: false,
        intent: "insert",
      });
      await replaysTheSame();
    },
    T,
  );
  it(
    "a dropped field that was a row's only value: the row still exists, every field empty (existence is not recomputed)",
    async () => {
      const r1 = await w({ table: "notes", intent: "insert", set: { b: "only-b" } });
      const r2 = await w({ table: "notes", intent: "insert", set: { a: "has-a", b: "and-b" } });
      const [id1, id2] = [r1.ops[0].target.row as string, r2.ops[0].target.row as string];
      const d = await draftFrom(1, [{ ...NOTES, fields: [TXT("a"), K(1)], drop_fields: ["b"] }]);
      const t = d.compiled.tables.find((x: Any) => x.name === "notes");
      const [a, k] = ["a", "k"].map((n) => t.fields.find((f: Any) => f.name === n).id);
      await migrate(d, 1, `m_${"3".repeat(16)}`, [t.id], {
        [`tables/${t.id}`]: check([
          { id: id1, fields: { [a]: null, [k]: null } },
          { id: id2, fields: { [a]: "has-a", [k]: null } },
        ]),
      });
      const got = (await rows("notes")).map((r: Any) => [r.row, r.values]);
      expect(Object.fromEntries(got)).toEqual({
        [id1]: { a: null, k: null },
        [id2]: { a: "has-a", k: null },
      });
      await replaysTheSame();
    },
    T,
  );

  it(
    "a dropped field that was a stretch's only value: the stretch still exists, every field empty",
    async () => {
      const b1 = await w({
        table: "plan",
        intent: "insert",
        valid_from: "2026-10-01",
        valid_to: "2026-11-01",
        set: { a: "a1" },
      });
      const e = b1.ops[0].target.entity as string;
      await w({
        table: "plan",
        intent: "update",
        entity: e,
        ver: b1.ops[0].ver,
        valid_from: "2026-10-15",
        valid_to: "2026-12-01",
        set: { b: "b1" },
      });
      const d = await draftFrom(1, [{ ...PLAN, fields: [TXT("a"), K(1)], drop_fields: ["b"] }]);
      const t = d.compiled.tables.find((x: Any) => x.name === "plan");
      const [a, k] = ["a", "k"].map((n) => t.fields.find((f: Any) => f.name === n).id);
      await migrate(d, 1, `m_${"4".repeat(16)}`, [t.id], {
        [`tables/${t.id}`]: check([
          {
            id: e,
            valid: { from: "2026-10-01", to: "2026-11-01" },
            fields: { [a]: "a1", [k]: null },
          },
          {
            id: e,
            valid: { from: "2026-11-01", to: "2026-12-01" },
            fields: { [a]: null, [k]: null },
          },
        ]),
      });
      const plan = await query(s.store, ctx(), {
        table: "plan",
        valid_during: ["2026-01-01", null],
      } as never).then((r: Any) => r.rows);
      expect(plan.map((r: Any) => [r.valid_from, r.valid_to, r.values])).toEqual([
        ["2026-10-01", "2026-11-01", { a: "a1", k: null }],
        ["2026-11-01", "2026-12-01", { a: null, k: null }],
      ]);
      await replaysTheSame();
    },
    T,
  );
  /** The plan's entity: a1 over [10-01, 11-01), b1 over [10-15, 12-01); then b dropped. */
  async function planWithoutB() {
    const b1 = await w({
      table: "plan",
      intent: "insert",
      valid_from: "2026-10-01",
      valid_to: "2026-11-01",
      set: { a: "a1" },
    });
    const e = b1.ops[0].target.entity as string;
    await w({
      table: "plan",
      intent: "update",
      entity: e,
      ver: b1.ops[0].ver,
      valid_from: "2026-10-15",
      valid_to: "2026-12-01",
      set: { b: "b1" },
    });
    const d = await draftFrom(1, [{ ...PLAN, fields: [TXT("a"), K(1)], drop_fields: ["b"] }]);
    const t = d.compiled.tables.find((x: Any) => x.name === "plan");
    const [a, k] = ["a", "k"].map((x) => t.fields.find((f: Any) => f.name === x).id);
    await migrate(d, 1, `m_${"5".repeat(16)}`, [t.id], {
      [`tables/${t.id}`]: check([
        {
          id: e,
          valid: { from: "2026-10-01", to: "2026-11-01" },
          fields: { [a]: "a1", [k]: null },
        },
        {
          id: e,
          valid: { from: "2026-11-01", to: "2026-12-01" },
          fields: { [a]: null, [k]: null },
        },
      ]),
    });
    return e;
  }
  const planRows = async () =>
    (
      await query(s.store, ctx(), { table: "plan", valid_during: ["2026-01-01", null] } as never)
    ).rows.map((r: Any) => [r.valid_from, r.valid_to, r.values.a]);
  const planVer = async () =>
    (
      (await query(s.store, ctx(), {
        table: "plan",
        valid_during: ["2026-01-01", null],
      } as never)) as Any
    ).rows[0].ver as string;

  it(
    "after a drop, a write elsewhere on the entity keeps the stretch whose only value was the dropped field",
    async () => {
      const e = await planWithoutB();
      const r = await w(
        {
          table: "plan",
          intent: "update",
          entity: e,
          ver: await planVer(),
          valid_from: "2026-10-01",
          valid_to: "2026-10-05",
          set: { a: "z" },
        },
        2,
      );
      expect(r.ops[0].fields.a[0].result).toBe("applied");
      expect(await planRows()).toEqual([
        ["2026-10-01", "2026-10-05", "z"],
        ["2026-10-05", "2026-11-01", "a1"],
        ["2026-11-01", "2026-12-01", null],
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "after a drop, a revocation inside that stretch leaves the rest of it; undoing it brings the whole back",
    async () => {
      const e = await planWithoutB();
      const rv = await w(
        {
          table: "plan",
          intent: "revoke",
          entity: e,
          ver: await planVer(),
          valid_from: "2026-11-10",
          valid_to: "2026-11-20",
        },
        2,
      );
      expect(await planRows()).toEqual([
        ["2026-10-01", "2026-11-01", "a1"],
        ["2026-11-01", "2026-11-10", null],
        ["2026-11-20", "2026-12-01", null],
      ]);
      await w(
        {
          table: "plan",
          intent: "update",
          entity: e,
          ver: rv.ops[0].ver,
          revert: { undo: rv.seq },
        },
        2,
      );
      expect(await planRows()).toEqual([
        ["2026-10-01", "2026-11-01", "a1"],
        ["2026-11-01", "2026-12-01", null],
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "after a drop, revoking the row whose only value was the dropped field, then undoing it: the row is back",
    async () => {
      const r1 = await w({ table: "notes", intent: "insert", set: { b: "only-b" } });
      const id1 = r1.ops[0].target.row as string;
      const d = await draftFrom(1, [{ ...NOTES, fields: [TXT("a"), K(1)], drop_fields: ["b"] }]);
      const t = d.compiled.tables.find((x: Any) => x.name === "notes");
      const [a, k] = ["a", "k"].map((x) => t.fields.find((f: Any) => f.name === x).id);
      await migrate(d, 1, `m_${"6".repeat(16)}`, [t.id], {
        [`tables/${t.id}`]: check([{ id: id1, fields: { [a]: null, [k]: null } }]),
      });
      const ver = (await rows("notes"))[0].ver as string;
      const rv = await w({ table: "notes", intent: "revoke", row: id1, ver }, 2);
      expect(await rows("notes")).toEqual([]);
      await w(
        {
          table: "notes",
          intent: "update",
          row: id1,
          ver: rv.ops[0].ver,
          revert: { undo: rv.seq },
        },
        2,
      );
      expect((await rows("notes")).map((r: Any) => [r.row, r.values])).toEqual([
        [id1, { a: null, k: null }],
      ]);
      const count = await read(
        async (tx) =>
          (
            await tx.query<Any>("SELECT row_count::int AS n FROM counts WHERE table_id = $1", [
              t.id,
            ])
          ).rows[0].n,
      );
      expect(count).toBe(1);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a constant recorded on part of a converted cell (a stretch a deletion took away): the cell is cut there",
    async () => {
      const h = await history();
      // Version 2: the amount at least 95, with a constant. Its value from 11-01 on (90.5) breaks
      // it; the fill is recorded from 11-15 on only, as if the block for [11-01, 11-15) were gone.
      const B2 = {
        ...BUDGET,
        fields: [{ ...BUDGET.fields[0], min: 95, backfill: { const: "95" } }, BUDGET.fields[1]],
      };
      const d = await draftFrom(1, [B2]);
      const t2 = d.compiled.tables.find((x: Any) => x.id === "t2");
      const [amount, note] = ["amount", "note"].map(
        (x) => t2.fields.find((f: Any) => f.name === x).id,
      );
      await migrate(d, 1, `m_${"8".repeat(16)}`, ["t2"], {
        "tables/t2": check([
          {
            id: h.entity,
            valid: { from: "2026-10-01", to: "2026-11-01" },
            fields: { [amount]: "100.25", [note]: null },
          },
          {
            id: h.entity,
            valid: { from: "2026-11-01", to: "2026-11-15" },
            fields: { [amount]: "90.5", [note]: null },
          },
          {
            id: h.entity,
            valid: { from: "2026-11-15" },
            fields: { [amount]: "95", [note]: "tight" },
          },
        ]),
        [`backfill/t2/${amount}/0`]: {
          entity: h.entity,
          valid: { from: "2026-11-15" },
          deps: [{ event: h.b1.seq + 2, existence: 0 }],
        },
      });
      expect(
        (await rows("budget")).map((r: Any) => [r.valid_from, r.valid_to, r.values.amount]),
      ).toEqual([
        ["2026-10-01", "2026-11-01", "100.25"],
        ["2026-11-01", "2026-11-15", "90.5"],
        ["2026-11-15", null, "95"],
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a field made required with a constant is not a required one for existence: with its fill gone, the entity still exists there, the field empty",
    async () => {
      const b1 = await w({
        table: "plan",
        intent: "insert",
        valid_from: "2026-10-01",
        valid_to: "2026-11-01",
        set: { a: "a1" },
      });
      const e = b1.ops[0].target.entity as string;
      await w({
        table: "plan",
        intent: "update",
        entity: e,
        ver: b1.ops[0].ver,
        valid_from: "2026-10-15",
        valid_to: "2026-12-01",
        set: { b: "b1" },
      });
      // Version 2: `a` required, with a constant; the fill for [11-01, 12-01) is not recorded, as
      // if a deletion had taken its block away.
      const d = await draftFrom(1, [
        {
          ...PLAN,
          fields: [{ ...TXT("a"), required: true, backfill: { const: "x" } }, TXT("b"), K(2)],
        },
      ]);
      const t = d.compiled.tables.find((x: Any) => x.name === "plan");
      const [a, b, k] = ["a", "b", "k"].map((n) => t.fields.find((f: Any) => f.name === n).id);
      const f = (av: string | null, bv: string | null) => ({ [a]: av, [b]: bv, [k]: null });
      await migrate(d, 1, `m_${"0".repeat(15)}3`, [t.id], {
        [`tables/${t.id}`]: check([
          { id: e, valid: { from: "2026-10-01", to: "2026-10-15" }, fields: f("a1", null) },
          { id: e, valid: { from: "2026-10-15", to: "2026-11-01" }, fields: f("a1", "b1") },
          { id: e, valid: { from: "2026-11-01", to: "2026-12-01" }, fields: f(null, "b1") },
        ]),
      });
      const plan = await query(s.store, ctx(), {
        table: "plan",
        valid_during: ["2026-01-01", null],
      } as never).then((r: Any) => r.rows);
      expect(plan.map((r: Any) => [r.valid_from, r.valid_to, r.values.a, r.values.b])).toEqual([
        ["2026-10-01", "2026-10-15", "a1", null],
        ["2026-10-15", "2026-11-01", "a1", "b1"],
        ["2026-11-01", "2026-12-01", null, "b1"],
      ]);
      await replaysTheSame();
    },
    T,
  );
  for (const kept of [0, 1] as const)
    it(
      `a constant recorded on part of an empty converted cell (fill block ${kept} only): the rest stays empty`,
      async () => {
        const b1 = await w({
          table: "plan",
          intent: "insert",
          valid_from: "2026-10-01",
          valid_to: "2026-11-01",
          set: { a: "a1" },
        });
        const e = b1.ops[0].target.entity as string;
        const b2 = await w({
          table: "plan",
          intent: "update",
          entity: e,
          ver: b1.ops[0].ver,
          valid_from: "2026-10-15",
          valid_to: "2026-11-15",
          set: { b: "b1" },
        });
        const b3 = await w({
          table: "plan",
          intent: "update",
          entity: e,
          ver: b2.ops[0].ver,
          valid_from: "2026-11-15",
          valid_to: "2026-12-01",
          set: { b: "b2" },
        });
        // `a` is empty over [11-01, 12-01), one open empty cell. Version 2 makes it required with
        // a constant; its fill is recorded in two blocks, [11-01, 11-15) and [11-15, 12-01), of
        // which only one is left, as if a deletion had taken the other away.
        const d = await draftFrom(1, [
          {
            ...PLAN,
            fields: [{ ...TXT("a"), required: true, backfill: { const: "x" } }, TXT("b"), K(2)],
          },
        ]);
        const t = d.compiled.tables.find((x: Any) => x.name === "plan");
        const [a, b, k] = ["a", "b", "k"].map((n) => t.fields.find((f: Any) => f.name === n).id);
        const f = (av: string | null, bv: string | null) => ({ [a]: av, [b]: bv, [k]: null });
        const fills = [
          {
            entity: e,
            valid: { from: "2026-11-01", to: "2026-11-15" },
            deps: [{ event: b2.seq + 2, existence: 0 }],
          },
          {
            entity: e,
            valid: { from: "2026-11-15", to: "2026-12-01" },
            deps: [{ event: b3.seq + 2, existence: 0 }],
          },
        ];
        await migrate(d, 1, `m_${"0".repeat(15)}${5 + kept}`, [t.id], {
          [`tables/${t.id}`]: check([
            { id: e, valid: { from: "2026-10-01", to: "2026-10-15" }, fields: f("a1", null) },
            { id: e, valid: { from: "2026-10-15", to: "2026-11-01" }, fields: f("a1", "b1") },
            {
              id: e,
              valid: { from: "2026-11-01", to: "2026-11-15" },
              fields: f(kept === 0 ? "x" : null, "b1"),
            },
            {
              id: e,
              valid: { from: "2026-11-15", to: "2026-12-01" },
              fields: f(kept === 1 ? "x" : null, "b2"),
            },
          ]),
          [`backfill/${t.id}/${a}/${kept}`]: fills[kept],
        });
        const plan = await query(s.store, ctx(), {
          table: "plan",
          valid_during: ["2026-01-01", null],
        } as never).then((r: Any) => r.rows);
        expect(plan.map((r: Any) => [r.valid_from, r.valid_to, r.values.a, r.values.b])).toEqual([
          ["2026-10-01", "2026-10-15", "a1", null],
          ["2026-10-15", "2026-11-01", "a1", "b1"],
          ["2026-11-01", "2026-11-15", kept === 0 ? "x" : null, "b1"],
          ["2026-11-15", "2026-12-01", kept === 1 ? "x" : null, "b2"],
        ]);
        await replaysTheSame();
      },
      T,
    );
  it(
    "a privacy deletion on a row written before a switch that rebuilt its table: refused, not worked out on old shapes",
    async () => {
      const r1 = await w({ table: "notes", intent: "insert", set: { a: "kept", b: "only-b" } });
      const said = `said ${n}`;
      const id1 = r1.ops[0].target.row as string;
      const d = await draftFrom(1, [{ ...NOTES, fields: [TXT("a"), K(1)], drop_fields: ["b"] }]);
      const t = d.compiled.tables.find((x: Any) => x.name === "notes");
      const [a, k] = ["a", "k"].map((x) => t.fields.find((f: Any) => f.name === x).id);
      await migrate(d, 1, `m_${"0".repeat(15)}4`, [t.id], {
        [`tables/${t.id}`]: check([{ id: id1, fields: { [a]: "kept", [k]: null } }]),
      });
      const source = await read(
        async (tx) =>
          (
            await tx.query<Any>(
              `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
               WHERE c.path = 'text' AND c.body LIKE $1`,
              [`%${JSON.stringify(said)}%`],
            )
          ).rows[0].source_id as string,
      );
      const e = await previewDeletion(s.store, { sources: [source] }).catch((x: Any) => x);
      expect({ code: e.code, reason: e.detail?.reason, kind: e.detail?.kind }).toEqual({
        code: "internal",
        reason: "not_implemented",
        kind: "schema_switch",
      });
    },
    T,
  );
  it(
    "a write after a switch settles the row from its items in the new shape: an untouched converted field keeps its converted value",
    async () => {
      const h = await history();
      const d = await draftFrom(1, [RUNS_2]);
      const runsT = d.compiled.tables.find((t: Any) => t.id === "t1");
      const id = (name: string) => runsT.fields.find((f: Any) => f.name === name).id;
      await migrate(d, 1, `m_${"9".repeat(16)}`, ["t1"], {
        "tables/t1": check([
          {
            id: h.run1,
            fields: { [id("distance")]: { value: "5123", unit: "m" }, [id("shoe")]: null },
          },
        ]),
      });
      const ver = (await rows("runs"))[0].ver as string;
      await w({ table: "runs", intent: "update", row: h.run1, ver, set: { shoe: "red" } }, 2);
      expect((await rows("runs")).map((r: Any) => r.values)).toEqual([
        { distance: { value: "5123", unit: "m" }, shoe: "red" },
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "after a switch filling a required field, a write judged on the entity sees the constant: applied, the constant kept",
    async () => {
      const h = await history();
      const B2 = {
        ...BUDGET,
        fields: [
          ...BUDGET.fields,
          {
            name: "owner",
            type: "text",
            required: true,
            description: "whose",
            backfill: { const: "me" },
          },
        ],
      };
      const d = await draftFrom(1, [B2]);
      const t2 = d.compiled.tables.find((x: Any) => x.id === "t2");
      const [amount, note, owner] = ["amount", "note", "owner"].map(
        (x) => t2.fields.find((f: Any) => f.name === x).id,
      );
      const f = (a: string, n: string | null) => ({ [amount]: a, [note]: n, [owner]: "me" });
      await migrate(d, 1, `m_${"0".repeat(15)}1`, ["t2"], {
        "tables/t2": check([
          {
            id: h.entity,
            valid: { from: "2026-10-01", to: "2026-11-01" },
            fields: f("100.25", null),
          },
          {
            id: h.entity,
            valid: { from: "2026-11-01", to: "2026-11-15" },
            fields: f("90.5", null),
          },
          { id: h.entity, valid: { from: "2026-11-15" }, fields: f("90.5", "tight") },
        ]),
        [`backfill/t2/${owner}/0`]: {
          entity: h.entity,
          valid: { from: "2026-10-01" },
          deps: [{ event: h.b1.seq + 2, existence: 0 }],
        },
      });
      const ver = (await rows("budget"))[0].ver as string;
      const r = await w(
        {
          table: "budget",
          intent: "update",
          entity: h.entity,
          ver,
          valid_from: "2026-12-01",
          set: { amount: "80" },
        },
        2,
      );
      expect(r.ops[0].fields.amount[0].result).toBe("applied");
      expect(
        (await rows("budget")).map((x: Any) => [x.valid_from, x.values.amount, x.values.owner]),
      ).toEqual([
        ["2026-10-01", "100.25", "me"],
        ["2026-11-01", "90.5", "me"],
        ["2026-11-15", "90.5", "me"],
        ["2026-12-01", "80", "me"],
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "after a switch filling a required field, undoing a write over the constant gives the constant back",
    async () => {
      const h = await history();
      const B2 = {
        ...BUDGET,
        fields: [
          ...BUDGET.fields,
          {
            name: "owner",
            type: "text",
            required: true,
            description: "whose",
            backfill: { const: "me" },
          },
        ],
      };
      const d = await draftFrom(1, [B2]);
      const t2 = d.compiled.tables.find((x: Any) => x.id === "t2");
      const [amount, note, owner] = ["amount", "note", "owner"].map(
        (x) => t2.fields.find((f: Any) => f.name === x).id,
      );
      const f = (a: string, n: string | null) => ({ [amount]: a, [note]: n, [owner]: "me" });
      await migrate(d, 1, `m_${"0".repeat(15)}2`, ["t2"], {
        "tables/t2": check([
          {
            id: h.entity,
            valid: { from: "2026-10-01", to: "2026-11-01" },
            fields: f("100.25", null),
          },
          {
            id: h.entity,
            valid: { from: "2026-11-01", to: "2026-11-15" },
            fields: f("90.5", null),
          },
          { id: h.entity, valid: { from: "2026-11-15" }, fields: f("90.5", "tight") },
        ]),
        [`backfill/t2/${owner}/0`]: {
          entity: h.entity,
          valid: { from: "2026-10-01" },
          deps: [{ event: h.b1.seq + 2, existence: 0 }],
        },
      });
      const ver = (await rows("budget"))[0].ver as string;
      const you = await w(
        {
          table: "budget",
          intent: "update",
          entity: h.entity,
          ver,
          valid_from: "2026-11-15",
          set: { owner: "you" },
        },
        2,
      );
      expect(you.ops[0].fields.owner[0].result).toBe("applied");
      const ver2 = (await rows("budget"))[0].ver as string;
      const un = await w(
        {
          table: "budget",
          intent: "update",
          entity: h.entity,
          ver: ver2,
          revert: { undo: you.seq },
        },
        2,
      );
      // It erases the change point at 11-15: high impact ① (04-write-and-read «Undoing a write (undo)»),
      // proposing the constant back.
      expect(un.ops[0].fields.owner[0]).toMatchObject({ result: "awaiting", after: "me" });
      const item = un.pending[0].id as string;
      const d1: Any = await pending(s.store, ctx(), { id: item });
      await resolve(s.store, ctx(), {
        id: item,
        decision: "confirm",
        item_ver: d1.item_ver,
      } as never);
      // The write-back's value is the schema constant's: its source says so, nothing carried.
      const src = await read(async (tx) =>
        (
          await tx.query<Any>(
            `SELECT c.body FROM log_content c WHERE c.seq = $1 AND c.path LIKE 'sources/${owner}/%'`,
            [un.seq + 2],
          )
        ).rows.map((x: Any) => JSON.parse(x.body)),
      );
      expect(src).toEqual([[{ kind: "schema_const", sv: 2, field: owner }]]);
      expect((await rows("budget")).map((x: Any) => [x.valid_from, x.values.owner])).toEqual([
        ["2026-10-01", "me"],
        ["2026-11-01", "me"],
        ["2026-11-15", "me"],
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "after a unit change, writing the converted value again is judged the same value: no new version",
    async () => {
      const h = await history();
      const d = await draftFrom(1, [RUNS_2]);
      const runsT = d.compiled.tables.find((t: Any) => t.id === "t1");
      const id = (name: string) => runsT.fields.find((f: Any) => f.name === name).id;
      await migrate(d, 1, `m_${"0".repeat(15)}5`, ["t1"], {
        "tables/t1": check([
          {
            id: h.run1,
            fields: { [id("distance")]: { value: "5123", unit: "m" }, [id("shoe")]: null },
          },
        ]),
      });
      const ver = (await rows("runs"))[0].ver as string;
      const r = await w(
        {
          table: "runs",
          intent: "update",
          row: h.run1,
          ver,
          set: { distance: { value: "5123", unit: "m" } },
        },
        2,
      );
      expect(r.ops[0].fields?.distance?.[0]?.result).not.toBe("applied");
      expect((await rows("runs"))[0].ver).toBe(ver);
      await replaysTheSame();
    },
    T,
  );
  it(
    "after a drop, a write in the stretch whose only value was the dropped field fills no stretch without a value",
    async () => {
      const e = await planWithoutB();
      const r = await w(
        {
          table: "plan",
          intent: "update",
          entity: e,
          ver: await planVer(),
          valid_from: "2026-11-05",
          valid_to: "2026-11-10",
          set: { a: "z" },
        },
        2,
      );
      // The stretch exists (the dropped field kept it): the write does not fill a stretch without a
      // value (05-time «Intervals without a value»), as apply sees it too.
      expect(r.ops[0].fields.a[0].result).toBe("applied");
      expect(r.ops[0].resolved.a).not.toHaveProperty("filled");
      await replaysTheSame();
    },
    T,
  );
  it(
    "a ver from before a switch whose only cells were in the dropped field: accepted, and judged on the state then, no conflict",
    async () => {
      const h = await history();
      const d = await draftFrom(1, [RUNS_2]);
      const runsT = d.compiled.tables.find((t: Any) => t.id === "t1");
      const id = (name: string) => runsT.fields.find((f: Any) => f.name === name).id;
      await migrate(d, 1, `m_${"0".repeat(15)}6`, ["t1"], {
        "tables/t1": check([
          {
            id: h.run1,
            fields: { [id("distance")]: { value: "5123", unit: "m" }, [id("shoe")]: null },
          },
        ]),
      });
      // The note's update was the run's latest version before the switch; its cells are gone.
      const old = h.u1.ops[0].ver as string;
      expect((await rows("runs"))[0].ver).not.toBe(old);
      const r = await w(
        { table: "runs", intent: "update", row: h.run1, ver: old, set: { shoe: "blue" } },
        2,
      );
      expect(r.ops[0].fields.shoe.result).toBe("applied");
      expect(r.pending ?? []).toEqual([]);
      // The ver after the switch is current too.
      const now = (await rows("runs"))[0].ver as string;
      const r2 = await w(
        { table: "runs", intent: "update", row: h.run1, ver: now, set: { shoe: "green" } },
        2,
      );
      expect(r2.ops[0].fields.shoe.result).toBe("applied");
      await replaysTheSame();
    },
    T,
  );
  it(
    "a constant recorded where the row or entity does not exist at the switch (09 §5.5): a timeless row only in the sources table, a state stretch with that field only",
    async () => {
      // State, with a required amount: 1 over [10-01, 11-01). Timeless: one note.
      const b1 = await w({
        table: "budget",
        intent: "insert",
        valid_from: "2026-10-01",
        valid_to: "2026-11-01",
        set: { amount: "1" },
      });
      const e = b1.ops[0].target.entity as string;
      const r1 = await w({ table: "notes", intent: "insert", set: { a: "kept" } });
      const id1 = r1.ops[0].target.row as string;
      // A row the fill lists that is not there at the switch (a deletion took it away).
      const ghost = `r_${"7".repeat(26)}`;
      const owner = () => ({
        name: "owner",
        type: "text",
        required: true,
        description: "whose",
        backfill: { const: "me" },
      });
      const d = await draftFrom(1, [
        { ...BUDGET, fields: [...BUDGET.fields, owner()] },
        { ...NOTES, fields: [...NOTES.fields, owner()] },
      ]);
      const budget = d.compiled.tables.find((x: Any) => x.name === "budget");
      const notes = d.compiled.tables.find((x: Any) => x.name === "notes");
      const bf = (n: string) => budget.fields.find((f: Any) => f.name === n).id;
      const nf = (n: string) => notes.fields.find((f: Any) => f.name === n).id;
      const dep = [{ event: b1.seq + 2, existence: 0 }];
      const bfields = (amount: string | null) => ({
        [bf("amount")]: amount,
        [bf("note")]: null,
        [bf("owner")]: "me",
      });
      await migrate(d, 1, `m_${"0".repeat(15)}7`, [budget.id, notes.id], {
        [`tables/${budget.id}`]: check([
          { id: e, valid: { from: "2026-10-01", to: "2026-11-01" }, fields: bfields("1") },
          // Where the entity does not exist (its amount, required, missing): the owner only.
          { id: e, valid: { from: "2026-11-01", to: "2026-11-15" }, fields: bfields(null) },
        ]),
        [`tables/${notes.id}`]: check([
          {
            id: id1,
            fields: { [nf("a")]: "kept", [nf("b")]: null, [nf("k")]: null, [nf("owner")]: "me" },
          },
        ]),
        [`backfill/${budget.id}/${bf("owner")}/0`]: {
          entity: e,
          valid: { from: "2026-10-01", to: "2026-11-01" },
          deps: dep,
        },
        [`backfill/${budget.id}/${bf("owner")}/1`]: {
          entity: e,
          valid: { from: "2026-11-01", to: "2026-11-15" },
          deps: dep,
        },
        [`backfill_rows/${notes.id}/${nf("owner")}/0`]: [ghost, id1].sort(),
      });
      expect(
        (await rows("budget")).map((r: Any) => [
          r.valid_from,
          r.valid_to,
          r.values.amount,
          r.values.owner,
        ]),
      ).toEqual([
        ["2026-10-01", "2026-11-01", "1", "me"],
        ["2026-11-01", "2026-11-15", null, "me"],
      ]);
      // The listed row that is not there gets no row, only its constant in the sources table.
      expect((await rows("notes")).map((r: Any) => r.row)).toEqual([id1]);
      const ghostSources = await read(
        async (tx) =>
          (await tx.query<Any>("SELECT source_kind FROM base_sources WHERE row_id = $1", [ghost]))
            .rows,
      );
      expect(ghostSources).toEqual([{ source_kind: "schema_const" }]);
      await replaysTheSame();
    },
    T,
  );

  /**
   * Version 2 as the history leaves it: the budget gains a required `owner` with the constant "me"
   * over the entity's whole existence; `extra` are further tables of the version (new ones).
   * Returns the fields' IDs and the entity's `ver` read before the switch.
   */
  async function ownerSwitch(
    h: Any,
    id: string,
    extra: unknown[] = [],
    budget: Any = { ...BUDGET, fields: [...BUDGET.fields, OWNER] },
  ) {
    const before = (await rows("budget"))[0].ver as string;
    const d = await draftFrom(1, [budget, ...extra]);
    const t2 = d.compiled.tables.find((x: Any) => x.id === "t2");
    const [amount, note, owner] = ["amount", "note", "owner"].map(
      (x) => t2.fields.find((f: Any) => f.name === x)?.id,
    );
    const f = (a: string, n: string | null) => ({ [amount]: a, [note]: n, [owner]: "me" });
    await migrate(d, 1, id, ["t2"], {
      "tables/t2": check([
        {
          id: h.entity,
          valid: { from: "2026-10-01", to: "2026-11-01" },
          fields: f("100.25", null),
        },
        { id: h.entity, valid: { from: "2026-11-01", to: "2026-11-15" }, fields: f("90.5", null) },
        { id: h.entity, valid: { from: "2026-11-15" }, fields: f("90.5", "tight") },
      ]),
      [`backfill/t2/${owner}/0`]: {
        entity: h.entity,
        valid: { from: "2026-10-01" },
        deps: [{ event: h.b1.seq + 2, existence: 0 }],
      },
    });
    return { amount, note, owner, before, compiled: d.compiled };
  }
  /** The `sources/<owner>/<k>` blocks of the `write.base` events of operation `op`. */
  const sourcesOf = (op: number, field: string) =>
    read(async (tx) =>
      (
        await tx.query<Any>(
          `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.op = $1 AND e.type = 'write.base' AND c.path LIKE $2 ORDER BY c.seq, c.path`,
          [op, `sources/${field}/%`],
        )
      ).rows.map((x: Any) => JSON.parse(x.body)),
    );
  const carriedOf = (op: number, field: string) =>
    read(async (tx) =>
      (
        await tx.query<Any>(
          `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.op = $1 AND e.type = 'write.base' AND c.path LIKE $2 ORDER BY c.seq, c.path`,
          [op, `fields/${field}/%`],
        )
      ).rows.map((x: Any) => JSON.parse(x.body).carried ?? null),
    );

  it(
    "undo of a schema switch's operation: undo_target, nothing written",
    async () => {
      const h = await history();
      await ownerSwitch(h, `m_${"0".repeat(15)}7`);
      const switchOp = await read(
        async (tx) =>
          (
            await tx.query<Any>(
              "SELECT coalesce(op, seq) AS op FROM log_events WHERE type = 'schema.switched' ORDER BY seq DESC LIMIT 1",
            )
          ).rows[0].op as number,
      );
      const ver = (await rows("budget"))[0].ver as string;
      const e = await w(
        {
          table: "budget",
          intent: "update",
          entity: h.entity,
          ver,
          revert: { undo: Number(switchOp) },
        },
        2,
      ).catch((x: Any) => x);
      expect({ code: e.code, reason: e.detail?.reason }).toEqual({
        code: "invalid_argument",
        reason: "undo_target",
      });
      await replaysTheSame();
    },
    T,
  );
  it(
    "a ver from before the switch, written straight onto the constant's field: applied, no conflict",
    async () => {
      const h = await history();
      const { before } = await ownerSwitch(h, `m_${"0".repeat(15)}8`);
      const r = await w(
        {
          table: "budget",
          intent: "update",
          entity: h.entity,
          ver: before,
          valid_from: "2026-12-01",
          set: { owner: "you" },
        },
        2,
      );
      expect(r.ops[0].fields.owner[0].result).toBe("applied");
      expect(r.pending ?? []).toEqual([]);
      expect((await rows("budget")).map((x: Any) => [x.valid_from, x.values.owner])).toEqual([
        ["2026-10-01", "me"],
        ["2026-11-01", "me"],
        ["2026-11-15", "me"],
        ["2026-12-01", "you"],
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "two switches, then a judged write: the first's constant carried through the second",
    async () => {
      const h = await history();
      const { compiled } = await ownerSwitch(h, `m_${"0".repeat(15)}9`);
      // Version 3 drops the note: the budget rebuilt again, its owner kept.
      const d3 = await draftFrom(2, [
        {
          ...BUDGET,
          fields: [BUDGET.fields[0], (({ backfill: _, ...o }) => o)(OWNER)],
          drop_fields: ["note"],
        },
      ]);
      expect(compiled.sv).toBe(2);
      const t3 = d3.compiled.tables.find((x: Any) => x.id === "t2");
      const [a3, o3] = ["amount", "owner"].map((x) => t3.fields.find((f: Any) => f.name === x).id);
      await migrate(d3, 2, `m_${"1".repeat(15)}0`, ["t2"], {
        "tables/t2": check([
          {
            id: h.entity,
            valid: { from: "2026-10-01", to: "2026-11-01" },
            fields: { [a3]: "100.25", [o3]: "me" },
          },
          { id: h.entity, valid: { from: "2026-11-01" }, fields: { [a3]: "90.5", [o3]: "me" } },
        ]),
      });
      const ver = (await rows("budget"))[0].ver as string;
      const r = await w(
        {
          table: "budget",
          intent: "update",
          entity: h.entity,
          ver,
          valid_from: "2026-12-01",
          set: { amount: "80" },
        },
        3,
      );
      expect(r.ops[0].fields.amount[0].result).toBe("applied");
      expect(
        (await rows("budget")).map((x: Any) => [x.valid_from, x.values.amount, x.values.owner]),
      ).toEqual([
        ["2026-10-01", "100.25", "me"],
        ["2026-11-01", "90.5", "me"],
        ["2026-12-01", "80", "me"],
      ]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "take_candidate after a switch: a required field filled from the merge base is the constant, written as schema_const",
    async () => {
      const h = await history();
      const { owner } = await ownerSwitch(h, `m_${"1".repeat(15)}1`);
      const ver = (await rows("budget"))[0].ver as string;
      await w(
        { table: "budget", intent: "revoke", entity: h.entity, ver, valid_from: "2026-12-01" },
        2,
      );
      const b = await w(
        {
          table: "budget",
          intent: "update",
          entity: h.entity,
          ver,
          valid_from: "2026-12-01",
          valid_to: "2027-01-01",
          set: { amount: "70" },
        },
        2,
      );
      const item = b.pending?.[0]?.id as string;
      expect(item).toBeDefined();
      const detail: Any = await pending(s.store, ctx(), { id: item });
      const took: Any = await resolve(s.store, ctx(), {
        id: item,
        item_ver: detail.item_ver,
        decision: "take_candidate",
      } as never);
      // The owner over [12-01, 01-01) comes back from the merge base, where the constant gives it.
      expect(await sourcesOf(took.write.seq, owner)).toEqual([
        [{ kind: "schema_const", sv: 2, field: owner }],
      ]);
      expect(await carriedOf(took.write.seq, owner)).toEqual([null]);
      expect(
        (await rows("budget")).map((x: Any) => [x.valid_from, x.valid_to, x.values.owner]),
      ).toContainEqual(["2026-12-01", "2027-01-01", "me"]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "take_previous after a switch: the field back to the constant, written as schema_const",
    async () => {
      const h = await history();
      const { owner } = await ownerSwitch(h, `m_${"1".repeat(15)}2`);
      const ver = (await rows("budget"))[0].ver as string;
      await w(
        {
          table: "budget",
          intent: "update",
          entity: h.entity,
          ver,
          valid_from: "2026-12-01",
          set: { owner: "x" },
        },
        2,
      );
      const y = await w(
        {
          table: "budget",
          intent: "update",
          entity: h.entity,
          ver,
          valid_from: "2026-12-01",
          set: { owner: "y" },
        },
        2,
      );
      const item = y.pending?.[0]?.id as string;
      expect(item).toBeDefined();
      const detail: Any = await pending(s.store, ctx(), { id: item });
      const took: Any = await resolve(s.store, ctx(), {
        id: item,
        item_ver: detail.item_ver,
        decision: "take_previous",
      } as never);
      expect(await sourcesOf(took.write.seq, owner)).toEqual([
        [{ kind: "schema_const", sv: 2, field: owner }],
      ]);
      expect((await rows("budget")).map((x: Any) => x.values.owner)).toEqual(["me", "me", "me"]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a ref to an entity only a switch's constant keeps in existence: found (the reference check reads the constant)",
    async () => {
      const b1 = await w({
        table: "budget",
        intent: "insert",
        valid_from: "2026-10-01",
        valid_to: "2026-11-01",
        set: { amount: "1" },
      });
      const e = b1.ops[0].target.entity as string;
      const LINKS = {
        name: "links",
        kind: "base",
        description: "links to a budget",
        time: { type: "none" },
        fields: [
          {
            name: "to",
            type: "ref",
            required: true,
            description: "which budget",
            ref: { table: "budget", target: "entity" },
          },
        ],
      };
      const d = await draftFrom(1, [{ ...BUDGET, fields: [...BUDGET.fields, OWNER] }, LINKS]);
      const t2 = d.compiled.tables.find((x: Any) => x.id === "t2");
      const [amount, note, owner] = ["amount", "note", "owner"].map(
        (x) => t2.fields.find((f: Any) => f.name === x).id,
      );
      const dep = [{ event: b1.seq + 2, existence: 0 }];
      const f = (a: string | null) => ({ [amount]: a, [note]: null, [owner]: "me" });
      // The fill recorded also over [11-01, 11-15), where the entity is not there (a deletion took
      // that part away): that stretch exists with the owner only.
      await migrate(d, 1, `m_${"1".repeat(15)}3`, ["t2"], {
        "tables/t2": check([
          { id: e, valid: { from: "2026-10-01", to: "2026-11-01" }, fields: f("1") },
          { id: e, valid: { from: "2026-11-01", to: "2026-11-15" }, fields: f(null) },
        ]),
        [`backfill/t2/${owner}/0`]: {
          entity: e,
          valid: { from: "2026-10-01", to: "2026-11-01" },
          deps: dep,
        },
        [`backfill/t2/${owner}/1`]: {
          entity: e,
          valid: { from: "2026-11-01", to: "2026-11-15" },
          deps: dep,
        },
      });
      // Its own stretch revoked: only the constant's keeps it in existence.
      const ver = (await rows("budget"))[0].ver as string;
      await w(
        {
          table: "budget",
          intent: "revoke",
          entity: e,
          ver,
          valid_from: "2026-10-01",
          valid_to: "2026-11-01",
        },
        2,
      );
      expect((await rows("budget")).map((x: Any) => [x.valid_from, x.valid_to])).toEqual([
        ["2026-11-01", "2026-11-15"],
      ]);
      const r = await w({ table: "links", intent: "insert", set: { to: e } }, 2);
      expect(r.ops[0].fields.to.result).toBe("applied");
      await replaysTheSame();
    },
    T,
  );
  it(
    "a flagged duplicate across a unit change: a later write on the row written before keeps it matching",
    async () => {
      const h = await history();
      const R2 = { ...RUNS_2, duplicate_keys: [["distance"]] };
      const d = await draftFrom(1, [R2]);
      const t1 = d.compiled.tables.find((x: Any) => x.id === "t1");
      const id1 = (name: string) => t1.fields.find((f: Any) => f.name === name).id;
      await migrate(d, 1, `m_${"1".repeat(15)}4`, ["t1"], {
        "tables/t1": check([
          {
            id: h.run1,
            fields: { [id1("distance")]: { value: "5123", unit: "m" }, [id1("shoe")]: null },
          },
        ]),
      });
      // 5.123 km is 5123 m: the new run matches the first one, converted.
      const r3 = await w(
        { table: "runs", intent: "insert", set: { distance: { value: "5123", unit: "m" } } },
        2,
      );
      const flagged = (r3.pending ?? []).find((x: Any) => x.type === "flagged");
      expect(flagged).toBeDefined();
      const ver1 = (await rows("runs")).find((x: Any) => x.row === h.run1).ver as string;
      await w({ table: "runs", intent: "update", row: h.run1, ver: ver1, set: { shoe: "old" } }, 2);
      const after: Any = await pending(s.store, ctx(), { id: flagged.id });
      expect(after.status ?? after.state).not.toBe("superseded");
      expect(after.closed ?? false).toBe(false);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a constant on a field a later switch drops: the stretch it alone held still exists for judge, as for apply",
    async () => {
      const b1 = await w({
        table: "plan",
        intent: "insert",
        valid_from: "2026-10-01",
        valid_to: "2026-11-01",
        set: { a: "a1" },
      });
      const e = b1.ops[0].target.entity as string;
      const C = { ...TXT("c"), required: true, backfill: { const: "x" } };
      // Version 2: `c` required with a constant, recorded also where the entity is not there
      // (a deletion took that part away): [11-01, 11-15) exists with `c` only.
      const d2 = await draftFrom(1, [{ ...PLAN, fields: [TXT("a"), TXT("b"), K(2), C] }]);
      const t = d2.compiled.tables.find((x: Any) => x.name === "plan");
      const [a, b, k, c] = ["a", "b", "k", "c"].map(
        (x) => t.fields.find((f: Any) => f.name === x).id,
      );
      const dep = [{ event: b1.seq + 2, existence: 0 }];
      await migrate(d2, 1, `m_${"1".repeat(15)}5`, [t.id], {
        [`tables/${t.id}`]: check([
          {
            id: e,
            valid: { from: "2026-10-01", to: "2026-11-01" },
            fields: { [a]: "a1", [b]: null, [k]: null, [c]: "x" },
          },
          {
            id: e,
            valid: { from: "2026-11-01", to: "2026-11-15" },
            fields: { [a]: null, [b]: null, [k]: null, [c]: "x" },
          },
        ]),
        [`backfill/${t.id}/${c}/0`]: {
          entity: e,
          valid: { from: "2026-10-01", to: "2026-11-01" },
          deps: dep,
        },
        [`backfill/${t.id}/${c}/1`]: {
          entity: e,
          valid: { from: "2026-11-01", to: "2026-11-15" },
          deps: dep,
        },
      });
      // Version 3 drops `c`: [11-01, 11-15) is held only by the constant of a dropped field.
      const d3 = await draftFrom(2, [
        { ...PLAN, fields: [TXT("a"), TXT("b"), K(2)], drop_fields: ["c"] },
      ]);
      await migrate(d3, 2, `m_${"1".repeat(15)}6`, [t.id], {
        [`tables/${t.id}`]: check([
          {
            id: e,
            valid: { from: "2026-10-01", to: "2026-11-01" },
            fields: { [a]: "a1", [b]: null, [k]: null },
          },
          {
            id: e,
            valid: { from: "2026-11-01", to: "2026-11-15" },
            fields: { [a]: null, [b]: null, [k]: null },
          },
        ]),
      });
      const r = await w(
        {
          table: "plan",
          intent: "update",
          entity: e,
          ver: await planVer(),
          valid_from: "2026-11-05",
          valid_to: "2026-11-10",
          set: { a: "z" },
        },
        3,
      );
      expect(r.ops[0].fields.a[0].result).toBe("applied");
      expect(r.ops[0].resolved?.a ?? {}).not.toHaveProperty("filled");
      await replaysTheSame();
    },
    T,
  );

  it.each(["both pending", "both carried out", "the second cancelled"])(
    "a write-back restoring the row that a deletion's replay made a revoke, %s: the switch rebuilds the row as the replay has it",
    async (then) => {
      // The minimized history of the delete-op property (seed -77128156), through the operations.
      // A row revoked, then brought back by taking a stale write;
      // another stale write resolved as the previous version, and that resolution undone: the
      // undo's write-back restores the row. Deleting the insert's source, then the taken write's,
      // leaves nothing before the revoke to bring back: the second deletion restates the undo's
      // existence item as a revoke (03-deletion «Definition of the result of a deletion»).
      const sourceOf = (k: number) =>
        read(
          async (tx) =>
            (
              await tx.query<Any>(
                `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
                 WHERE c.path = 'text' AND c.body LIKE $1`,
                [`%${JSON.stringify(`said ${k}`)}%`],
              )
            ).rows[0].source_id as string,
        );
      const r1 = await w({ table: "notes", intent: "insert", set: { a: "1", b: "x" } });
      const inserted = n;
      const id1 = r1.ops[0].target.row as string;
      const ver0 = r1.ops[0].ver as string;
      await w({ table: "notes", intent: "revoke", row: id1, ver: ver0 });
      const stale1 = await w({
        table: "notes",
        intent: "update",
        row: id1,
        ver: ver0,
        set: { a: "2" },
      });
      const taken = n;
      const take = async (item: string, decision: string) => {
        const detail: Any = await pending(s.store, ctx(), { id: item });
        return resolve(s.store, ctx(), { id: item, item_ver: detail.item_ver, decision } as never);
      };
      await take(stale1.pending[0].id, "take_candidate");
      const stale2 = await w({
        table: "notes",
        intent: "update",
        row: id1,
        ver: ver0,
        set: { a: "9" },
      });
      await take(stale2.pending[0].id, "take_previous");
      // The resolution's operation: what the undo names.
      const resolution = await read(
        async (tx) =>
          (
            await tx.query<Any>(
              "SELECT max(seq)::int AS seq FROM log_events WHERE type = 'item.resolved'",
            )
          ).rows[0].seq as number,
      );
      const now1 = (await rows("notes"))[0].ver as string;
      await w({
        table: "notes",
        intent: "update",
        row: id1,
        ver: now1,
        revert: { undo: resolution },
      });
      expect((await rows("notes")).map((r: Any) => r.values)).toEqual([
        { a: "2", b: "x", k: null },
      ]);

      const anchor = anchorStore();
      const ids: string[] = [];
      for (const [i, k] of [inserted, taken].entries()) {
        const { binding } = await previewDeletion(s.store, { sources: [await sourceOf(k)] });
        const c: Any = await confirmDeletion(s.store, anchor, ctx(), {
          binding,
          handle: `dc_replayed${i}`,
        });
        ids.push(c.deletion.id);
      }
      expect(await rows("notes")).toEqual([]);
      if (then === "both carried out")
        for (const id of ids)
          await executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: now() });
      // The cancellation's replay turns the undo's existence item back into a restore.
      if (then === "the second cancelled") {
        const detail: Any = await pending(s.store, ctx(), { id: ids[1] });
        await resolve(
          s.store,
          ctx(),
          { id: ids[1], item_ver: detail.item_ver, decision: "cancel" } as never,
          { anchor },
        );
      }
      const before = (await rows("notes")).map((r: Any) => r.values);
      expect(before).toEqual(then === "the second cancelled" ? [{ a: "2", b: null, k: null }] : []);

      const d = await draftFrom(1, [{ ...NOTES, fields: [TXT("a"), K(1)], drop_fields: ["b"] }]);
      const t = d.compiled.tables.find((x: Any) => x.name === "notes");
      const [a, k] = ["a", "k"].map((x) => t.fields.find((f: Any) => f.name === x).id);
      await migrate(d, 1, `m_${"3".repeat(16)}`, [t.id], {
        [`tables/${t.id}`]: check(
          before.map((v: Any) => ({ id: id1, fields: { [a]: v.a, [k]: null } })),
        ),
      });
      expect((await rows("notes")).map((r: Any) => r.values)).toEqual(
        before.map((v: Any) => ({ a: v.a, k: null })),
      );
      await replaysTheSame();
    },
    T,
  );
});

/**
 * Version 1's writes (`history`), then `more` (more writes in version 1), then the switch to version
 * 2 as the first case makes it; `distance`, run1's distance in version 2's shape.
 */
async function switchedTo2(
  o: {
    readonly more?: (h: Awaited<ReturnType<typeof history>>) => Promise<void>;
    readonly distance?: { readonly value: string; readonly unit: string };
  } = {},
) {
  const h = await history();
  await o.more?.(h);
  const { draft, slot, compiled } = await draft2();
  const runsT = compiled.tables.find((t: Any) => t.id === "t1");
  const budgetT = compiled.tables.find((t: Any) => t.id === "t2");
  const owner = budgetT.fields.find((f: Any) => f.name === "owner").id;
  const id = (t: Any, name: string) => t.fields.find((f: Any) => f.name === name).id;
  const fields = (amount: string, note: string | null) => ({
    [id(budgetT, "amount")]: amount,
    [id(budgetT, "note")]: note,
    [owner]: "me",
  });
  await start(slot);
  const sw = await append([
    switched(slot, draft, {
      "tables/t1": check([
        {
          id: h.run1,
          fields: {
            [id(runsT, "distance")]: o.distance ?? { value: "5123", unit: "m" },
            [id(runsT, "shoe")]: null,
          },
        },
      ]),
      "tables/t2": check([
        {
          id: h.entity,
          valid: { from: "2026-10-01", to: "2026-11-01" },
          fields: fields("100.3", null),
        },
        {
          id: h.entity,
          valid: { from: "2026-11-01", to: "2026-11-15" },
          fields: fields("90.5", null),
        },
        { id: h.entity, valid: { from: "2026-11-15" }, fields: fields("90.5", "tight") },
      ]),
      [`backfill/t2/${owner}/0`]: {
        entity: h.entity,
        valid: { from: "2026-10-01" },
        deps: [{ event: h.b1.seq + 2, existence: 0 }],
      },
    }),
  ]);
  return { h, sw };
}

describe("history across a rebuilding switch: in the current version (05-time «The return contract»)", () => {
  it(
    "timeline: each entry's values in the current version, a dropped field left out and marked",
    async () => {
      const { h } = await switchedTo2();
      const tl: Any = await readHistory(s.store, ctx(), { table: "runs", row: h.run1 } as never);
      expect(tl.sv).toBe(2);
      // The update wrote the dropped note only; the insert, the distance (now in metres) and it.
      expect(
        tl.entries.map((e: Any) => [
          e.intent,
          Object.fromEntries(Object.entries(e.fields).map(([k, v]: Any) => [k, v.after])),
          e.dropped_fields,
        ]),
      ).toEqual([
        ["update", {}, true],
        ["insert", { distance: { value: "5123", unit: "m" } }, true],
      ]);
      // No field is named by its ID.
      expect(JSON.stringify(tl.entries)).not.toMatch(/"f\d+"/);
    },
    T,
  );

  it(
    "timeline: values written before the switch at the current precision, before and after alike",
    async () => {
      const { h } = await switchedTo2();
      const tb: Any = await readHistory(s.store, ctx(), {
        table: "budget",
        entity: h.entity,
      } as never);
      expect(
        tb.entries.map((e: Any) => [
          e.intent,
          Object.fromEntries(
            Object.entries(e.fields).map(([k, v]: Any) => [k, [v.before ?? null, v.after]]),
          ),
          e.dropped_fields,
        ]),
      ).toEqual([
        ["update", { note: [null, "tight"] }, undefined],
        ["update", { amount: ["100.3", "90.5"] }, undefined],
        ["insert", { amount: [null, "100.3"] }, undefined],
      ]);
    },
    T,
  );

  it(
    "changes: in the current version, with its sv; a write of a dropped field alone has no entry",
    async () => {
      const { h } = await switchedTo2();
      const ch: Any = await readHistory(s.store, ctx(), {
        table: "runs",
        mode: "changes",
        since: 0,
      } as never);
      expect(ch.sv).toBe(2);
      expect(
        ch.changes
          .filter((c: Any) => c.target.row === h.run1)
          .map((c: Any) => [c.intent, c.fields]),
      ).toEqual([["insert", { distance: { after: { value: "5123", unit: "m" } } }]]);
    },
    T,
  );

  it(
    "changes: the operation that made a row has an entry though its only field was dropped",
    async () => {
      const r1 = await w({ table: "notes", intent: "insert", set: { b: "only-b" } });
      const id1 = r1.ops[0].target.row as string;
      const d = await draftFrom(1, [{ ...NOTES, fields: [TXT("a"), K(1)], drop_fields: ["b"] }]);
      const t = d.compiled.tables.find((x: Any) => x.name === "notes");
      const [a, k] = ["a", "k"].map((n) => t.fields.find((f: Any) => f.name === n).id);
      await migrate(d, 1, `m_${"4".repeat(16)}`, [t.id], {
        [`tables/${t.id}`]: check([{ id: id1, fields: { [a]: null, [k]: null } }]),
      });
      const ch: Any = await readHistory(s.store, ctx(), {
        table: "notes",
        row: id1,
        mode: "changes",
        since: 0,
      } as never);
      expect(ch.changes.map((c: Any) => [c.seq, c.intent, c.fields])).toEqual([
        [r1.seq, "insert", {}],
      ]);
      const tl: Any = await readHistory(s.store, ctx(), { table: "notes", row: id1 } as never);
      expect(tl.entries.map((e: Any) => [e.intent, e.fields, e.dropped_fields])).toEqual([
        ["insert", {}, true],
      ]);
    },
    T,
  );

  it(
    "timeline: the value an earlier write of the same request gave is the before, in the current version",
    async () => {
      let written: Any;
      const { h } = await switchedTo2({
        more: async (h1) => {
          written = await write(s.store, ctx(), {
            sv: 1,
            evidence: [{ kind: "user_message", text: `said ${++n}` }],
            idempotency_key: `k-${n}`,
            ops: [
              {
                table: "runs",
                intent: "update",
                row: h1.run1,
                ver: h1.u1.ops[0].ver,
                set: { distance: { value: "6", unit: "km" } },
              },
              {
                table: "runs",
                intent: "update",
                row: h1.run1,
                ver: h1.u1.ops[0].ver,
                set: { distance: { value: "7", unit: "km" } },
              },
            ],
          });
        },
        distance: { value: "7000", unit: "m" },
      });
      const tl: Any = await readHistory(s.store, ctx(), { table: "runs", row: h.run1 } as never);
      const ofOp = tl.entries.filter((e: Any) => e.seq === written.seq);
      expect(ofOp.map((e: Any) => [e.fields.distance.before, e.fields.distance.after])).toEqual([
        [
          { value: "6000", unit: "m" },
          { value: "7000", unit: "m" },
        ],
        [
          { value: "5123", unit: "m" },
          { value: "6000", unit: "m" },
        ],
      ]);
    },
    T,
  );

  it(
    "a precision lowered so that before and after read the same: timeline lists it, changes does not",
    async () => {
      let written: Any;
      const { h } = await switchedTo2({
        more: async (h1) => {
          written = await w({
            table: "budget",
            intent: "update",
            entity: h1.entity,
            ver: h1.b3.ops[0].ver,
            valid_from: "2026-11-01",
            set: { amount: "90.54" },
          });
        },
      });
      const tb: Any = await readHistory(s.store, ctx(), {
        table: "budget",
        entity: h.entity,
      } as never);
      const entry = tb.entries.find((e: Any) => e.seq === written.seq);
      const amounts = [entry.fields.amount].flat();
      expect(amounts.map((a: Any) => [a.before, a.after])).toEqual(
        amounts.map(() => ["90.5", "90.5"]),
      );
      const ch: Any = await readHistory(s.store, ctx(), {
        table: "budget",
        entity: h.entity,
        mode: "changes",
        since: 0,
      } as never);
      expect(ch.changes.map((c: Any) => c.seq)).not.toContain(written.seq);
    },
    T,
  );

  it(
    "changes of one row: a write of a field since dropped alone has no entry there either",
    async () => {
      const { h } = await switchedTo2();
      const ch: Any = await readHistory(s.store, ctx(), {
        table: "runs",
        row: h.run1,
        mode: "changes",
        since: 0,
      } as never);
      expect(ch.changes.map((c: Any) => [c.seq, c.intent])).toEqual([[h.r1seq, "insert"]]);
    },
    T,
  );

  it(
    "changes: the write a deletion made the row's first creation has the entry, its fields dropped",
    async () => {
      const r1 = await w({ table: "notes", intent: "insert", set: { b: "first" } });
      const id1 = r1.ops[0].target.row as string;
      const r2 = await w({
        table: "notes",
        intent: "update",
        row: id1,
        ver: r1.ops[0].ver,
        set: { b: "second" },
      });
      const source = await read(async (tx) => {
        const r = await tx.query<{ source_id: string }>(
          `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%said ${n - 1}%`],
        );
        return r.rows[0]?.source_id as string;
      });
      const { binding } = await previewDeletion(s.store, { sources: [source] });
      await confirmDeletion(s.store, anchorStore(), ctx(), { binding, handle: "dc_moved" });
      const d = await draftFrom(1, [{ ...NOTES, fields: [TXT("a"), K(1)], drop_fields: ["b"] }]);
      const t = d.compiled.tables.find((x: Any) => x.name === "notes");
      const [a, k] = ["a", "k"].map((x) => t.fields.find((f: Any) => f.name === x).id);
      await migrate(d, 1, `m_${"5".repeat(16)}`, [t.id], {
        [`tables/${t.id}`]: check([{ id: id1, fields: { [a]: null, [k]: null } }]),
      });
      const ch: Any = await readHistory(s.store, ctx(), {
        table: "notes",
        row: id1,
        mode: "changes",
        since: 0,
      } as never);
      expect(ch.changes.map((c: Any) => [c.seq, c.intent, c.fields])).toEqual([
        [r2.seq, "insert", {}],
      ]);
    },
    T,
  );

  it(
    "two switches, v1 to v2 to v3: each value converted from its own version to the current one",
    async () => {
      const { h } = await switchedTo2();
      // In version 2 (metres): 6000 m.
      const u2 = await w(
        {
          table: "runs",
          intent: "update",
          row: h.run1,
          set: { distance: { value: "6000", unit: "m" } },
        },
        2,
      );
      // Version 3: back to kilometres.
      const runs3 = {
        ...RUNS,
        fields: [
          { ...RUNS.fields[0], unit: "km" },
          { name: "shoe", type: "text", description: "which shoe" },
        ],
      };
      const { backfill: _, ...ownerAsIs } = OWNER;
      const budget3 = {
        ...BUDGET_2,
        fields: [BUDGET_2.fields[0], BUDGET_2.fields[1], ownerAsIs],
      };
      const d = await draftFrom(2, [runs3, budget3]);
      const t = d.compiled.tables.find((x: Any) => x.name === "runs");
      const [dist, shoe] = ["distance", "shoe"].map(
        (x) => t.fields.find((f: Any) => f.name === x).id,
      );
      await migrate(d, 2, `m_${"6".repeat(16)}`, [t.id], {
        [`tables/${t.id}`]: check([
          { id: h.run1, fields: { [dist]: { value: "6", unit: "km" }, [shoe]: null } },
        ]),
      });
      const tl: Any = await readHistory(s.store, ctx(), { table: "runs", row: h.run1 } as never);
      expect(tl.sv).toBe(3);
      const after = (seq: number) =>
        tl.entries.find((e: Any) => e.seq === seq)?.fields.distance?.after;
      expect(after(u2.seq)).toEqual({ value: "6", unit: "km" });
      expect(after(h.r1seq)).toEqual({ value: "5.123", unit: "km" });
      expect(tl.entries.find((e: Any) => e.seq === u2.seq).fields.distance.before).toEqual({
        value: "5.123",
        unit: "km",
      });
    },
    T,
  );
});
