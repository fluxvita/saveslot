// A connection's undo or revoke of what another principal wrote, by the slot policy key
// `undo_revoke_others` (decision record undo-of-another-writer-by-policy.md §1–§3): under
// `user_confirms` it waits as an item with the cause `other_writer`, its impact listing what it
// would remove and who wrote it; under `apply`, the default, as before. Through the real write path.
// Fictional IDs and values.

import {
  appendOperation,
  applyEvents,
  createOpsContext,
  createTenant,
  eventsOf,
  ImportRejected,
  importIntoStaging,
  KERNEL_TABLES,
  pending,
  policyGet,
  query,
  readEvents,
  resolve,
  write,
} from "@fluxvita/saveslot-kernel";
import {
  COMPILED_V1,
  createSlotEvents,
  POLICY_V1,
  registerActors,
  SLOT,
} from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bodyOf, exportLinesOf, segmentOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore, snapshot } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const A = `ci_${"2".repeat(26)}`;
const B = `ci_${"3".repeat(26)}`;
const C = `ci_${"4".repeat(26)}`;
const fields = [
  { id: "f2", name: "b", type: "text", required: true, description: "b" },
  { id: "f3", name: "c", type: "text", description: "c" },
];
const COMPILED = {
  ...COMPILED_V1,
  tables: [
    {
      id: "t1",
      name: "rows",
      kind: "base",
      description: "rows",
      time: { type: "none" },
      physical: { table: "t_t1_v1" },
      fields,
    },
    {
      id: "t2",
      name: "entities",
      kind: "base",
      description: "entities over time",
      time: { type: "state", granularity: "date" },
      physical: { table: "t_t2_v1" },
      fields,
    },
    {
      id: "t3",
      name: "named",
      kind: "base",
      description: "rows the same by b are flagged",
      time: { type: "none" },
      physical: { table: "t_t3_v1" },
      duplicate_keys: [["f2"]],
      fields,
    },
  ],
};
const CHANGES = [
  { target: { slot: true }, change: "create_slot" },
  ...COMPILED.tables.map((t) => ({ target: { table: t.id }, change: "add_table" })),
].map((c) => ({
  ...c,
  class: "create",
  compatible_with_old_writes: true,
  destructive: false,
  auto: true,
}));

let s: ReusableStore;
let minute = 0;
const ctx = (actor: string = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-05T0${Math.floor(++minute / 60) % 10}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: receipts and details read as JSON
type Any = any;
const w = (ops: Record<string, unknown>[], actor: string): Promise<Any> =>
  write(s.store, ctx(actor), { sv: 1, ops });
const detail = (id: string, actor: string = USER): Promise<Any> =>
  pending(s.store, ctx(actor), { id });
/**
 * The slot policy at `user_confirms`. `policy.set` does not take the key until the step that opens
 * it, so the head event a user session's `policy.set` would write (09 §5.4, v = 3) is appended
 * directly: the whole policy as it is, the key added, its version one more.
 */
const confirming = (): Promise<number> => policyTo("user_confirms");
/** The slot policy back at `apply`: the key left out, at v = 2 (09 §5.4), its version one more. */
const applying = (): Promise<number> => policyTo("apply");
/** Appends the policy with the key at `key`; gives the event's `seq`. */
async function policyTo(key: "user_confirms" | "apply"): Promise<number> {
  const now = ctx().now;
  const current = await policyGet(s.store, ctx(), { slot: "ledger" });
  const policy = { ...POLICY_V1, policy_version: current.policy_version + 1 };
  return s.store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: USER as never,
      now: now as never,
      events: [
        {
          type: "slot.policy_set",
          v: key === "apply" ? 2 : 3,
          slot: SLOT,
          blocks: {
            ctx: { now, ruleset_version: 1 },
            policy: (key === "apply" ? policy : { ...policy, undo_revoke_others: key }) as never,
          },
        },
      ],
    });
    await applyEvents(tx, eventsOf(op));
    return Number(op.op);
  });
}
const ver = (r: Any) => r.ops[0]?.ver as string;
/** A decision on the item the receipt `r` opened, by `actor`, bound to that receipt's item version. */
const decide = (r: Any, decision: string, actor: string): Promise<Any> =>
  resolve(s.store, ctx(actor), {
    id: r.pending[0].id,
    decision,
    item_ver: r.pending[0].item_ver,
  });
/** The error a call fails with. */
const failure = (p: Promise<unknown>): Promise<Any> =>
  p.then(
    () => undefined,
    (e: unknown) => e,
  );
/**
 * The log copied into an empty storage and applied there from the first event: whether every
 * table apply derives (rows, items and their state) is the same as live.
 */
async function sameFromEmpty(): Promise<{ result: string; same: boolean }> {
  const replica = await openReusable("saveslot-undo-others-replica-");
  try {
    const events = await s.store.read((tx) => tx.query("SELECT * FROM log_events ORDER BY seq"));
    const content = await s.store.read((tx) =>
      tx.query("SELECT * FROM log_content ORDER BY seq, path"),
    );
    const result = await replica.store
      .write(async (tx) => {
        for (const [table, rs] of [
          ["log_events", events.rows],
          ["log_content", content.rows],
        ] as const) {
          for (const e of rs as Record<string, unknown>[]) {
            const cols = Object.keys(e);
            await tx.query(
              `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
              Object.values(e) as never,
            );
          }
        }
        const end = Number(
          (await tx.query<{ n: unknown }>("SELECT max(seq) AS n FROM log_events")).rows[0]?.n,
        );
        await applyEvents(tx, await readEvents(tx, 1, end));
        return "applied";
      })
      .catch((e: { reason?: string }) => e.reason ?? String(e));
    const logged = new Set(
      KERNEL_TABLES.filter((t) => t.class !== "materialized").map((t) => t.name),
    );
    const derived = async (store: typeof s.store) =>
      Object.entries(await store.read(snapshot)).filter(([name]) => !logged.has(name));
    return {
      result,
      same:
        result === "applied" &&
        JSON.stringify(await derived(replica.store)) === JSON.stringify(await derived(s.store)),
    };
  } finally {
    await replica.close();
  }
}
const row = (r: Any) => r.ops[0]?.target?.row as string;
/** Whether `pending_items` records that item `id` held `other_writer` (09 §5.8 item.refreshed). */
const heldColumn = async (id: string): Promise<boolean | undefined> =>
  s.store.read(
    async (tx) =>
      (
        await tx.query<{ other_writer: boolean }>(
          "SELECT other_writer FROM pending_items WHERE id = $1",
          [id],
        )
      ).rows[0]?.other_writer,
  );
/** The item the request opened, if any. */
const itemOf = (r: Any) => r.pending?.[0]?.id as string | undefined;
/** The header and target of the latest item event of `type`. */
const lastOf = async (type: string) =>
  s.store.read(async (tx) => {
    const e = (
      await tx.query<{ seq: unknown; header: string }>(
        "SELECT seq, header FROM log_events WHERE type = $1 ORDER BY seq DESC LIMIT 1",
        [type],
      )
    ).rows[0];
    if (e === undefined) return undefined;
    const t = (
      await tx.query<{ body: string }>(
        "SELECT body FROM log_content WHERE seq = $1 AND path = 'target'",
        [Number(e.seq)],
      )
    ).rows[0];
    return { v: JSON.parse(e.header).v, target: JSON.parse(t?.body ?? "null") };
  });
/** The header and target of the latest item.created. */
const lastCreated = async () =>
  s.store.read(async (tx) => {
    const e = (
      await tx.query<{ seq: unknown; header: string }>(
        "SELECT seq, header FROM log_events WHERE type = 'item.created' ORDER BY seq DESC LIMIT 1",
      )
    ).rows[0];
    if (e === undefined) return undefined;
    const t = (
      await tx.query<{ body: string }>(
        "SELECT body FROM log_content WHERE seq = $1 AND path = 'target'",
        [Number(e.seq)],
      )
    ).rows[0];
    return { v: JSON.parse(e.header).v, target: JSON.parse(t?.body ?? "null") };
  });

beforeAll(async () => {
  s = await openReusable("saveslot-undo-others-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
/** An empty storage made the test's tenant, its slot at the default policy. */
async function startAgain(): Promise<void> {
  minute = 0;
  await createTenant(s.store, ctx());
  await registerActors(s.store, [A, B, C]);
  await s.store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: USER as never,
      now: "2026-11-05T00:00:30.000Z" as never,
      events: createSlotEvents({ compiled: COMPILED as never, changes: CHANGES as never }),
    });
    await applyEvents(tx, eventsOf(op));
  });
}
beforeEach(async () => {
  await s.reset();
  await startAgain();
}, T);

/** A row A inserted, B then changed `c`. */
async function aRowBChanged() {
  const a = await w([{ intent: "insert", table: "rows", set: { b: "1", c: "x" } }], A);
  const id = row(a);
  const b = await w(
    [{ intent: "update", table: "rows", row: id, ver: ver(a), set: { c: "y" } }],
    B,
  );
  return { a, b, id };
}

describe("apply (the default): as before", () => {
  it(
    "A undoes B's write and revokes the row B wrote to: both take effect",
    async () => {
      const { b, id } = await aRowBChanged();
      const u = await w([{ table: "rows", row: id, revert: { undo: b.seq } }], A);
      expect(itemOf(u)).toBeUndefined();
      const r = await w([{ intent: "revoke", table: "rows", row: id, ver: ver(u) }], A);
      expect(itemOf(r)).toBeUndefined();
    },
    T,
  );
});

describe("user_confirms: an undo", () => {
  it(
    "A undoes B's write: awaiting, cause other_writer, the impact lists B's stretch; item.created at v = 2",
    async () => {
      const { b, id } = await aRowBChanged();
      await confirming();
      const u = await w([{ table: "rows", row: id, revert: { undo: b.seq } }], A);
      const item = itemOf(u);
      expect(item).toBeDefined();
      const d = await detail(item as string);
      expect(d.reason).toBe("other_writer");
      expect(d.impact.overwritten).toEqual([
        expect.objectContaining({
          field: "c",
          value: "y",
          seq: b.seq,
          actor: expect.objectContaining({ id: B }),
        }),
      ]);
      expect(await lastCreated()).toMatchObject({ v: 2, target: { reason: "other_writer" } });
    },
    T,
  );

  it(
    "a later write on the row keeps B's stretch in the impact: the item read back from the log",
    async () => {
      const { b, id } = await aRowBChanged();
      await confirming();
      const u = await w([{ table: "rows", row: id, revert: { undo: b.seq } }], A);
      const item = itemOf(u) as string;
      await w([{ intent: "update", table: "rows", row: id, ver: ver(u), set: { b: "5" } }], USER);
      const d = await detail(item);
      expect(d.impact.overwritten).toEqual([
        expect.objectContaining({ field: "c", value: "y", seq: b.seq }),
      ]);
    },
    T,
  );

  it(
    "A undoes its own write: takes effect; acknowledge does not skip other_writer",
    async () => {
      const { b, id } = await aRowBChanged();
      await confirming();
      // A's own update on top of B's: undoing it removes only what A wrote.
      const own = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(b), set: { b: "2" } }],
        A,
      );
      const u = await w([{ table: "rows", row: id, revert: { undo: own.seq } }], A);
      expect(itemOf(u)).toBeUndefined();
      const ack = await w(
        [
          {
            table: "rows",
            row: id,
            ver: ver(u),
            revert: { undo: b.seq },
            acknowledge: ["overwrite"],
          },
        ],
        A,
      );
      expect(itemOf(ack)).toBeDefined();
      expect(ack.pending[0].reason).toBe("other_writer");
    },
    T,
  );

  it(
    "A undoes its own undo of a revoke with include_later, B having written since: awaiting, other_writer, acknowledged or not",
    async () => {
      const e = await w(
        [{ intent: "insert", table: "entities", valid_from: "2026-11-01", set: { b: "b0" } }],
        A,
      );
      const entity = e.ops[0].target.entity as string;
      const gone = await w([{ intent: "revoke", table: "entities", entity, ver: ver(e) }], A);
      const back = await w([{ table: "entities", entity, revert: { undo: gone.seq } }], A);
      const b = await w(
        [
          {
            intent: "update",
            table: "entities",
            entity,
            ver: ver(back),
            valid_from: "2026-11-05",
            set: { c: "y" },
          },
        ],
        B,
      );
      await confirming();
      const u = await w(
        [
          {
            table: "entities",
            entity,
            ver: ver(b),
            revert: { undo: back.seq, include_later: true },
            acknowledge: ["overwrite"],
          },
        ],
        A,
      );
      expect(u.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
    },
    T,
  );
});

describe("user_confirms: an undo, writers beyond the impact (§2)", () => {
  it(
    "in one request, A first overwrites B's later write and then undoes its own with include_later: awaiting, other_writer",
    async () => {
      const a = await w([{ intent: "insert", table: "rows", set: { b: "1", c: "x" } }], A);
      const id = row(a);
      const n = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(a), set: { c: "x2" } }],
        A,
      );
      const b = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(n), set: { c: "y" } }],
        B,
      );
      await confirming();
      const r = await w(
        [
          { intent: "update", table: "rows", row: id, ver: ver(b), set: { c: "z" } },
          { table: "rows", row: id, revert: { undo: n.seq, include_later: true } },
        ],
        A,
      );
      expect(r.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
      // Only the user confirms it: B's value was in effect when the request began.
      expect(await detail(r.pending[0].id, A)).toMatchObject({ user_session_only: ["confirm"] });
    },
    T,
  );

  it(
    "A undoes B's undo of B's own fill in a revoked stretch: awaiting, other_writer, no entry of B's in the impact",
    async () => {
      const e = await w(
        [{ intent: "insert", table: "entities", valid_from: "2026-11-01", set: { b: "b0" } }],
        A,
      );
      const entity = e.ops[0].target.entity as string;
      const gap = await w(
        [
          {
            intent: "revoke",
            table: "entities",
            entity,
            ver: ver(e),
            valid_from: "2026-11-05",
            valid_to: "2026-11-10",
          },
        ],
        A,
      );
      const fill = await w(
        [
          {
            intent: "update",
            table: "entities",
            entity,
            ver: ver(gap),
            valid_from: "2026-11-05",
            valid_to: "2026-11-10",
            set: { b: "b1" },
          },
        ],
        B,
      );
      await confirming();
      // B undoes its own fill: only B's, takes effect; the fill is registered as reverted.
      const back = await w([{ table: "entities", entity, revert: { undo: fill.seq } }], B);
      expect(itemOf(back)).toBeUndefined();
      const u = await w([{ table: "entities", entity, revert: { undo: back.seq } }], A);
      expect(u.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
      const d = await detail(itemOf(u) as string);
      const listed = [...(d.impact.overwritten ?? []), ...(d.impact.reverted ?? [])];
      expect(listed.filter((x: Any) => x.actor?.id === B)).toEqual([]);
    },
    T,
  );
});

describe("user_confirms: a revoke", () => {
  it(
    "A revokes the row whose current value B wrote: awaiting, other_writer, B's values listed",
    async () => {
      const { b, id } = await aRowBChanged();
      await confirming();
      const r = await w([{ intent: "revoke", table: "rows", row: id, ver: ver(b) }], A);
      const d = await detail(itemOf(r) as string);
      expect(d.reason).toBe("other_writer");
      expect(d.impact.overwritten).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: "c", value: "y", seq: b.seq })]),
      );
    },
    T,
  );

  it(
    "A revokes a row only it wrote: takes effect",
    async () => {
      await confirming();
      const a = await w([{ intent: "insert", table: "rows", set: { b: "1" } }], A);
      const r = await w([{ intent: "revoke", table: "rows", row: row(a), ver: ver(a) }], A);
      expect(itemOf(r)).toBeUndefined();
    },
    T,
  );

  it(
    "in one request, A first overwrites B's values and then revokes the row: the revoke awaits",
    async () => {
      await confirming();
      const b = await w([{ intent: "insert", table: "rows", set: { b: "1" } }], B);
      const r = await w(
        [
          { intent: "update", table: "rows", row: row(b), ver: ver(b), set: { b: "2" } },
          { intent: "revoke", table: "rows", row: row(b), ver: ver(b) },
        ],
        A,
      );
      expect(r.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
    },
    T,
  );

  it(
    "a user session revokes B's row: takes effect",
    async () => {
      await confirming();
      const b = await w([{ intent: "insert", table: "rows", set: { b: "1" } }], B);
      const r = await w([{ intent: "revoke", table: "rows", row: row(b), ver: ver(b) }], USER);
      expect(itemOf(r)).toBeUndefined();
    },
    T,
  );
});

describe("user_confirms: who may confirm", () => {
  it(
    "A's undo of B's write: a connection's confirm is refused, the item stays open; the user's goes through",
    async () => {
      const { b, id } = await aRowBChanged();
      await confirming();
      const u = await w([{ table: "rows", row: id, revert: { undo: b.seq } }], A);
      // The detail says so: a connection is not offered confirm, the user is.
      expect(await detail(itemOf(u) as string, A)).toMatchObject({
        decisions: ["reject"],
        user_session_only: ["confirm"],
      });
      expect(await detail(itemOf(u) as string)).toMatchObject({
        decisions: ["confirm", "reject"],
        user_session_only: ["confirm"],
      });
      for (const who of [A, B]) {
        const e = await failure(decide(u, "confirm", who));
        expect({ code: e?.code, detail: e?.detail }).toEqual({
          code: "insufficient_scope",
          detail: { required_scope: "user_session" },
        });
      }
      const done = await decide(u, "confirm", USER);
      expect(done.decision ?? done.status).toBeDefined();
      expect((await detail(itemOf(u) as string)).status).not.toBe("open");
    },
    T,
  );

  it(
    "reject goes through from a connection",
    async () => {
      const { b, id } = await aRowBChanged();
      await confirming();
      const u = await w([{ table: "rows", row: id, revert: { undo: b.seq } }], A);
      expect(await failure(decide(u, "reject", B))).toBeUndefined();
    },
    T,
  );

  it(
    "an undo that waits for another cause and removes only the proposer's values: any connection confirms",
    async () => {
      await confirming();
      const a = await w([{ intent: "insert", table: "rows", set: { b: "1", c: "x" } }], A);
      const id = row(a);
      const a2 = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(a), set: { c: "y" } }],
        A,
      );
      const a3 = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(a2), set: { c: "z" } }],
        A,
      );
      // With include_later it waits whatever it reverts (undo_includes_later); all of it is A's.
      const u = await w(
        [{ table: "rows", row: id, ver: ver(a3), revert: { undo: a2.seq, include_later: true } }],
        A,
      );
      expect(u.pending).toHaveLength(1);
      expect(u.pending[0].reason).not.toBe("other_writer");
      expect(await detail(itemOf(u) as string, B)).not.toHaveProperty("user_session_only");
      expect(await failure(decide(u, "confirm", B))).toBeUndefined();
    },
    T,
  );

  it(
    "opened under apply, confirmed after the policy changed to user_confirms: the confirmation's policy holds it",
    async () => {
      const { b, id } = await aRowBChanged();
      // An undo by A of B's write that waits under apply: B wrote again after it, and
      // include_later takes that back too (undo_includes_later).
      const later = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(b), set: { c: "w" } }],
        B,
      );
      const u = await w(
        [{ table: "rows", row: id, ver: ver(later), revert: { undo: b.seq, include_later: true } }],
        A,
      );
      expect(u.pending).toHaveLength(1);
      await confirming();
      const e = await failure(decide(u, "confirm", A));
      expect(e?.code).toBe("insufficient_scope");
    },
    T,
  );

  it(
    "opened under apply, an undo of B's revert that only registered: after the change to user_confirms, the confirmation counts B (§2.3)",
    async () => {
      const e = await w(
        [{ intent: "insert", table: "entities", valid_from: "2026-11-01", set: { b: "b0" } }],
        A,
      );
      const entity = e.ops[0].target.entity as string;
      const gap = await w(
        [
          {
            intent: "revoke",
            table: "entities",
            entity,
            ver: ver(e),
            valid_from: "2026-11-05",
            valid_to: "2026-11-10",
          },
        ],
        A,
      );
      const fill = await w(
        [
          {
            intent: "update",
            table: "entities",
            entity,
            ver: ver(gap),
            valid_from: "2026-11-05",
            valid_to: "2026-11-10",
            set: { b: "b1" },
          },
        ],
        B,
      );
      // B undoes its own fill: the fill is registered as reverted, the stretch a gap again.
      const back = await w([{ table: "entities", entity, revert: { undo: fill.seq } }], B);
      expect(itemOf(back)).toBeUndefined();
      // A writes in the stretch, then undoes B's undo with include_later: that takes A's own later
      // write back too, so it waits under apply (undo_includes_later), its impact listing only A's.
      const mine = await w(
        [
          {
            intent: "update",
            table: "entities",
            entity,
            ver: ver(back),
            valid_from: "2026-11-06",
            valid_to: "2026-11-08",
            set: { b: "a1" },
          },
        ],
        A,
      );
      const u = await w(
        [
          {
            table: "entities",
            entity,
            ver: ver(mine),
            revert: { undo: back.seq, include_later: true },
          },
        ],
        A,
      );
      expect(u.pending).toHaveLength(1);
      expect(u.pending[0].reason).not.toBe("other_writer");
      const listed = (d: Any) => [...(d.impact.overwritten ?? []), ...(d.impact.reverted ?? [])];
      const before = await detail(itemOf(u) as string, A);
      expect(listed(before).filter((x: Any) => x.actor?.id === B)).toEqual([]);
      expect(before.user_session_only ?? []).not.toContain("confirm");
      await confirming();
      // Confirming lifts what B's undo registered: B's, so the user confirms it.
      expect((await detail(itemOf(u) as string, A)).user_session_only ?? []).toContain("confirm");
      const refused = await failure(decide(u, "confirm", A));
      expect(refused?.code).toBe("insufficient_scope");
      expect(await sameFromEmpty()).toEqual({ result: "applied", same: true });
    },
    T,
  );
});

describe("user_confirms: what a confirmation of n registered, counted when confirming an undo of n (§2.1)", () => {
  it(
    "opened under apply: A's undo of its own request, whose undo of B's write the user confirmed; after the change to user_confirms, the user's registration counts",
    async () => {
      await confirming();
      // A inserts without `c`; B changes `b` and gives `c`.
      const a = await w([{ intent: "insert", table: "rows", set: { b: "1" } }], A);
      const id = row(a);
      const b = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(a), set: { c: "y" } }],
        B,
      );
      // One request of A's: a change of its own to `b`, applied, and an undo of B's write, which
      // waits (other_writer). The user confirms the undo: the confirmation, not A's request,
      // registers `c` as having no value. An undo of A's request takes back A's own change (09
      // §5.7), and counts what the confirmation registered as the user's (§2.1).
      const m = await w(
        [
          { intent: "update", table: "rows", row: id, ver: ver(b), set: { b: "2" } },
          { table: "rows", row: id, revert: { undo: b.seq } },
        ],
        A,
      );
      expect(m.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
      const confirmed = await decide(m, "confirm", USER);
      // Under apply, A writes `b` again and undoes its request with include_later: that takes its
      // later write back too, so it waits (undo_includes_later), its impact listing only A's.
      await applying();
      const later = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(confirmed.write), set: { b: "3" } }],
        A,
      );
      const undo = await w(
        [{ table: "rows", row: id, ver: ver(later), revert: { undo: m.seq, include_later: true } }],
        A,
      );
      expect(undo.pending).toEqual([expect.objectContaining({ reason: "undo_includes_later" })]);
      const item = itemOf(undo) as string;
      const listed = (d: Any) => [...(d.impact.overwritten ?? []), ...(d.impact.reverted ?? [])];
      const before = await detail(item, A);
      expect(listed(before).filter((x: Any) => x.actor?.id !== A)).toEqual([]);
      expect(before.user_session_only ?? []).not.toContain("confirm");
      await confirming();
      expect((await detail(item, A)).user_session_only ?? []).toContain("confirm");
      expect((await failure(decide(undo, "confirm", A)))?.code).toBe("insufficient_scope");
      expect(await failure(decide(undo, "confirm", USER))).toBeUndefined();
      expect(await sameFromEmpty()).toEqual({ result: "applied", same: true });
    },
    T,
  );
});

describe("user_confirms: held first on a refresh", () => {
  it(
    "A undoes its own write with include_later; B then writes there: the refresh records other_writer, and only the user confirms",
    async () => {
      await confirming();
      const a = await w([{ intent: "insert", table: "rows", set: { b: "1", c: "x" } }], A);
      const id = row(a);
      const a2 = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(a), set: { c: "y" } }],
        A,
      );
      const a3 = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(a2), set: { c: "z" } }],
        A,
      );
      const u = await w(
        [{ table: "rows", row: id, ver: ver(a3), revert: { undo: a2.seq, include_later: true } }],
        A,
      );
      expect(u.pending).toEqual([expect.objectContaining({ reason: "undo_includes_later" })]);
      // Not held before B writes there.
      expect(await heldColumn(itemOf(u) as string)).toBe(false);
      const q = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(u), set: { c: "q" } }],
        B,
      );
      const refreshed = await lastOf("item.refreshed");
      expect(refreshed).toMatchObject({ v: 2, target: { item: itemOf(u), other_writer: true } });
      expect(await heldColumn(itemOf(u) as string)).toBe(true);
      const e = await failure(
        resolve(s.store, ctx(A), {
          id: itemOf(u),
          decision: "confirm",
          item_ver: (await detail(itemOf(u) as string)).item_ver,
        }),
      );
      expect(e?.code).toBe("insufficient_scope");
      // A further write there refreshes the item again: not recorded a second time.
      const first = refreshed?.target.by_event;
      await w([{ intent: "update", table: "rows", row: id, ver: ver(q), set: { c: "r" } }], B);
      const again = await lastOf("item.refreshed");
      expect(again?.target).toMatchObject({ item: itemOf(u) });
      expect(again?.target.by_event).not.toBe(first);
      expect(again?.target).not.toHaveProperty("other_writer");
      expect(again?.v).toBe(1);
      // A refresh without the key leaves the record as it was.
      expect(await heldColumn(itemOf(u) as string)).toBe(true);
      expect(await sameFromEmpty()).toEqual({ result: "applied", same: true });
    },
    T,
  );
});

describe("user_confirms: the four resolutions, judged against the caller, listed by the item", () => {
  /** A row A inserted; B and A both change `c` from the same version: A's makes a conflict. */
  async function conflicted(aChange: Record<string, unknown>) {
    const a = await w([{ intent: "insert", table: "rows", set: { b: "1", c: "x" } }], A);
    const id = row(a);
    await w([{ intent: "update", table: "rows", row: id, ver: ver(a), set: { c: "y" } }], B);
    await confirming();
    const c = await w([{ table: "rows", row: id, ver: ver(a), ...aChange }], A);
    expect(c.pending).toEqual([expect.objectContaining({ type: "conflict" })]);
    return c;
  }
  const take = (c: Any, decision: string, actor: string, candidate?: number) =>
    resolve(s.store, ctx(actor), {
      id: c.pending[0].id,
      decision,
      item_ver: c.pending[0].item_ver,
      ...(candidate !== undefined ? { candidate } : {}),
    });
  const candidateOf = async (c: Any, by: string) => {
    const d = await detail(c.pending[0].id);
    const k = (d.candidates as Any[]).findIndex((x) => x.actor?.id === by);
    expect(k).toBeGreaterThanOrEqual(0);
    return d.candidates[k].index ?? k;
  };

  it(
    "take_candidate of A's modification over B's value: an ordinary change of value, goes through",
    async () => {
      const c = await conflicted({ intent: "update", set: { c: "z" } });
      expect((await detail(c.pending[0].id, A)).decisions).toContain("take_candidate");
      expect(await failure(take(c, "take_candidate", A, await candidateOf(c, A)))).toBeUndefined();
    },
    T,
  );

  it(
    "take_previous that takes only B's value away: B's to take, not A's; not reserved for the user",
    async () => {
      const c = await conflicted({ intent: "update", set: { c: "z" } });
      const seen = await detail(c.pending[0].id, A);
      expect(seen).not.toHaveProperty("user_session_only");
      expect(seen.decisions).not.toContain("take_previous");
      // The same item-level list whoever views; B's and the user's decisions offer it.
      for (const viewer of [B, USER]) {
        const d = await detail(c.pending[0].id, viewer);
        expect(d).not.toHaveProperty("user_session_only");
        expect(d.decisions).toContain("take_previous");
      }
      const e = await failure(take(c, "take_previous", A));
      expect({ code: e?.code, detail: e?.detail }).toEqual({
        code: "insufficient_scope",
        detail: { required_scope: "user_session" },
      });
      expect(await failure(take(c, "take_previous", B))).toBeUndefined();
    },
    T,
  );

  it(
    "take_candidate of A's revoke, removing A's and B's values: the user's only, listed for every viewer",
    async () => {
      const c = await conflicted({ intent: "revoke" });
      for (const viewer of [A, B, USER])
        expect((await detail(c.pending[0].id, viewer)).user_session_only).toContain(
          "take_candidate",
        );
      expect((await detail(c.pending[0].id, B)).decisions).not.toContain("take_candidate");
      expect((await detail(c.pending[0].id, USER)).decisions).toContain("take_candidate");
      const k = await candidateOf(c, A);
      expect((await failure(take(c, "take_candidate", B, k)))?.code).toBe("insufficient_scope");
      expect((await failure(take(c, "take_candidate", A, k)))?.code).toBe("insufficient_scope");
      expect(await failure(take(c, "take_candidate", USER, k))).toBeUndefined();
    },
    T,
  );

  it(
    "revoke of a flagged row B wrote: B's, not A's, not reserved for the user; keep is anyone's",
    async () => {
      await w([{ intent: "insert", table: "named", set: { b: "1" } }], A);
      await confirming();
      const second = await w([{ intent: "insert", table: "named", set: { b: "1" } }], B);
      expect(second.pending).toEqual([expect.objectContaining({ type: "flagged" })]);
      const byA = await detail(second.pending[0].id, A);
      expect(byA.decisions).toEqual(["keep"]);
      expect(byA).not.toHaveProperty("user_session_only");
      const byB = await detail(second.pending[0].id, B);
      expect(byB.decisions).toEqual(expect.arrayContaining(["keep", "revoke"]));
      expect(byB).not.toHaveProperty("user_session_only");
      expect((await failure(take(second, "revoke", A)))?.code).toBe("insufficient_scope");
      expect(await failure(take(second, "keep", A))).toBeUndefined();
    },
    T,
  );

  it(
    "revoke of a flagged row a user session wrote: the user's only, listed for every viewer",
    async () => {
      await w([{ intent: "insert", table: "named", set: { b: "1" } }], A);
      await confirming();
      const second = await w([{ intent: "insert", table: "named", set: { b: "1" } }], USER);
      expect(second.pending).toEqual([expect.objectContaining({ type: "flagged" })]);
      for (const viewer of [A, USER])
        expect(await detail(second.pending[0].id, viewer)).toMatchObject({
          user_session_only: ["revoke"],
        });
      expect((await detail(second.pending[0].id, A)).decisions).toEqual(["keep"]);
      expect((await detail(second.pending[0].id, USER)).decisions).toContain("revoke");
      expect((await failure(take(second, "revoke", A)))?.code).toBe("insufficient_scope");
      expect(await failure(take(second, "revoke", USER))).toBeUndefined();
    },
    T,
  );

  it(
    "revoke of a flagged row the caller wrote itself: goes through",
    async () => {
      await w([{ intent: "insert", table: "named", set: { b: "1" } }], B);
      await confirming();
      const second = await w([{ intent: "insert", table: "named", set: { b: "1" } }], A);
      expect(await failure(take(second, "revoke", A))).toBeUndefined();
    },
    T,
  );

  // The web viewer's session is the user principal, its call given `usersOnlyRefused`. In a slot
  // that reserves such decisions the log does not say which were reserved then: one a connection
  // took was not, one the user took may have been (13-web-viewer/02-sessions §3).
  describe("a resolved item's decision sent again by the web viewer's session: answered as any repeat when a connection took it, refused when the user did", () => {
    const again = (item: Any, decision: string, extra: Record<string, unknown> = {}) =>
      resolve(
        s.store,
        ctx(USER),
        { id: item.id, decision, item_ver: item.item_ver, ...extra },
        { usersOnlyRefused: () => new Error("outside the web set") },
      );
    /** An item open under `user_confirms`, not reserved for the user, that B may decide too. */
    const ITEMS = {
      "take_previous of a conflict": async () => {
        const c = await conflicted({ intent: "update", set: { c: "z" } });
        return { item: c.pending[0], decision: "take_previous" };
      },
      "revoke of a flagged row": async () => {
        await w([{ intent: "insert", table: "named", set: { b: "1" } }], A);
        await confirming();
        const second = await w([{ intent: "insert", table: "named", set: { b: "1" } }], B);
        return { item: second.pending[0], decision: "revoke" };
      },
      "confirm of an awaiting undo": async () => {
        await confirming();
        const a = await w([{ intent: "insert", table: "rows", set: { b: "1", c: "x" } }], A);
        const change = (r: Any, c: string) =>
          w([{ intent: "update", table: "rows", row: row(a), ver: ver(r), set: { c } }], A);
        const a2 = await change(a, "y");
        const a3 = await change(a2, "z");
        const revert = { undo: a2.seq, include_later: true };
        const u = await w([{ table: "rows", row: row(a), ver: ver(a3), revert }], A);
        return { item: u.pending[0], decision: "confirm" };
      },
    } as const;
    for (const [what, open] of Object.entries(ITEMS))
      it(
        what,
        async () => {
          for (const by of [B, USER]) {
            await s.reset();
            await startAgain();
            const { item, decision } = await open();
            expect(await detail(item.id)).not.toHaveProperty("user_session_only");
            const params = { id: item.id, decision, item_ver: item.item_ver };
            await resolve(s.store, ctx(by), params);
            // What a user session that is not the viewer's is answered.
            const plain = await resolve(s.store, ctx(USER), params);
            const web = await again(item, decision).catch((e: Error) => e.message);
            expect([by, web]).toEqual([by, by === B ? plain : "outside the web set"]);
          }
        },
        T,
      );
  });

  it(
    "keep_effective is anyone's",
    async () => {
      const c = await conflicted({ intent: "update", set: { c: "z" } });
      expect(await failure(take(c, "keep_effective", A))).toBeUndefined();
    },
    T,
  );
});

describe("user_confirms: an undo of another writer's revoke", () => {
  it(
    "a table without time: A undoes B's revoke of A's row: awaiting, other_writer, one existence entry revoked by B",
    async () => {
      const a = await w([{ intent: "insert", table: "rows", set: { b: "1", c: "x" } }], A);
      const id = row(a);
      const r = await w([{ intent: "revoke", table: "rows", row: id, ver: ver(a) }], B);
      expect(itemOf(r)).toBeUndefined();
      await confirming();
      const u = await w([{ table: "rows", row: id, revert: { undo: r.seq } }], A);
      expect(u.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
      const d = await detail(itemOf(u) as string);
      expect(d.impact.filled_gaps).toEqual([{ revoked_by: r.seq }]);
      expect(await lastCreated()).toMatchObject({ v: 2, target: { reason: "other_writer" } });
      expect(await sameFromEmpty()).toEqual({ result: "applied", same: true });
    },
    T,
  );

  it(
    "a state table: A undoes B's revoke of a stretch of A's entity: awaiting, other_writer, the stretch revoked by B",
    async () => {
      const e = await w(
        [{ intent: "insert", table: "entities", valid_from: "2026-11-01", set: { b: "b0" } }],
        A,
      );
      const entity = e.ops[0].target.entity as string;
      const r = await w(
        [
          {
            intent: "revoke",
            table: "entities",
            entity,
            ver: ver(e),
            valid_from: "2026-11-05",
            valid_to: "2026-11-10",
          },
        ],
        B,
      );
      expect(itemOf(r)).toBeUndefined();
      await confirming();
      const u = await w([{ table: "entities", entity, revert: { undo: r.seq } }], A);
      expect(u.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
      const d = await detail(itemOf(u) as string);
      // One per field that gets a value back, merged where adjacent: `c` never had one.
      const stretch = {
        valid: {
          valid_from: "2026-11-05",
          valid_to: "2026-11-10",
          valid_to_inclusive: "2026-11-09",
        },
        revoked_by: r.seq,
      };
      expect(d.impact.filled_gaps).toEqual([{ field: "b", ...stretch }]);
      expect(await sameFromEmpty()).toEqual({ result: "applied", same: true });
    },
    T,
  );
});

describe("user_confirms: an undo of another writer's revoke of a whole entity", () => {
  const give = (entity: string | undefined, set: Any, from: string, to?: string, v?: string) => ({
    intent: entity === undefined ? "insert" : "update",
    table: "entities",
    ...(entity !== undefined ? { entity } : {}),
    ...(v !== undefined ? { ver: v } : {}),
    valid_from: from,
    ...(to !== undefined ? { valid_to: to } : {}),
    set,
  });
  const from = (d: string) => ({ valid: { valid_from: d, valid_to: null } });
  /** The writers' operations each `impact/<k>` of the last event with one names, by its start. */
  const impactDeps = async () =>
    s.store.read(async (tx) => {
      const rows = (
        await tx.query<{ body: string }>(
          `SELECT body FROM log_content WHERE path LIKE 'impact/%' AND seq =
             (SELECT max(seq) FROM log_content WHERE path LIKE 'impact/%') ORDER BY path`,
        )
      ).rows.map((x) => JSON.parse(x.body));
      const opOf = async (seq: number) =>
        Number(
          (
            await tx.query<{ op: unknown }>(
              "SELECT COALESCE(op, seq) AS op FROM log_events WHERE seq = $1",
              [seq],
            )
          ).rows[0]?.op,
        );
      return Promise.all(
        rows.map(async (b: Any) => ({
          from: b.valid.from,
          deps: [...new Set(await Promise.all(b.deps.map((d: Any) => opOf(d.event))))].sort(
            (x: Any, y: Any) => x - y,
          ),
        })),
      );
    });

  it(
    "awaiting, the stretch each field gets a value back on, refreshed by a write, confirmed",
    async () => {
      const e = await w([give(undefined, { b: "b0" }, "2026-11-01")], A);
      const entity = e.ops[0].target.entity as string;
      const r = await w([{ intent: "revoke", table: "entities", entity, ver: ver(e) }], B);
      await confirming();
      const u = await w([{ table: "entities", entity, revert: { undo: r.seq } }], A);
      expect(u.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
      const item = itemOf(u) as string;
      // `c` never had a value: it gets none back.
      expect((await detail(item)).impact.filled_gaps).toEqual([
        { field: "b", ...from("2026-11-01"), revoked_by: r.seq },
      ]);
      // The day is the insert's, the gap the revoke's.
      expect(await impactDeps()).toEqual([{ from: "2026-11-01", deps: [e.seq, r.seq] }]);
      // C fills a part of the gap: what is left of it, on both sides.
      const f = await w([give(entity, { b: "x" }, "2026-11-10", "2026-11-20", ver(r))], C);
      expect(f.status).toBe("saved");
      expect(await lastOf("item.refreshed")).toMatchObject({ target: { item } });
      expect((await detail(item)).impact.filled_gaps).toEqual([
        expect.objectContaining({
          field: "b",
          valid: expect.objectContaining({ valid_from: "2026-11-01", valid_to: "2026-11-10" }),
        }),
        { field: "b", ...from("2026-11-20"), revoked_by: r.seq },
      ]);
      const now = await detail(item);
      await resolve(s.store, ctx(USER), { id: item, decision: "confirm", item_ver: now.item_ver });
      expect((await detail(item)).status).not.toBe("open");
      expect(await sameFromEmpty()).toEqual({ result: "applied", same: true });
    },
    T,
  );

  it(
    "a field with two stretches and none between: an entry for each",
    async () => {
      const e = await w([give(undefined, { b: "b0" }, "2026-11-01")], A);
      const entity = e.ops[0].target.entity as string;
      const c1 = await w([give(entity, { c: "c1" }, "2026-11-03", "2026-11-05", ver(e))], A);
      const c2 = await w([give(entity, { c: "c2" }, "2026-11-08", "2026-11-12", ver(c1))], A);
      const r = await w([{ intent: "revoke", table: "entities", entity, ver: ver(c2) }], B);
      await confirming();
      const u = await w([{ table: "entities", entity, revert: { undo: r.seq } }], A);
      const gaps = (await detail(itemOf(u) as string)).impact.filled_gaps;
      expect(gaps.map((g: Any) => [g.field, g.valid.valid_from, g.valid.valid_to])).toEqual([
        ["b", "2026-11-01", null],
        ["c", "2026-11-03", "2026-11-05"],
        ["c", "2026-11-08", "2026-11-12"],
      ]);
      expect(await impactDeps()).toEqual([
        { from: "2026-11-01", deps: [e.seq, r.seq] },
        { from: "2026-11-03", deps: [c1.seq, r.seq] },
        { from: "2026-11-08", deps: [c2.seq, r.seq] },
      ]);
      expect(await sameFromEmpty()).toEqual({ result: "applied", same: true });
    },
    T,
  );

  it(
    "another write fills a part of the gap on one field: the other gets nothing back there, as confirmed",
    async () => {
      const e = await w([give(undefined, { b: "b0", c: "c0" }, "2026-11-01")], A);
      const entity = e.ops[0].target.entity as string;
      const r = await w([{ intent: "revoke", table: "entities", entity, ver: ver(e) }], B);
      await confirming();
      const u = await w([{ table: "entities", entity, revert: { undo: r.seq } }], A);
      const f = await w([give(entity, { b: "x" }, "2026-11-10", "2026-11-20", ver(r))], C);
      const d = await detail(itemOf(u) as string);
      expect(
        d.impact.filled_gaps.map((g: Any) => [g.field, g.valid.valid_from, g.valid.valid_to]),
      ).toEqual([
        ["b", "2026-11-01", "2026-11-10"],
        ["b", "2026-11-20", null],
        ["c", "2026-11-01", "2026-11-10"],
        ["c", "2026-11-20", null],
      ]);
      // The two days are the fill's, on `c` too.
      const [b1, b2, c1, c2] = await impactDeps();
      expect([b1, c1].map((x) => x?.deps)).toEqual(Array(2).fill([e.seq, r.seq, f.seq]));
      expect([b2, c2].map((x) => x?.deps)).toEqual(Array(2).fill([r.seq, f.seq]));
      await resolve(s.store, ctx(USER), { id: d.id, decision: "confirm", item_ver: d.item_ver });
      const on = async (day: string) => {
        const read: Any = await query(s.store, ctx(), { table: "entities", valid_at: day });
        const { values } = read.rows[0];
        return [values.b ?? null, values.c ?? null];
      };
      expect(await on("2026-11-05")).toEqual(["b0", "c0"]);
      expect(await on("2026-11-15")).toEqual(["x", null]);
      expect(await on("2026-11-25")).toEqual(["b0", "c0"]);
      expect(await sameFromEmpty()).toEqual({ result: "applied", same: true });
    },
    T,
  );

  it(
    "an entity with no value to get back: awaiting all the same, no stretch listed",
    async () => {
      const e = await w([give(undefined, { b: "b0" }, "2026-11-01")], A);
      const entity = e.ops[0].target.entity as string;
      const gone = { intent: "revoke", table: "entities", entity, valid_from: "2026-11-01" };
      const none = await w([{ ...gone, ver: ver(e) }], A);
      const r = await w([{ intent: "revoke", table: "entities", entity, ver: ver(none) }], B);
      await confirming();
      const u = await w([{ table: "entities", entity, revert: { undo: r.seq } }], A);
      expect(u.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
      const d = await detail(itemOf(u) as string);
      expect(d.status).toBe("open");
      expect(d.impact?.filled_gaps).toBeUndefined();
      expect(d.user_session_only).toEqual(["confirm"]);
      expect(await failure(decide(u, "confirm", USER))).toBeUndefined();
      expect(await sameFromEmpty()).toEqual({ result: "applied", same: true });
    },
    T,
  );

  it.each([
    ["one field", { b: "x" }],
    ["both fields", { b: "x", c: "y" }],
  ])(
    "another write takes the place of all the days revoked, with %s: nothing is left to undo, closed",
    async (_, set) => {
      const e = await w([give(undefined, { b: "b0", c: "c0" }, "2026-12-01")], A);
      const entity = e.ops[0].target.entity as string;
      const days = { valid_from: "2026-12-01", valid_to: "2026-12-20" };
      const r = await w([{ intent: "revoke", table: "entities", entity, ver: ver(e), ...days }], B);
      await confirming();
      const u = await w([{ table: "entities", entity, revert: { undo: r.seq } }], A);
      const item = itemOf(u) as string;
      expect((await detail(item)).status).toBe("open");
      const f = await w([give(entity, set, days.valid_from, days.valid_to, ver(r))], C);
      expect(f.status).toBe("saved");
      expect(await lastOf("item.superseded")).toMatchObject({
        target: { item, reason: "nothing_to_revert" },
      });
      expect((await detail(item)).status).toBe("superseded");
      expect(await sameFromEmpty()).toEqual({ result: "applied", same: true });
    },
    T,
  );
});

describe("user_confirms: an undo of what a confirmation put in effect (§2.1)", () => {
  /** A's undo of its own write with include_later, confirmed by the user: `c` reads "x" again. */
  async function aUndoConfirmed() {
    await confirming();
    const a = await w([{ intent: "insert", table: "rows", set: { b: "1", c: "x" } }], A);
    const id = row(a);
    const a2 = await w(
      [{ intent: "update", table: "rows", row: id, ver: ver(a), set: { c: "y" } }],
      A,
    );
    const a3 = await w(
      [{ intent: "update", table: "rows", row: id, ver: ver(a2), set: { c: "z" } }],
      A,
    );
    const u = await w(
      [{ table: "rows", row: id, ver: ver(a3), revert: { undo: a2.seq, include_later: true } }],
      A,
    );
    expect(u.pending).toEqual([expect.objectContaining({ reason: "undo_includes_later" })]);
    expect(await failure(decide(u, "confirm", USER))).toBeUndefined();
    return { id, u };
  }

  it(
    "A undoes its undo the user confirmed: awaiting, other_writer, the stretch listed as the user's",
    async () => {
      const { id, u } = await aUndoConfirmed();
      const again = await w([{ table: "rows", row: id, revert: { undo: u.seq } }], A);
      expect(again.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
      const d = await detail(itemOf(again) as string, A);
      expect(d.impact.overwritten).toEqual([
        expect.objectContaining({
          field: "c",
          value: "x",
          actor: expect.objectContaining({ id: USER }),
        }),
      ]);
      expect(d.user_session_only).toEqual(["confirm"]);
      expect((await failure(decide(again, "confirm", A)))?.code).toBe("insufficient_scope");
    },
    T,
  );

  it(
    "A's undo of B's write, confirmed by the user, undone by a third connection: awaiting, other_writer",
    async () => {
      await confirming();
      // A inserts without `c`; B gives `c`; A's undo of B's write leaves `c` without a value.
      const a = await w([{ intent: "insert", table: "rows", set: { b: "1" } }], A);
      const id = row(a);
      const b = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(a), set: { c: "y" } }],
        B,
      );
      const u = await w([{ table: "rows", row: id, revert: { undo: b.seq } }], A);
      expect(u.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
      expect(await failure(decide(u, "confirm", USER))).toBeUndefined();
      const c = await w([{ table: "rows", row: id, revert: { undo: u.seq } }], C);
      expect(c.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
      expect(await detail(itemOf(c) as string, C)).toMatchObject({
        user_session_only: ["confirm"],
      });
      expect((await failure(decide(c, "confirm", C)))?.code).toBe("insufficient_scope");
    },
    T,
  );

  it(
    "a refresh keeps the user's stretches in the impact of A's undo of its confirmed undo",
    async () => {
      await confirming();
      const a = await w([{ intent: "insert", table: "rows", set: { b: "1", c: "x" } }], A);
      const id = row(a);
      const a2 = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(a), set: { b: "2", c: "y" } }],
        A,
      );
      const a3 = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(a2), set: { c: "z" } }],
        A,
      );
      const u = await w(
        [{ table: "rows", row: id, ver: ver(a3), revert: { undo: a2.seq, include_later: true } }],
        A,
      );
      expect(await failure(decide(u, "confirm", USER))).toBeUndefined();
      // The user's confirmation wrote back both `b` and `c`; A undoes that.
      const again = await w([{ table: "rows", row: id, revert: { undo: u.seq } }], A);
      expect(again.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
      const item = itemOf(again) as string;
      // B writes over `c`: the item is refreshed, judged again on the state now.
      await w([{ intent: "update", table: "rows", row: id, ver: ver(again), set: { c: "q" } }], B);
      expect(await lastOf("item.refreshed")).toMatchObject({ target: { item } });
      const d = await detail(item, A);
      expect(d.status).toBe("open");
      expect(d.impact.overwritten).toContainEqual(
        expect.objectContaining({
          field: "b",
          value: "1",
          actor: expect.objectContaining({ id: USER }),
        }),
      );
      expect(d.user_session_only).toEqual(["confirm"]);
    },
    T,
  );
});

describe("user_confirms: held once, kept", () => {
  it(
    "recorded on a refresh, then A's later write leaves nothing of B's in the impact: still only the user confirms",
    async () => {
      await confirming();
      const a = await w([{ intent: "insert", table: "rows", set: { b: "1", c: "x" } }], A);
      const id = row(a);
      const a2 = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(a), set: { c: "y" } }],
        A,
      );
      const a3 = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(a2), set: { c: "z" } }],
        A,
      );
      const u = await w(
        [{ table: "rows", row: id, ver: ver(a3), revert: { undo: a2.seq, include_later: true } }],
        A,
      );
      const item = itemOf(u) as string;
      const q = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(u), set: { c: "q" } }],
        B,
      );
      expect(await lastOf("item.refreshed")).toMatchObject({
        target: { item, other_writer: true },
      });
      // A writes over B's value: the judgement no longer holds, the mark does.
      await w([{ intent: "update", table: "rows", row: id, ver: ver(q), set: { c: "r" } }], A);
      const d = await detail(item);
      const listed = [...(d.impact.overwritten ?? []), ...(d.impact.reverted ?? [])];
      expect(listed.filter((x: Any) => x.actor?.id === B)).toEqual([]);
      expect(d.user_session_only).toEqual(["confirm"]);
      const e = await failure(
        resolve(s.store, ctx(A), { id: item, decision: "confirm", item_ver: d.item_ver }),
      );
      expect(e?.code).toBe("insufficient_scope");
      const ok = await failure(
        resolve(s.store, ctx(USER), { id: item, decision: "confirm", item_ver: d.item_ver }),
      );
      expect(ok).toBeUndefined();
      // Resolved, the item keeps the record.
      expect(await heldColumn(item)).toBe(true);
      expect(await sameFromEmpty()).toEqual({ result: "applied", same: true });
    },
    T,
  );

  it(
    "the policy set back to apply: an item proposed under user_confirms stays the user's to confirm",
    async () => {
      const { b, id } = await aRowBChanged();
      await confirming();
      const u = await w([{ table: "rows", row: id, revert: { undo: b.seq } }], A);
      expect(u.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
      // Created with the cause other_writer: the cause records it, the column stays false.
      expect(await heldColumn(itemOf(u) as string)).toBe(false);
      await applying();
      const d = await detail(itemOf(u) as string);
      expect(d.user_session_only).toEqual(["confirm"]);
      const e = await failure(decide(u, "confirm", A));
      expect(e?.code).toBe("insufficient_scope");
      // A new proposal under apply takes effect as before.
      const again = await w(
        [{ intent: "update", table: "rows", row: id, ver: ver(u), set: { b: "2" } }],
        USER,
      );
      const later = await w([{ table: "rows", row: id, revert: { undo: again.seq } }], A);
      expect(itemOf(later)).toBeUndefined();
      expect(await sameFromEmpty()).toEqual({ result: "applied", same: true });
    },
    T,
  );
});

describe("import, now that a deletion's replay judges the key", () => {
  async function imported(): Promise<Any> {
    const lines = await s.store.read((tx) => exportLinesOf(tx));
    const staging = await openReusable("saveslot-undo-others-staging-");
    try {
      return await importIntoStaging({
        staging: staging.store,
        body: bodyOf(segmentOf(lines, { tenant: TENANT }), 999),
      }).then(
        () => "imported",
        (e: unknown) => {
          if (!(e instanceof ImportRejected)) throw e;
          return { reason: e.reason, seq: e.seq, kind: e.kind };
        },
      );
    } finally {
      await staging.close();
    }
  }

  it(
    "a log whose slot policy has user_confirms is imported, and still after it is set back to apply",
    async () => {
      await aRowBChanged();
      expect(await imported()).toBe("imported");
      await confirming();
      expect(await imported()).toBe("imported");
      await applying();
      expect(await imported()).toBe("imported");
    },
    T,
  );
});
