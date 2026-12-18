// `activity` (04-contract section 10; 04-contract-types §4.11): the operation feed and the tables of
// a slot changed after a position, as a user session and as a connection see them.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activity,
  appendOperation,
  applyEvents,
  changeConnectionSlots,
  createOpsContext,
  createTenant,
  eventsOf,
  issueConnection,
  removeSlot,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { scratchAnchorStore } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"5".repeat(26)}`;
const USER = `u_${"6".repeat(26)}`;
const CONN = `ci_${"7".repeat(26)}`;

let root = "";
let s: TenantStore;
let minute = 0;
const ctx = (actor = USER, visibility: unknown = { kind: "all" }) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: null,
    visibility: visibility as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-12-18T05:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

const slotDoc = (slot: string, table: string) => ({
  slot,
  base_version: null,
  timezone: "Asia/Shanghai",
  tables: [
    {
      name: table,
      kind: "base",
      description: "one row per item",
      time: { type: "none" },
      fields: [{ name: "label", type: "text", description: "what it is" }],
    },
  ],
});

// biome-ignore lint/suspicious/noExplicitAny: results as the kernel returns them
type Any = any;
const feed = (params: unknown, c = ctx()) => activity(s, c, params) as Promise<Any>;
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return { code: (e as Any).code, ...(e as Any).detail };
  }
  throw new Error("not refused");
};

let writeA = 0;
let writeB = 0;
let slotA = "";
let slotB = "";

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "saveslot-activity-"));
  s = await testBackend().open({ kind: "pglite", dir: join(root, "tenant") }, { create: true });
  await createTenant(s, ctx());
  await schemaDraft(s, ctx(), { document: slotDoc("alpha", "items") });
  await schemaDraft(s, ctx(), { document: slotDoc("beta", "things") });
  writeA = (
    (await write(s, ctx(), {
      sv: 1,
      ops: [
        { intent: "insert", table: "items", set: { label: "one" } },
        { intent: "insert", table: "items", set: { label: "two" } },
      ],
    })) as Any
  ).seq;
  writeB = (
    (await write(s, ctx(), {
      sv: 1,
      ops: [{ intent: "insert", table: "things", set: { label: "three" } }],
    })) as Any
  ).seq;
  const slots = await s.read((tx) =>
    tx.query<{ id: string; name: string }>("SELECT id, name FROM slots"),
  );
  slotA = slots.rows.find((r) => r.name === "alpha")?.id as string;
  slotB = slots.rows.find((r) => r.name === "beta")?.id as string;
}, T);
afterAll(async () => {
  await s?.close();
  rmSync(root, { recursive: true, force: true });
}, T);

describe("activity: feed", () => {
  it(
    "a user session: every operation in its slots, oldest first, with its tables and count; the tenant's only with include_principals",
    async () => {
      const r = await feed({});
      const end = Number(
        (await s.read((tx) => tx.query<{ n: unknown }>("SELECT max(seq) AS n FROM log_events")))
          .rows[0]?.n,
      );
      expect(r).toMatchObject({ mode: "feed", restore_count: 0, head_seq: end, has_more: false });
      expect(r.entries.map((e: Any) => [e.kind, e.event_type, e.slot])).toEqual([
        ["schema_change", "schema.draft_submitted", "alpha"],
        ["schema_change", "schema.draft_submitted", "beta"],
        ["write", "write.head", "alpha"],
        ["write", "write.head", "beta"],
      ]);
      const w = r.entries[2];
      expect(w).toMatchObject({
        seq: writeA,
        slot_id: slotA,
        actor: { id: USER, kind: "user" },
        tables: [{ table_id: expect.any(String), name: "items" }],
        item_count: 2,
      });
      expect(w.actor.name).toBeUndefined();
      expect(r.next_position).toEqual({ seq: writeB, restore_count: 0 });
      const all = await feed({ include_principals: true });
      expect(all.entries[0]).toMatchObject({
        kind: "tenant",
        event_type: "tenant.genesis",
        slot_id: null,
      });
    },
    T,
  );

  it(
    "pages by limit from a position; desc reads back; exclude_actor self leaves out the caller's own",
    async () => {
      const first = await feed({ limit: 1 });
      expect(first.entries).toHaveLength(1);
      expect(first.has_more).toBe(true);
      const rest = await feed({ after: first.next_position });
      expect(rest.entries.map((e: Any) => e.seq)).not.toContain(first.entries[0].seq);
      expect(rest.entries).toHaveLength(3);
      const back = await feed({ order: "desc", limit: 2 });
      expect(back.entries.map((e: Any) => e.seq)).toEqual([writeB, writeA]);
      expect((await feed({ order: "desc", before: back.next_position })).entries).toHaveLength(2);
      expect((await feed({ exclude_actor: "self" })).entries).toEqual([]);
      expect((await feed({ slot: "beta" })).entries.map((e: Any) => e.slot)).toEqual([
        "beta",
        "beta",
      ]);
      expect((await feed({ after: "end" })).entries).toEqual([]);
    },
    T,
  );

  it(
    "a connection: only its range's slots, its end its own visible end, a position beyond it echoed",
    async () => {
      const onlyB = ctx(CONN, { kind: "scoped", slots: [{ slot: slotB }] });
      const r = await feed({}, onlyB);
      expect(r.entries.map((e: Any) => e.slot)).toEqual(["beta", "beta"]);
      expect(r.head_seq).toBe(writeB);
      const beyond = { seq: writeB + 50, restore_count: 0 };
      expect(await feed({ after: beyond }, onlyB)).toMatchObject({
        entries: [],
        next_position: beyond,
        has_more: false,
      });
      // A slot outside its range is not found, as one that is not there.
      expect(await refusal(feed({ slot: "alpha" }, onlyB))).toMatchObject({
        code: "not_found",
        reason: "slot",
      });
      expect(await refusal(feed({ include_principals: true }, onlyB))).toMatchObject({
        code: "insufficient_scope",
        required_scope: "user_session",
      });
    },
    T,
  );

  it(
    "refused: a position of another restore (with the current one and the caller's end), wait_ms not provided yet, after with desc, a user's after beyond the end",
    async () => {
      const r = await feed({});
      expect(await refusal(feed({ after: { seq: 1, restore_count: 3 } }))).toMatchObject({
        code: "handle_expired",
        reason: "restored",
        current: { seq: r.head_seq, restore_count: 0 },
      });
      expect(await refusal(feed({ wait_ms: 1000 }))).toMatchObject({
        code: "not_in_this_version",
        reason: "parameter",
      });
      expect(await refusal(feed({ wait_ms: 30_001 }))).toMatchObject({ reason: "malformed" });
      expect(
        await refusal(feed({ order: "desc", after: { seq: 1, restore_count: 0 } })),
      ).toMatchObject({ code: "invalid_argument", reason: "mutually_exclusive" });
      expect(
        await refusal(feed({ after: { seq: r.head_seq + 1, restore_count: 0 } })),
      ).toMatchObject({ code: "invalid_argument", reason: "malformed" });
      expect(await refusal(feed({ limit: 0 }))).toMatchObject({ reason: "malformed" });
      expect(await refusal(feed({ after: { seq: -1, restore_count: 0 } }))).toMatchObject({
        reason: "malformed",
      });
      expect(await refusal(feed({ other: 1 }))).toMatchObject({
        reason: "malformed",
        param: "other",
      });
    },
    T,
  );
});

describe("activity: tables", () => {
  it(
    "the tables of a slot changed after a position, newest first, with the slot's version; refused without a slot",
    async () => {
      const all = await feed({ mode: "tables", slot: "alpha" });
      expect(all).toMatchObject({ mode: "tables", slot: "alpha", slot_id: slotA, sv: 1 });
      expect(all.tables).toEqual([
        expect.objectContaining({
          table: "items",
          kind: "base",
          last_op: writeA,
          last_actor: USER,
        }),
      ]);
      expect(
        (await feed({ mode: "tables", slot: "alpha", after: { seq: writeA, restore_count: 0 } }))
          .tables,
      ).toEqual([]);
      expect(await refusal(feed({ mode: "tables" }))).toMatchObject({
        code: "invalid_argument",
        reason: "missing",
        param: "slot",
      });
      expect(await refusal(feed({ mode: "tables", slot: "nope" }))).toMatchObject({
        code: "not_found",
        reason: "slot",
      });
    },
    T,
  );
});

describe("activity: a connection's range change and a whole slot's deletion", () => {
  const DEL = `pi_${"D".repeat(16)}`;
  const DEL2 = `pi_${"E".repeat(16)}`;
  const appendApply = (actor: string, events: unknown[]) =>
    s.write(async (tx) => {
      const op = await appendOperation(tx, {
        actor: actor as never,
        now: `2026-12-18T06:${String(++minute % 60).padStart(2, "0")}:00.000Z` as never,
        events: events as never,
      });
      await applyEvents(tx, eventsOf(op));
      return op;
    });
  const lastSeq = async () =>
    Number(
      (await s.read((tx) => tx.query<{ n: unknown }>("SELECT max(seq) AS n FROM log_events")))
        .rows[0]?.n,
    );
  const blocksCtx = () => {
    const t = `2026-12-18T06:${String(minute % 60).padStart(2, "0")}:00.000Z`;
    return { now: t, today: t.slice(0, 10), ruleset_version: 1, policy_version: 1 };
  };
  const confirmWhole = async (slot: string, deletion = DEL) => {
    const upto = (await lastSeq()) + 1;
    return appendApply(USER, [
      {
        type: "deletion.confirmed",
        v: 2,
        slot,
        blocks: {
          ctx: blocksCtx(),
          target: {
            deletion,
            kind: "slot",
            due_at: "2026-12-25T03:00:00.000Z",
            sources: [],
            origin: "request",
            upto,
          },
          positions: [],
          max_ids: { table: "t2", rule: null },
          deletions: [],
        },
      },
    ]);
  };
  const cancelWhole = (slot: string) =>
    appendApply(USER, [
      {
        type: "deletion.cancelled",
        slot,
        blocks: { ctx: blocksCtx(), target: { deletion: DEL, origin: "request" } },
      },
    ]);

  it(
    "its own range change is an entry for a connection, without include_principals; a whole slot frozen, cancelled and carried out shows as the spec's table says",
    async () => {
      const x = await issueConnection(s, ctx(), {
        name: "Agent X",
        via: "token",
        slots: [slotA as never],
      });
      const xc = (slots: string[]) =>
        ctx(x.id, { kind: "scoped", slots: [...slots].sort().map((slot) => ({ slot })) });
      expect((await feed({}, xc([slotA]))).entries.map((e: Any) => e.slot)).toEqual([
        "alpha",
        "alpha",
      ]);
      await changeConnectionSlots(s, scratchAnchorStore(), ctx(), {
        id: x.id,
        slots: [slotA, slotB] as never,
      });
      const widened = await feed({}, xc([slotA, slotB]));
      const change = widened.entries.find((e: Any) => e.kind === "principal");
      expect(change).toMatchObject({
        event_type: "principal.scope_changed",
        slot_id: null,
        tables: [],
      });
      // Its range change is not left out by a slot or by excluding its actor.
      expect(
        (await feed({ slot: "alpha", exclude_actor: USER }, xc([slotA, slotB]))).entries.map(
          (e: Any) => e.kind,
        ),
      ).toEqual(["principal"]);
      expect(await refusal(feed({ include_principals: true }, xc([slotA, slotB])))).toMatchObject({
        code: "insufficient_scope",
      });

      // A whole slot's deletion confirmed: an entry with no tables for its readers; the slot's
      // other entries go, and `tables` does not find it.
      const confirmed = await confirmWhole(slotB);
      const afterConfirm = await feed({});
      expect(afterConfirm.entries.filter((e: Any) => e.slot_id === slotB)).toEqual([
        expect.objectContaining({
          seq: (confirmed as Any).events[0].seq,
          kind: "deletion",
          event_type: "deletion.confirmed",
          tables: [],
        }),
      ]);
      expect(afterConfirm.entries.at(-1).slot).toBeUndefined();
      expect(
        (await feed({}, xc([slotA, slotB]))).entries.filter((e: Any) => e.slot_id === slotB),
      ).toHaveLength(1);
      expect(await refusal(feed({ mode: "tables", slot: "beta" }))).toMatchObject({
        code: "not_found",
        reason: "slot",
      });
      // Only the frozen slot: its deletion's entries.
      expect((await feed({ slot: "beta" })).entries.map((e: Any) => e.event_type)).toEqual([
        "deletion.confirmed",
      ]);

      // Cancelled: its tables are every table of the slot, it is their latest operation, and the
      // slot's entries are back.
      const cancelled = await cancelWhole(slotB);
      const back = await feed({});
      const cancelEntry = back.entries.find((e: Any) => e.seq === (cancelled as Any).events[0].seq);
      expect(cancelEntry).toMatchObject({
        kind: "deletion",
        event_type: "deletion.cancelled",
        tables: [{ table_id: expect.any(String), name: "things" }],
      });
      expect(cancelEntry.item_count).toBeUndefined();
      expect(back.entries.filter((e: Any) => e.slot_id === slotB).length).toBeGreaterThan(2);
      const tables = await feed({ mode: "tables", slot: "beta" });
      expect(tables.tables).toEqual([
        expect.objectContaining({
          table: "things",
          last_op: (cancelled as Any).events[0].seq,
          last_actor: USER,
        }),
      ]);

      // Confirmed again and carried out: the user session sees the four deletion entries, in
      // order; a connection that covered the slot sees none of them; its rows of table_activity go.
      const again = await confirmWhole(slotB, DEL2);
      const confirmedAgain = (again as Any).events[0].seq as number;
      await s.write(async (tx) => {
        const op = await appendOperation(tx, {
          actor: "system" as never,
          now: `2026-12-18T07:00:00.000Z` as never,
          events: [
            {
              type: "deletion.executed",
              v: 2,
              slot: slotB as never,
              trigger: "deletion_expiry",
              blocks: {
                target: { deletion: DEL2, reason: "expiry", upto: confirmedAgain },
                positions: [],
                confirmed: { seq: confirmedAgain, due_at: "2026-12-25T03:00:00.000Z" },
                max_ids: { table: "t2", rule: null },
              },
            },
          ] as never,
        });
        await applyEvents(tx, eventsOf(op));
      });
      const deletions = (await feed({})).entries
        .filter((e: Any) => e.slot_id === slotB)
        .map((e: Any) => e.event_type);
      expect(deletions).toEqual([
        "deletion.confirmed",
        "deletion.cancelled",
        "deletion.confirmed",
        "deletion.executed",
      ]);
      expect(
        (await feed({}, xc([slotA, slotB]))).entries.filter((e: Any) => e.slot_id === slotB),
      ).toEqual([]);
      expect(
        (await s.read((tx) => tx.query("SELECT 1 FROM table_activity WHERE slot_id = $1", [slotB])))
          .rows,
      ).toEqual([]);
    },
    T,
  );
});

describe("activity: a removed slot, the scan's end, the restore count first", () => {
  it(
    "a removed slot's entries: to a range of all slots, without the slot's or its tables' names; not to a listed range",
    async () => {
      await schemaDraft(s, ctx(), { document: slotDoc("gamma", "parts") });
      const gamma = (
        await s.read((tx) => tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'gamma'"))
      ).rows[0]?.id as string;
      await removeSlot(s, ctx(), { slot_id: gamma as never });
      const all = await feed({});
      const removed = all.entries.filter((e: Any) => e.slot_id === gamma);
      expect(removed.map((e: Any) => e.event_type)).toEqual([
        "schema.draft_submitted",
        "slot.removed",
      ]);
      for (const e of removed) {
        expect(e.slot).toBeUndefined();
        for (const t of e.tables) expect(t.name).toBeUndefined();
      }
      expect(removed[0].tables).toHaveLength(1);
      // A connection whose range is all slots sees them; one listing slots does not.
      expect(
        (await feed({}, ctx(CONN))).entries.filter((e: Any) => e.slot_id === gamma),
      ).toHaveLength(2);
      expect(
        (await feed({}, ctx(CONN, { kind: "scoped", slots: [{ slot: slotA }] }))).entries.filter(
          (e: Any) => e.slot_id === gamma,
        ),
      ).toEqual([]);
      // Named, a removed slot is not found.
      expect(await refusal(feed({ slot: "gamma" }))).toMatchObject({
        code: "not_found",
        reason: "slot",
      });
    },
    T,
  );

  it(
    "limit reached at the last head: has_more false; the restore count is checked before the rest",
    async () => {
      const all = await feed({});
      const lastTwo = all.entries.slice(-2);
      const before = lastTwo[0].seq - 1;
      const exact = await feed({ after: { seq: before, restore_count: 0 }, limit: 2 });
      expect(exact.entries.map((e: Any) => e.seq)).toEqual(lastTwo.map((e: Any) => e.seq));
      expect(exact.has_more).toBe(false);
      expect(
        await refusal(feed({ slot: "no such slot", after: { seq: 1, restore_count: 9 } })),
      ).toMatchObject({ code: "handle_expired", reason: "restored" });
    },
    T,
  );
});
