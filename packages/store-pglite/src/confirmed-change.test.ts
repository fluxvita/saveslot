// A change recorded first and confirmed later (13-web-viewer/08-reverification «Initiating»): the
// policy and the slot range are compared with what was recorded inside the write transaction, and a
// slot goes by its ID, whatever it is called by then. Fictional IDs and names.

import {
  changeConnectionSlots,
  checkConnectionSlots,
  checkIssue,
  createOpsContext,
  createTenant,
  exportOpening,
  issueConnection,
  listConnections,
  policySet,
  policyStateOf,
  readTail,
  removeSlot,
  revokeConnection,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { scratchAnchorStore } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

let s: ReusableStore;
let minute = 0;
let drafts = 0;
const ctx = (task: string | null = null) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-30T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const tail = () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const refusal = async (p: Promise<unknown>): Promise<Any> => {
  try {
    await p;
  } catch (e) {
    const x = e as { code?: string; detail?: Record<string, unknown> };
    if (x.code === undefined) throw e;
    return { code: x.code, ...(x.detail ?? {}) };
  }
  return "nothing refused";
};
/** A connection's slot range as stored; nothing when it is all slots. */
const rangeOf = async (id: string): Promise<Any> =>
  ((await listConnections(s.store, ctx(), {})) as Any).connections.find((c: Any) => c.id === id)
    .slots;
/** An empty slot of this name; its ID. */
const slot = async (name: string): Promise<string> => {
  // Another task each time: the same draft again would be answered as sent twice, no slot made.
  const d = (await schemaDraft(s.store, ctx(`schema-${++drafts}`), {
    document: {
      slot: name,
      base_version: null,
      timezone: "Asia/Shanghai",
      tables: [
        {
          name: "notes",
          kind: "base",
          description: "timeless notes",
          time: { type: "none" },
          fields: [{ name: "b", type: "text", required: true, description: "the note" }],
        },
      ],
    },
  })) as Any;
  expect(d.outcome).toBe("applied");
  const r = await s.store.read((tx) =>
    tx.query<{ id: string }>("SELECT id FROM slots WHERE name = $1", [name]),
  );
  expect(r.rows).toHaveLength(1);
  return r.rows[0]?.id as string;
};

beforeAll(async () => {
  s = await openReusable("saveslot-confirmed-change-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
}, T);

describe("policy.set confirmed later", () => {
  it("applies while the policy is the one recorded", async () => {
    const id = await slot("ledger");
    const was = await policyStateOf(s.store, ctx(), { slot: "LEDGER", auto_apply: [] });
    expect(was.slot).toEqual({ id, name: "ledger" });
    expect(
      await policySet(
        s.store,
        ctx(),
        { slot: "ledger", auto_apply: [] },
        { slot: id, policy: was.policy },
      ),
    ).toMatchObject({ policy_version: 2, auto_apply: [] });
  });

  it.each([
    ["auto_apply", { auto_apply: ["description"] }],
    ["undo_revoke_others", { undo_revoke_others: "user_confirms" }],
    ["user_session_only", { user_session_only: [{ type: "schema_change", decision: "confirm" }] }],
  ])("refuses, writing nothing, once another change of %s was made", async (_, other) => {
    const id = await slot("ledger");
    const was = await policyStateOf(s.store, ctx(), { slot: "ledger", auto_apply: [] });
    await policySet(s.store, ctx(), { slot: "ledger", ...other });
    const before = await tail();
    expect(
      await refusal(
        policySet(
          s.store,
          ctx(),
          { slot: "ledger", auto_apply: [] },
          { slot: id, policy: was.policy },
        ),
      ),
    ).toEqual({ code: "confirmation_mismatch", reason: "changed" });
    expect(await tail()).toBe(before);
  });

  it("never falls on another slot that has the name since", async () => {
    const id = await slot("ledger");
    const was = await policyStateOf(s.store, ctx(), { slot: "ledger", auto_apply: [] });
    await removeSlot(s.store, ctx(), { slot_id: id } as never);
    const other = await slot("ledger");
    expect(other).not.toBe(id);
    const before = await tail();
    expect(
      await refusal(
        policySet(
          s.store,
          ctx(),
          { slot: "ledger", auto_apply: [] },
          { slot: id, policy: was.policy },
        ),
      ),
    ).toEqual({ code: "not_found", reason: "slot", param: "slot" });
    expect(await tail()).toBe(before);
  });
});

describe("connections.update judged against a range", () => {
  const change = (id: string, slots: unknown, from: unknown) =>
    changeConnectionSlots(
      s.store,
      scratchAnchorStore(),
      ctx(),
      { id: id as never, slots: slots as never },
      { from: from as never },
    );

  it("applies while the range is the one recorded, in whatever order it was given", async () => {
    const [a, b] = [await slot("ledger"), await slot("gym")];
    const c = await issueConnection(s.store, ctx(), {
      name: "phone",
      slots: [a as never, b as never],
      via: "token",
    });
    expect(await rangeOf(c.id)).toHaveLength(2);
    expect((await change(c.id, "all", [b, a])).slots).toBeUndefined();
    expect((await change(c.id, [a], "all")).slots).toEqual([a]);
  });

  it("refuses, writing nothing, once the range is another", async () => {
    const [a, b] = [await slot("ledger"), await slot("gym")];
    const c = await issueConnection(s.store, ctx(), {
      name: "phone",
      slots: [a as never],
      via: "token",
    });
    const before = await tail();
    for (const from of [[b], [a, b], "all"]) {
      expect(await refusal(change(c.id, "all", from)), String(from)).toEqual({
        code: "confirmation_mismatch",
        reason: "changed",
      });
    }
    expect(await tail()).toBe(before);
    expect(await rangeOf(c.id)).toEqual([a]);
  });

  it("answers for a revoked connection before it compares the range", async () => {
    const c = await issueConnection(s.store, ctx(), { name: "phone", via: "token" });
    await revokeConnection(s.store, scratchAnchorStore(), ctx(), { id: c.id });
    expect(await refusal(change(c.id, "all", []))).toMatchObject({ reason: "connection_inactive" });
  });
});

describe("a change judged without being made", () => {
  it("tells what a new range takes in, and writes nothing", async () => {
    const [a, b] = [await slot("ledger"), await slot("gym")];
    const some = await issueConnection(s.store, ctx(), {
      name: "phone",
      slots: [a as never],
      via: "token",
    });
    const all = await issueConnection(s.store, ctx(), { name: "laptop", via: "token" });
    const before = await tail();
    const widens = async (id: string, slots: unknown) =>
      (await checkConnectionSlots(s.store, ctx(), { id, slots } as never)).widens;
    expect([
      await widens(some.id, [a]),
      await widens(some.id, [a, b]),
      await widens(some.id, [b]),
      await widens(some.id, "all"),
      await widens(all.id, [a, b]),
      await widens(all.id, "all"),
    ]).toEqual([false, true, true, true, false, false]);
    expect(await tail()).toBe(before);
  });

  it("refuses what the change itself would refuse", async () => {
    const a = await slot("ledger");
    const c = await issueConnection(s.store, ctx(), { name: "phone", via: "token" });
    const gone = `sl_${"0".repeat(16)}`;
    const id = `ci_${"0".repeat(26)}`;
    const before = await tail();
    const both = async (x: Promise<unknown>, y: Promise<unknown>) => {
      // Either may be refused first: both are handled from the start.
      const [judged, made] = await Promise.all([refusal(x), refusal(y)]);
      expect(judged).toEqual(made);
      return (judged as Any).reason;
    };
    const issue = (p: Any) =>
      both(checkIssue(s.store, ctx(), p), issueConnection(s.store, ctx(), { ...p, via: "token" }));
    const range = (p: Any) =>
      both(
        checkConnectionSlots(s.store, ctx(), p),
        changeConnectionSlots(s.store, scratchAnchorStore(), ctx(), p),
      );
    const policy = (p: Any) => both(policyStateOf(s.store, ctx(), p), policySet(s.store, ctx(), p));
    expect([
      await issue({ name: "phone" }),
      await issue({ name: "x", scopes: ["saveslot.write"] }),
      await issue({ name: "x", scopes: ["saveslot.read", "nothing"] }),
      await issue({ name: "x", slots: [] }),
      await issue({ name: "x", slots: [a, gone] }),
      await range({ id, slots: "all" }),
      await range({ id: c.id, slots: [] }),
      await range({ id: c.id, slots: [gone] }),
      await policy({ slot: "nowhere", auto_apply: [] }),
      await policy({ slot: "ledger" }),
      await policy({ slot: "ledger", other: 1 }),
    ]).toEqual([
      "duplicate_name",
      "missing_read_scope",
      "malformed",
      "empty_slots",
      "slot",
      "connection",
      "empty_slots",
      "slot",
      "slot",
      "missing",
      "malformed",
    ]);
    const opening = (p: Any) => refusal(exportOpening(s.store, ctx(), p));
    expect(await opening({ after_seq: "-1" })).toMatchObject({ param: "after_seq" });
    expect(await opening({ after_seq: String(before + 100) })).toMatchObject({
      param: "after_seq",
    });
    expect(await opening({ include_pending_deletion: "yes" })).toMatchObject({
      reason: "malformed",
    });
    expect(await opening({ other: "1" })).toMatchObject({ param: "other" });
    expect(await tail()).toBe(before);
  });
});
